import {describe,it,expect,vi} from 'vitest';
import type {AppBindings} from '../src/types';
const mocks=vi.hoisted(()=>({recover:vi.fn(async()=>({outcome:'sent',reason:'Accepted'})),close:vi.fn(async()=>{}),alert:vi.fn(async()=>{})}));
vi.mock('../src/lib/billing-notifications',()=>({recoverBillingNotification:mocks.recover,closeInterruptedBillingAttempts:mocks.close}));
vi.mock('../src/lib/billing-delivery-alerts',()=>({recordBillingDeliveryAlert:mocks.alert}));
import {runBillingRecoveryJob} from '../src/lib/billing-recovery-job';
function fixture(count=7){let state={id:'11111111-1111-4111-8111-111111111111',since:'2026-11-18T03:00:00Z',status:'pending',cursor:0,results:[],items:Array.from({length:count},(_,i)=>({licenseId:i+1,expiresAt:'2026-11-23T12:00:00Z',scheduledAt:'2026-11-21T12:00:00Z',kind:'reminder',dedupeKey:`fixture-${i}`}))};let etag='0';
 const bucket={async get(){const snapshot=JSON.stringify(state),version=etag;return {size:snapshot.length,etag:version,json:async()=>JSON.parse(snapshot)};},async put(_key:string,value:string,options:{onlyIf:{etagMatches:string}}){if(options.onlyIf.etagMatches!==etag)return null;state=JSON.parse(value);etag=String(Number(etag)+1);return {etag};}};
 return {env:{ENVIRONMENT:'production',MERLIN_FILES:bucket} as unknown as AppBindings,state:()=>state};}
describe('billing recovery checkpoints',()=>{
 it('limits batches, resumes and never resends a completed plan',async()=>{
  vi.clearAllMocks();const h=fixture();await runBillingRecoveryJob(h.env);expect(h.state().cursor).toBe(5);expect(h.state().status).toBe('pending');expect(mocks.close).not.toHaveBeenCalled();
  await runBillingRecoveryJob(h.env);expect(h.state().cursor).toBe(7);expect(h.state().status).toBe('completed');expect(mocks.close).toHaveBeenCalledOnce();await runBillingRecoveryJob(h.env);expect(mocks.recover).toHaveBeenCalledTimes(7);
 });
 it('does not dispatch the same plan from concurrent owners',async()=>{
  vi.clearAllMocks();const h=fixture(2);await Promise.all([runBillingRecoveryJob(h.env),runBillingRecoveryJob(h.env)]);expect(mocks.recover).toHaveBeenCalledTimes(2);
 });
 it('keeps an alert for a failed item and checkpoints later items',async()=>{
  vi.clearAllMocks();mocks.recover.mockRejectedValueOnce(new Error('test failure'));const h=fixture(2);await runBillingRecoveryJob(h.env);expect(h.state().status).toBe('completed');expect(h.state().results).toHaveLength(2);expect(mocks.alert).toHaveBeenLastCalledWith(h.env,expect.any(String),[expect.objectContaining({licenseId:1,status:'failed'})],expect.any(Date));
 });
 it('does not process production plans from staging',async()=>{
  vi.clearAllMocks();await runBillingRecoveryJob({ENVIRONMENT:'staging'} as AppBindings);expect(mocks.recover).not.toHaveBeenCalled();
 });
});
