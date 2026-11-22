import {describe,it,vi,expect} from 'vitest';
import type {AppBindings} from '../src/types';
const {cleanVersions,cleanUploads}=vi.hoisted(()=>({cleanVersions:vi.fn(async()=>({deleted:1,skipped:2,failed:0})),cleanUploads:vi.fn(async()=>({cleaned:1}))}));
vi.mock('../src/lib/custom-games',()=>({cleanupCustomGamePackages:cleanVersions}));
vi.mock('../src/lib/custom-game-upload-sessions',()=>({cleanupExpiredGameUploads:cleanUploads}));
import {runCustomGameMaintenance} from '../src/lib/custom-game-maintenance';
function fixture(){let value:string|null=null,etag='0';const bucket={
 async get(){return value===null?null:{size:value.length,etag,json:async()=>JSON.parse(value!)};},
 async put(_key:string,data:string,options:{onlyIf:{etagMatches?:string;etagDoesNotMatch?:string}}){
  if(options.onlyIf.etagMatches!==undefined&&options.onlyIf.etagMatches!==etag)return null;
  if(options.onlyIf.etagDoesNotMatch==='*'&&value!==null)return null;
  value=data;etag=String(Number(etag)+1);return {etag};
 }};return {env:{ENVIRONMENT:'production',CUSTOM_GAMES:bucket,merlin_db:{}} as unknown as AppBindings,state:()=>JSON.parse(value!)};}
describe('manual and scheduled game cleanup lease',()=>{
 it('does not touch storage in staging',async()=>{
  vi.clearAllMocks();expect(await runCustomGameMaintenance({ENVIRONMENT:'staging'} as AppBindings,'admin')).toEqual({status:'disabled'});expect(cleanVersions).not.toHaveBeenCalled();
 });
 it('uses the same bounded routine for manual execution and records its counts',async()=>{
  vi.clearAllMocks();const h=fixture();const result=await runCustomGameMaintenance(h.env,'admin');
  expect(result).toMatchObject({status:'completed',versions:{deleted:1,skipped:2,failed:0},uploads:{cleaned:1}});
  expect(h.state().status).toBe('completed');expect(cleanVersions).toHaveBeenCalledOnce();
 });
 it('allows only one concurrent owner across manual and cron triggers',async()=>{
  vi.clearAllMocks();const h=fixture();const outcomes=await Promise.all([runCustomGameMaintenance(h.env,'admin'),runCustomGameMaintenance(h.env,'cron')]);
  expect(outcomes.map(x=>x.status).sort()).toEqual(['busy','completed']);expect(cleanVersions).toHaveBeenCalledOnce();
 });
});
