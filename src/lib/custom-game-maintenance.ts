import type {AppBindings} from "../types";
import {cleanupCustomGamePackages} from "./custom-games";
import {cleanupExpiredGameUploads} from "./custom-game-upload-sessions";

export const CUSTOM_GAME_CLEANUP_CRON="0 3 * * *"; // 00:00 America/Sao_Paulo.
export const BILLING_EMAIL_CRON="0 12,22 * * *"; // 09:00 and 19:00 America/Sao_Paulo.

export async function runCustomGameMaintenance(env:AppBindings,source:"cron"|"admin") {
  if (env.ENVIRONMENT === "staging") return {status:"disabled" as const};
  const key=`_maintenance/${env.ENVIRONMENT||"production"}/custom-games-cleanup.json`;
  const previous=await env.CUSTOM_GAMES.get(key);
  if (previous && previous.size>16384) throw new Error("Invalid cleanup state");
  const state=previous?await previous.json<{status:string;leaseUntil?:number}>():null;
  const now=Date.now();
  if (state?.status==="running" && (state.leaseUntil||0)>now) return {status:"busy" as const};
  const lease=await env.CUSTOM_GAMES.put(key,JSON.stringify({status:"running",source,startedAt:new Date(now).toISOString(),leaseUntil:now+15*60*1000}),{
    onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:"*"},httpMetadata:{contentType:"application/json"}});
  if (!lease) return {status:"busy" as const};
  try {
    const uploads=await cleanupExpiredGameUploads(env.CUSTOM_GAMES,now,10,env.merlin_db);
    const versions=await cleanupCustomGamePackages(env);
    const result={status:"completed" as const,source,finishedAt:new Date().toISOString(),uploads,versions};
    await env.CUSTOM_GAMES.put(key,JSON.stringify(result),{onlyIf:{etagMatches:lease.etag},httpMetadata:{contentType:"application/json"}});
    console.info("[CustomGamesVersions] cleanup completed",result);
    return result;
  } catch (error) {
    await env.CUSTOM_GAMES.put(key,JSON.stringify({status:"failed",source,finishedAt:new Date().toISOString()}),{onlyIf:{etagMatches:lease.etag},httpMetadata:{contentType:"application/json"}});
    throw error;
  }
}
