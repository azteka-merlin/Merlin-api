import {describe,it,expect,vi} from 'vitest';
import type {AppBindings} from '../src/types';
const mocks=vi.hoisted(()=>({cleanup:vi.fn(async()=>({status:'completed'})),billing:vi.fn(async()=>{}),monitor:vi.fn(async()=>{}),imports:vi.fn(async()=>{})}));
vi.mock('../src/lib/custom-game-maintenance',()=>({runCustomGameMaintenance:mocks.cleanup,CUSTOM_GAME_CLEANUP_CRON:'0 3 * * *',BILLING_EMAIL_CRON:'0 12,22 * * *'}));
vi.mock('../src/lib/billing-notifications',async original=>({...await original<typeof import('../src/lib/billing-notifications')>(),runBillingNotificationCron:mocks.billing}));
vi.mock('../src/lib/billing-delivery-alerts',()=>({checkBillingNotificationAlerts:mocks.monitor,recordBillingDeliveryAlert:vi.fn(async()=>{})}));
vi.mock('../src/lib/fix-import',async original=>({...await original<typeof import('../src/lib/fix-import')>(),processFixImportQueue:mocks.imports}));
import worker from '../src/index';
describe('isolated scheduled routines',()=>{
 it('runs midnight BRT cleanup without launching email or import work',async()=>{
  vi.clearAllMocks();await worker.scheduled({cron:'0 3 * * *',scheduledTime:Date.parse('2026-11-23T03:00:00Z')} as ScheduledController,{ENVIRONMENT:'production'} as AppBindings,{} as ExecutionContext);
  expect(mocks.cleanup).toHaveBeenCalledOnce();expect(mocks.billing).not.toHaveBeenCalled();expect(mocks.imports).not.toHaveBeenCalled();
 });
 it('runs the billing schedule and its monitor without launching cleanup or imports',async()=>{
  vi.clearAllMocks();await worker.scheduled({cron:'0 12,22 * * *',scheduledTime:Date.parse('2026-11-22T12:00:00Z')} as ScheduledController,{ENVIRONMENT:'production'} as AppBindings,{} as ExecutionContext);
  expect(mocks.billing).toHaveBeenCalledOnce();expect(mocks.monitor).toHaveBeenCalledOnce();expect(mocks.cleanup).not.toHaveBeenCalled();expect(mocks.imports).not.toHaveBeenCalled();
 });
});
