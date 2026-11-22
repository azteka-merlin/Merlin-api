import type {AppBindings} from "../types";
import {recoverBillingNotification,closeInterruptedBillingAttempts,type BillingRecoveryItem} from "./billing-notifications";
import {recordBillingDeliveryAlert} from "./billing-delivery-alerts";

type Job = {id:string;since:string;status:"pending"|"running"|"completed";cursor:number;items:BillingRecoveryItem[];
  results:Array<{licenseId:number;outcome:string;reason:string}>;leaseUntil?:number;updatedAt?:string};
export const BILLING_RECOVERY_KEY = "_maintenance/production/billing-email-recovery.json";

/** Operator-created R2 plans contain only technical IDs, never addresses or secrets. */
export async function runBillingRecoveryJob(env:AppBindings,now=new Date()) {
  if (env.ENVIRONMENT!=="production" || !env.MERLIN_FILES) return;
  const object = await env.MERLIN_FILES.get(BILLING_RECOVERY_KEY);
  if (!object) return;
  if (object.size>64*1024) throw new Error("Billing recovery plan exceeds its size limit");
  const job = await object.json<Job>();
  if (job.status==="completed" || (job.status==="running" && (job.leaseUntil||0)>now.getTime())) return;
  if (!/^[a-f0-9-]{36}$/i.test(job.id) || !Number.isFinite(Date.parse(job.since)) ||
      !Array.isArray(job.items) || job.items.length>500 || !Array.isArray(job.results) ||
      !Number.isInteger(job.cursor) || job.cursor<0 || job.cursor>job.items.length) throw new Error("Invalid billing recovery plan");
  for (const item of job.items) {
    if (!Number.isSafeInteger(item.licenseId) || item.licenseId<1 || !["reminder","expired"].includes(item.kind) ||
        !Number.isFinite(Date.parse(item.expiresAt)) || !Number.isFinite(Date.parse(item.scheduledAt)) ||
        Date.parse(item.scheduledAt)<Date.parse(job.since) || typeof item.dedupeKey!=="string" ||
        (item.allowLateExpired!==undefined && (item.allowLateExpired!==true || item.kind!=="expired"))) throw new Error("Invalid recovery item");
  }
  job.status="running";job.leaseUntil=now.getTime()+5*60*1000;
  const stored=await env.MERLIN_FILES.put(BILLING_RECOVERY_KEY,JSON.stringify(job),{onlyIf:{etagMatches:object.etag},httpMetadata:{contentType:"application/json"}});
  if (!stored) return;
  let etag=stored.etag;
  const incidentKey=`reprocessamento ${job.since.slice(0,10)}`;
  if (job.cursor===0) await recordBillingDeliveryAlert(env,incidentKey,job.items.map(item=>({licenseId:item.licenseId,scheduledAt:item.scheduledAt,status:'missing'})),now);
  for (let processed=0;processed<5 && job.cursor<job.items.length;processed++) {
    const item=job.items[job.cursor]!;
    let result;
    try {result=await recoverBillingNotification(env,item,new Date());}
    catch {result={outcome:"failed",reason:"O reprocessamento falhou; confira a tentativa registrada antes de repetir."};}
    job.results.push({licenseId:item.licenseId,...result});job.cursor++;job.updatedAt=new Date().toISOString();
    const checkpoint:R2Object|null=await env.MERLIN_FILES.put(BILLING_RECOVERY_KEY,JSON.stringify(job),{onlyIf:{etagMatches:etag},httpMetadata:{contentType:"application/json"}});
    if (!checkpoint) return;
    etag=checkpoint.etag;
  }
  if (job.cursor===job.items.length) {
    await closeInterruptedBillingAttempts(env,job.since);
    await recordBillingDeliveryAlert(env,incidentKey,job.results.filter(r=>['failed','uncertain','busy'].includes(r.outcome))
      .map(r=>({licenseId:r.licenseId,scheduledAt:job.since,status:r.outcome==='failed'?'failed':'pending'})),new Date());
    job.status="completed";
  } else {job.status="pending";}
  delete job.leaseUntil;
  await env.MERLIN_FILES.put(BILLING_RECOVERY_KEY,JSON.stringify(job),{onlyIf:{etagMatches:etag},httpMetadata:{contentType:"application/json"}});
  console.info("[billing-notifications] recovery progress",{processed:job.cursor,total:job.items.length,status:job.status});
  return {processed:job.cursor,total:job.items.length,status:job.status};
}
