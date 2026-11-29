import {beforeEach,describe,it,expect,vi} from 'vitest';
import {Hono} from 'hono';
import {HTTPException} from 'hono/http-exception';
import {downloadAdminPremiumArchive} from '../src/lib/admin-premium-download';
import {requireAdminSession} from '../src/lib/admin-security';
import {getPremiumGame} from '../src/lib/premium-games';
vi.mock('../src/lib/admin-security',()=>({requireAdminSession:vi.fn()}));
vi.mock('../src/lib/premium-games',()=>({getPremiumGame:vi.fn()}));
beforeEach(()=>vi.resetAllMocks());
describe('admin premium archive download',()=>{
 it('streams the configured R2 archive under admin authentication',async()=>{
  vi.mocked(getPremiumGame).mockResolvedValue({appId:'123',archiveKey:'123/custom.zip'} as never);
  const get=vi.fn(async()=>({size:3,body:new Response('zip').body}));
  const app=new Hono();app.get('/games/:appId/download',downloadAdminPremiumArchive as never);
  const response=await app.request('http://localhost/games/123/download',{}, {MERLIN_ACTIVATIONS:{get}});
  expect(requireAdminSession).toHaveBeenCalledOnce();expect(get).toHaveBeenCalledWith('123/custom.zip');
  expect(response.status).toBe(200);expect(response.headers.get('content-disposition')).toBe('attachment; filename="123.zip"');
  expect(response.headers.get('cache-control')).toContain('no-store');expect(await response.text()).toBe('zip');
 });
 it('denies unauthenticated requests before querying the game or storage',async()=>{
  vi.mocked(requireAdminSession).mockRejectedValue(new HTTPException(401));
  const get=vi.fn();const app=new Hono();app.get('/games/:appId/download',downloadAdminPremiumArchive as never);
  expect((await app.request('http://localhost/games/123/download',{}, {MERLIN_ACTIVATIONS:{get}})).status).toBe(401);
  expect(getPremiumGame).not.toHaveBeenCalled();expect(get).not.toHaveBeenCalled();
 });
 it('returns 404 for a missing stored archive',async()=>{
  vi.mocked(getPremiumGame).mockResolvedValue({appId:'123',archiveKey:'123/custom.zip'} as never);
  const app=new Hono();app.get('/games/:appId/download',downloadAdminPremiumArchive as never);
  expect((await app.request('http://localhost/games/123/download',{}, {MERLIN_ACTIVATIONS:{get:async()=>null}})).status).toBe(404);
 });
});
