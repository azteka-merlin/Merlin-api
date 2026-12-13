import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { URL as NodeURL } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { Hono } from 'hono';
import worker from '../index';
import type { AppBindings, AppContext } from '../types';
import { signAccessToken } from './auth';
import { createAdminSession, type AdminUserRecord } from './admin-security';
import { cancelPremiumRetryGrant, claimPremiumRetryGrant, createPremiumRetryGrant, getPremiumRetry } from './premium-retry-grants';

const NOW = '2026-11-02T15:00:00.000Z';
const TEST_SECRET = 'premium-local-regression-only';
const runtimes: Miniflare[] = [];

async function fixture() {
  // Compile the current migration history, including its actual triggers. Never
  // replace D1 run()/meta.changes with a hand-written database adapter here.
  const schema = new DatabaseSync(':memory:');
  let definitions: string[];
  try {
    const directory = new NodeURL('../../migrations/', import.meta.url);
    for (const name of readdirSync(directory).filter(name => name.endsWith('.sql')).sort()) {
      schema.exec(readFileSync(new NodeURL(name, directory), 'utf8'));
    }
    definitions = schema.prepare(`SELECT sql FROM sqlite_master
      WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
        AND tbl_name NOT IN (SELECT name FROM pragma_table_list WHERE type='shadow')
      ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END`)
      .all().map(row => String(row.sql));
  } finally { schema.close(); }

  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: 'export default { fetch() { return new Response("local test only"); } };',
    compatibilityDate: '2026-06-20', d1Databases: ['DB'],
  }));
  runtimes.push(runtime);
  const database = await runtime.getD1Database('DB');
  await database.batch(definitions.map(sql => database.prepare(sql)));
  await database.prepare(`INSERT INTO billing_settings
    (id,plans_enabled,updated_at) VALUES (1,1,?)`).bind(NOW).run();
  for (const [id, tier] of [[1, 'bronze'], [2, 'ouro'], [3, 'ouro']] as const) {
    await database.prepare(`INSERT INTO licenses
      (id,license_key,name,contact,contact_type,hwid,expires_at,status,license_type,plan_tier,
       created_at,updated_at,billing_current_period_start,billing_current_period_end,access_type)
      VALUES (?,?,?,?,'email',?,?,'active','normal',?,?,?,?,?,'monthly_subscription')`)
      .bind(id, `MERLIN-LOCAL-TEST-${id}`, `Pessoa ${id}`, `person${id}@example.test`, `device-${id}`,
        '2026-12-01T00:00:00.000Z', tier, '2026-11-01T00:00:00.000Z', NOW,
        '2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z').run();
  }
  await database.prepare(`INSERT INTO premium_games
    (app_id,name,archive_key,enabled,activation_limit,activation_type,created_at,updated_at,
     access_bronze_enabled,access_prata_enabled,access_ouro_enabled,activation_cooldown_hours)
    VALUES ('123','Jogo local','123/123.zip',1,1,'steam_ticket',?,?,1,1,1,24)`)
    .bind('2026-10-01T00:00:00.000Z', NOW).run();

  const generate = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) !== 'https://premium-generator.test.invalid/ticket-jobs') {
      throw new Error('External network is forbidden in Premium regression tests');
    }
    return Response.json({ parsed: { ticket: 'local-fixture-ticket' }, configIni: 'fixture-config' });
  });
  vi.stubGlobal('fetch', generate);
  const env = {
    merlin_db: database, JWT_SECRET: TEST_SECRET,
    STEAM_ACCOUNT_ID: '76561198000000000', MERLIN_WORKER_TOKEN: 'fixture-only',
    MERLIN_WORKER_URL: 'https://premium-generator.test.invalid',
    MERLIN_ACTIVATIONS: { head: vi.fn(async () => ({ key: '123/123.zip' })) },
  } as unknown as AppBindings;
  const c = { env } as AppContext;
  const background: Promise<unknown>[] = [];
  async function activate(licenseId: number, extra: Record<string, unknown> = {}) {
    const token = await signAccessToken({ sub: licenseId, hwid: `device-${licenseId}`, type: 'access',
      exp: Math.floor(Date.now() / 1000) + 3600, jti: `fixture-${licenseId}` }, TEST_SECRET);
    return worker.fetch(new Request('https://api.example.test/api/premium/activate', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ appId: '123', ...extra }),
    }), env, { waitUntil: (task: Promise<unknown>) => background.push(task) } as unknown as ExecutionContext);
  }
  async function addActivation(status: 'active' | 'expired', at: string) {
    const result = await database.prepare(`INSERT INTO premium_activations
      (license_id,app_id,status,reserved_at,activated_at,cooldown_until,created_at,updated_at)
      VALUES (1,'123',?,?,?,?,?,?)`).bind(status, at, at,
        status === 'active' ? '2026-11-03T13:00:00.000Z' : '2026-11-02T01:00:00.000Z', at, at).run();
    return Number(result.meta.last_row_id);
  }
  return { database, c, activate, addActivation, generate, env, background };
}

beforeEach(() => {
  // Do not fake runtime timers: workerd runs on its own clock and local IPC.
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers();
  for (const runtime of runtimes.splice(0)) await runtime.dispose();
});

describe('Premium HTTP regression with native local D1 and migrated triggers', () => {
  it.each([401, 429, 500, 522])('records upstream HTTP %s in Admin without charging the failed activation', async status => {
    const h = await fixture();
    h.generate.mockResolvedValueOnce(new Response('private-upstream-body', { status }));
    const response = await h.activate(1, { operationId: `http-failure-${status}` });
    expect(response.status).toBe(502);
    await Promise.all(h.background);
    expect(await h.database.prepare('SELECT status,activated_at,cooldown_until FROM premium_activations').first())
      .toEqual({ status: 'failed', activated_at: null, cooldown_until: null });
    expect(await h.database.prepare('SELECT COUNT(*) AS n FROM premium_activation_cycle_usage').first('n')).toBe(0);
    expect(await h.database.prepare('SELECT type,occurrence_count FROM admin_alerts').first())
      .toEqual({ type: 'premium_worker_http', occurrence_count: 1 });
    const event = await h.database.prepare('SELECT payload_json FROM admin_alert_events').first<string>('payload_json');
    expect(JSON.parse(event!).workerHttpStatus).toBe(status);
    expect(event).not.toContain('private-upstream-body');
  }, 30000);

  it('requires an Admin session and CSRF, cancels through HTTP and records one audit event', async () => {
    const h = await fixture();
    h.env.SESSION_HASH_SECRET = 'local-admin-retry-only';
    const original = await h.addActivation('active', '2026-11-02T13:00:00.000Z');
    const grant = await createPremiumRetryGrant(h.c, original, 7);
    const user: AdminUserRecord = { id: 7, username: 'support-local', password_hash: 'unused-fixture', role: 'admin',
      status: 'active', failed_login_count: 0, locked_until: null, last_login_at: null, created_at: NOW, updated_at: NOW };
    await h.database.prepare(`INSERT INTO admin_users (id,username,password_hash,created_at,updated_at)
      VALUES (?,?,?,?,?)`).bind(user.id, user.username, user.password_hash, NOW, NOW).run();
    const setup = new Hono<{ Bindings: AppBindings }>();
    setup.get('/session', async c => c.json(await createAdminSession(c, user)));
    const session = await (await setup.request('https://admin.example.test/session', {}, h.env)).json() as { token: string; csrfToken: string };
    const request = (headers: Record<string, string> = {}, activationId = original) => worker.fetch(new Request(
      `https://admin.example.test/panel-api/premium/activations/${activationId}/retry/${grant.id}/cancel`,
      { method: 'POST', headers }), h.env, {} as ExecutionContext);
    expect((await request()).status).toBe(401);
    const headers = { Cookie: `merlin_admin_session=${session.token}` };
    expect((await request(headers)).status).toBe(403);
    const authorized = { ...headers, 'x-csrf-token': session.csrfToken };
    expect((await request({ ...authorized, Origin: 'https://other.example.test' })).status).toBe(403);
    expect((await request(authorized, original + 1)).status).toBe(404);
    expect((await request(authorized)).status).toBe(200);
    expect((await request(authorized)).status).toBe(200);
    expect(await h.database.prepare(`SELECT admin_user_id,entity_id,metadata_json FROM admin_audit_logs
      WHERE action='premium_activation_retry_canceled'`).all()).toMatchObject({ results: [
        { admin_user_id: 7, entity_id: String(original), metadata_json: JSON.stringify({ grantId: grant.id }) },
      ] });
  }, 30000);

  it('cancels an unused grant without changing the original activation or quota and safely repeats', async () => {
    const h = await fixture();
    const original = await h.addActivation('active', '2026-11-02T13:00:00.000Z');
    const before = await h.database.prepare('SELECT * FROM premium_activations WHERE id=?').bind(original).first();
    const grant = await createPremiumRetryGrant(h.c, original, 7);
    await expect(cancelPremiumRetryGrant(h.c, original + 1, grant.id)).rejects.toMatchObject({ status: 404 });
    expect((await getPremiumRetry(h.c, 1, '123'))?.id).toBe(grant.id);
    expect(await cancelPremiumRetryGrant(h.c, original, grant.id)).toEqual({ changed: true });
    expect(await getPremiumRetry(h.c, 1, '123')).toBeNull();
    expect(await claimPremiumRetryGrant(h.c, grant.id, 1, '123')).toBe(false);
    const rejected = await h.activate(1, { retryGrantId: grant.id, operationId: 'canceled-retry' });
    expect(rejected.status).toBe(409);
    expect(h.generate).not.toHaveBeenCalled();
    const next = await createPremiumRetryGrant(h.c, original, 7);
    expect(await cancelPremiumRetryGrant(h.c, original, grant.id)).toEqual({ changed: false });
    expect((await getPremiumRetry(h.c, 1, '123'))?.id).toBe(next.id);
    expect(await h.database.prepare('SELECT * FROM premium_activations WHERE id=?').bind(original).first()).toEqual(before);
    expect(await h.database.prepare('SELECT COUNT(*) AS n FROM premium_activation_cycle_usage').first('n')).toBe(0);
  }, 30000);

  it.each(['processing', 'review', 'used', 'expired'])('cannot cancel a %s grant or reopen it', async status => {
    const h = await fixture();
    const original = await h.addActivation('active', '2026-11-02T13:00:00.000Z');
    const grant = await createPremiumRetryGrant(h.c, original, 7);
    await h.database.prepare('UPDATE premium_retry_grants SET status=? WHERE id=?').bind(status, grant.id).run();
    await expect(cancelPremiumRetryGrant(h.c, original, grant.id)).rejects.toMatchObject({ status: 409 });
    expect(await h.database.prepare('SELECT status FROM premium_retry_grants WHERE id=?').bind(grant.id).first('status')).toBe(status);
  }, 30000);

  it('blocks cancellation at expiry and resolves a concurrent claim versus cancellation atomically', async () => {
    const h = await fixture();
    const original = await h.addActivation('active', '2026-11-02T13:00:00.000Z');
    const grant = await createPremiumRetryGrant(h.c, original, 7);
    await expect(cancelPremiumRetryGrant(h.c, original, grant.id, new Date(grant.expiresAt))).rejects.toMatchObject({ status: 409 });
    const [cancel, claim] = await Promise.allSettled([
      cancelPremiumRetryGrant(h.c, original, grant.id),
      claimPremiumRetryGrant(h.c, grant.id, 1, '123'),
    ]);
    const canceled = cancel.status === 'fulfilled' && cancel.value.changed;
    const claimed = claim.status === 'fulfilled' && claim.value;
    expect(Number(canceled) + Number(claimed)).toBe(1);
    expect(await h.database.prepare('SELECT status FROM premium_retry_grants WHERE id=?').bind(grant.id).first('status'))
      .toBe(canceled ? 'canceled' : 'processing');
  }, 30000);

  it.each([undefined, 'client-operation-123'])('completes a normal Premium activation (operationId=%s)', async operationId => {
    const h = await fixture();
    const response = await h.activate(1, operationId ? { operationId } : {});
    const body = await response.json() as { success: boolean; cooldownUntil: string; activation: { ticket: string } };
    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(body).toMatchObject({ success: true, cooldownUntil: '2026-11-03T15:00:00.000Z', activation: { ticket: 'local-fixture-ticket' } });
    expect(h.generate).toHaveBeenCalledTimes(1);
    const activation = await h.database.prepare('SELECT id,status,operation_id FROM premium_activations').first<{ id: number; status: string; operation_id: string }>();
    expect(activation?.status).toBe('active');
    if (operationId) expect(activation?.operation_id).toBe(operationId);
    else expect(activation?.operation_id).toMatch(/^[a-f0-9-]{36}$/);
    expect(await h.database.prepare('SELECT reservation_id,status,cooldown_until FROM premium_operations').first())
      .toEqual({ reservation_id: activation!.id, status: 'active', cooldown_until: body.cooldownUntil });
    expect(await h.database.prepare('SELECT activation_count FROM premium_activation_cycle_usage WHERE license_id=1').first('activation_count')).toBe(1);

    const duplicate = await h.activate(1, operationId ? { operationId } : {});
    expect(duplicate.status).toBe(409);
    expect(h.generate).toHaveBeenCalledTimes(1);
    expect(await h.database.prepare('SELECT COUNT(*) AS n FROM premium_activations').first('n')).toBe(1);
    expect(await h.database.prepare('SELECT activation_count FROM premium_activation_cycle_usage WHERE license_id=1').first('activation_count')).toBe(1);
  }, 30000);

  it('completes a support retry with multiple native trigger writes without charging Bronze twice', async () => {
    const h = await fixture();
    const original = await h.addActivation('active', '2026-11-02T13:00:00.000Z');
    await h.addActivation('expired', '2026-11-01T01:00:00.000Z');
    await h.addActivation('expired', '2026-11-01T03:00:00.000Z');
    const grant = await createPremiumRetryGrant(h.c, original, 7);
    const response = await h.activate(1, { retryGrantId: grant.id, operationId: 'support-retry-operation' });
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(h.generate).toHaveBeenCalledTimes(1);
    expect(await h.database.prepare('SELECT status FROM premium_activations WHERE id=?').bind(original).first('status')).toBe('expired');
    expect(await h.database.prepare('SELECT retry_of,status FROM premium_activations WHERE operation_id=?').bind('support-retry-operation').first())
      .toEqual({ retry_of: original, status: 'active' });
    expect(await h.database.prepare('SELECT status FROM premium_retry_grants WHERE id=?').bind(grant.id).first('status')).toBe('used');
    expect(await h.database.prepare('SELECT COUNT(*) AS n FROM premium_activations WHERE status=\'active\'').first('n')).toBe(1);
    expect(await h.database.prepare('SELECT COUNT(*) AS n FROM premium_activations WHERE retry_of IS NULL AND activated_at IS NOT NULL').first('n')).toBe(3);
    // Retry must not refund or add a monthly charge, including when no counter was initialized yet.
    const count = await h.database.prepare('SELECT activation_count FROM premium_activation_cycle_usage WHERE license_id=1').first('activation_count');
    expect(count === null || count === 3).toBe(true);
  }, 30000);

  it('gives the last slot to only one of two concurrent customers', async () => {
    const h = await fixture();
    const responses = await Promise.all([h.activate(2), h.activate(3)]);
    expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
    expect(h.generate).toHaveBeenCalledTimes(1);
    expect(await h.database.prepare('SELECT COUNT(*) AS n FROM premium_activations').first('n')).toBe(1);
    expect(await h.database.prepare('SELECT COUNT(*) AS n FROM premium_activations WHERE status=\'reserved\'').first('n')).toBe(0);
  }, 30000);
});
