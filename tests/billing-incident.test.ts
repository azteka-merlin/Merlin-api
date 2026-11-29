import {afterEach,describe,expect,it,vi} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import type {AppBindings} from '../src/types';
vi.mock('../src/lib/billing-emails',()=>({sendBillingEmail:vi.fn(async()=>({id:'fixture-accepted'}))}));
vi.mock('../src/lib/admin-push',()=>({sendAdminAlertPush:vi.fn(async()=>{})}));
vi.mock('../src/lib/billing-notifications',async original=>({...await original<typeof import('../src/lib/billing-notifications')>(),getBillingNotificationsDashboard:vi.fn()}));
import {recoverBillingNotification,closeInterruptedBillingAttempts,getBillingNotificationsDashboard} from '../src/lib/billing-notifications';
import {recordBillingDeliveryAlert,checkBillingNotificationAlerts} from '../src/lib/billing-delivery-alerts';
import {sendBillingEmail} from '../src/lib/billing-emails';
import {sendAdminAlertPush} from '../src/lib/admin-push';
import {cleanupCustomGamePackages} from '../src/lib/custom-games';
import {referencedGameFileKeys} from '../src/lib/custom-game-package-lifecycle';

const databases:DatabaseSync[]=[];
const NOW=new Date('2026-11-22T12:20:00.000Z');
function fixture(){
 const sqlite=new DatabaseSync(':memory:');databases.push(sqlite);
 sqlite.exec(`CREATE TABLE licenses(id INTEGER PRIMARY KEY,customer_id INTEGER,license_key TEXT,name TEXT,contact TEXT,
   expires_at TEXT,access_type TEXT,billing_status TEXT,stripe_customer_id TEXT,stripe_subscription_id TEXT,
   billing_cancel_at_period_end INTEGER,status TEXT,contact_type TEXT);
  CREATE TABLE subscriptions(license_id INTEGER,status TEXT,cancel_at_period_end INTEGER);
  CREATE TABLE customers(id INTEGER PRIMARY KEY,stripe_customer_id TEXT);
  CREATE TABLE billing_notification_eligibility(license_id INTEGER PRIMARY KEY,expires_at TEXT,eligible_since TEXT);
  CREATE TABLE checkout_sessions(id INTEGER PRIMARY KEY,provider TEXT,scheduled_renewal_license_id INTEGER,payment_status TEXT,renewal_applied_at TEXT);
  CREATE TABLE admin_users(id INTEGER PRIMARY KEY);`);
 for(const name of ['0026_billing_notifications.sql','0073_billing_notification_attempts.sql','0091_email_delivery_routes.sql','0084_admin_alerts.sql'])
  sqlite.exec(readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8'));
 function prepare(sql:string){let args:unknown[]=[];return {bind(...values:unknown[]){args=values;return this;},
  async all(){return {results:sqlite.prepare(sql).all(...args as [])};},async first(){return sqlite.prepare(sql).get(...args as [])||null;},
  async run(){const result=sqlite.prepare(sql).run(...args as []);return {meta:{changes:Number(result.changes),last_row_id:Number(result.lastInsertRowid)}};},
  execute(){const statement=sqlite.prepare(sql);if(statement.columns().length)return {results:statement.all(...args as []),meta:{changes:Number((sqlite.prepare('SELECT changes() AS n').get() as {n:number}).n)}};
   const result=statement.run(...args as []);return {results:[],meta:{changes:Number(result.changes)}};}};}
 const db={prepare,async batch(statements:Array<ReturnType<typeof prepare>>){sqlite.exec('BEGIN');try{const result=statements.map(s=>s.execute());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 const env={ENVIRONMENT:'production',merlin_db:db,BREVO_API_KEY:'fixture-only',SESSION_HASH_SECRET:'fixture-secret'} as unknown as AppBindings;
 function add(id=1,expiry='2026-11-23T18:00:00.000Z'){
  sqlite.prepare("INSERT INTO licenses(id,license_key,name,contact,expires_at,access_type,billing_status,billing_cancel_at_period_end,status,contact_type) VALUES(?,?,?, ?,?,'monthly_subscription','pix_paid',0,'active','email')")
   .run(id,`MERLIN-TEST-${id}`,`Fixture ${id}`,`person${id}@example.test`,expiry);
 }
 const item={licenseId:1,expiresAt:'2026-11-23T18:00:00.000Z',dedupeKey:'expiration_reminder:license:1:expires:2026-11-23:d-2',scheduledAt:'2026-11-21T12:00:00.000Z',kind:'reminder' as const};
 function pending(provider='pending',messageId:string|null=null){
  sqlite.prepare("INSERT INTO billing_notifications(id,license_id,provider,notification_type,dedupe_key,email,status,created_at,updated_at) VALUES(1,1,'manual','manual_expiration_reminder',?,'person1@example.test','pending',?,?)")
   .run(item.dedupeKey,item.scheduledAt,item.scheduledAt);
  sqlite.prepare("INSERT INTO billing_notification_attempts(notification_id,source,started_at) VALUES(1,'cron',?)").run(item.scheduledAt);
  const key=createHash('sha256').update('production:'+item.dedupeKey).digest('hex');
  sqlite.prepare('INSERT INTO email_delivery_routes(delivery_key,payload_hash,provider,provider_started_at,message_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
   .run(key,'previous-content',provider,provider==='pending'?null:item.scheduledAt,messageId,item.scheduledAt,item.scheduledAt);
 }
 return {sqlite,env,add,item,pending};
}
afterEach(()=>{vi.clearAllMocks();for(const db of databases.splice(0))db.close();});

describe('billing incident recovery',()=>{
 it('does not recover a slot that preceded eligibility',async()=>{
  const h=fixture();h.add();
  h.sqlite.prepare('INSERT INTO billing_notification_eligibility VALUES(?,?,?)')
   .run(1,h.item.expiresAt,'2026-11-21T12:01:00.000Z');
  expect(await recoverBillingNotification(h.env,h.item,NOW)).toMatchObject({outcome:'skipped',reason:'A licença passou a precisar deste aviso após o horário programado.'});
  expect(sendBillingEmail).not.toHaveBeenCalled();
 });
 it('recovers an interrupted unsent slot with current days and the same key, then deduplicates a repeat',async()=>{
  const h=fixture();h.add();h.pending();
  expect((await recoverBillingNotification(h.env,h.item,NOW)).outcome).toBe('sent');
  expect(sendBillingEmail).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({daysUntilExpiry:1,idempotencyKey:h.item.dedupeKey,allowUnstartedPayloadRefresh:true}));
  expect((await recoverBillingNotification(h.env,h.item,NOW)).outcome).toBe('skipped');
  expect(sendBillingEmail).toHaveBeenCalledTimes(1);
  expect(h.sqlite.prepare('SELECT status FROM billing_notifications WHERE id=1').get()).toEqual({status:'sent'});
 });
 it('creates the missing record when cron stopped before reaching that license',async()=>{
  const h=fixture();h.add();expect((await recoverBillingNotification(h.env,h.item,NOW)).outcome).toBe('sent');
  expect(h.sqlite.prepare('SELECT count(*) AS n FROM billing_notifications').get()).toEqual({n:1});
 });
 it.each(['renewed','paid','auto-renewing','contact-changed'])('does not send an obsolete %s notice',async reason=>{
  const h=fixture();h.add();h.pending();
  if(reason==='renewed')h.sqlite.exec("UPDATE licenses SET expires_at='2026-12-23T18:00:00Z'");
  if(reason==='paid')h.sqlite.exec("INSERT INTO checkout_sessions VALUES(1,'mercadopago',1,'paid',NULL)");
  if(reason==='auto-renewing')h.sqlite.exec("UPDATE licenses SET stripe_subscription_id='fixture-sub',billing_status='active'");
  if(reason==='contact-changed')h.sqlite.exec("UPDATE licenses SET contact='changed@example.test'");
  expect((await recoverBillingNotification(h.env,h.item,NOW)).outcome).toBe('skipped');expect(sendBillingEmail).not.toHaveBeenCalled();
 });
 it('does not notify after the expired-access window or before a scheduled time',async()=>{
  const h=fixture();h.add(1,'2026-11-18T18:00:00.000Z');
  expect((await recoverBillingNotification(h.env,{...h.item,kind:'expired',expiresAt:'2026-11-18T18:00:00.000Z',dedupeKey:'access_expired:license:1:expires:2026-11-18:d+2'},NOW)).outcome).toBe('skipped');
  expect((await recoverBillingNotification(h.env,{...h.item,scheduledAt:'2026-11-23T12:00:00Z'},NOW)).outcome).toBe('skipped');expect(sendBillingEmail).not.toHaveBeenCalled();
 });
 it.each(['eligible','renewed','paid','auto-renewing','too-old'])('handles explicitly approved late expired notice: %s',async reason=>{
  const h=fixture();const expiry=reason==='too-old'?'2026-11-10T18:00:00.000Z':'2026-11-18T18:00:00.000Z';h.add(1,expiry);
  if(reason==='renewed')h.sqlite.exec("UPDATE licenses SET expires_at='2026-12-18T18:00:00Z'");
  if(reason==='paid')h.sqlite.exec("INSERT INTO checkout_sessions VALUES(1,'mercadopago',1,'paid',NULL)");
  if(reason==='auto-renewing')h.sqlite.exec("UPDATE licenses SET stripe_subscription_id='fixture-sub',billing_status='active'");
  const item={...h.item,kind:'expired' as const,expiresAt:expiry,dedupeKey:'access_expired:license:1:expires:'+expiry.slice(0,10)+':d+2',allowLateExpired:true};
  expect((await recoverBillingNotification(h.env,item,NOW)).outcome).toBe(reason==='eligible'?'sent':'skipped');
  if(reason==='eligible'){
   expect(sendBillingEmail).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({kind:'access_expired',daysSinceExpiry:4}));
   expect((await recoverBillingNotification(h.env,item,NOW)).outcome).toBe('skipped');expect(sendBillingEmail).toHaveBeenCalledOnce();
  }else expect(sendBillingEmail).not.toHaveBeenCalled();
 });
 it('reconciles an acknowledged delivery after a crash without sending again',async()=>{
  const h=fixture();h.add();h.pending('resend','provider-accepted');
  expect((await recoverBillingNotification(h.env,h.item,NOW)).outcome).toBe('reconciled');expect(sendBillingEmail).not.toHaveBeenCalled();
  expect(h.sqlite.prepare('SELECT status,sent_at FROM billing_notifications WHERE id=1').get()).toEqual({status:'sent',sent_at:h.item.scheduledAt});
 });
 it('holds uncertain sends and skips slots covered by a later accepted notice',async()=>{
  const h=fixture();h.add();h.pending('resend');expect((await recoverBillingNotification(h.env,h.item,NOW)).outcome).toBe('uncertain');
  h.sqlite.prepare("INSERT INTO billing_notifications(license_id,provider,notification_type,dedupe_key,email,status,sent_at,created_at,updated_at) VALUES(1,'manual','manual_expiration_reminder',?,'person1@example.test','sent',?,?,?)")
   .run(h.item.dedupeKey.replace('d-2','d-1'),NOW.toISOString(),NOW.toISOString(),NOW.toISOString());
  expect((await recoverBillingNotification(h.env,h.item,NOW)).outcome).toBe('skipped');expect(sendBillingEmail).not.toHaveBeenCalled();
 });
 it('closes only stale interrupted billing attempts after the recovery pass',async()=>{
  const h=fixture();h.add();h.pending();await closeInterruptedBillingAttempts(h.env,'2026-11-18T03:00:00Z',NOW);
  expect(h.sqlite.prepare('SELECT status FROM billing_notifications').get()).toEqual({status:'failed'});
  expect(h.sqlite.prepare('SELECT status,finished_at FROM billing_notification_attempts').get()).toEqual({status:'failed',finished_at:NOW.toISOString()});
 });
});

describe('billing delivery alerts',()=>{
 it('records a single incident and push, deduplicates identical scans, and resolves after recovery',async()=>{
  const h=fixture();h.add();const tasks:Promise<unknown>[]=[];const ctx={waitUntil(p:Promise<unknown>){tasks.push(p);}} as ExecutionContext;
  const missed=[{licenseId:1,scheduledAt:'2026-11-22T12:00:00Z',status:'missing'}];
  await recordBillingDeliveryAlert(h.env,'2026-11-22 09:00',missed,NOW,ctx);
  await recordBillingDeliveryAlert(h.env,'2026-11-22 09:00',missed,NOW,ctx);await Promise.all(tasks);
  expect(h.sqlite.prepare('SELECT type,status,occurrence_count FROM admin_alerts').get()).toEqual({type:'billing_email_delivery',status:'open',occurrence_count:1});
  expect(h.sqlite.prepare('SELECT count(*) AS n FROM admin_alert_events').get()).toEqual({n:1});expect(sendAdminAlertPush).toHaveBeenCalledTimes(1);
  const payload=String((h.sqlite.prepare('SELECT payload_json FROM admin_alert_events').get() as {payload_json:string}).payload_json);
  expect(payload).not.toContain('@');expect(payload).not.toContain('MERLIN-');
  await recordBillingDeliveryAlert(h.env,'2026-11-22 09:00',[],NOW,ctx);
  expect(h.sqlite.prepare('SELECT status,active_key FROM admin_alerts').get()).toEqual({status:'resolved',active_key:null});
 });
 it('detects missing and stalled sends after grace, while sent and covered slots stay healthy',async()=>{
  const h=fixture();h.add();
  vi.mocked(getBillingNotificationsDashboard).mockResolvedValue({schedule:[{licenseId:1,scheduledAt:'2026-11-22T12:00:00.000Z',status:'missing'},{licenseId:2,scheduledAt:'2026-11-22T12:00:00.000Z',status:'sent'}]} as never);
  expect((await checkBillingNotificationAlerts(h.env,new Date('2026-11-22T12:05:00Z'))).missing).toBe(0);
  expect((await checkBillingNotificationAlerts(h.env,NOW)).missing).toBe(1);
  expect(h.sqlite.prepare('SELECT count(*) AS n FROM admin_alerts').get()).toEqual({n:1});
 });
});

describe('memory bounded legacy maintenance',()=>{
 it('defers a 47 MiB legacy package without reading its JSON or deleting any data',async()=>{
  const id='00000000-0000-4000-8000-000000000001',key=id+'/manifests/00000000-0000-4000-8000-000000000002.json';
  const get=vi.fn(()=>{throw Error('Large JSON must not be read');}),remove=vi.fn();
  const env={ENVIRONMENT:'production',CUSTOM_GAMES:{head:vi.fn(async(k:string)=>k===key?{size:47*1024**2}:null),get,delete:remove},
   merlin_db:{prepare:()=>({bind(){return this;},all:async()=>({results:[{game_id:id,archive_key:key,package_type:'folder',archive_size:1,status:'retired',legacy_hold:0,protected_paths_json:'[]'}]}),run:async()=>({meta:{changes:0}})})}} as unknown as AppBindings;
  expect(await cleanupCustomGamePackages(env)).toEqual({deleted:0,skipped:1,failed:0});expect(get).not.toHaveBeenCalled();expect(remove).not.toHaveBeenCalled();
 });
 it('fails closed when another referenced legacy manifest exceeds the cleanup budget',async()=>{
  const id='00000000-0000-4000-8000-000000000001',key=id+'/manifests/00000000-0000-4000-8000-000000000002.json';
  const get=vi.fn(()=>{throw Error('Large JSON must not be read');});
  const env={CUSTOM_GAMES:{head:async()=>({size:47*1024**2}),get},merlin_db:{prepare:()=>({bind(){return this;},all:async()=>({results:[{archive_key:key}]})})}} as unknown as AppBindings;
  await expect(referencedGameFileKeys(env,[id+'/files/00000000-0000-4000-8000-000000000003'],{maxManifestBytes:2*1024**2})).rejects.toThrow('preservados');expect(get).not.toHaveBeenCalled();
 });
});
