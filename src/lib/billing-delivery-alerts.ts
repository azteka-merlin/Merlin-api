import type {AppBindings,AppContext} from "../types";
import {getBillingNotificationsDashboard} from "./billing-notifications";
import {sendAdminAlertPush} from "./admin-push";

const GRACE_MS=10*60*1000;
type Missed={licenseId:number;scheduledAt:string;status:string};
export async function recordBillingDeliveryAlert(env:AppBindings,key:string,missing:Missed[],now=new Date(),ctx?:ExecutionContext) {
  const activeKey=`billing_email_delivery:${key}`;
  const at=now.toISOString();
  if (!missing.length) {
    await env.merlin_db.prepare("UPDATE admin_alerts SET status='resolved',active_key=NULL,resolved_at=?,updated_at=? WHERE active_key=? AND status IN ('open','acknowledged')")
      .bind(at,at,activeKey).run();
    return {created:false,missing:0};
  }
  const stable=missing.map(item=>({licenseId:item.licenseId,scheduledAt:item.scheduledAt,status:item.status}))
    .sort((a,b)=>a.licenseId-b.licenseId||a.scheduledAt.localeCompare(b.scheduledAt));
  const signature=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([activeKey,stable]))))]
    .map(byte=>byte.toString(16).padStart(2,'0')).join('');
  const eventId=`billing-${signature}`;
  const id=crypto.randomUUID();
  const counts={missing:missing.filter(x=>x.status==='missing').length,pending:missing.filter(x=>x.status==='pending').length,failed:missing.filter(x=>x.status==='failed').length};
  const summary=`${missing.length} aviso(s) sem aceite confirmado: ${counts.missing} sem registro, ${counts.pending} parado(s) em processamento e ${counts.failed} falha(s). Horário de Brasília: ${key}.`;
  const results=await env.merlin_db.batch([
    env.merlin_db.prepare(`INSERT INTO admin_alerts(id,type,severity,status,title,summary,active_key,occurrence_count,first_occurred_at,last_occurred_at,created_at,updated_at)
      SELECT ?,'billing_email_delivery','critical','open','Avisos de vencimento não enviados',?,?,1,?,?,?,?
      WHERE NOT EXISTS(SELECT 1 FROM admin_alert_events WHERE id=?)
      ON CONFLICT(active_key) DO UPDATE SET summary=excluded.summary,occurrence_count=admin_alerts.occurrence_count+1,
        last_occurred_at=excluded.last_occurred_at,updated_at=excluded.updated_at RETURNING id,occurrence_count`)
      .bind(id,summary,activeKey,at,at,at,at,eventId),
    env.merlin_db.prepare(`INSERT OR IGNORE INTO admin_alert_events(id,alert_id,source,message,payload_json,occurred_at)
      SELECT ?,id,'billing_email_monitor',?,?,? FROM admin_alerts WHERE active_key=?`)
      .bind(eventId,"Verifique Avisos por e-mail > Vencimentos para conferir os avisos afetados.",JSON.stringify({schedule:key,counts,items:stable}),at,activeKey),
  ]);
  const alert=results[0]?.results?.[0] as {id:string;occurrence_count:number}|undefined;
  if (alert && alert.occurrence_count===1 && ctx) ctx.waitUntil(sendAdminAlertPush(env,{id:alert.id,title:"Falha nos avisos por e-mail",body:"Há avisos sem confirmação de envio. Abra Alertas para conferir."}).catch(()=>console.error('[billing-notifications] alert push failed')));
  return {created:!!alert,missing:missing.length};
}

/** Detects absent cron records as well as explicit failures and abandoned attempts. */
export async function checkBillingNotificationAlerts(env:AppBindings,now=new Date(),ctx?:ExecutionContext) {
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const dates=[today,new Date(Date.parse(today+'T12:00:00Z')-86400000).toISOString().slice(0,10)];
  let total=0;
  for (const date of dates) {
    const dashboard=await getBillingNotificationsDashboard(env,date,now);
    for (const hour of ['09','19']) {
      const scheduledAt=`${date}T${hour==='09'?'12':'22'}:00:00.000Z`;
      if (Date.parse(scheduledAt)>now.getTime()) continue;
      const missing=dashboard.schedule.filter(item=>item.scheduledAt===scheduledAt &&
        (item.status==='failed' || (Date.parse(scheduledAt)+GRACE_MS<=now.getTime() && ['missing','pending'].includes(item.status))));
      total+=missing.length;
      await recordBillingDeliveryAlert(env,`${date} ${hour}:00`,missing,now,ctx);
    }
  }
  return {missing:total};
}
