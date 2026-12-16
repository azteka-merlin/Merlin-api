type SearchItem = { appId: string; name: string; coverUrl: null; coverSource: null };
type SearchResult = { ok: boolean; items: SearchItem[] };
type CacheRow = { result_json: string | null; expires_at: number };
type SearchEnv = { merlin_db: D1Database; HBCP_KEY?: string; HUBCAP_TOKEN?: string };
const EMPTY: SearchResult = { ok: false, items: [] };
const inflight = new Map<string, Promise<SearchResult>>();
const CACHE_MS = 15 * 60_000;
const EMPTY_CACHE_MS = 5 * 60_000;
const FAILURE_CACHE_MS = 30_000;
const LEASE_MS = 15_000;
const SEARCH_RESULTS_LIMIT = 4;

async function hash(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function hubcapRetryAfter(value: string | null, now = Date.now()): number {
  const seconds = value !== null && value.trim() !== '' ? Number(value) : NaN;
  const duration = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value || '') - now;
  return Math.max(60_000, Number.isFinite(duration) ? duration : 0);
}

/** One HTTP request only. No quota preflight, pagination, retry or provider cascade. */
export async function searchHubcapGames(env: SearchEnv, query: string): Promise<SearchResult> {
  const token = env.HBCP_KEY?.trim() || env.HUBCAP_TOKEN?.trim();
  const term = query.trim().replace(/\s+/g, ' ');
  if (!token || term.length < 3) return EMPTY;
  const account = await hash(token);
  const key = `query:${account}:${await hash('library:' + term.toLocaleLowerCase())}`;
  const pending = inflight.get(key);
  if (pending) return pending;
  const task = execute(env, token, term, account, key);
  inflight.set(key, task);
  try { return await task; } finally { if (inflight.get(key) === task) inflight.delete(key); }
}

async function execute(env: SearchEnv, token: string, term: string, account: string, key: string): Promise<SearchResult> {
  const db = env.merlin_db;
  const lease = crypto.randomUUID();
  const gateKey = `account:${account}`;
  let claimed = false;
  let ttl = FAILURE_CACHE_MS;
  let result = EMPTY;
  try {
    const now = Date.now();
    const cached = await db.prepare('SELECT result_json,expires_at FROM hubcap_search_cache WHERE cache_key=?')
      .bind(key).first<CacheRow>();
    if (cached && cached.expires_at > now && cached.result_json) return JSON.parse(cached.result_json) as SearchResult;
    const claim = await db.prepare(`INSERT INTO hubcap_search_cache(cache_key,lease_id,lease_until) VALUES(?,?,?)
      ON CONFLICT(cache_key) DO UPDATE SET lease_id=excluded.lease_id,lease_until=excluded.lease_until
      WHERE hubcap_search_cache.expires_at<=? AND hubcap_search_cache.lease_until<=?`)
      .bind(key, lease, now + LEASE_MS, now, now).run();
    if (!claim.meta.changes) return EMPTY;
    claimed = true;
    // Different queries run freely in parallel. Only an actual upstream 429
    // opens this shared account pause; manifest-download controls are untouched.
    const pause = await db.prepare('SELECT expires_at FROM hubcap_search_cache WHERE cache_key=?')
      .bind(gateKey).first<{ expires_at: number }>();
    if (pause && pause.expires_at > now) { ttl = pause.expires_at - now; return result; }
    await db.prepare(`DELETE FROM hubcap_search_cache WHERE cache_key IN
      (SELECT cache_key FROM hubcap_search_cache WHERE expires_at<? AND lease_until<? LIMIT 100)`)
      .bind(now - 3600_000, now).run();
    const url = new URL('https://hubcapmanifest.com/api/v1/library');
    url.searchParams.set(/^\d+$/.test(term) ? 'app_ids' : 'search', term);
    url.searchParams.set('app_types', 'game');
    url.searchParams.set('include_dlc', 'false');
    url.searchParams.set('sort_by', 'name');
    // Match the Launcher's four search suggestions and persist every valid match.
    url.searchParams.set('limit', String(SEARCH_RESULTS_LIMIT));
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}`,
      Accept: 'application/json', 'User-Agent': 'Merlin/2.0' }, signal: AbortSignal.timeout(5000) });
    if (!response.ok) {
      if (response.status === 429) {
        ttl = hubcapRetryAfter(response.headers.get('retry-after'));
        await db.prepare(`INSERT INTO hubcap_search_cache(cache_key,expires_at) VALUES(?,?)
          ON CONFLICT(cache_key) DO UPDATE SET expires_at=MAX(hubcap_search_cache.expires_at,excluded.expires_at)`)
          .bind(gateKey, Date.now() + ttl).run();
      }
      await response.body?.cancel();
      console.warn('[games-search] hubcap returned HTTP', response.status);
      return result;
    }
    const payload = await response.json() as { status?: string; games?: unknown[] };
    if (payload.status !== 'success' || !Array.isArray(payload.games)) {
      console.warn('[games-search] hubcap returned an invalid payload');
      return result;
    }
    const items = new Map<string, SearchItem>();
    for (const value of payload.games.slice(0, SEARCH_RESULTS_LIMIT)) {
      if (!value || typeof value !== 'object') continue;
      const row = value as { game_id?: unknown; game_name?: unknown; type?: unknown; app_type?: unknown; is_dlc?: unknown };
      const appId = String(row.game_id ?? '');
      const name = typeof row.game_name === 'string' ? row.game_name.trim() : '';
      const type = row.app_type ?? row.type;
      if (!/^\d+$/.test(appId) || !name || row.is_dlc === true || type !== 'game') continue;
      if (/^\d+$/.test(term) && appId !== term) continue;
      // Keep the existing image resolver: search never imports Hubcap image URLs.
      items.set(appId, { appId, name, coverUrl: null, coverSource: null });
    }
    result = { ok: true, items: [...items.values()] };
    ttl = result.items.length ? CACHE_MS : EMPTY_CACHE_MS;
    return result;
  } catch {
    // Fail closed: an unavailable cache/lease must never cause unguarded requests.
    console.warn('[games-search] hubcap search unavailable');
    return EMPTY;
  } finally {
    if (claimed) {
      try {
        await db.prepare(`UPDATE hubcap_search_cache SET result_json=?,expires_at=?,lease_id=NULL,lease_until=0
          WHERE cache_key=? AND lease_id=?`).bind(JSON.stringify(result), Date.now() + ttl, key, lease).run();
      } catch { console.warn('[games-search] hubcap search cache write failed'); }
    }
  }
}
