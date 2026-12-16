import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync } from 'node:fs';
import { GamesSearchRoute, searchGamesForCatalog } from '../src/endpoints/games-search';
import { searchHubcapGames, hubcapRetryAfter } from '../src/lib/hubcap-search';
import { GameSearchRequest, type AppContext } from '../src/types';

vi.mock('../src/lib/launcher-auth', () => ({ requireLauncherSearchLicense: vi.fn(async () => ({ id: 1 })) }));
let runtime: Miniflare;
let db: D1Database;
let env: { merlin_db: D1Database; HBCP_KEY: string };
const success = (games: unknown[]) => Response.json({ status: 'success', games });
const game = (id = '987654321', name = 'Synthetic game') => ({ game_id: id, game_name: name, app_type: 'game', header_image: 'https://unused.test/image.jpg' });
function context() {
  const pending: Promise<unknown>[] = [];
  return { env, executionCtx: { waitUntil(p: Promise<unknown>) { pending.push(p); } },
    json: (body: unknown, status: number) => ({ body, status }), pending } as unknown as AppContext & { pending: Promise<unknown>[] };
}
async function search(query: string, limit = 4) {
  const route = new GamesSearchRoute();
  vi.spyOn(route, 'getValidatedData').mockResolvedValue({ body: GameSearchRequest.parse({ searchTerm: query, limit }) } as never);
  const c = context(); const result = await route.handle(c); await Promise.all(c.pending); return result as any;
}
beforeAll(async () => {
  runtime = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default {fetch(){return new Response("fixture");}}',
    compatibilityDate: '2026-06-20', d1Databases: ['DB'] }));
  db = await runtime.getD1Database('DB') as unknown as D1Database;
  for (const file of ['0012_games_catalog.sql', '0105_hubcap_search_cache.sql']) {
    await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8').replace(/^--.*$/gm, '').replace(/\r?\n/g, ' '));
  }
});
beforeEach(async () => {
  env = { merlin_db: db, HBCP_KEY: `synthetic-${crypto.randomUUID()}` };
  await db.prepare('DELETE FROM games_catalog').run();
  await db.prepare('DELETE FROM hubcap_search_cache').run();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
afterAll(async () => { await runtime?.dispose(); });

describe('D1-first Hubcap search, native local D1', () => {
  it('never calls Hubcap for an existing catalog match, including public discovery', async () => {
    await db.prepare("INSERT INTO games_catalog(app_id,name,type,cover_url,cover_source,catalog_synced_at) VALUES('123456','Existing Fixture','game','https://example.test/a.jpg','steam_header_image','fixture')").run();
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    expect(await search('Existing')).toMatchObject({ body: { source: 'catalog', items: [{ appId: '123456' }] } });
    expect(await searchGamesForCatalog(context(), 'Existing', 4)).toMatchObject([{ appId: '123456' }]);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('filters catalog entries by their stored app type', async () => {
    for (const [id,name,type] of [
      ['120001','Synthetic Saga Part I','game'],['120002','Synthetic Saga Part II','game'],
      ['120003','Synthetic Saga Part I - Pre-purchase Entitlements','dlc'],
      ['120004','Synthetic Saga Part II - Pre-order Bonus Pack','dlc'],
      ['120005','Synthetic Saga Expansion','dlc'],['120006','Synthetic Saga Soundtrack','music']]) {
      await db.prepare("INSERT INTO games_catalog(app_id,name,type,cover_url,cover_source,catalog_synced_at) VALUES(?,?,?,'https://example.test/a.jpg','steam_header_image','fixture')").bind(id,name,type).run();
    }
    const fetch = vi.fn(); vi.stubGlobal('fetch',fetch);
    const result = await search('Synthetic Saga');
    expect(result.body.items.map((i:any)=>i.appId).sort()).toEqual(['120001','120002']);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('does not save new extras returned with an explicit DLC type', async () => {
    const fetch=vi.fn(async()=>success([game('130001','Fixture Full Game'),
      {...game('130002','Fixture Full Game - Pre-purchase Entitlements'),app_type:'dlc'},
      {...game('130003','Fixture Full Game - Pre-order Bonuses'),app_type:'dlc'}]));vi.stubGlobal('fetch',fetch);
    expect(await search('Fixture Full Game')).toMatchObject({body:{items:[{appId:'130001'}]}});
    expect((await db.prepare('SELECT app_id FROM games_catalog').all<{app_id:string}>()).results.map(r=>r.app_id)).toEqual(['130001']);
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('makes one search request, persists before returning, then uses the FTS catalog', async () => {
    const fetch = vi.fn(async () => success([game(), game('987654322', 'Synthetic second')])); vi.stubGlobal('fetch', fetch);
    expect(await search('Synthetic')).toMatchObject({ body: { source: 'hubcap', items: [{ appId: '987654321' }, { appId: '987654322' }] } });
    expect(await db.prepare("SELECT name,catalog_source,cover_url FROM games_catalog WHERE app_id='987654321'").first())
      .toEqual({ name: 'Synthetic game', catalog_source: 'hubcap', cover_url: null });
    expect(await search('Synthetic')).toMatchObject({ body: { source: 'catalog', items: expect.any(Array) } });
    expect(fetch).toHaveBeenCalledOnce();
    const url = new URL(String(fetch.mock.calls[0]![0]));
    expect(url.pathname).toBe('/api/v1/library');
    expect(url.searchParams.get('app_types')).toBe('game'); expect(url.searchParams.get('include_dlc')).toBe('false');
    expect(url.searchParams.get('search')).toBe('Synthetic'); expect(url.searchParams.get('limit')).toBe('4');
  });
  it('caches empty searches across spelling case and UI result limits', async () => {
    const fetch = vi.fn(async () => success([])); vi.stubGlobal('fetch', fetch);
    await search('No match fixture'); await search(' no MATCH fixture ', 20);
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('coalesces simultaneous requests without additional HTTP calls', async () => {
    const fetch = vi.fn(async () => { await new Promise(r => setTimeout(r, 40)); return success([]); }); vi.stubGlobal('fetch', fetch);
    await Promise.all(Array.from({ length: 8 }, () => searchHubcapGames(env, 'concurrent fixture')));
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('uses the D1 lease across separate module instances (isolates)', async () => {
    const fetch = vi.fn(async () => { await new Promise(r => setTimeout(r, 50)); return success([]); }); vi.stubGlobal('fetch', fetch);
    vi.resetModules(); const other = await import('../src/lib/hubcap-search');
    await Promise.all([searchHubcapGames(env, 'separate isolates fixture'), other.searchHubcapGames(env, 'separate isolates fixture')]);
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('allows different searches to run concurrently without a global account cap', async () => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const fetch = vi.fn(async () => { await held; return success([]); }); vi.stubGlobal('fetch', fetch);
    const requests = Promise.all(['first fixture', 'second fixture', 'third fixture'].map(query => searchHubcapGames(env, query)));
    try {
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    } finally { release(); await requests; }
    expect((await db.prepare("SELECT count(*) AS n FROM hubcap_search_cache WHERE cache_key LIKE 'account:%'").first<{ n: number }>())!.n).toBe(0);
  });
  it('stores all four suggestions without requiring any activation or selection', async () => {
    const fetch = vi.fn(async () => success([game('110001','Four One'), game('110002','Four Two'),
      game('110003','Four Three'), game('110004','Four Four')])); vi.stubGlobal('fetch', fetch);
    expect(await search('Four')).toMatchObject({ body: { source: 'hubcap', items: expect.arrayContaining([
      expect.objectContaining({ appId: '110001' }),expect.objectContaining({ appId: '110002' }),
      expect.objectContaining({ appId: '110003' }),expect.objectContaining({ appId: '110004' })]) } });
    const stored = (await db.prepare('SELECT app_id FROM games_catalog ORDER BY app_id').all<{ app_id: string }>()).results;
    expect(stored.map(row => row.app_id)).toEqual(['110001','110002','110003','110004']);
    expect(await search('Four')).toMatchObject({ body: { source: 'catalog', items: expect.any(Array) } });
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('honors Retry-After for the account, with no retry or fallback cascade', async () => {
    const now = Date.now(); const fetch = vi.fn(async () => new Response('', { status: 429, headers: { 'retry-after': '120' } })); vi.stubGlobal('fetch', fetch);
    await search('limited fixture'); await search('limited fixture'); await search('different fixture');
    expect(fetch).toHaveBeenCalledOnce();
    const row = await db.prepare("SELECT expires_at FROM hubcap_search_cache WHERE cache_key LIKE 'account:%'").first<{ expires_at: number }>();
    expect(row!.expires_at).toBeGreaterThanOrEqual(now + 120_000);
  });
  it.each(['timeout', 'invalid', 'server'])('caches a %s failure without retrying', async mode => {
    const fetch = vi.fn(async () => { if (mode === 'timeout') throw new Error('timeout'); return mode === 'invalid' ? Response.json({ wrong: [] }) : new Response('', { status: 503 }); });
    vi.stubGlobal('fetch', fetch); await search('failed fixture'); await search('failed fixture');
    expect(fetch).toHaveBeenCalledOnce();
    expect((await db.prepare('SELECT count(*) AS n FROM games_catalog').first<{ n: number }>())!.n).toBe(0);
  });
  it('does not call upstream if D1 safeguards fail, key is missing, or query is too short', async () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    await searchHubcapGames({ ...env, merlin_db: { prepare() { throw new Error('offline'); } } as unknown as D1Database }, 'D1 outage fixture');
    await searchHubcapGames({ ...env, HBCP_KEY: '' }, 'missing token'); await searchHubcapGames(env, 'ab');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('can reclaim an expired lease after an interrupted request', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => success([])));
    await searchHubcapGames(env, 'interrupted fixture');
    await db.prepare("UPDATE hubcap_search_cache SET expires_at=0,lease_id='interrupted',lease_until=0 WHERE cache_key LIKE 'query:%'").run();
    await db.prepare("UPDATE hubcap_search_cache SET expires_at=0 WHERE cache_key LIKE 'account:%'").run();
    await searchHubcapGames(env, 'interrupted fixture'); expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('uses exact AppID mode and ignores mismatched IDs and Hubcap image URLs', async () => {
    const fetch = vi.fn(async () => success([game('123456'), game('654321')])); vi.stubGlobal('fetch', fetch);
    const result = await searchHubcapGames(env, '123456');
    expect(result.items).toEqual([{ appId: '123456', name: 'Synthetic game', coverUrl: null, coverSource: null }]);
    expect(new URL(String(fetch.mock.calls[0]![0])).searchParams.get('app_ids')).toBe('123456');
  });
  it('filters explicit DLC/tools, prioritizes exact names and stores the full single page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => success([game('100001','Fixture Sequel'),game('100002','Fixture'),
      {...game('100003','Fixture Dedicated Server'),app_type:'tool'},{...game('100004'),app_type:'music'}, {...game('100005'),is_dlc:true}])));
    expect(await search('Fixture',1)).toMatchObject({ body: { items: [{ appId: '100002' }] } });
    expect((await db.prepare('SELECT count(*) AS n FROM games_catalog').first<{ n: number }>())!.n).toBe(2);
  });
  it('parses numeric and date Retry-After values conservatively', () => {
    expect(hubcapRetryAfter(null, 0)).toBe(60_000); expect(hubcapRetryAfter('120', 0)).toBe(120_000);
    expect(hubcapRetryAfter('Thu, 01 Jan 1970 00:02:00 GMT', 0)).toBe(120_000);
  });
});
