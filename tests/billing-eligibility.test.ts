import {describe,it,expect} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

describe('billing eligibility transition clock',()=>{
 it('records actual eligibility transitions without moving on logins, repeated webhooks, or eligible status changes',()=>{
  const db=new DatabaseSync(':memory:');
  try {
   db.exec(`CREATE TABLE licenses(id INTEGER PRIMARY KEY,stripe_subscription_id TEXT,billing_status TEXT,
    billing_cancel_at_period_end INTEGER,expires_at TEXT,created_at TEXT,updated_at TEXT);
    CREATE TABLE subscriptions(license_id INTEGER UNIQUE,status TEXT,cancel_at_period_end INTEGER,updated_at TEXT);
    INSERT INTO licenses VALUES(1,'fixture','active',0,'2026-12-01','2026-11-01','2026-11-28T12:01:00Z');
    INSERT INTO subscriptions VALUES(1,'active',0,'2026-11-28T11:00:00Z');`);
   db.exec(readFileSync(new URL('../migrations/0103_billing_notification_eligibility.sql',import.meta.url),'utf8'));
   const state=()=>db.prepare('SELECT eligible,eligible_since FROM billing_notification_eligibility WHERE license_id=1').get() as {eligible:number;eligible_since:string};
   expect(state().eligible).toBe(0);
   db.exec("UPDATE subscriptions SET status='past_due'");
   expect(state().eligible).toBe(1);
   db.exec("UPDATE billing_notification_eligibility SET eligible_since='2026-11-28T12:01:00.000Z'");
   const after=state();
   db.exec("UPDATE licenses SET updated_at='2026-11-28T16:00:00Z'; UPDATE subscriptions SET status='past_due'; UPDATE licenses SET billing_status='past_due'; UPDATE subscriptions SET status='unpaid'");
   expect(state()).toEqual(after);
   db.exec("UPDATE subscriptions SET status='active'; UPDATE licenses SET billing_status='active'");
   expect(state().eligible).toBe(0);
   db.exec("UPDATE licenses SET billing_cancel_at_period_end=1");
   expect(state().eligible).toBe(1);
   expect(state().eligible_since).not.toBe(after.eligible_since);
   db.exec("UPDATE billing_notification_eligibility SET eligible_since='2026-11-28T12:01:00.000Z'; UPDATE subscriptions SET cancel_at_period_end=1");
   expect(state()).toEqual(after);
   db.exec("UPDATE licenses SET expires_at='2027-01-01'");
   expect(state().eligible_since).not.toBe(after.eligible_since);
  } finally {db.close();}
 });
});
