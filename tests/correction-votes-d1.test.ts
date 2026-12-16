import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { listCorrectionVoteTotals, listViewerVotes } from '../src/lib/correction-votes';

let runtime: Miniflare;
let native: D1Database;
const boundCounts: number[] = [];
const env = { merlin_db: { prepare(sql: string) { return { bind(...args: unknown[]) {
  boundCounts.push(args.length);
  // Enforce the documented production D1 cap even if local SQLite allows more.
  if (args.length > 100) throw new Error('D1 bound parameter limit exceeded');
  return native.prepare(sql).bind(...args);
} }; } } as D1Database };
beforeAll(async () => {
  runtime = new Miniflare(convertV4MiniflareOptions({ modules: true,
    script: 'export default {fetch(){return new Response("fixture");}}',
    compatibilityDate: '2026-06-20', d1Databases: ['DB'] }));
  native = await runtime.getD1Database('DB') as unknown as D1Database;
  await native.prepare('CREATE TABLE correction_votes(app_id TEXT,license_id INTEGER,vote TEXT)').run();
  await native.batch([
    native.prepare("INSERT INTO correction_votes VALUES('10000',1,'up')"),
    native.prepare("INSERT INTO correction_votes VALUES('10000',2,'down')"),
    native.prepare("INSERT INTO correction_votes VALUES('10098',1,'down')"),
    native.prepare("INSERT INTO correction_votes VALUES('10149',1,'up')"),
    native.prepare("INSERT INTO correction_votes VALUES('99999',1,'up')"),
  ]);
});
afterAll(async () => { await runtime?.dispose(); });
describe('correction votes within production D1 binding limits', () => {
  it.each([99,100,101,130,150,151,300])('loads viewer and total votes for %i catalog entries', async count => {
    boundCounts.length = 0;
    const ids = Array.from({ length: count }, (_, i) => String(10000 + i));
    const viewer = await listViewerVotes(env, 1, ids);
    const totals = await listCorrectionVoteTotals(env, ids);
    expect(viewer.get('10000')).toBe('up');
    expect(viewer.get('10098')).toBe('down');
    expect(viewer.has('10149')).toBe(count >= 150);
    expect(viewer.has('99999')).toBe(false);
    expect(totals.get('10000')).toEqual({ upvotes: 1, downvotes: 1, score: 0 });
    expect(totals.has('99999')).toBe(false);
    expect(boundCounts).toHaveLength(2);
    expect(Math.max(...boundCounts)).toBeLessThanOrEqual(100);
  });
  it('keeps viewer votes isolated from other licenses', async () => {
    expect(await listViewerVotes(env,2,['10000','10098'])).toEqual(new Map([['10000','down']]));
  });
});
