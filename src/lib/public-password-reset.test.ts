import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { publicPasswordResetRoutes } from "../endpoints/public-password-reset";
import { hashRecoveryPin, compareRecoveryPin } from "./recovery-pin";
import type { AppBindings, AppContext } from "../types";
import type { LicenseRecord } from "./licenses";

let runtime: Miniflare;
let db: D1Database;
let env: AppBindings;
let oldHash: string;
let emails: Array<{ text: string; html: string }>;
let deliveryFails = false;
const email = "person@example.com";
const app = publicPasswordResetRoutes;

async function call(path: string, body: unknown, bindings = env, origin?: string) {
  const pending: Promise<unknown>[] = [];
  const context = { waitUntil: (task: Promise<unknown>) => pending.push(task) } as unknown as ExecutionContext;
  const response = await app.request(`https://merlin.example.test/${path}`, { method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "192.0.2.1", ...(origin ? { origin } : {}) },
    body: JSON.stringify(body),
  }, bindings, context);
  await Promise.all(pending);
  return response;
}
function token(index = emails.length - 1) {
  const url = new URL(emails[index]!.text.match(/https:\/\/\S+/)![0]);
  return new URLSearchParams(url.hash.slice(1)).get("reset-password")!;
}
const confirm = (value: string, password = "new123") => call("confirm", { token: value, password, confirmPassword: password });
const row = () => db.prepare("SELECT * FROM public_password_resets ORDER BY created_at DESC LIMIT 1").first<Record<string, unknown>>();

beforeAll(async () => {
  runtime = new Miniflare(convertV4MiniflareOptions({ modules: true,
    script: 'export default { fetch() { return new Response("local fixture"); } };',
    compatibilityDate: "2026-06-20", d1Databases: ["DB"],
  }));
  db = await runtime.getD1Database("DB");
  const schema = [`CREATE TABLE licenses(id INTEGER PRIMARY KEY,license_key TEXT,contact TEXT,contact_type TEXT,status TEXT,recovery_pin_hash TEXT,updated_at TEXT);`];
  for (const file of ["0040_public_access_sessions.sql", "0041_launcher_access_handoffs.sql", "0104_public_password_resets.sql"])
    schema.push(readFileSync(new NodeURL(`../../migrations/${file}`, import.meta.url), "utf8"));
  await db.batch(schema.join("\n").split(";").map(sql => sql.trim()).filter(Boolean).map(sql => db.prepare(sql)));
});
afterAll(async () => { vi.unstubAllGlobals(); await runtime?.dispose(); });
beforeEach(async () => {
  vi.unstubAllGlobals();
  await db.batch(["DELETE FROM public_password_resets", "DELETE FROM public_access_sessions", "DELETE FROM launcher_access_handoffs", "DELETE FROM licenses"].map(sql => db.prepare(sql)));
  emails = []; deliveryFails = false;
  env = { merlin_db: db, SESSION_HASH_SECRET: "fixture-reset-secret", PUBLIC_APP_ORIGIN: "https://merlin.example.test",
    RESEND_API_KEY: "fixture-email-key", EMAIL_FROM: "Merlin <mail@example.test>",
    LOGIN_RATE_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
  } as unknown as AppBindings;
  oldHash = await hashRecoveryPin({ env } as AppContext, { licenseKey: "MERLIN-TEST-TEST-TEST", recoveryPin: "old123" });
  await db.prepare("INSERT INTO licenses VALUES (1,'MERLIN-TEST-TEST-TEST',?,'email','active',?,'2026-01-01T00:00:00.000Z')").bind(email, oldHash).run();
  const actualFetch = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).startsWith("https://api.resend.com/")) {
      emails.push(JSON.parse(String(init?.body)));
      return Response.json(deliveryFails ? { message: "delivery failed" } : { id: `fixture-${emails.length}` }, { status: deliveryFails ? 503 : 200 });
    }
    return actualFetch(input, init);
  }));
});

describe("public password reset routes with native local D1", () => {
  it.each([null, ""])('creates the first password through the same one-time email link (previous=%s)', async previous => {
    await db.prepare('UPDATE licenses SET recovery_pin_hash=? WHERE id=1').bind(previous).run();
    const response = await call('request', { email });
    expect(await response.json()).toEqual({ success: true });
    expect(emails).toHaveLength(1);
    expect((await row())?.prior_password_hash).toBe('');
    const value = token();
    expect((await confirm(value)).status).toBe(200);
    const license = await db.prepare('SELECT * FROM licenses WHERE id=1').first() as LicenseRecord;
    expect(await compareRecoveryPin({ env } as AppContext, license, 'new123')).toBe(true);
    expect((await confirm(value, 'other123')).status).toBe(400);
  });

  it.each([
    "recovery_pin_hash='registered-elsewhere'",
    "contact='changed@example.test'",
    "contact_type='phone'",
    "status='revoked'",
  ])('invalidates a first-password link when account ownership or password changes (%s)', async change => {
    await db.prepare('UPDATE licenses SET recovery_pin_hash=NULL WHERE id=1').run();
    await call('request', { email });
    const value = token();
    await db.prepare(`UPDATE licenses SET ${change} WHERE id=1`).run();
    expect((await confirm(value)).status).toBe(400);
    expect((await row())?.consumed_at).toBeNull();
  });

  it('rechecks the absent password atomically if another password is created during confirmation', async () => {
    await db.prepare('UPDATE licenses SET recovery_pin_hash=NULL WHERE id=1').run();
    await call('request', { email });
    const raced = { ...env, merlin_db: {
      prepare: db.prepare.bind(db),
      batch: async (statements: D1PreparedStatement[]) => {
        await db.prepare('UPDATE licenses SET recovery_pin_hash=? WHERE id=1').bind(oldHash).run();
        return db.batch(statements);
      },
    } } as unknown as AppBindings;
    expect((await call('confirm', { token: token(), password: 'new123', confirmPassword: 'new123' }, raced)).status).toBe(400);
    expect(await db.prepare('SELECT recovery_pin_hash FROM licenses WHERE id=1').first('recovery_pin_hash')).toBe(oldHash);
    expect((await row())?.consumed_at).toBeNull();
  });

  it("sends a 30-minute link using the configured public origin and stores only its digest", async () => {
    const response = await call("request", { email: " PERSON@example.com ", locale: "ptbr" });
    expect(response.status).toBe(200); expect(await response.json()).toEqual({ success: true });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(emails).toHaveLength(1);
    const stored = (await row())!;
    expect(token()).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.token_hash).not.toBe(token());
    expect(JSON.stringify(stored)).not.toContain(token());
    expect(Date.parse(String(stored.expires_at)) - Date.parse(String(stored.created_at))).toBe(30 * 60_000);
    expect(emails[0]!.text).toContain("https://merlin.example.test/meu-acesso#reset-password=");
    expect(emails[0]!.text).not.toContain("MERLIN-TEST");
  });

  it("sends email in the Worker background rather than waiting for the provider", async () => {
    const pending: Promise<unknown>[] = [];
    let acknowledge: (response: Response) => void = () => {};
    const originalFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith("https://api.resend.com/")) return new Promise<Response>(resolve => { acknowledge = resolve; });
      return originalFetch(input, init);
    });
    const response = await app.request("https://merlin.example.test/request", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }),
    }, env, { waitUntil: (task: Promise<unknown>) => pending.push(task) } as unknown as ExecutionContext);
    expect(response.status).toBe(200); expect(pending).toHaveLength(1);
    acknowledge(Response.json({ id: "background-fixture" }));
    await Promise.all(pending);
  });

  it("shows a generic unsuccessful result for unknown and revoked accounts without sending an email", async () => {
    const unknown = await call("request", { email: "missing@example.com" });
    await db.prepare("UPDATE licenses SET status='revoked'").run();
    const revoked = await call("request", { email });
    expect(unknown.status).toBe(200); expect(revoked.status).toBe(200);
    expect(await unknown.json()).toEqual({ success: false });
    expect(await revoked.json()).toEqual({ success: false }); expect(emails).toHaveLength(0);
  });

  it("bounds repeat sends while keeping the response neutral", async () => {
    for (let i = 0; i < 4; i++) {
      expect((await call("request", { email })).status).toBe(200);
      await db.prepare("UPDATE public_password_resets SET created_at=?").bind(new Date(Date.now() - 120_000).toISOString()).run();
    }
    expect(emails).toHaveLength(3);
  });

  it("requires confirmation and the existing password format before making changes", async () => {
    await call("request", { email });
    expect((await call("confirm", { token: token(), password: "new123", confirmPassword: "other123" })).status).toBe(400);
    expect((await confirm(token(), "bad password")).status).toBe(400);
    expect((await row())?.consumed_at).toBeNull();
    expect((await db.prepare("SELECT recovery_pin_hash FROM licenses WHERE id=1").first())?.recovery_pin_hash).toBe(oldHash);
  });

  it("saves the new password, revokes old browser sessions, and keeps other licenses untouched", async () => {
    await db.prepare("INSERT INTO licenses VALUES (2,'OTHER','other@example.com','email','active','other-hash','old')").run();
    for (const id of [1, 2]) {
      await db.prepare("INSERT INTO public_access_sessions(id,license_id,token_hash,user_agent_hash,remember_device,created_at,expires_at,last_seen_at) VALUES(?,?,?,'ua',1,'old','2099','old')").bind(`session-${id}`, id, `session-token-${id}`).run();
      await db.prepare("INSERT INTO launcher_access_handoffs VALUES(?,?,?,'old','2099',NULL)").bind(`handoff-${id}`, id, `handoff-token-${id}`).run();
    }
    await call("request", { email }); const value = token();
    const response = await confirm(value);
    expect(response.status).toBe(200); expect(await response.json()).toEqual({ success: true });
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    const license = (await db.prepare("SELECT * FROM licenses WHERE id=1").first()) as LicenseRecord;
    expect(await compareRecoveryPin({ env } as AppContext, license, "new123")).toBe(true);
    expect(await compareRecoveryPin({ env } as AppContext, license, "old123")).toBe(false);
    expect((await db.prepare("SELECT revoke_reason FROM public_access_sessions WHERE license_id=1").first())?.revoke_reason).toBe("password_reset");
    expect((await db.prepare("SELECT revoked_at FROM public_access_sessions WHERE license_id=2").first())?.revoked_at).toBeNull();
    expect((await db.prepare("SELECT consumed_at FROM launcher_access_handoffs WHERE license_id=1").first())?.consumed_at).not.toBeNull();
    expect((await db.prepare("SELECT consumed_at FROM launcher_access_handoffs WHERE license_id=2").first())?.consumed_at).toBeNull();
    expect((await confirm(value)).status).toBe(400);
  });

  it("rejects expired links and links whose account email changed", async () => {
    await call("request", { email }); const value = token();
    await db.prepare("UPDATE public_password_resets SET expires_at='2000-01-01T00:00:00.000Z'").run();
    expect((await confirm(value)).status).toBe(400);
    await db.prepare("UPDATE public_password_resets SET expires_at='2099-01-01T00:00:00.000Z'").run();
    await db.prepare("UPDATE licenses SET contact='changed@example.com'").run();
    expect((await confirm(value)).status).toBe(400);
  });

  it("confirms a link only once when submissions arrive together", async () => {
    await call("request", { email }); const value = token();
    const results = await Promise.all([confirm(value, "first123"), confirm(value, "last123")]);
    expect(results.map(x => x.status).sort()).toEqual([200, 400]);
  });

  it("invalidates other links even when the chosen password is the same as before", async () => {
    await call("request", { email }); const first = token();
    await db.prepare("UPDATE public_password_resets SET created_at=?").bind(new Date(Date.now() - 120_000).toISOString()).run();
    await call("request", { email }); const second = token();
    expect((await confirm(first, "old123")).status).toBe(200);
    expect((await confirm(second, "new123")).status).toBe(400);
    expect((await confirm(first, "new123")).status).toBe(400);
  });

  it("rolls back the claim and password together if the D1 batch cannot finish", async () => {
    await call("request", { email }); const value = token();
    const broken = { ...env, merlin_db: {
      prepare: db.prepare.bind(db),
      batch: (statements: D1PreparedStatement[]) => db.batch([...statements, db.prepare("INSERT INTO deliberately_missing_fixture VALUES(1)")]),
    } } as unknown as AppBindings;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try { expect((await call("confirm", { token: value, password: "new123", confirmPassword: "new123" }, broken)).status).toBe(500); }
    finally { quiet.mockRestore(); }
    expect((await row())?.consumed_at).toBeNull();
    expect((await db.prepare("SELECT recovery_pin_hash FROM licenses WHERE id=1").first())?.recovery_pin_hash).toBe(oldHash);
    expect((await confirm(value)).status).toBe(200);
  });

  it("handles a delivery failure without disclosing the account or returning a usable link", async () => {
    deliveryFails = true;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await call("request", { email });
      expect(await response.json()).toEqual({ success: true });
      expect(JSON.stringify(quiet.mock.calls)).not.toContain(email);
      expect(JSON.stringify(quiet.mock.calls)).not.toContain(token());
      expect((await confirm(token())).status).toBe(400);
    } finally { quiet.mockRestore(); }
  });

  it("validates input and accepts requests only from the configured public origin", async () => {
    expect((await call("request", { email: "invalid" })).status).toBe(400);
    expect((await call("request", { email }, env, "https://other.example.test")).status).toBe(403);
    expect((await call("request", { email }, env, "https://merlin.example.test")).status).toBe(200);
  });
});
