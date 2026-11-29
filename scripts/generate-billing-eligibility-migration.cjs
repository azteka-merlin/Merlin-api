// Generates the repeated, atomic eligibility refresh used by SQLite triggers.
const fs = require('node:fs');
const refresh = id => `INSERT INTO billing_notification_eligibility(license_id,eligible,expires_at,eligible_since)
 SELECT license_id,eligible,expires_at,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM billing_notification_current_eligibility WHERE license_id=${id}
 ON CONFLICT(license_id) DO UPDATE SET eligible=excluded.eligible,expires_at=excluded.expires_at,
 eligible_since=CASE WHEN billing_notification_eligibility.eligible<>excluded.eligible
 OR billing_notification_eligibility.expires_at IS NOT excluded.expires_at THEN excluded.eligible_since
 ELSE billing_notification_eligibility.eligible_since END;`;
let sql = `-- Track billing eligibility separately from login/profile updated_at.
CREATE TABLE billing_notification_eligibility (
 license_id INTEGER PRIMARY KEY REFERENCES licenses(id) ON DELETE CASCADE,
 eligible INTEGER NOT NULL, expires_at TEXT, eligible_since TEXT NOT NULL
);
CREATE VIEW billing_notification_current_eligibility AS
 SELECT l.id AS license_id,l.expires_at,
 NOT (l.stripe_subscription_id IS NOT NULL
 AND COALESCE(l.billing_cancel_at_period_end,0)=0 AND COALESCE(s.cancel_at_period_end,0)=0
 AND COALESCE(s.status,l.billing_status,'') IN ('active','trialing')) AS eligible
 FROM licenses l LEFT JOIN subscriptions s ON s.license_id=l.id;
-- Legacy baseline: the last subscription update is the best existing evidence,
-- not a reconstructed historical transition. New transitions are recorded atomically.
INSERT INTO billing_notification_eligibility
 SELECT v.license_id,v.eligible,v.expires_at,
 CASE WHEN l.stripe_subscription_id IS NOT NULL THEN COALESCE(s.updated_at,l.updated_at,l.created_at)
 ELSE l.created_at END
 FROM billing_notification_current_eligibility v JOIN licenses l ON l.id=v.license_id
 LEFT JOIN subscriptions s ON s.license_id=l.id;
`;
for (const [name,event,table,columns,id] of [
 ['license_insert','INSERT','licenses','','NEW.id'],
 ['license_update','UPDATE','licenses',' OF billing_status,billing_cancel_at_period_end,stripe_subscription_id,expires_at','NEW.id'],
 ['subscription_insert','INSERT','subscriptions','','NEW.license_id'],
 ['subscription_update','UPDATE','subscriptions',' OF status,cancel_at_period_end','NEW.license_id'],
 ['subscription_delete','DELETE','subscriptions','','OLD.license_id'],
]) sql += `CREATE TRIGGER billing_eligibility_${name} AFTER ${event}${columns} ON ${table}
 BEGIN ${refresh(id)} END;\n`;
fs.writeFileSync('migrations/0103_billing_notification_eligibility.sql',sql);
