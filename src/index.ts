import { publicPasswordResetRoutes } from "./endpoints/public-password-reset";
import {runCustomGameMaintenance,CUSTOM_GAME_CLEANUP_CRON,BILLING_EMAIL_CRON} from './lib/custom-game-maintenance';
import {runBillingRecoveryJob} from './lib/billing-recovery-job';
import {checkBillingNotificationAlerts} from './lib/billing-delivery-alerts';
import { downloadAdminPremiumArchive } from './lib/admin-premium-download';
import { getHubcapCircuitStatus } from "./lib/hubcap-quota";
export { MerlinStatus } from "./lib/service-status";
import { fromHono } from "chanfana";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { adminIpGuard } from "./lib/admin-ip-guard";
import { logApiError } from "./lib/api-error-log";
import { getCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { FixesCatalogRoute } from "./endpoints/fixes-catalog";
import { FixesDownloadRoute } from "./endpoints/fixes-download";
import { FixesVoteRoute } from "./endpoints/fixes-vote";
import { registerFixImportRoutes, processFixImportQueue } from './lib/fix-import';
import { GamesSearchRoute, registerInstalledGameInCatalog } from "./endpoints/games-search";
import { dispatchGameImageImport, getGameImageImportProgress } from "./lib/game-image-import";
import { consumeGameImages, enqueueGameImage, isGameImageStorageThrottled, listGameImageDashboard, listGameImages, listProcessingGameImages, queueGameImageInBackground, refreshGameImageDashboardHistory, serveGameImage, syncLegacyWaitingIndex, validImageAppId, type GameImageMessage } from "./lib/game-images";
import { PublicCatalogConsultRoute } from "./endpoints/public-catalog-consult";
import { refreshConfirmedDenuvo, runCatalogEnrichment } from "./lib/catalog-enrichment";
import { PublicCatalogCoverRoute, PublicCatalogRoute, runCatalogAvailabilitySync } from "./endpoints/public-catalog";
import { communityVotingImage, getCommunityVoting, postCommunityVote, removeCommunityVote } from "./lib/community-voting";
import { HealthRoute } from "./endpoints/health";
import { LoginRoute } from "./endpoints/login";
import { ManifestsRoute } from "./endpoints/manifests";
import { PublicEmailVerificationStartRoute, PublicEmailVerificationVerifyRoute } from "./endpoints/public-email-verification";
import { VersionRoute } from "./endpoints/version";
import { cleanupExpiredGameUploads, customGamesR2Origin } from "./lib/custom-game-upload-sessions";
import {
  clearAdminSessionCookie,
  getClientIp,
  loginAdminUser,
  logoutAdminSession,
  requireInternalAdminSecret,
  type AuthSessionResult,
  readAdminSession,
  requireAdminSession,
  SESSION_COOKIE_NAME,
  setAdminSessionCookie,
  writeAdminAuditLog,
} from "./lib/admin-security";
import {
  createLicense,
  getLicense,
  listLicenses,
  mapLicense,
  renewLicense,
  clearLicenseHwidResetLimit,
  resetLicenseHwid,
  resetTestLicenseUsage,
  revokeLicense,
  reactivateLicense,
  updateTestLicense,
  updateLicense,
} from "./lib/admin-license-service";
import { getBillingSettings, refreshBillingPriceSnapshots, updateBillingSettings } from "./lib/billing-settings";
import { getLauncherUpdatePolicySettings, updateLauncherUpdatePolicySettings } from "./lib/launcher-update-policy-settings";
import { getManifestSourceSettings, MANIFEST_PRIMARY_SOURCES, updateManifestSourceSettings } from "./lib/manifest-source-settings";
import { getBillingNotificationsDashboard, getExpirationReminderEligibility, retryFailedBillingNotification, runBillingNotificationCron, sendExpirationReminderForLicense } from "./lib/billing-notifications";
import { EmailProviderTimeout } from "./lib/email-transport";
import { createLauncherBillingPortalSession, createPublicBillingPortalSession } from "./lib/billing-portal";
import { listAdminPaymentLogs } from "./lib/admin-payment-service";
import { capturePaidSubscriberSnapshot, getAdminFinanceDashboard } from "./lib/admin-finance-dashboard";
import { deleteOverride, readOverrides, upsertOverride } from "./lib/overrides";
import {
  cancelPublicAccessPlanChange,
  cancelPublicAccessPlanChangeForLicense,
  createPublicAccessBillingPortal,
  createPublicAccessBillingPortalForLicense,
  createPublicAccessPlanChange,
  createPublicAccessPlanChangeForLicense,
  createPublicAccessUpgradeCheckout,
  getPublicAccessDetails,
  getPublicAccessDetailsForLicense,
  getPublicAccessUpgradeStatus,
  previewPublicAccessPlanChange,
  previewPublicAccessPlanChangeForLicense,
  validatePublicAccessCredentials,
} from "./lib/public-access-management";
import {
  consumeLauncherAccessHandoff,
  clearSessionForDifferentCheckoutEmail,
  createLauncherAccessHandoff,
  createPublicAccessSession,
  requirePublicAccessSession,
  revokePublicAccessSession,
} from "./lib/public-access-session";
import { createPublicStripeCheckout } from "./lib/public-checkout";
import { isEligibleForEarlyPixRenewal, isEligibleForExpiredCardRenewal, isEligibleForExpiredCardToPix, isEligibleForExpiredPixRenewal } from "./lib/expired-card-renewal";
import { assertExpiredCardToPixReady } from "./lib/card-to-pix";
import { normalizeStoredPlanTier } from "./lib/plan-tiers";
import { createCardPixTransitionCheckout, reconcilePriorPixPlanTransitions, previewPixPlanTransition, PIX_PLAN_TRANSITION_OPERATION } from "./lib/pix-plan-management";
import { getPrepaidCardContext } from "./lib/prepaid-card-change";
import {
  cancelScheduledSubscriptionPlanChange,
  createSubscriptionPlanChange,
  listBillingPlanPrices,
  listPublicBillingPlanPrices,
  previewSubscriptionPlanChange,
  refreshBillingPlanPrices,
  upsertBillingPlanPrices,
} from "./lib/subscription-plan-change";
import {
  applyDuePixScheduledRenewals,
  createPublicPixOrder,
  getPublicPixOrderStatus,
  isMercadoPagoPixAvailable,
  mercadoPagoDeviceIdSchema,
  parseAndVerifyMercadoPagoWebhook,
  processMercadoPagoWebhookEvent,
  reconcileMercadoPagoCheckout,
} from "./lib/mercadopago-pix";
import {
  getPublicCheckoutStatus,
  getPublicCheckoutStatusByEmail,
  parseAndVerifyStripeWebhook,
  processStripeWebhookEvent,
  reconcileStripeCheckoutSession,
  reconcileStripeLicense,
} from "./lib/stripe-webhook";
import { requireLauncherLicense, requireLauncherSearchLicense } from "./lib/launcher-auth";
import { registerCustomGamesRoutes, cleanupCustomGamePackages, consumeCustomGameIndexQueue } from "./lib/custom-games";
import { dispatchPendingIntegrityQueue } from "./lib/custom-game-integrity";
import type { IntegrityQueueMessage } from "./lib/custom-game-cloudflare-indexer";
import {
  getCloudGame,
  getCloudExport,
  getCloudExportFile,
  handleCloudGateway,
  issueCloudCredentials,
  listCloudGames,
  restoreCloudGame,
  revokeCloudCredentials,
} from "./lib/cloud-sync";
import { extractTokenFromLicenseFile, LicenseTokenError, MAX_LICENSE_FILE_BYTES } from "./lib/license-token";
import {
  SPECIAL_CORRECTION_APP_ID,
  SPECIAL_CORRECTION_MINIMUM_VERSION,
  supportsSpecialCorrection,
} from "./lib/special-correction";
import { type AppBindings, type AppContext, CreateLicenseRequest, OverrideUpsertRequest, RenewLicenseRequest, RevokeLicenseRequest, UpdateBronzePremiumActivationCycleRequest } from "./types";
import { listAdminAuditLogs } from "./lib/admin-audit-service";
import { getAdminAlert, listAdminAlerts, recordPremiumWorkerFailure, updateAdminAlertStatus } from "./lib/admin-alerts";
import { adminPushConfig, removeAdminPushSubscription, saveAdminPushSubscription, validateAdminPushSubscription } from "./lib/admin-push";
import { isValidRecoverySecret } from "./lib/recovery-pin";
import {
  assertPremiumDownloadAccess,
  assertPremiumActivationReservationForLicense,
  completePremiumActivation,
  completePremiumActivationForLicense,
  createPremiumGame,
  deletePremiumGame,
  failPremiumActivationReservation,
  failPremiumActivationReservationForLicense,
  findPremiumActivationReservationForLicense,
  getPremiumGame,
  getAdminPremiumSlots,
  getBronzePremiumActivationCycleSummary,
  grantPremiumGameEarlyAccess,
  listPremiumCatalog,
  listAdminPremiumActivations,
  listPremiumGameEarlyAccess,
  listPremiumGames,
  requireReadablePremiumLicense,
  requireAuthenticatedPremiumLicense,
  reservePremiumActivation,
  releasePremiumActivationCooldown,
  revokePremiumGameEarlyAccess,
  setBronzePremiumActivationCredits,
  updatePremiumGame,
} from "./lib/premium-games";
import { listAdminPremiumWishes, listPremiumWishes, removePremiumWish, savePremiumWish } from "./lib/premium-wishlist";
import { cancelPremiumRetryGrant, createPremiumRetryGrant } from './lib/premium-retry-grants';
import { startPremiumOperation, finishPremiumOperation, readPremiumOperation } from './lib/premium-operations';
import { claimPremiumGenerationForLicense } from './lib/premium-games';
import { savePremiumSlotWatch, cancelPremiumSlotWatch, listAdminPremiumNotifications, runPremiumNotificationCron } from './lib/premium-notifications';
import { getEmailProviderQuotas } from './lib/email-quotas';
import {
  createPoll,
  deletePoll,
  getPollResults,
  listActivePolls,
  listPolls,
  setPollStatus,
  updatePoll,
  votePoll,
} from "./lib/polls";
import { listBlockedIps, unblockBlockedIp } from "./lib/admin-blocked-ip-service";
import { listUserActivityLogs, writeUserActivityLog } from "./lib/user-activity-service";
import { getUsageAnalytics } from "./lib/usage-analytics";
import { enforceGameImageReportRateLimit, enforceLoginRateLimit, enforceManifestsRateLimit, enforcePublicAccessCredentialsRateLimit, enforcePublicAccessKeyRateLimit } from "./lib/rate-limit";
import { assertRecentPublicEmailVerification } from "./lib/email-verification";
import { getLauncherProfile, startLauncherProfileEmailChange, updateLauncherProfile } from "./lib/launcher-profile";
import { setCheckoutProof } from "./lib/checkout-proof";
import { sendRecoveredAccessKeyEmail, sendWelcomeAccessKeyEmail } from "./lib/access-key-emails";
import {
  getPublicSignupMetrics,
  getPublicSignupSettings,
  getPublicSignupSettingsPayload,
  normalizePublicAccessContact,
  recoverPublicAccessKey,
  registerPublicAccessKey,
  updatePublicSignupSettings,
} from "./lib/public-access-keys";
import {
  createPublicFeedbackImage,
  deletePublicFeedbackImage,
  getPublicFeedbackImageObject,
  listPublicFeedbackImages,
  updatePublicFeedbackImage,
} from "./lib/public-feedbacks";
import {
  createAnnouncement,
  deleteAnnouncement,
  dismissAnnouncementForever,
  getAnnouncementImageObject,
  getEligibleAnnouncement,
  listAnnouncements,
  recordAnnouncementView,
  updateAnnouncement,
} from "./lib/announcements";
import {
  createHomeContent,
  deleteHomeContent,
  getHomeContentImage,
  getHomeContentRevision,
  listHomeContent,
  reorderHomeContent,
  resolveHomeSteamGame,
  updateHomeContent,
  type HomeContentInput,
} from "./lib/home-content";
import {
  createReleaseNote,
  deleteReleaseNote,
  getReleaseNoteHero,
  listAdminReleaseNotes,
  listPublishedReleaseNotes,
  updateReleaseNote,
  type ReleaseNoteInput,
} from "./lib/release-notes";
import {
  createPublicPartner,
  deletePublicPartner,
  getPublicPartnerImageObject,
  listPublicPartners,
  updatePublicPartner,
} from "./lib/public-partners";

const app = new Hono<{ Bindings: AppBindings }>();

app.use("*", async (c, next) => {
  const path = c.req.path;
  if (path === "/doc" || path.startsWith("/doc/") || path.startsWith("/openapi")) {
    return c.json({ success: false, error: "Not Found" }, 404);
  }
  const adminHost = String(c.env.ADMIN_APP_HOST || "").toLowerCase();
  const host = new URL(c.req.url).hostname.toLowerCase();
  if (adminHost && host !== adminHost && host !== "localhost" && host !== "127.0.0.1") {
    const publicPath = path === "/" || path === "/api" || path.startsWith("/api/") ||
      path === "/merlin-cloud" || path.startsWith("/merlin-cloud/") ||
      path === "/payment/webhooks/stripe" ||
      path === "/internal/custom-game-indexing" || path.startsWith("/internal/custom-game-indexing/") ||
      path === "/checkout" || path === "/votacao" || path.startsWith("/votacao/") ||
      path === "/download" || path.startsWith("/download/") || path.startsWith("/download-assets/") ||
      path === "/meu-acesso" || path.startsWith("/meu-acesso/") || path === "/catalogo" || path.startsWith("/catalogo/");
    if (!publicPath) {
      if ((c.req.method === "GET" || c.req.method === "HEAD") &&
          path !== "/panel-api" && !path.startsWith("/panel-api/")) {
        return c.redirect("/download", 302);
      }
      return c.json({ success: false, error: "Not Found" }, 404);
    }
  }
  if (adminHost && host === adminHost && path === "/") return c.redirect("/login", 302);
  await next();
});

app.use("*", async (c, next) => {
  await next();

  // Preserve the WebSocket upgrade rather than rebuilding it as an ordinary Response.
  if (c.res.status === 101) return;

  const isSwaggerRoute = c.req.path === "/doc" || c.req.path.startsWith("/doc/") || c.req.path.startsWith("/openapi.json");
  const isVotingRoute = c.req.path === "/votacao" || c.req.path.startsWith("/votacao/");
  let csp = isSwaggerRoute
    ? "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; img-src 'self' data: blob: https://fastly.jsdelivr.net; font-src 'self' data: https://cdn.jsdelivr.net; connect-src 'self' https://cdn.jsdelivr.net; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    : isVotingRoute
      ? "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://shared.fastly.steamstatic.com; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    : "default-src 'self'; script-src 'self' https://www.mercadopago.com https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

  // The Admin is an SPA: this policy must also allow uploads after navigating
  // from its login/dashboard document. The Ryuu probe only needs the fixes path.
  if (!isSwaggerRoute && !isVotingRoute && c.res.headers.get("content-type")?.includes("text/html")) {
    const r2Origin = customGamesR2Origin(c.env);
    const sources = r2Origin ? [r2Origin] : [];
    const adminHost = c.env.ADMIN_APP_HOST?.toLowerCase();
    if (adminHost && new URL(c.req.url).hostname === adminHost) {
      sources.push("https://generator.ryuu.lol/fixes/");
    }
    if (sources.length) csp = csp.replace("connect-src 'self';", `connect-src 'self' ${sources.join(" ")};`);
  }
  const headers = new Headers(c.res.headers);
  headers.set("Content-Security-Policy", csp);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Permissions-Policy", "accelerometer=(), autoplay=(), camera=(), geolocation=(), microphone=(), payment=(), usb=()");

  c.res = new Response(c.res.body, {
    status: c.res.status,
    statusText: c.res.statusText,
    headers,
  });
});

app.use("*", adminIpGuard);

const openapi = fromHono(app, {
  docs_url: "/doc",
  schema: {
    info: {
      title: "Merlin API",
      version: "1.0.0",
    },
  },
});

openapi.registry.registerComponent("securitySchemes", "bearerAuth", {
  type: "http",
  scheme: "bearer",
  bearerFormat: "API Token",
});

const pageRoutes = ["/overview", "/alerts", "/licenses", "/usage", "/activity", "/audit", "/catalog-queue", "/catalog-queue/fixes", "/catalog-queue/images", "/overrides", "/premium", "/premium/activations", "/polls", "/payments", "/settings", "/public-signup", "/public-feedbacks", "/announcements", "/release-notes", "/partners", "/home", "/custom-games", "/custom-game-indexing", "/game-images"] as const;
const adminLoginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
  rememberMe: z.boolean().optional().default(false),
});
const launcherHwidResetSchema = z.object({
  licenseKey: z.string().regex(/^MERLIN-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/),
  hwid: z.string().trim().min(1).max(256),
});
const recoverySecretSchema = z.string().trim().refine(isValidRecoverySecret, {
  message: "Use 4 a 8 caracteres, sem espacos.",
});
const planTierSchema = z.enum(["bronze", "prata", "ouro"]);
const billingPlanPeriodSchema = z.enum(["monthly", "semiannual", "annual"]);
const billingPlanPaymentMethodSchema = z.enum(["card", "pix"]);
const subscriptionPlanChangeSchema = z.object({
  targetTier: planTierSchema,
  targetPeriod: billingPlanPeriodSchema,
});
const billingPlanPriceUpsertSchema = z.object({
  prices: z.array(z.object({
    paymentMethod: billingPlanPaymentMethodSchema,
    planTier: planTierSchema,
    billingPeriod: billingPlanPeriodSchema,
    priceId: z.string().trim().optional().nullable(),
    amountCents: z.number().int().min(0).optional().nullable(),
    currency: z.string().trim().min(3).max(3).optional().default("brl"),
    active: z.boolean().optional().default(true),
  })).max(24),
});
const updateLicenseSchema = z.object({
  name: z.string().min(1),
  contact: z.string().min(1).optional(),
  contactType: z.enum(["phone", "email", "discord"]).optional().default("phone"),
  phone: z.string().min(1).optional(),
  recoveryPin: recoverySecretSchema.optional(),
  expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hwid: z.string().trim().optional().nullable(),
  planTier: planTierSchema.nullable().optional(),
}).refine((value) => Boolean(value.contact || value.phone), {
  message: "Contact is required",
  path: ["contact"],
});
const updateTestLicenseSchema = z.object({
  name: z.string().trim().min(1),
  normalActivationLimit: z.number().int().min(0).max(9999),
  premiumActivationLimit: z.number().int().min(0).max(9999),
});
const publicAccessKeySchema = z.object({
  name: z.string().trim().min(1),
  contact: z.string().trim().min(1),
  contactType: z.literal("email"),
  recoveryPin: recoverySecretSchema,
  acceptedRecoveryNotice: z.boolean(),
});

async function handleStripeWebhook(c: AppContext) {
  const rawBody = await c.req.text();
  const event = await parseAndVerifyStripeWebhook(c, rawBody);
  const result = await processStripeWebhookEvent(c, event);
  return c.json({ received: true, ...result }, 200);
}

async function handleMercadoPagoWebhook(c: AppContext) {
  const rawBody = await c.req.text();
  const event = await parseAndVerifyMercadoPagoWebhook(c, rawBody);
  const result = await processMercadoPagoWebhookEvent(c, event);
  return c.json({ received: true, ...result }, 200);
}
const publicAccessKeyRecoverySchema = z.object({
  contact: z.string().trim().min(1),
  contactType: z.literal("email"),
  recoveryPin: recoverySecretSchema,
});
const publicSignupSettingsSchema = z.object({
  enabled: z.boolean(),
  durationAmount: z.number().int().positive().optional().default(30),
  durationUnit: z.enum(["days", "weeks", "months", "years"]).optional().default("days"),
  isLifetime: z.boolean(),
  billing: z.object({
    billingEnabled: z.boolean(),
    plansEnabled: z.boolean().optional().default(false),
    monthlyEnabled: z.boolean(),
    semiannualEnabled: z.boolean().optional().default(false),
    annualEnabled: z.boolean().optional().default(false),
    lifetimeEnabled: z.boolean(),
    pixEnabled: z.boolean().optional().default(false),
    pixMonthlyEnabled: z.boolean().optional().default(true),
    pixSemiannualEnabled: z.boolean().optional().default(false),
    pixAnnualEnabled: z.boolean().optional().default(true),
    pixLifetimeEnabled: z.boolean().optional().default(true),
    monthlyCardTrialEnabled: z.boolean().optional().default(false),
    monthlyCardTrialDays: z.number().int().min(1).max(730).optional().default(30),
    stagingEmailDeliveryEnabled: z.boolean().optional().default(false),
    premiumCatalogCutoffAt: z.string().datetime().nullable().optional(),
    monthlyPriceId: z.string().trim().optional().default(""),
    annualPriceId: z.string().trim().optional().default(""),
    lifetimePriceId: z.string().trim().optional().default(""),
    pixAnnualPriceId: z.string().trim().optional().default(""),
    pixLifetimePriceId: z.string().trim().optional().default(""),
  }).optional(),
});
const publicCheckoutSchema = z.object({
  name: z.string().trim().min(1),
  contact: z.string().trim().email(),
  recoveryPin: recoverySecretSchema,
  acceptedRecoveryNotice: z.boolean(),
  planType: z.enum(["monthly", "semiannual", "annual", "lifetime"]),
  planTier: planTierSchema.optional().nullable(),
});
const publicPixOrderSchema = publicCheckoutSchema.extend({
  mercadoPagoDeviceId: mercadoPagoDeviceIdSchema.optional(),
});
const publicPixOrderStatusParamsSchema = z.object({
  paymentIntentId: z.string().trim().min(1),
});
const publicCheckoutStatusQuerySchema = z.object({
  session_id: z.string().trim().min(1),
});
const publicCheckoutStatusByEmailSchema = z.object({
  email: z.string().trim().email(),
});
const publicBillingPortalSchema = z.object({
  email: z.string().trim().email(),
});
const publicAccessMeSchema = z.object({
  email: z.string().trim().email(),
  recoveryPin: recoverySecretSchema,
});

async function createExpiredCardRenewalCheckout(c: any, license: Awaited<ReturnType<typeof getLicense>>) {
  if (!isEligibleForExpiredCardRenewal(license)) {
    throw new HTTPException(409, { message: "Esta licenca nao esta elegivel para renovacao por cartao." });
  }

  return createPublicStripeCheckout(c, {
    name: license.name,
    contact: license.contact,
    recoveryPin: "",
    acceptedRecoveryNotice: true,
    planType: license.access_type === "annual_subscription" ? "annual"
      : license.access_type === "semiannual_subscription" || license.access_type === "semiannual_manual" ? "semiannual" : "monthly",
    planTier: normalizeStoredPlanTier(license.plan_tier || "ouro", "ouro"),
  }, { reactivationLicenseId: license.id });
}
const manifestSourceSettingsSchema = z.object({
  primarySource: z.enum(MANIFEST_PRIMARY_SOURCES),
});
const launcherUpdatePolicySettingsSchema = z.object({
  automaticUpdatesEnabled: z.boolean(),
});
const catalogEnrichmentQueueSettingsSchema = z.object({
  paused: z.boolean(),
});
const catalogEnrichmentJobActionSchema = z.object({
  action: z.enum(["pause", "resume", "reprocess", "delete"]),
});
const catalogEnrichmentBulkActionSchema = z.object({
  action: z.enum(["pause", "resume", "reprocess", "delete"]),
  appIds: z.array(z.string().regex(/^\d+$/)).min(1).max(500),
});
const publicAccessSessionSchema = publicAccessMeSchema.extend({
  rememberDevice: z.boolean().optional().default(false),
});
const publicAccessUpgradeStatusQuerySchema = z.object({
  session_id: z.string().trim().min(1),
});
const overrideUploadInitSchema = z.object({
  appId: z.string().regex(/^\d+$/),
  kind: z.enum(["manifest", "fix"]),
  filename: z.string().min(1),
  sizeBytes: z.number().int().positive(),
});
const merlinUpdateUploadInitSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  filename: z.string().min(1),
  sizeBytes: z.number().int().positive(),
});
const premiumGameUploadInitSchema = z.object({
  appId: z.string().regex(/^\d+$/),
  filename: z.string().min(1),
  sizeBytes: z.number().int().positive(),
});
const overrideUploadAbortSchema = z.object({
  appId: z.string().regex(/^\d+$/),
  kind: z.enum(["manifest", "fix"]),
  uploadId: z.string().min(1),
  objectKey: z.string().min(1),
});
const merlinUpdateUploadAbortSchema = z.object({
  uploadId: z.string().min(1),
  objectKey: z.string().min(1),
});
const premiumGameUploadAbortSchema = z.object({
  appId: z.string().regex(/^\d+$/),
  uploadId: z.string().min(1),
  objectKey: z.string().min(1),
});
const activationGenerateSchema = z.object({
  appId: z.string().regex(/^\d+$/),
  steamAccountId: z.string().regex(/^\d+$/).optional(),
});
const activationDownloadQuerySchema = z.object({
  appid: z.string().regex(/^\d+$/),
});
const premiumActivationRequestSchema = z.object({
  appId: z.string().regex(/^\d+$/),
  retryGrantId: z.coerce.number().int().positive().optional(),
  operationId: z.string().regex(/^[a-zA-Z0-9_-]{8,120}$/).optional(),
});
const premiumThirdPartyActivationRequestSchema = z.object({
  appId: z.string().regex(/^\d+$/),
  reservationId: z.number().int().positive().optional(),
  tokenReq: z.string().trim().min(1),
});
const premiumActivationEventSchema = z.object({
  appId: z.string().regex(/^\d+$/),
  reservationId: z.number().int().positive().optional(),
  activationType: z.enum(["steam_ticket", "third_party"]).optional(),
  stage: z.string().trim().min(1).max(80),
  reason: z.string().trim().min(1).max(120).optional(),
  message: z.string().trim().max(1000).optional(),
  cooldownApplied: z.boolean().optional(),
});
const premiumGameCreateSchema = z.object({
  appId: z.string().regex(/^\d+$/),
  name: z.string().min(1).optional(),
  coverUrl: z.string().url().nullable().optional(),
  archiveKey: z.string().min(1).optional(),
  installSubpath: z.string().min(1).optional(),
  activationType: z.enum(["steam_ticket", "third_party"]).optional(),
  launchExecutablePath: z.string().min(1).nullable().optional(),
  activationLimit: z.number().int().positive().optional(),
  activationCooldownHours: z.number().int().min(24).nullable().optional(),
  accessBronzeEnabled: z.boolean().optional(),
  accessPrataEnabled: z.boolean().optional(),
  accessOuroEnabled: z.boolean().optional(),
  featured: z.boolean().optional(),
  enabled: z.boolean().optional(),
  comingSoon: z.boolean().optional(),
});
const premiumGameUpdateSchema = z.object({
  name: z.string().min(1).nullable().optional(),
  coverUrl: z.string().url().nullable().optional(),
  archiveKey: z.string().min(1).nullable().optional(),
  installSubpath: z.string().min(1).nullable().optional(),
  activationType: z.enum(["steam_ticket", "third_party"]).nullable().optional(),
  launchExecutablePath: z.string().min(1).nullable().optional(),
  activationLimit: z.number().int().positive().optional(),
  activationCooldownHours: z.number().int().min(24).nullable().optional(),
  accessBronzeEnabled: z.boolean().optional(),
  accessPrataEnabled: z.boolean().optional(),
  accessOuroEnabled: z.boolean().optional(),
  featured: z.boolean().optional(),
  enabled: z.boolean().optional(),
  comingSoon: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0, {
  message: "At least one premium game field must be provided",
});
const premiumGameEarlyAccessSchema = z.object({
  licenseId: z.number().int().positive(),
});
const pollOptionSchema = z.object({
  label: z.string().trim().min(1),
  gameAppId: z.string().trim().regex(/^\d+$/).nullable().optional(),
});
const pollContributionOptionSchema = z.object({
  label: z.string().trim().min(1),
  minAmount: z.number().int().nonnegative().nullable().optional(),
  maxAmount: z.number().int().nonnegative().nullable().optional(),
});
const pollUpsertSchema = z.object({
  type: z.enum(["basic", "game_request"]),
  question: z.string().trim().min(1),
  status: z.enum(["draft", "open", "closed"]).optional(),
  currencyCode: z.string().trim().regex(/^[A-Za-z]{3}$/).nullable().optional(),
  options: z.array(pollOptionSchema).min(2).max(3),
  contributionOptions: z.array(pollContributionOptionSchema).max(4).nullable().optional(),
});
const pollVoteSchema = z.object({
  optionId: z.number().int().positive().nullable().optional(),
  contributionOptionId: z.number().int().positive().nullable().optional(),
  contributionSkipped: z.boolean().nullable().optional(),
});
const publicFeedbackUpdateSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  enabled: z.boolean().optional(),
});
const announcementBodySchema = z.object({
  internalName: z.string().trim().min(1).max(140),
  title: z.string().trim().min(1).max(180),
  bodyText: z.string().trim().min(1).max(3000),
  active: z.boolean().optional().default(false),
  startsAt: z.string().trim().nullable().optional(),
  endsAt: z.string().trim().nullable().optional(),
  frequency: z.enum(["always", "once_per_day", "once"]).optional().default("always"),
  allowDismissForever: z.boolean().optional().default(false),
  removeImage: z.boolean().optional().default(false),
  imageFit: z.enum(["cover", "contain"]).optional().default("cover"),
  imagePositionX: z.coerce.number().int().min(0).max(100).optional().default(50),
  imagePositionY: z.coerce.number().int().min(0).max(100).optional().default(50),
  imageCropX: z.coerce.number().min(0).max(100).nullable().optional(),
  imageCropY: z.coerce.number().min(0).max(100).nullable().optional(),
  imageCropWidth: z.coerce.number().min(0).max(100).nullable().optional(),
  imageCropHeight: z.coerce.number().min(0).max(100).nullable().optional(),
});
const publicPartnerBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  youtubeUrl: z.string().trim().nullable().optional(),
  tiktokUrl: z.string().trim().nullable().optional(),
  twitchUrl: z.string().trim().nullable().optional(),
  sortOrder: z.coerce.number().int().min(0).max(10000).optional().default(0),
  active: z.boolean().optional().default(true),
  removeImage: z.boolean().optional().default(false),
  imageCropX: z.coerce.number().min(0).max(100).nullable().optional(),
  imageCropY: z.coerce.number().min(0).max(100).nullable().optional(),
  imageCropWidth: z.coerce.number().min(0).max(100).nullable().optional(),
  imageCropHeight: z.coerce.number().min(0).max(100).nullable().optional(),
});
const overrideUploadCompleteSchema = overrideUploadAbortSchema.extend({
  filename: z.string().min(1),
  sizeBytes: z.number().int().positive(),
  uploadedParts: z.array(
    z.object({
      partNumber: z.number().int().positive(),
      etag: z.string().min(1),
    }),
  ).min(1),
});
const merlinUpdateUploadCompleteSchema = merlinUpdateUploadAbortSchema.extend({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  filename: z.string().min(1),
  sizeBytes: z.number().int().positive(),
  uploadedParts: z.array(
    z.object({
      partNumber: z.number().int().positive(),
      etag: z.string().min(1),
    }),
  ).min(1),
});
const premiumGameUploadCompleteSchema = premiumGameUploadAbortSchema.extend({
  filename: z.string().min(1),
  sizeBytes: z.number().int().positive(),
  uploadedParts: z.array(
    z.object({
      partNumber: z.number().int().positive(),
      etag: z.string().min(1),
    }),
  ).min(1),
});

function jsonError(message: string, status = 400) {
  return new Response(
    JSON.stringify({
      success: false,
      error: message,
    }),
    {
      status,
      headers: { "content-type": "application/json; charset=utf-8" },
    },
  );
}

function getActivationAssetKey(appId: string) {
  return `${appId}/${appId}.zip`;
}

function getActivationDownloadPath(appId: string) {
  return `/api/activations/download?appid=${encodeURIComponent(appId)}`;
}

function getActivationDownloadUrl(c: any, appId: string) {
  return new URL(getActivationDownloadPath(appId), c.req.url).toString();
}

function getPremiumDownloadPath(appId: string) {
  return `/api/premium/download?appid=${encodeURIComponent(appId)}`;
}

function getPremiumDownloadUrl(c: any, appId: string) {
  return new URL(getPremiumDownloadPath(appId), c.req.url).toString();
}

function getActivationPayload(worker: { payload: unknown } | null, appId: string, steamAccountId: string, c: any) {
  const payload = worker && typeof worker.payload === "object" && worker.payload !== null
    ? worker.payload as Record<string, unknown>
    : null;
  const parsed = payload && typeof payload.parsed === "object" && payload.parsed !== null
    ? payload.parsed as Record<string, unknown>
    : null;

  return {
    appId,
    steamAccountId,
    steamId: typeof parsed?.steamId === "string" ? parsed.steamId : null,
    configSteamUserId: typeof parsed?.configSteamUserId === "string"
      ? parsed.configSteamUserId
      : steamAccountId,
    ticket: typeof parsed?.ticket === "string" ? parsed.ticket : null,
    configIni: typeof payload?.configIni === "string" ? payload.configIni : null,
    archiveFileName: `${appId}.zip`,
    archiveKey: getActivationAssetKey(appId),
    archiveDownloadPath: getActivationDownloadPath(appId),
    archiveDownloadUrl: getActivationDownloadUrl(c, appId),
  };
}

function getPremiumActivationPayload(
  worker: { payload: unknown } | null,
  appId: string,
  steamAccountId: string,
  archiveKey: string,
  c: any,
) {
  const payload = worker && typeof worker.payload === "object" && worker.payload !== null
    ? worker.payload as Record<string, unknown>
    : null;
  const parsed = payload && typeof payload.parsed === "object" && payload.parsed !== null
    ? payload.parsed as Record<string, unknown>
    : null;

  return {
    appId,
    steamAccountId,
    steamId: typeof parsed?.steamId === "string" ? parsed.steamId : null,
    configSteamUserId: typeof parsed?.configSteamUserId === "string"
      ? parsed.configSteamUserId
      : steamAccountId,
    ticket: typeof parsed?.ticket === "string" ? parsed.ticket : null,
    configIni: typeof payload?.configIni === "string" ? payload.configIni : null,
    archiveFileName: `${appId}.zip`,
    archiveKey,
    archiveDownloadPath: getPremiumDownloadPath(appId),
    archiveDownloadUrl: getPremiumDownloadUrl(c, appId),
  };
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown error";
}

function getErrorStatus(error: unknown) {
  const status = typeof (error as { status?: unknown })?.status === "number"
    ? (error as { status: number }).status
    : null;
  return status;
}

function getPremiumWorkerLogPayload(worker: { status: number; ok: boolean; payload: unknown; error: unknown } | null) {
  if (!worker) return null;
  const payload = worker.payload && typeof worker.payload === "object" && !Array.isArray(worker.payload)
    ? worker.payload as Record<string, unknown>
    : null;

  return {
    status: worker.status,
    ok: worker.ok,
    message: typeof payload?.message === "string" ? payload.message : null,
    jobId: typeof payload?.jobId === "string" ? payload.jobId : null,
    exitCode: typeof payload?.exitCode === "number" ? payload.exitCode : null,
    killed: typeof payload?.killed === "boolean" ? payload.killed : null,
    signal: typeof payload?.signal === "string" ? payload.signal : null,
    stdout: typeof payload?.stdout === "string" ? payload.stdout.slice(0, 2000) : null,
    stderr: typeof payload?.stderr === "string" ? payload.stderr.slice(0, 2000) : null,
    error: worker.error,
  };
}

async function writePremiumActivityLog(
  c: any,
  license: { id: number; licenseKey: string; name: string; hwid: string },
  input: {
    action: "premium_activation_success" | "premium_activation_failed";
    status: "success" | "denied";
    appId: string;
    gameName?: string | null;
    reason?: string | null;
    metadata?: Record<string, unknown> | null;
  },
) {
  try {
    await writeUserActivityLog(c, {
      licenseId: license.id,
      licenseKey: license.licenseKey,
      userName: license.name,
      action: input.action,
      status: input.status,
      appId: input.appId,
      gameName: input.gameName ?? null,
      ipAddress: getClientIp(c),
      hwid: license.hwid,
      reason: input.reason ?? null,
      metadata: {
        source: "premium",
        ...(input.metadata || {}),
      },
    });
  } catch (error) {
    console.warn("[premium-activity] failed to write user activity log:", getErrorMessage(error));
  }
}

function maybeRecordPremiumWorkerAlert(
  c: AppContext,
  input: { licenseId: number; appId: string; gameName: string | null; worker: Awaited<ReturnType<typeof callMerlinWorker>>; source: string },
) {
  try {
    c.executionCtx.waitUntil(recordPremiumWorkerFailure(c, input).catch((error) => {
      console.error("[admin-alerts] could not record Steam failure", getErrorMessage(error));
    }));
  } catch (error) {
    console.error("[admin-alerts] could not record Steam failure", getErrorMessage(error));
  }
}

async function callMerlinWorker(c: any, appId: string, steamAccountId: string) {
  const baseUrl = String(c.env.MERLIN_WORKER_URL || "").trim().replace(/\/$/, "");
  const workerToken = String(c.env.MERLIN_WORKER_TOKEN || "").trim();

  if (!baseUrl) {
    throw new HTTPException(500, { message: "MERLIN_WORKER_URL is not configured" });
  }

  if (!workerToken) {
    throw new HTTPException(500, { message: "MERLIN_WORKER_TOKEN is not configured" });
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/ticket-jobs`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${workerToken}`,
      },
      body: JSON.stringify({ appId: Number(appId), steamAccountId }),
    });
  } catch (error) {
    throw new HTTPException(502, {
      message: "Could not reach Merlin worker",
      cause: error,
    });
  }

  const rawText = await response.text();
  let payload: unknown = null;
  try {
    payload = rawText ? JSON.parse(rawText) : null;
  } catch {
    payload = rawText || null;
  }

  const upstreamBodyPreview = rawText && rawText.length > 1000
    ? rawText.slice(0, 1000) + "..."
    : rawText || null;

  return {
    status: response.status,
    ok: response.ok,
    payload,
    error: response.ok
      ? null
      : {
          message: `Merlin worker returned HTTP ${response.status}`,
          upstreamStatus: response.status,
          upstreamStatusText: response.statusText || null,
          upstreamBody: upstreamBodyPreview,
          upstreamServer: response.headers.get("server"),
          upstreamCfRay: response.headers.get("cf-ray"),
    },
  };
}

async function callMerlinWorkerThirdPartyToken(c: any, tokenReq: string) {
  const baseUrl = String(c.env.MERLIN_WORKER_URL || "").trim().replace(/\/$/, "");
  const workerToken = String(c.env.MERLIN_WORKER_TOKEN || "").trim();

  if (!baseUrl) {
    throw new HTTPException(500, { message: "MERLIN_WORKER_URL is not configured" });
  }

  if (!workerToken) {
    throw new HTTPException(500, { message: "MERLIN_WORKER_TOKEN is not configured" });
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/token-jobs-third-party`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${workerToken}`,
      },
      body: JSON.stringify({ tokenReq }),
    });
  } catch (error) {
    throw new HTTPException(502, {
      message: "Could not reach Merlin worker",
      cause: error,
    });
  }

  const rawText = await response.text();
  let payload: unknown = null;
  try {
    payload = rawText ? JSON.parse(rawText) : null;
  } catch {
    payload = rawText || null;
  }

  const upstreamBodyPreview = rawText && rawText.length > 1000
    ? rawText.slice(0, 1000) + "..."
    : rawText || null;

  return {
    status: response.status,
    ok: response.ok,
    payload,
    error: response.ok
      ? null
      : {
          message: `Merlin worker returned HTTP ${response.status}`,
          upstreamStatus: response.status,
          upstreamStatusText: response.statusText || null,
          upstreamBody: upstreamBodyPreview,
          upstreamServer: response.headers.get("server"),
          upstreamCfRay: response.headers.get("cf-ray"),
        },
  };
}

function getPanelIndexRequest(c: any) {
  return new Request(new URL("/index.html", c.req.url).toString(), { method: "GET" });
}

async function servePanelApp(c: any) {
  const response = await c.env.ASSETS.fetch(getPanelIndexRequest(c));
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function serveDownloadApp(c: any) {
  const response = await c.env.ASSETS.fetch(new Request(new URL("/download-assets/index.html", c.req.url).toString(), { method: "GET" }));
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function serveNoStoreAsset(c: any, pathname: string) {
  const response = await c.env.ASSETS.fetch(new Request(new URL(pathname, c.req.url).toString(), { method: "GET" }));
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function isPagePreviewCrawler(c: any) {
  const cf = c.req.raw.cf as { verifiedBotCategory?: string } | undefined;
  const userAgent = String(c.req.header("user-agent") || "").toLowerCase();
  return cf?.verifiedBotCategory === "Page Preview"
    || userAgent.includes("facebookexternalhit")
    || userAgent.includes("facebot");
}

function serveRootPagePreview(c: any) {
  const origin = new URL(c.req.url).origin;
  const downloadUrl = `${origin}/download`;
  const title = "Merlin - Seu próximo jogo começa aqui";
  const description = "Acesse uma biblioteca com grandes jogos e lançamentos através do launcher do Merlin.";
  const imageUrl = `${origin}/download-assets/social/merlin-og-symbol.png`;
  const html = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title>
    <meta name="description" content="${description}">
    <link rel="canonical" href="${downloadUrl}">
    <meta property="og:type" content="website">
    <meta property="og:url" content="${downloadUrl}">
    <meta property="og:title" content="${title}">
    <meta property="og:description" content="${description}">
    <meta property="og:image" content="${imageUrl}">
    <meta property="og:image:alt" content="Merlin">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${title}">
    <meta name="twitter:description" content="${description}">
    <meta name="twitter:image" content="${imageUrl}">
  </head>
  <body>
    <main>
      <h1>${title}</h1>
      <p>${description}</p>
      <p><a href="${downloadUrl}">Abrir o Merlin</a></p>
    </main>
  </body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=300",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}

function sessionPayload(sessionResult: AuthSessionResult | null) {
  if (!sessionResult) {
    return null;
  }

  return {
    authenticated: true,
    admin: {
      id: sessionResult.session.admin_user_id,
      username: sessionResult.session.username,
      role: sessionResult.session.role,
    },
    csrfToken: sessionResult.csrfToken,
    expiresAt: sessionResult.expiresAt,
    absoluteExpiresAt: sessionResult.absoluteExpiresAt,
  };
}

function parseBody<T>(schema: z.ZodSchema<T>, value: unknown) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new HTTPException(400, { message: "Invalid request payload" });
  }
  return parsed.data;
}

function formBoolean(value: unknown, fallback = false) {
  if (value === null || value === undefined) return fallback;
  return String(value) === "true" || String(value) === "1";
}

function formNullableString(value: unknown) {
  const text = String(value || "").trim();
  return text || null;
}

function parseAnnouncementForm(formData: FormData) {
  return parseBody(announcementBodySchema, {
    internalName: String(formData.get("internalName") || ""),
    title: String(formData.get("title") || ""),
    bodyText: String(formData.get("bodyText") || ""),
    active: formBoolean(formData.get("active")),
    startsAt: formNullableString(formData.get("startsAt")),
    endsAt: formNullableString(formData.get("endsAt")),
    frequency: String(formData.get("frequency") || "always"),
    allowDismissForever: formBoolean(formData.get("allowDismissForever")),
    removeImage: formBoolean(formData.get("removeImage")),
    imageFit: String(formData.get("imageFit") || "cover"),
    imagePositionX: String(formData.get("imagePositionX") || "50"),
    imagePositionY: String(formData.get("imagePositionY") || "50"),
    imageCropX: formNullableString(formData.get("imageCropX")),
    imageCropY: formNullableString(formData.get("imageCropY")),
    imageCropWidth: formNullableString(formData.get("imageCropWidth")),
    imageCropHeight: formNullableString(formData.get("imageCropHeight")),
  });
}

function parseHomeContentForm(formData: FormData): HomeContentInput {
  const nullable = (key: string) => formNullableString(formData.get(key));
  return {
    slotType: nullable("slotType"),
    position: nullable("position"),
    appId: nullable("appId"),
    title: nullable("title"),
    description: nullable("description"),
    secondaryText: nullable("secondaryText"),
    displayLabel: nullable("displayLabel"),
    imageMode: nullable("imageMode"),
    imagePositionX: nullable("imagePositionX"),
    imagePositionY: nullable("imagePositionY"),
    imageZoom: nullable("imageZoom"),
    primaryAction: nullable("primaryAction"),
    secondaryAction: nullable("secondaryAction"),
    enabled: String(formData.get("enabled") || "true") === "true",
    removeImage: String(formData.get("removeImage") || "false") === "true",
  };
}

function parseReleaseNoteForm(formData: FormData): ReleaseNoteInput {
  let localizations: unknown = [];
  try {
    localizations = JSON.parse(String(formData.get("localizations") || "[]"));
  } catch {
    throw new HTTPException(400, { message: "Conteúdo multilíngue inválido." });
  }
  if (!Array.isArray(localizations)) {
    throw new HTTPException(400, { message: "Conteúdo multilíngue inválido." });
  }
  return {
    version: String(formData.get("version") || ""),
    type: String(formData.get("type") || "standard"),
    published: formBoolean(formData.get("published")),
    publishedAt: formNullableString(formData.get("publishedAt")),
    removeHeroAsset: formBoolean(formData.get("removeHeroAsset")),
    localizations,
  };
}

function parsePublicPartnerForm(formData: FormData) {
  return parseBody(publicPartnerBodySchema, {
    name: String(formData.get("name") || ""),
    youtubeUrl: formNullableString(formData.get("youtubeUrl")),
    tiktokUrl: formNullableString(formData.get("tiktokUrl")),
    twitchUrl: formNullableString(formData.get("twitchUrl")),
    sortOrder: String(formData.get("sortOrder") || "0"),
    active: formBoolean(formData.get("active"), true),
    removeImage: formBoolean(formData.get("removeImage")),
    imageCropX: formNullableString(formData.get("imageCropX")),
    imageCropY: formNullableString(formData.get("imageCropY")),
    imageCropWidth: formNullableString(formData.get("imageCropWidth")),
    imageCropHeight: formNullableString(formData.get("imageCropHeight")),
  });
}

function getPublicBillingPayload(c: AppContext, billing: Awaited<ReturnType<typeof getBillingSettings>>) {
  const mapPrice = (price: typeof billing.prices.monthly) => price
    ? {
        productName: price.productName,
        amountCents: price.amountCents,
        currency: price.currency,
        recurringInterval: price.recurringInterval,
        recurringIntervalCount: price.recurringIntervalCount,
        active: price.active,
        syncedAt: price.syncedAt,
        stale: price.stale,
      }
    : null;

  const pixRuntimeAvailable = isMercadoPagoPixAvailable(c);
  const pixMonthlyAvailable = pixRuntimeAvailable && billing.pixEnabled && billing.monthlyEnabled && billing.pixMonthlyEnabled;
  const pixSemiannualAvailable = pixRuntimeAvailable && billing.pixEnabled && billing.semiannualEnabled && billing.pixSemiannualEnabled;
  const pixAnnualAvailable = pixRuntimeAvailable && billing.pixEnabled && billing.annualEnabled && billing.pixAnnualEnabled;
  const pixLifetimeAvailable = pixRuntimeAvailable && billing.pixEnabled && billing.lifetimeEnabled && billing.pixLifetimeEnabled;

  return {
    billingEnabled: billing.billingEnabled,
    plansEnabled: billing.plansEnabled,
    monthlyEnabled: billing.monthlyEnabled,
    semiannualEnabled: billing.semiannualEnabled,
    annualEnabled: billing.annualEnabled,
    lifetimeEnabled: billing.lifetimeEnabled,
    monthlyCardTrial: {
      enabled: billing.monthlyCardTrialEnabled,
      days: billing.monthlyCardTrialDays,
    },
    paymentMethods: {
      card: true,
      pix: pixMonthlyAvailable || pixSemiannualAvailable || pixAnnualAvailable || pixLifetimeAvailable,
      pixMonthly: pixMonthlyAvailable,
      pixSemiannual: pixSemiannualAvailable,
      pixAnnual: pixAnnualAvailable,
      pixLifetime: pixLifetimeAvailable,
    },
    prices: {
      monthly: mapPrice(billing.prices.monthly),
      annual: mapPrice(billing.prices.annual),
      lifetime: mapPrice(billing.prices.lifetime),
      pixAnnual: mapPrice(billing.prices.pixAnnual),
      pixLifetime: mapPrice(billing.prices.pixLifetime),
    },
  };
}

function queuePublicEmail(c: { executionCtx: { waitUntil(task: Promise<unknown>): void } }, label: string, task: Promise<unknown>) {
  c.executionCtx.waitUntil(task.catch((error) => {
    console.warn(`[public-email] ${label} failed`, error instanceof Error ? error.message : error);
  }));
}

function parseLicenseId(raw: string) {
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new HTTPException(400, { message: "Invalid license id" });
  }
  return value;
}

function sanitizeOverrideFilename(fileName: string) {
  const normalized = String(fileName || "")
    .trim()
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .pop() || "";

  const safe = normalized
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");

  if (!safe) {
    throw new HTTPException(400, { message: "Invalid file name" });
  }

  return safe;
}

function detectUploadContentType(fileName: string) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".zip")) return "application/zip";
  if (lower.endsWith(".rar")) return "application/vnd.rar";
  return "application/octet-stream";
}

function formatUploadSize(bytes: number) {
  const value = Number(bytes) || 0;
  if (value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  const amount = value / (1024 ** index);
  return `${amount >= 100 || index === 0 ? Math.round(amount) : amount.toFixed(1)} ${units[index]}`;
}

const OVERRIDE_UPLOAD_PART_SIZE = 16 * 1024 * 1024;
const MERLIN_UPDATE_OBJECT_KEY = "_updates/Merlin-Setup-latest.exe";
const MERLIN_UPDATE_LATEST_JSON_KEY = "_updates/latest.json";
const PUBLIC_UPDATE_LATEST_URL = "https://api-merlin.com/api/updates/latest";
const PUBLIC_UPDATE_DOWNLOAD_URL = "https://api-merlin.com/api/updates/download";

function resolveOverrideUploadTarget(appId: string, kind: "manifest" | "fix", uploadName: string, environment?: string) {
  if (!/^\d+$/.test(appId)) {
    throw new HTTPException(400, { message: "Informe um appId numerico valido." });
  }

  const safeName = sanitizeOverrideFilename(uploadName);
  const lowerName = safeName.toLowerCase();
  const isZip = lowerName.endsWith(".zip");
  const isRar = lowerName.endsWith(".rar");

  if (kind === "manifest" && !isZip) {
    throw new HTTPException(400, { message: "Manifest override aceita apenas arquivos .zip." });
  }

  if (kind === "fix" && !isZip && !isRar) {
    throw new HTTPException(400, { message: "Fix override aceita arquivos .zip ou .rar." });
  }

  const folder = kind === "manifest" ? "manifests" : "fixes";
  return {
    safeName,
    folder,
    objectKey: `${appId}/${folder}/${environment === "staging" && appId === SPECIAL_CORRECTION_APP_ID ? "_staging/" : ""}${safeName}`,
  };
}

function sanitizeMerlinUpdateFilename(fileName: string) {
  const safeName = sanitizeOverrideFilename(fileName);
  if (!/\.exe$/i.test(safeName)) {
    throw new HTTPException(400, { message: "O instalador do Merlin deve ser um arquivo .exe." });
  }
  return safeName;
}

function resolvePremiumGameUploadTarget(appId: string, uploadName: string) {
  if (!/^\d+$/.test(appId)) {
    throw new HTTPException(400, { message: "Informe um appId numerico valido." });
  }

  const safeName = sanitizeOverrideFilename(uploadName);
  if (!/\.zip$/i.test(safeName)) {
    throw new HTTPException(400, { message: "Premium activation aceita apenas arquivos .zip." });
  }

  return {
    safeName,
    objectKey: `${appId}/${appId}.zip`,
  };
}

function buildMerlinUpdateMetadata(version: string, filename: string, sizeBytes: number) {
  return {
    version,
    filename,
    sizeBytes,
    sizeLabel: formatUploadSize(sizeBytes),
    objectKey: MERLIN_UPDATE_OBJECT_KEY,
    latestUrl: PUBLIC_UPDATE_LATEST_URL,
    downloadUrl: PUBLIC_UPDATE_DOWNLOAD_URL,
    publishedAt: new Date().toISOString(),
  };
}

async function readMerlinUpdateMetadata(env: AppBindings) {
  const object = await env.MERLIN_FILES.get(MERLIN_UPDATE_LATEST_JSON_KEY);
  if (!object) return null;

  const raw = await object.text();
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.version !== "string" || typeof parsed.downloadUrl !== "string") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function validateOverrideUploadObjectKey(appId: string, kind: "manifest" | "fix", objectKey: string, environment?: string) {
  const normalized = String(objectKey || "").trim().replace(/\\/g, "/");
  if (!normalized || normalized.includes("..") || normalized.startsWith("/")) {
    throw new HTTPException(400, { message: "Invalid override object key" });
  }

  const folder = kind === "manifest" ? "manifests" : "fixes";
  const expectedPrefix = `${appId}/${folder}/${environment === "staging" && appId === SPECIAL_CORRECTION_APP_ID ? "_staging/" : ""}`;
  if (!normalized.startsWith(expectedPrefix)) {
    throw new HTTPException(400, { message: "Invalid override object key" });
  }

  const safeName = sanitizeOverrideFilename(normalized.slice(expectedPrefix.length));
  const canonical = `${expectedPrefix}${safeName}`;
  if (canonical !== normalized) {
    throw new HTTPException(400, { message: "Invalid override object key" });
  }

  return resolveOverrideUploadTarget(appId, kind, safeName, environment);
}

function validatePremiumGameUploadObjectKey(appId: string, objectKey: string) {
  const normalizedAppId = String(appId || "").trim();
  if (!/^\d+$/.test(normalizedAppId)) {
    throw new HTTPException(400, { message: "Invalid appId" });
  }

  const normalized = String(objectKey || "").trim().replace(/\\/g, "/");
  if (!normalized || normalized.includes("..") || normalized.startsWith("/")) {
    throw new HTTPException(400, { message: "Invalid premium activation object key" });
  }

  const target = resolvePremiumGameUploadTarget(normalizedAppId, `${normalizedAppId}.zip`);
  if (normalized !== target.objectKey) {
    throw new HTTPException(400, { message: "Invalid premium activation object key" });
  }

  return target;
}

async function handleProtectedPage(c: any) {
  const session = await readAdminSession(c, { touch: false, rotate: false });
  if (!session) {
    clearAdminSessionCookie(c);
    return c.redirect("/login", 302);
  }

  return servePanelApp(c);
}

app.get("/login", async (c) => {
  const session = await readAdminSession(c, { touch: false, rotate: false });
  if (session) {
    return c.redirect("/overview", 302);
  }

  clearAdminSessionCookie(c);
  return servePanelApp(c);
});

app.get("/", (c) => {
  if (isPagePreviewCrawler(c)) {
    return serveRootPagePreview(c);
  }
  return c.redirect("/download", 302);
});

app.get("/download", (c) => serveDownloadApp(c));
app.get("/votacao", (c) => serveNoStoreAsset(c, "/votacao/index.html"));
app.get("/votacao/", (c) => serveNoStoreAsset(c, "/votacao/index.html"));
app.get("/api/public/votacao/games", getCommunityVoting);
app.post("/api/public/votacao/votes", postCommunityVote);
app.post("/api/public/votacao/votes/remove", removeCommunityVote);
app.get("/checkout", (c) => {
  const target = new URL(c.req.url);
  target.pathname = "/download";
  return c.redirect(target.toString(), 302);
});
app.get("/download-assets/assets/app.js", (c) => serveNoStoreAsset(c, "/download-assets/assets/app.js"));
app.get("/download-assets/assets/app.css", (c) => serveNoStoreAsset(c, "/download-assets/assets/app.css"));
app.get("/admin-alerts/sw.js", (c) => serveNoStoreAsset(c, "/admin-alerts/sw.js"));
app.get("/admin-alerts/manifest.webmanifest", (c) => serveNoStoreAsset(c, "/admin-alerts/manifest.webmanifest"));

for (const route of pageRoutes) {
  app.get(route, handleProtectedPage);
}

app.post("/panel-api/auth/login", async (c) => {
  try {
    const body = parseBody(adminLoginSchema, await c.req.json());
    const session = await loginAdminUser(c, body.username, body.password, { rememberMe: body.rememberMe });
    setAdminSessionCookie(c, session.token, session.cookieMaxAge);
    return c.json(sessionPayload(session), 200);
  } catch (error) {
    if (error instanceof HTTPException && error.status === 400) {
      return c.json({ success: false, error: "Informe usuario e senha." }, 400);
    }
    if (error instanceof HTTPException && error.status === 401) {
      clearAdminSessionCookie(c);
      return c.json({ success: false, error: "Usuario ou senha invalidos." }, 401);
    }
    throw error;
  }
});

app.get("/panel-api/auth/session", async (c) => {
  const session = await readAdminSession(c, { touch: false, rotate: false });
  if (!session) {
    clearAdminSessionCookie(c);
    return c.json({ success: false, error: "Sessao expirada. Faca login novamente." }, 401);
  }

  return c.json(sessionPayload(session), 200);
});

app.post("/panel-api/auth/logout", async (c) => {
  try {
    await requireAdminSession(c, { mutate: true });
  } catch {
    clearAdminSessionCookie(c);
    return c.json({ success: true }, 200);
  }

  await logoutAdminSession(c);
  return c.json({ success: true }, 200);
});

app.get("/panel-api/alerts", async (c) => {
  await requireAdminSession(c);
  c.header("Cache-Control", "no-store");
  return c.json(await listAdminAlerts(c, {
    status: c.req.query("status"),
    type: c.req.query("type"),
    limit: Number(c.req.query("limit") || "50"),
    offset: Number(c.req.query("offset") || "0"),
  }), 200);
});

app.get('/panel-api/service-status', async c => {
  await requireAdminSession(c);
  if (c.env.STATUS_V1 !== '1' || !c.env.STATUS_COORDINATOR) return c.json({ enabled: false }, 200);
  const stub = c.env.STATUS_COORDINATOR.get(c.env.STATUS_COORDINATOR.idFromName('global'));
  return stub.fetch('https://status.internal/admin');
});

app.post('/panel-api/service-status/corrections-source', async c => {
  await requireAdminSession(c, { mutate: true });
  if (c.env.STATUS_V1 !== '1' || !c.env.STATUS_COORDINATOR) return c.json({ enabled: false }, 404);
  let payload: unknown;
  try { payload = await c.req.json(); } catch { return c.json({ error: 'Invalid request' }, 400); }
  const parsed = z.object({ enabled: z.boolean() }).strict().safeParse(payload);
  if (!parsed.success) return c.json({ error: 'Invalid request' }, 400);
  const stub = c.env.STATUS_COORDINATOR.get(c.env.STATUS_COORDINATOR.idFromName('global'));
  return stub.fetch('https://status.internal/corrections-source', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(parsed.data) });
});

app.get('/api/service-status', async c => {
  if (c.env.STATUS_V1 !== '1' || !c.env.STATUS_COORDINATOR) {
    c.header('Access-Control-Allow-Origin', '*');
    return c.json({ enabled: false }, 200);
  }
  const stub = c.env.STATUS_COORDINATOR.get(c.env.STATUS_COORDINATOR.idFromName('global'));
  const response = await stub.fetch('https://status.internal/snapshot');
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', '*');
  return new Response(response.body, { status: response.status, headers });
});

app.get('/api/service-status/ws', async c => {
  if (c.env.STATUS_V1 !== '1' || !c.env.STATUS_COORDINATOR) return c.json({ enabled: false }, 404);
  const limiter = (c.env as typeof c.env & { MANIFESTS_RATE_LIMITER?: { limit(input: { key: string }): Promise<{ success: boolean }> } }).MANIFESTS_RATE_LIMITER;
  if (!limiter || !(await limiter.limit({ key: `status-ws:${c.req.header('cf-connecting-ip') || 'unknown'}` })).success) return c.json({ ok: false }, 429);
  const stub = c.env.STATUS_COORDINATOR.get(c.env.STATUS_COORDINATOR.idFromName('global'));
  return stub.fetch(new Request('https://status.internal/ws', c.req.raw));
});

app.post('/api/service-status/evidence', async c => {
  if (c.env.STATUS_V1 !== '1' || !c.env.STATUS_COORDINATOR) return c.json({ enabled: false }, 404);
  const license = await requireLauncherLicense(c);
  const limiter = (c.env as typeof c.env & { MANIFESTS_RATE_LIMITER?: { limit(input: { key: string }): Promise<{ success: boolean }> } }).MANIFESTS_RATE_LIMITER;
  if (!limiter || !(await limiter.limit({ key: `status-evidence:${license.id}` })).success) return c.json({ ok: false }, 429);
  let payload: unknown;
  try { payload = await c.req.json(); } catch { return c.json({ ok: false }, 400); }
  const schema = z.object({ appId: z.string().regex(/^\d{1,16}$/), operation: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), status: z.number().int().refine(value => value === 429 || (value >= 500 && value <= 599)) }).strict();
  const parsed = schema.safeParse(payload);
  if (!parsed.success) return c.json({ ok: false }, 400);
  const stub = c.env.STATUS_COORDINATOR.get(c.env.STATUS_COORDINATOR.idFromName('global'));
  return stub.fetch('https://status.internal/evidence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ feature: 'corrections', source: 'ryuu', result: 'failure', subject: parsed.data.appId, operation: parsed.data.operation, trusted: false }) });
});

app.get("/panel-api/alerts/push-config", async (c) => {
  await requireAdminSession(c);
  c.header("Cache-Control", "no-store");
  return c.json(adminPushConfig(c.env), 200);
});

app.post("/panel-api/alerts/push-subscriptions", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const subscription = validateAdminPushSubscription(await c.req.json());
  await saveAdminPushSubscription(c, session.session.admin_user_id, subscription);
  return c.json({ success: true }, 200);
});

app.delete("/panel-api/alerts/push-subscriptions", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const body = await c.req.json() as { endpoint?: unknown };
  if (typeof body?.endpoint !== "string" || body.endpoint.length > 2048) {
    throw new HTTPException(400, { message: "Endpoint push inválido." });
  }
  await removeAdminPushSubscription(c, session.session.admin_user_id, body.endpoint);
  return c.json({ success: true }, 200);
});

app.get("/panel-api/alerts/:id", async (c) => {
  await requireAdminSession(c);
  const alert = await getAdminAlert(c, c.req.param("id"));
  if (!alert) throw new HTTPException(404, { message: "Alerta não encontrado." });
  c.header("Cache-Control", "no-store");
  return c.json({ alert }, 200);
});

app.post("/panel-api/alerts/:id/status", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const body = await c.req.json() as { status?: unknown };
  if (body?.status !== "acknowledged" && body?.status !== "resolved") {
    throw new HTTPException(400, { message: "Status de alerta inválido." });
  }
  const changed = await updateAdminAlertStatus(c, c.req.param("id"), body.status, session.session.admin_user_id);
  if (!changed) throw new HTTPException(409, { message: "O alerta já mudou de status. Atualize a lista." });
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: `admin_alert_${body.status}`,
    entityType: "admin_alert",
    entityId: c.req.param("id"),
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json({ success: true }, 200);
});

app.get("/panel-api/community-voting/summary", async (c) => {
  await requireAdminSession(c);
  const [votes, networkClaims] = await Promise.all([
    c.env.merlin_db.prepare("SELECT COUNT(*) AS total FROM community_game_votes").first<{ total: number }>(),
    c.env.merlin_db.prepare("SELECT COUNT(*) AS total FROM community_vote_ip_claims").first<{ total: number }>(),
  ]);
  c.header("Cache-Control", "no-store");
  return c.json({ votes: votes?.total ?? 0, networkClaims: networkClaims?.total ?? 0 }, 200);
});

app.post("/panel-api/community-voting/reset", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const body = await c.req.json().catch(() => null);
  if (body?.confirm !== "RESETAR VOTACAO") {
    throw new HTTPException(400, { message: "Confirmacao do reset invalida." });
  }

  const [votes, networkClaims] = await c.env.merlin_db.batch([
    c.env.merlin_db.prepare("DELETE FROM community_game_votes"),
    c.env.merlin_db.prepare("DELETE FROM community_vote_ip_claims"),
  ]);
  if (!votes || !networkClaims) {
    throw new HTTPException(500, { message: "Falha ao resetar a votacao." });
  }
  const removedVotes = votes.meta.changes;
  const removedNetworkClaims = networkClaims.meta.changes;
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "community_voting_reset",
    entityType: "community_voting",
    metadata: { removedVotes, removedNetworkClaims },
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  c.header("Cache-Control", "no-store");
  return c.json({ success: true, removedVotes, removedNetworkClaims }, 200);
});

const userActivityQuery = z.object({
  limit: z.coerce.number().int().min(1).max(250).optional(),
  action: z.string().trim().max(80).optional(),
  status: z.string().trim().max(20).optional(),
  search: z.string().trim().max(160).optional(),
  from: z.iso.datetime({ precision: 3 }).optional(),
  to: z.iso.datetime({ precision: 3 }).optional(),
  beforeAt: z.iso.datetime({ precision: 3 }).optional(),
  beforeId: z.coerce.number().int().positive().optional(),
}).superRefine(({ from, to, beforeAt, beforeId }, ctx) => {
  if (Boolean(from) !== Boolean(to) || (from && to &&
      (from >= to || Date.parse(to) - Date.parse(from) > 7 * 24 * 60 * 60 * 1000))) {
    ctx.addIssue({ code: "custom", path: ["to"], message: "Selecione um período de até sete dias." });
  }
  if (Boolean(beforeAt) !== Boolean(beforeId)) {
    ctx.addIssue({ code: "custom", path: ["beforeId"], message: "Cursor de paginação inválido." });
  }
});

app.get("/panel-api/user-activity", async (c) => {
  await requireAdminSession(c);
  const query = parseBody(userActivityQuery, c.req.query());
  return c.json(await listUserActivityLogs(c, query));
});
app.get("/panel-api/usage-analytics", async (c) => {
  await requireAdminSession(c);
  const expiryDays = Number(c.req.query("expiryDays") || "30");
  const includeAutoRenewing = c.req.query("includeAutoRenewing") === "true";
  return c.json(await getUsageAnalytics(c, { expiryDays, includeAutoRenewing }), 200);
});
app.get("/panel-api/audit-logs", async (c) => {
  await requireAdminSession(c);
  const limit = Number(c.req.query("limit") || "100");
  const adminUserIdRaw = c.req.query("adminUserId");
  const adminUserId = adminUserIdRaw && /^\d+$/.test(adminUserIdRaw) ? Number(adminUserIdRaw) : null;
  const action = c.req.query("action")?.trim() || undefined;
  const search = c.req.query("search")?.trim() || undefined;
  const logs = await listAdminAuditLogs(c, { limit, adminUserId, action, search });
  return c.json({ logs }, 200);
});
app.get("/panel-api/security/blocked-ips", async (c) => {
  await requireAdminSession(c);
  const includeHistory = c.req.query("includeHistory") === "true";
  const blockedIps = await listBlockedIps(c, includeHistory);
  return c.json({ blockedIps }, 200);
});

app.post("/panel-api/security/blocked-ips/:id/unblock", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    throw new HTTPException(400, { message: "Invalid blocked IP id" });
  }

  const unblocked = await unblockBlockedIp(c, id, {
    adminUserId: session.session.admin_user_id,
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });

  return c.json({ blockedIp: unblocked }, 200);
});
app.get("/panel-api/overrides", async (c) => {
  await requireAdminSession(c);
  const overrides = await readOverrides(c.env);
  return c.json({ overrides }, 200);
});

app.get("/panel-api/premium/wishlist", async (c) => {
  c.header('Cache-Control','no-store');
  await requireAdminSession(c);
  const beforeId = c.req.query("beforeId");
  const result = await listAdminPremiumWishes(c, c.req.query("appId"), beforeId === undefined ? undefined : Number(beforeId));
  return c.json(result, 200);
});

app.get('/panel-api/premium/notifications',async c=>{
  c.header('Cache-Control','no-store');
  await requireAdminSession(c);
  const before=c.req.query('beforeId');
  return c.json(await listAdminPremiumNotifications(c,{
    appId:c.req.query('appId'),kind:c.req.query('kind'),status:c.req.query('status'),
    beforeId:before===undefined?undefined:Number(before),
  }));
});

app.post('/panel-api/premium/activations/:id/retry',async c=>{
  const session = await requireAdminSession(c,{mutate:true});
  const id = Number(c.req.param('id'));
  const body = parseBody(z.object({confirmedFailure:z.boolean().optional()}),await c.req.json());
  if(!Number.isSafeInteger(id)||id<1) throw new HTTPException(400,{message:'Ativação inválida.'});
  const activation = await c.env.merlin_db.prepare('SELECT status FROM premium_activations WHERE id=?').bind(id).first<{status:string}>();
  if(!activation) throw new HTTPException(404,{message:'Ativação não encontrada.'});
  let retry:unknown;
  if(activation.status!=='active') {
    if(body.confirmedFailure!==true) throw new HTTPException(409,{message:'Confirme pelo suporte que a tentativa não funcionou.'});
    const result=await c.env.merlin_db.prepare(`UPDATE premium_operations SET status='failed',updated_at=?
      WHERE reservation_id=? AND status='review'`).bind(new Date().toISOString(),id).run();
    if(Number(result.meta.changes||0)!==1) throw new HTTPException(409,{message:'Não há tentativa pendente para verificar.'});
    retry=null;
  } else {
    retry=await createPremiumRetryGrant(c,id,session.session.admin_user_id,new Date(),body.confirmedFailure===true);
  }
  await writeAdminAuditLog(c,{
    adminUserId:session.session.admin_user_id,action:'premium_activation_retry_granted',entityType:'premium_activation',entityId:String(id),
    metadata:{confirmedFailure:body.confirmedFailure===true,retry},ipHash:session.session.ip_hash,userAgentHash:session.session.user_agent_hash,
  });
  return c.json({success:true,retry});
});

app.post('/panel-api/premium/activations/:id/retry/:grantId/cancel', async c => {
  const session = await requireAdminSession(c, { mutate: true });
  const activationId = Number(c.req.param('id'));
  const grantId = Number(c.req.param('grantId'));
  const result = await cancelPremiumRetryGrant(c, activationId, grantId);
  if (result.changed) {
    await writeAdminAuditLog(c, {
      adminUserId: session.session.admin_user_id, action: 'premium_activation_retry_canceled',
      entityType: 'premium_activation', entityId: String(activationId), metadata: { grantId },
      ipHash: session.session.ip_hash, userAgentHash: session.session.user_agent_hash,
    });
  }
  return c.json({ success: true });
});

app.get("/panel-api/premium/games", async (c) => {
  await requireAdminSession(c);
  const games = await listPremiumGames(c);
  return c.json({ games }, 200);
});

app.get("/panel-api/premium/activations", async (c) => {
  await requireAdminSession(c);
  const activations = await listAdminPremiumActivations(c);
  return c.json({ activations }, 200);
});

app.post("/panel-api/premium/activations/:id/release", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const activationId = Number(c.req.param("id"));
  if (!Number.isInteger(activationId) || activationId <= 0) {
    throw new HTTPException(400, { message: "Invalid premium activation id" });
  }

  const released = await releasePremiumActivationCooldown(c, activationId);
  if (!released) {
    throw new HTTPException(409, { message: "Premium activation is no longer active" });
  }

  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "premium_activation_cooldown_released",
    entityType: "premium_activation",
    entityId: String(activationId),
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json({ success: true }, 200);
});

app.get("/panel-api/premium/games/:appId", async (c) => {
  await requireAdminSession(c);
  const game = await getPremiumGame(c, c.req.param("appId"));
  if (!game) {
    throw new HTTPException(404, { message: "Premium game not found" });
  }

  return c.json({ game }, 200);
});

app.get("/panel-api/premium/games/:appId/slots", async (c) => {
  await requireAdminSession(c);
  const slots = await getAdminPremiumSlots(c, c.req.param("appId"));
  return c.json({ success: true, slots }, 200);
});

app.get('/panel-api/premium/games/:appId/download', downloadAdminPremiumArchive);

app.get("/panel-api/premium/games/:appId/early-access", async (c) => {
  await requireAdminSession(c);
  const entries = await listPremiumGameEarlyAccess(c, c.req.param("appId"));
  return c.json({ entries }, 200);
});

app.post("/panel-api/premium/games/:appId/early-access", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const body = parseBody(premiumGameEarlyAccessSchema, await c.req.json());
  const entry = await grantPremiumGameEarlyAccess(c, c.req.param("appId"), body.licenseId);
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "premium_game_early_access_granted",
    entityType: "premium_game",
    entityId: c.req.param("appId"),
    metadata: { licenseId: body.licenseId },
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json({ success: true, entry }, 201);
});

app.delete("/panel-api/premium/games/:appId/early-access/:licenseId", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const licenseId = Number(c.req.param("licenseId"));
  const removed = await revokePremiumGameEarlyAccess(c, c.req.param("appId"), licenseId);
  if (!removed) throw new HTTPException(404, { message: "Early access entry not found" });
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "premium_game_early_access_revoked",
    entityType: "premium_game",
    entityId: c.req.param("appId"),
    metadata: { licenseId },
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json({ success: true }, 200);
});

app.post("/panel-api/premium/games", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const body = parseBody(premiumGameCreateSchema, await c.req.json());
  const game = await createPremiumGame(c, body);
  return c.json({ success: true, game }, 201);
});

app.put("/panel-api/premium/games/:appId", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const body = parseBody(premiumGameUpdateSchema, await c.req.json());
  const game = await updatePremiumGame(c, c.req.param("appId"), body);
  return c.json({ success: true, game }, 200);
});

app.delete("/panel-api/premium/games/:appId", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const deleted = await deletePremiumGame(c, c.req.param("appId"));
  if (!deleted) {
    throw new HTTPException(404, { message: "Premium game not found" });
  }

  return c.json({ success: true, appId: c.req.param("appId") }, 200);
});

app.post("/panel-api/premium/games/upload/initiate", async (c) => {
  await requireAdminSession(c, { mutate: true });

  const body = parseBody(premiumGameUploadInitSchema, await c.req.json());
  const target = resolvePremiumGameUploadTarget(body.appId, body.filename);

  if (!c.env.MERLIN_ACTIVATIONS) {
    throw new HTTPException(500, { message: "MERLIN_ACTIVATIONS binding is not configured" });
  }

  const upload = await c.env.MERLIN_ACTIVATIONS.createMultipartUpload(target.objectKey, {
    httpMetadata: {
      contentType: "application/zip",
      cacheControl: "no-store",
    },
  });

  return c.json({
    success: true,
    appId: body.appId,
    uploadId: upload.uploadId,
    objectKey: target.objectKey,
    filename: target.safeName,
    partSize: OVERRIDE_UPLOAD_PART_SIZE,
    sizeBytes: body.sizeBytes,
    sizeLabel: formatUploadSize(body.sizeBytes),
  }, 200);
});

app.post("/panel-api/premium/games/upload/part", async (c) => {
  await requireAdminSession(c, { mutate: true });

  if (!c.env.MERLIN_ACTIVATIONS) {
    throw new HTTPException(500, { message: "MERLIN_ACTIVATIONS binding is not configured" });
  }

  const appId = String(c.req.query("appId") || "").trim();
  const uploadId = String(c.req.query("uploadId") || "").trim();
  const objectKey = String(c.req.query("objectKey") || "").trim();
  const partNumber = Number(c.req.query("partNumber") || "0");

  if (!uploadId || !Number.isInteger(partNumber) || partNumber <= 0) {
    throw new HTTPException(400, { message: "Invalid multipart upload request" });
  }

  const target = validatePremiumGameUploadObjectKey(appId, objectKey);
  const body = c.req.raw.body;
  if (!body) {
    throw new HTTPException(400, { message: "Selecione um arquivo para enviar." });
  }

  const upload = c.env.MERLIN_ACTIVATIONS.resumeMultipartUpload(target.objectKey, uploadId);
  const uploadedPart = await upload.uploadPart(partNumber, body);
  return c.json(uploadedPart, 200);
});

app.post("/panel-api/premium/games/upload/complete", async (c) => {
  await requireAdminSession(c, { mutate: true });

  if (!c.env.MERLIN_ACTIVATIONS) {
    throw new HTTPException(500, { message: "MERLIN_ACTIVATIONS binding is not configured" });
  }

  const body = parseBody(premiumGameUploadCompleteSchema, await c.req.json());
  const target = validatePremiumGameUploadObjectKey(body.appId, body.objectKey);
  const expectedUpload = resolvePremiumGameUploadTarget(body.appId, body.filename);
  if (target.objectKey !== expectedUpload.objectKey) {
    throw new HTTPException(400, { message: "Invalid premium activation file name" });
  }

  const upload = c.env.MERLIN_ACTIVATIONS.resumeMultipartUpload(target.objectKey, body.uploadId);
  const uploadedParts = [...body.uploadedParts].sort((left, right) => left.partNumber - right.partNumber);
  await upload.complete(uploadedParts);

  return c.json({
    success: true,
    appId: body.appId,
    objectKey: target.objectKey,
    filename: target.safeName,
    sizeBytes: body.sizeBytes,
    sizeLabel: formatUploadSize(body.sizeBytes),
  }, 200);
});

app.post("/panel-api/premium/games/upload/abort", async (c) => {
  await requireAdminSession(c, { mutate: true });

  if (!c.env.MERLIN_ACTIVATIONS) {
    throw new HTTPException(500, { message: "MERLIN_ACTIVATIONS binding is not configured" });
  }

  const body = parseBody(premiumGameUploadAbortSchema, await c.req.json());
  const target = validatePremiumGameUploadObjectKey(body.appId, body.objectKey);
  const upload = c.env.MERLIN_ACTIVATIONS.resumeMultipartUpload(target.objectKey, body.uploadId);
  await upload.abort();

  return c.json({ success: true }, 200);
});

app.post("/panel-api/premium/games/upload", async (c) => {
  await requireAdminSession(c, { mutate: true });

  if (!c.env.MERLIN_ACTIVATIONS) {
    throw new HTTPException(500, { message: "MERLIN_ACTIVATIONS binding is not configured" });
  }

  const contentType = c.req.header("content-type") || "";
  let appId = "";
  let uploadName = "arquivo.zip";
  let sizeBytes = 0;
  let uploadBody: ReadableStream | ArrayBuffer | null = null;

  if (contentType.includes("multipart/form-data")) {
    const formData = await c.req.formData();
    const file = formData.get("file");

    appId = String(formData.get("appId") || "").trim();
    if (!(file instanceof File)) {
      throw new HTTPException(400, { message: "Selecione um arquivo para enviar." });
    }

    uploadName = file.name || "arquivo.zip";
    sizeBytes = file.size || 0;
    uploadBody = await file.arrayBuffer();
  } else {
    appId = String(c.req.query("appId") || "").trim();
    uploadName = c.req.header("x-upload-filename") || "arquivo.zip";

    const headerSize = Number(c.req.header("x-upload-size") || c.req.header("content-length") || "0");
    sizeBytes = Number.isFinite(headerSize) ? headerSize : 0;
    uploadBody = c.req.raw.body;

    if (!uploadBody) {
      throw new HTTPException(400, { message: "Selecione um arquivo para enviar." });
    }
  }

  const target = resolvePremiumGameUploadTarget(appId, uploadName);
  if (sizeBytes <= 0) {
    throw new HTTPException(400, { message: "O arquivo enviado está vazio." });
  }

  await c.env.MERLIN_ACTIVATIONS.put(target.objectKey, uploadBody, {
    httpMetadata: {
      contentType: "application/zip",
      cacheControl: "no-store",
    },
  });

  return c.json({
    success: true,
    appId,
    objectKey: target.objectKey,
    filename: target.safeName,
    sizeBytes,
    sizeLabel: formatUploadSize(sizeBytes),
  }, 200);
});

app.get("/panel-api/polls", async (c) => {
  await requireAdminSession(c);
  const polls = await listPolls(c);
  return c.json({ polls }, 200);
});

app.get("/panel-api/polls/:id/results", async (c) => {
  await requireAdminSession(c);
  const results = await getPollResults(c, c.req.param("id"));
  return c.json({ success: true, ...results }, 200);
});

app.post("/panel-api/polls", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const body = parseBody(pollUpsertSchema, await c.req.json());
  const poll = await createPoll(c, body);
  return c.json({ success: true, poll }, 201);
});

app.put("/panel-api/polls/:id", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const body = parseBody(pollUpsertSchema, await c.req.json());
  const poll = await updatePoll(c, c.req.param("id"), body);
  return c.json({ success: true, poll }, 200);
});

app.post("/panel-api/polls/:id/open", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const poll = await setPollStatus(c, c.req.param("id"), "open");
  return c.json({ success: true, poll }, 200);
});

app.post("/panel-api/polls/:id/close", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const poll = await setPollStatus(c, c.req.param("id"), "closed");
  return c.json({ success: true, poll }, 200);
});

app.delete("/panel-api/polls/:id", async (c) => {
  await requireAdminSession(c, { mutate: true });
  return c.json(await deletePoll(c, c.req.param("id")), 200);
});

app.post("/panel-api/overrides", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const body = parseBody(OverrideUpsertRequest, await c.req.json());
  const override = await upsertOverride(c.env, body.appId, {
    name: body.name,
    coverUrl: body.coverUrl,
    adminNote: body.adminNote,
    specialCorrectionEnabled: body.specialCorrectionEnabled,
    hidden: body.hidden,
    manifestOverride: body.manifestOverride,
    fixOverride: body.fixOverride,
  });
  return c.json({ appId: body.appId, override }, 200);
});

app.post("/panel-api/overrides/upload/initiate", async (c) => {
  await requireAdminSession(c, { mutate: true });

  const body = parseBody(overrideUploadInitSchema, await c.req.json());
  const target = resolveOverrideUploadTarget(body.appId, body.kind, body.filename, c.env.ENVIRONMENT);

  const upload = await c.env.MERLIN_FILES.createMultipartUpload(target.objectKey, {
    httpMetadata: {
      contentType: detectUploadContentType(target.safeName),
      cacheControl: "no-store",
    },
  });

  return c.json({
    success: true,
    appId: body.appId,
    kind: body.kind,
    uploadId: upload.uploadId,
    path: target.objectKey,
    filename: target.safeName,
    partSize: OVERRIDE_UPLOAD_PART_SIZE,
    sizeBytes: body.sizeBytes,
    sizeLabel: formatUploadSize(body.sizeBytes),
  }, 200);
});

app.post("/panel-api/overrides/upload/part", async (c) => {
  await requireAdminSession(c, { mutate: true });

  const appId = String(c.req.query("appId") || "").trim();
  const kind = String(c.req.query("kind") || "").trim();
  const uploadId = String(c.req.query("uploadId") || "").trim();
  const objectKey = String(c.req.query("objectKey") || "").trim();
  const partNumber = Number(c.req.query("partNumber") || "0");

  if ((kind !== "manifest" && kind !== "fix") || !uploadId || !Number.isInteger(partNumber) || partNumber <= 0) {
    throw new HTTPException(400, { message: "Invalid multipart upload request" });
  }

  const target = validateOverrideUploadObjectKey(appId, kind, objectKey, c.env.ENVIRONMENT);
  const body = c.req.raw.body;
  if (!body) {
    throw new HTTPException(400, { message: "Selecione um arquivo para enviar." });
  }

  const upload = c.env.MERLIN_FILES.resumeMultipartUpload(target.objectKey, uploadId);
  const uploadedPart = await upload.uploadPart(partNumber, body);
  return c.json(uploadedPart, 200);
});

app.post("/panel-api/overrides/upload/complete", async (c) => {
  await requireAdminSession(c, { mutate: true });

  const body = parseBody(overrideUploadCompleteSchema, await c.req.json());
  const target = validateOverrideUploadObjectKey(body.appId, body.kind, body.objectKey, c.env.ENVIRONMENT);

  if (target.safeName !== resolveOverrideUploadTarget(body.appId, body.kind, body.filename, c.env.ENVIRONMENT).safeName) {
    throw new HTTPException(400, { message: "Invalid override file name" });
  }

  const upload = c.env.MERLIN_FILES.resumeMultipartUpload(target.objectKey, body.uploadId);
  const uploadedParts = [...body.uploadedParts].sort((left, right) => left.partNumber - right.partNumber);
  await upload.complete(uploadedParts);

  return c.json({
    success: true,
    appId: body.appId,
    kind: body.kind,
    path: target.objectKey,
    filename: target.safeName,
    sizeBytes: body.sizeBytes,
    sizeLabel: formatUploadSize(body.sizeBytes),
  }, 200);
});

app.post("/panel-api/overrides/upload/abort", async (c) => {
  await requireAdminSession(c, { mutate: true });

  const body = parseBody(overrideUploadAbortSchema, await c.req.json());
  const target = validateOverrideUploadObjectKey(body.appId, body.kind, body.objectKey, c.env.ENVIRONMENT);
  const upload = c.env.MERLIN_FILES.resumeMultipartUpload(target.objectKey, body.uploadId);
  await upload.abort();

  return c.json({ success: true }, 200);
});

app.post("/panel-api/overrides/upload", async (c) => {
  await requireAdminSession(c, { mutate: true });

  const contentType = c.req.header("content-type") || "";
  let appId = "";
  let kind = "";
  let uploadName = "arquivo";
  let sizeBytes = 0;
  let uploadBody: ReadableStream | ArrayBuffer | null = null;

  if (contentType.includes("multipart/form-data")) {
    const formData = await c.req.formData();
    const file = formData.get("file");

    appId = String(formData.get("appId") || "").trim();
    kind = String(formData.get("kind") || "").trim();

    if (!(file instanceof File)) {
      throw new HTTPException(400, { message: "Selecione um arquivo para enviar." });
    }

    uploadName = file.name || "arquivo";
    sizeBytes = file.size || 0;
    uploadBody = await file.arrayBuffer();
  } else {
    appId = String(c.req.query("appId") || "").trim();
    kind = String(c.req.query("kind") || "").trim();
    uploadName = c.req.header("x-upload-filename") || "arquivo";

    const headerSize = Number(c.req.header("x-upload-size") || c.req.header("content-length") || "0");
    sizeBytes = Number.isFinite(headerSize) ? headerSize : 0;
    uploadBody = c.req.raw.body;

    if (!uploadBody) {
      throw new HTTPException(400, { message: "Selecione um arquivo para enviar." });
    }
  }

  if (!/^\d+$/.test(appId)) {
    throw new HTTPException(400, { message: "Informe um appId numerico valido." });
  }

  if (kind !== "manifest" && kind !== "fix") {
    throw new HTTPException(400, { message: "Tipo de upload invalido." });
  }

  const safeName = sanitizeOverrideFilename(uploadName);
  const lowerName = safeName.toLowerCase();
  const isZip = lowerName.endsWith(".zip");
  const isRar = lowerName.endsWith(".rar");

  if (kind === "manifest" && !isZip) {
    throw new HTTPException(400, { message: "Manifest override aceita apenas arquivos .zip." });
  }

  if (kind === "fix" && !isZip && !isRar) {
    throw new HTTPException(400, { message: "Fix override aceita arquivos .zip ou .rar." });
  }

  if (sizeBytes <= 0) {
    throw new HTTPException(400, { message: "O arquivo enviado está vazio." });
  }

  const folder = kind === "manifest" ? "manifests" : "fixes";
  const objectKey = resolveOverrideUploadTarget(appId, kind, safeName, c.env.ENVIRONMENT).objectKey;

  await c.env.MERLIN_FILES.put(objectKey, uploadBody, {
    httpMetadata: {
      contentType: detectUploadContentType(safeName),
      cacheControl: "no-store",
    },
  });

  return c.json({
    success: true,
    appId,
    kind,
    path: objectKey,
    filename: safeName,
    sizeBytes,
    sizeLabel: formatUploadSize(sizeBytes),
  }, 200);
});

app.get("/panel-api/overrides/download", async (c) => {
  await requireAdminSession(c);

  const appId = String(c.req.query("appId") || "").trim();
  const kind = String(c.req.query("kind") || "").trim();

  if (!/^\d+$/.test(appId)) {
    throw new HTTPException(400, { message: "Invalid appId" });
  }

  if (kind !== "manifest" && kind !== "fix") {
    throw new HTTPException(400, { message: "Invalid override kind" });
  }

  const overrides = await readOverrides(c.env);
  const entry = overrides[appId];
  if (!entry) {
    throw new HTTPException(404, { message: "Override not found" });
  }

  const filePath = kind === "manifest"
    ? entry.manifestOverride?.file
    : entry.fixOverride?.file;

  if (!filePath) {
    throw new HTTPException(404, { message: "Override file not found" });
  }

  const object = await c.env.MERLIN_FILES.get(filePath);
  if (!object) {
    throw new HTTPException(404, { message: "Stored override file not found" });
  }

  const downloadName = sanitizeOverrideFilename(
    kind === "fix"
      ? entry.fixOverride?.filename || filePath.split("/").filter(Boolean).pop() || `${appId}.zip`
      : filePath.split("/").filter(Boolean).pop() || `${appId}.zip`
  );

  const headers = new Headers();
  if (typeof object.writeHttpMetadata === "function") {
    object.writeHttpMetadata(headers);
  } else {
    headers.set("Content-Type", detectUploadContentType(downloadName));
  }
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Disposition", `attachment; filename="${downloadName}"`);

  return new Response(object.body, {
    status: 200,
    headers,
  });
});

app.get("/api/updates/latest", async (c) => {
  const latest = await readMerlinUpdateMetadata(c.env);
  if (!latest) {
    return c.json({ success: false }, 404);
  }

  return c.json({
    success: true,
    version: latest.version,
    filename: latest.filename,
    sizeBytes: latest.sizeBytes || 0,
    sizeLabel: latest.sizeLabel || formatUploadSize(Number(latest.sizeBytes) || 0),
    downloadUrl: latest.downloadUrl || PUBLIC_UPDATE_DOWNLOAD_URL,
    publishedAt: latest.publishedAt || null,
  }, 200);
});

app.get("/api/updates/download", async (c) => {
  const latest = await readMerlinUpdateMetadata(c.env);
  if (!latest) {
    throw new HTTPException(404, { message: "Update not found" });
  }

  const object = await c.env.MERLIN_FILES.get(MERLIN_UPDATE_OBJECT_KEY);
  if (!object) {
    throw new HTTPException(404, { message: "Stored update file not found" });
  }

  const downloadName = sanitizeMerlinUpdateFilename(latest.filename || `Merlin-Setup-${latest.version || "latest"}.exe`);
  const headers = new Headers();
  if (typeof object.writeHttpMetadata === "function") {
    object.writeHttpMetadata(headers);
  } else {
    headers.set("Content-Type", "application/vnd.microsoft.portable-executable");
  }
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Disposition", `attachment; filename="${downloadName}"`);

  return new Response(object.body, {
    status: 200,
    headers,
  });
});

app.get("/api/public/access-keys/settings", async (c) => {
  const settings = await getPublicSignupSettings(c);
  const billing = await getBillingSettings(c);
  return c.json({
    success: true,
    settings: { enabled: settings.enabled },
    billing: getPublicBillingPayload(c, billing),
  }, 200);
});

app.get("/api/billing/settings-public", async (c) => {
  const settings = await getPublicSignupSettings(c);
  const billing = await getBillingSettings(c);
  return c.json({
    success: true,
    settings: { enabled: settings.enabled },
    billing: getPublicBillingPayload(c, billing),
  }, 200);
});

app.get("/api/billing/plan-prices-public", async (c) => {
  const prices = await listPublicBillingPlanPrices(c);
  return c.json({ success: true, prices }, 200);
});

app.post("/api/public/checkout", async (c) => {
  const body = parseBody(publicCheckoutSchema, await c.req.json());
  try {
    const result = await createPublicStripeCheckout(c, body);
    await clearSessionForDifferentCheckoutEmail(c, body.contact);
    await setCheckoutProof(c, result.checkoutSessionId);
    return c.json({ success: true, ...result }, 201);
  } catch (error) {
    if (error instanceof HTTPException) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error || "Unknown checkout error");
    console.error("[public-checkout:error]", { message });
    if (c.env.ENVIRONMENT === "staging") {
      return c.json({ success: false, error: `Checkout debug: ${message}` }, 500);
    }
    throw error;
  }
});

app.post("/api/public/pix/orders", async (c) => {
  const body = parseBody(publicPixOrderSchema, await c.req.json());
  try {
    const result = await createPublicPixOrder(c, body);
    await clearSessionForDifferentCheckoutEmail(c, body.contact);
    return c.json({ success: true, ...result }, 201);
  } catch (error) {
    if (error instanceof HTTPException) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error || "Unknown Pix checkout error");
    console.error("[public-pix:error]", { message });
    if (c.env.ENVIRONMENT === "staging") {
      return c.json({ success: false, error: `Pix debug: ${message}` }, 500);
    }
    throw error;
  }
});

app.get("/api/public/pix/orders/:paymentIntentId/status", async (c) => {
  const params = parseBody(publicPixOrderStatusParamsSchema, c.req.param());
  const result = await getPublicPixOrderStatus(c, params.paymentIntentId);
  return c.json({ success: true, ...result }, 200);
});

app.get("/api/public/checkout-status", async (c) => {
  const query = parseBody(publicCheckoutStatusQuerySchema, c.req.query());
  const result = await getPublicCheckoutStatus(c, query.session_id);
  return c.json({ success: true, ...result }, 200, { "Cache-Control": "no-store" });
});

app.post("/api/public/payment-status", async (c) => {
  const body = parseBody(publicCheckoutStatusByEmailSchema, await c.req.json());
  const result = await getPublicCheckoutStatusByEmail(c, body.email);
  return c.json({ success: true, ...result }, 200);
});

app.post("/api/public/billing-portal", async (c) => {
  const body = parseBody(publicBillingPortalSchema, await c.req.json());
  const result = await createPublicBillingPortalSession(c, body.email);
  return c.json({ success: true, ...result }, 200);
});

app.get("/api/public/feedbacks", async (c) => {
  const feedbacks = await listPublicFeedbackImages(c);
  return c.json({ success: true, feedbacks }, 200);
});

app.get("/api/public/feedbacks/:id/image", async (c) => {
  const id = Number(c.req.param("id"));
  const { row, object } = await getPublicFeedbackImageObject(c, id);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("content-type", row.content_type);
  headers.set("cache-control", "public, max-age=3600");
  headers.set("etag", object.httpEtag);
  return new Response(object.body, { headers });
});

app.get("/api/public/partners", async (c) => {
  const partners = await listPublicPartners(c);
  return c.json({ success: true, partners }, 200);
});

app.get("/api/public/partners/:id/image", async (c) => {
  const { row, object } = await getPublicPartnerImageObject(c, c.req.param("id"));
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("content-type", row.image_content_type || "image/jpeg");
  headers.set("cache-control", "public, max-age=3600");
  headers.set("etag", object.httpEtag);
  return new Response(object.body, { headers });
});

app.post("/api/public/access/me", async (c) => {
  const body = parseBody(publicAccessMeSchema, await c.req.json());
  const result = await getPublicAccessDetails(c, body);
  return c.json({ success: true, ...result }, 200);
});

app.post("/api/public/access/upgrade-checkout", async (c) => {
  const body = parseBody(publicAccessMeSchema, await c.req.json());
  const result = await createPublicAccessUpgradeCheckout(c, body);
  return c.json({ success: true, ...result }, 201);
});

app.post("/api/public/access/billing-portal", async (c) => {
  const body = parseBody(publicAccessMeSchema, await c.req.json());
  const result = await createPublicAccessBillingPortal(c, body);
  return c.json({ success: true, ...result }, 200);
});

app.get("/api/public/access/upgrade-status", async (c) => {
  const query = parseBody(publicAccessUpgradeStatusQuerySchema, c.req.query());
  const result = await getPublicAccessUpgradeStatus(c, query.session_id);
  return c.json({ success: true, ...result }, 200);
});

app.on("POST", ["/api/stripe/webhook", "/payment/webhooks/stripe"], handleStripeWebhook);
app.post("/api/webhooks/mercadopago", handleMercadoPagoWebhook);

app.post("/api/public/access-keys/register", async (c) => {
  const body = parseBody(publicAccessKeySchema, await c.req.json());
  const billing = await getBillingSettings(c);
  if (billing.billingEnabled) {
    throw new HTTPException(409, { message: "Pagamento público está ativo para novos cadastros." });
  }
  const contact = normalizePublicAccessContact(body.contact, body.contactType);
  await enforcePublicAccessKeyRateLimit(c, `${body.contactType}:${contact}`);
  const result = await registerPublicAccessKey(c, { ...body, contact });
  await clearSessionForDifferentCheckoutEmail(c, contact);
  if (body.contactType === "email" && result.created) {
    queuePublicEmail(c, "welcome-access-key", sendWelcomeAccessKeyEmail(c, {
      email: contact,
      name: result.license.name,
      licenseKey: result.license.licenseKey,
    }));
  }
  return c.json({ success: true, ...result }, result.created ? 201 : 200);
});

app.post("/api/public/access-keys/recover", async (c) => {
  const body = parseBody(publicAccessKeyRecoverySchema, await c.req.json());
  const contact = normalizePublicAccessContact(body.contact, body.contactType);
  await enforcePublicAccessKeyRateLimit(c, `${body.contactType}:${contact}`);
  const result = await recoverPublicAccessKey(c, { ...body, contact });
  if (body.contactType === "email") {
    queuePublicEmail(c, "recovered-access-key", sendRecoveredAccessKeyEmail(c, {
      email: contact,
      name: result.license.name,
      licenseKey: result.license.licenseKey,
    }));
  }
  return c.json({ success: true, ...result }, 200);
});

app.get("/panel-api/public-signup", async (c) => {
  await requireAdminSession(c);
  const settings = await getPublicSignupSettings(c);
  const billing = await getBillingSettings(c);
  const metrics = await getPublicSignupMetrics(c);
  return c.json({ settings: getPublicSignupSettingsPayload(settings), billing, metrics }, 200);
});

app.put("/panel-api/public-signup", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const body = parseBody(publicSignupSettingsSchema, await c.req.json());
  const settings = await updatePublicSignupSettings(c, body);
  const billing = body.billing
    ? await updateBillingSettings(c, { ...body.billing, publicSignupEnabled: body.enabled })
    : await getBillingSettings(c);
  const metrics = await getPublicSignupMetrics(c);
  return c.json({ settings: getPublicSignupSettingsPayload(settings), billing, metrics }, 200);
});

app.post("/panel-api/public-signup/billing/refresh-prices", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const settings = await getPublicSignupSettings(c);
  const billing = await refreshBillingPriceSnapshots(c);
  const prices = billing.plansEnabled
    ? await refreshBillingPlanPrices(c)
    : await listBillingPlanPrices(c);
  const metrics = await getPublicSignupMetrics(c);
  return c.json({ success: true, settings: getPublicSignupSettingsPayload(settings), billing, prices, metrics }, 200);
});

app.get("/panel-api/manifest-source-settings", async (c) => {
  await requireAdminSession(c);
  const settings = await getManifestSourceSettings(c);
  const env = c.env as Env & { HBCP_KEY?: string; HUBCAP_TOKEN?: string };
  const hubcapCircuit = await getHubcapCircuitStatus(c.env.merlin_db, env.HBCP_KEY?.trim() || env.HUBCAP_TOKEN?.trim());
  return c.json({ success: true, settings: { ...settings, hubcapCircuit } }, 200);
});

app.put("/panel-api/manifest-source-settings", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const body = parseBody(manifestSourceSettingsSchema, await c.req.json());
  const settings = await updateManifestSourceSettings(c, body.primarySource);
  const env = c.env as Env & { HBCP_KEY?: string; HUBCAP_TOKEN?: string };
  const hubcapCircuit = await getHubcapCircuitStatus(c.env.merlin_db, env.HBCP_KEY?.trim() || env.HUBCAP_TOKEN?.trim());
  return c.json({ success: true, settings: { ...settings, hubcapCircuit } }, 200);
});

app.get("/panel-api/catalog-enrichment-status", async (c) => {
  await requireAdminSession(c);
  const [catalog, jobs, settings] = await Promise.all([
    c.env.merlin_db.prepare(`
      SELECT COUNT(*) AS total_games,
        SUM(CASE WHEN release_date IS NULL OR trim(release_date) = '' THEN 1 ELSE 0 END) AS without_release_date,
        MAX(checked_at) AS last_checked_at
      FROM catalog_game_metadata
    `).first<{ total_games: number; without_release_date: number; last_checked_at: string | null }>(),
    c.env.merlin_db.prepare(`
      SELECT status, COUNT(*) AS total, MAX(updated_at) AS last_updated_at
      FROM catalog_enrichment_jobs
      GROUP BY status
    `).all<{ status: string; total: number; last_updated_at: string | null }>(),
    c.env.merlin_db.prepare("SELECT paused, updated_at FROM catalog_enrichment_settings WHERE id = 1")
      .first<{ paused: number; updated_at: string | null }>(),
  ]);
  const jobsByStatus = new Map((jobs.results || []).map((job) => [job.status, job]));

  return c.json({
    success: true,
    status: {
      totalGames: Number(catalog?.total_games || 0),
      withoutReleaseDate: Number(catalog?.without_release_date || 0),
      withReleaseDate: Math.max(0, Number(catalog?.total_games || 0) - Number(catalog?.without_release_date || 0)),
      pending: Number(jobsByStatus.get("pending")?.total || 0),
      processing: Number(jobsByStatus.get("processing")?.total || 0),
      retry: Number(jobsByStatus.get("retry")?.total || 0),
      paused: Number(jobsByStatus.get("paused")?.total || 0),
      failed: Number(jobsByStatus.get("failed")?.total || 0),
      queuePaused: Number(settings?.paused || 0) === 1,
      lastActivityAt: jobsByStatus.get("processing")?.last_updated_at || jobsByStatus.get("retry")?.last_updated_at || catalog?.last_checked_at || null,
    },
  }, 200);
});

app.get("/panel-api/catalog-enrichment-queue", async (c) => {
  await requireAdminSession(c);
  const requestedStatus = String(c.req.query("status") || "missing").trim();
  const status = ["missing", "processing", "pending", "retry", "paused", "failed"].includes(requestedStatus) ? requestedStatus : "missing";
  const page = Math.max(1, Math.min(10_000, Math.trunc(Number(c.req.query("page")) || 1)));
  const requestedLimit = Math.trunc(Number(c.req.query("limit")) || 50);
  const limit = [10, 50, 100, 500].includes(requestedLimit) ? requestedLimit : 50;
  const filters = ["(m.release_date IS NULL OR trim(m.release_date) = '')"];
  const values: Array<string | number> = [];
  if (status !== "missing") {
    filters.push("j.status = ?");
    values.push(status);
  }
  const where = filters.join(" AND ");
  const [count, rows] = await Promise.all([
    c.env.merlin_db.prepare(`
      SELECT COUNT(*) AS total
      FROM catalog_enrichment_jobs j
      JOIN catalog_game_metadata m ON m.app_id = j.app_id
      WHERE ${where}
    `).bind(...values).first<{ total: number }>(),
    c.env.merlin_db.prepare(`
      SELECT g.app_id, g.name, m.category, j.status, j.attempts,
        j.next_attempt_at, j.locked_until, j.updated_at
      FROM catalog_enrichment_jobs j
      JOIN catalog_games g ON g.app_id = j.app_id
      JOIN catalog_game_metadata m ON m.app_id = j.app_id
      WHERE ${where}
      ORDER BY CASE j.status WHEN 'processing' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
        j.updated_at DESC, g.name COLLATE NOCASE ASC
      LIMIT ? OFFSET ?
    `).bind(...values, limit, (page - 1) * limit).all<{
      app_id: string; name: string; category: string; status: string;
      attempts: number; next_attempt_at: string; locked_until: string | null; updated_at: string;
    }>(),
  ]);

  return c.json({
    success: true,
    queue: {
      status,
      page,
      limit,
      total: Number(count?.total || 0),
      items: (rows.results || []).map((row) => ({
        appId: row.app_id,
        name: row.name,
        category: row.category,
        status: row.status,
        attempts: Number(row.attempts || 0),
        nextAttemptAt: row.next_attempt_at,
        lockedUntil: row.locked_until,
        updatedAt: row.updated_at,
      })),
    },
  }, 200);
});

app.put("/panel-api/catalog-enrichment-settings", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const body = parseBody(catalogEnrichmentQueueSettingsSchema, await c.req.json());
  const updatedAt = new Date().toISOString();
  await c.env.merlin_db.prepare(`
    INSERT INTO catalog_enrichment_settings (id, paused, updated_at)
    VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET paused = excluded.paused, updated_at = excluded.updated_at
  `).bind(Number(body.paused), updatedAt).run();
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: body.paused ? "catalog_enrichment_queue_paused" : "catalog_enrichment_queue_resumed",
    entityType: "catalog_enrichment_queue",
    entityId: "global",
    metadata: { paused: body.paused },
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json({ success: true, settings: { paused: body.paused, updatedAt } }, 200);
});

app.post("/panel-api/catalog-enrichment-queue/:appId/action", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const appId = String(c.req.param("appId") || "").trim();
  if (!/^\d+$/.test(appId)) throw new HTTPException(400, { message: "Invalid appId" });
  const body = parseBody(catalogEnrichmentJobActionSchema, await c.req.json());
  const now = new Date().toISOString();

  let result;
  if (body.action === "delete") {
    result = await c.env.merlin_db.prepare("DELETE FROM catalog_enrichment_jobs WHERE app_id = ?").bind(appId).run();
  } else if (body.action === "pause") {
    result = await c.env.merlin_db.prepare(`
      UPDATE catalog_enrichment_jobs
      SET status = 'paused', locked_until = NULL, updated_at = ?
      WHERE app_id = ? AND status NOT IN ('completed', 'failed')
    `).bind(now, appId).run();
  } else if (body.action === "resume") {
    result = await c.env.merlin_db.prepare(`
      UPDATE catalog_enrichment_jobs
      SET status = 'pending', next_attempt_at = ?, locked_until = NULL, updated_at = ?
      WHERE app_id = ? AND status = 'paused'
    `).bind(now, now, appId).run();
  } else {
    result = await c.env.merlin_db.prepare(`
      UPDATE catalog_enrichment_jobs
      SET status = 'pending', attempts = 0, next_attempt_at = ?, locked_until = NULL, updated_at = ?
      WHERE app_id = ? AND status = 'failed'
    `).bind(now, now, appId).run();
  }
  if (!result.meta.changes) throw new HTTPException(404, { message: "Catalog job not found or cannot be changed" });

  // A manual reprocess is an explicit request to run now; do not wait for the
  // next minute-based cron invocation.
  if (body.action === "reprocess") await runCatalogEnrichment(c.env, [appId], true);

  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: `catalog_enrichment_job_${body.action}`,
    entityType: "catalog_enrichment_job",
    entityId: appId,
    metadata: { action: body.action },
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json({ success: true, appId, action: body.action }, 200);
});

app.post("/panel-api/catalog-enrichment-queue/actions", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const body = parseBody(catalogEnrichmentBulkActionSchema, await c.req.json());
  const appIds = [...new Set(body.appIds)];
  const appIdsJson = JSON.stringify(appIds);
  const now = new Date().toISOString();
  const selectedJobs = "app_id IN (SELECT value FROM json_each(?))";
  let result;
  if (body.action === "delete") {
    result = await c.env.merlin_db.prepare(`DELETE FROM catalog_enrichment_jobs WHERE ${selectedJobs}`).bind(appIdsJson).run();
  } else if (body.action === "pause") {
    result = await c.env.merlin_db.prepare(`
      UPDATE catalog_enrichment_jobs
      SET status = 'paused', locked_until = NULL, updated_at = ?
      WHERE ${selectedJobs} AND status NOT IN ('completed', 'failed')
    `).bind(now, appIdsJson).run();
  } else if (body.action === "resume") {
    result = await c.env.merlin_db.prepare(`
      UPDATE catalog_enrichment_jobs
      SET status = 'pending', next_attempt_at = ?, locked_until = NULL, updated_at = ?
      WHERE ${selectedJobs} AND status = 'paused'
    `).bind(now, now, appIdsJson).run();
  } else {
    result = await c.env.merlin_db.prepare(`
      UPDATE catalog_enrichment_jobs
      SET status = 'pending', attempts = 0, next_attempt_at = ?, locked_until = NULL, updated_at = ?
      WHERE ${selectedJobs} AND status = 'failed'
    `).bind(now, now, appIdsJson).run();
  }
  const changed = Number(result.meta.changes || 0);

  // Keep the same immediate behavior for the bulk action, while restricting
  // this invocation to the jobs the admin just selected.
  if (body.action === "reprocess" && changed) await runCatalogEnrichment(c.env, appIds, true);

  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: `catalog_enrichment_jobs_${body.action}`,
    entityType: "catalog_enrichment_job",
    entityId: "bulk",
    metadata: { action: body.action, requested: appIds.length, changed, sampleAppIds: appIds.slice(0, 20) },
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json({ success: true, action: body.action, changed }, 200);
});

app.get("/panel-api/launcher-update-policy-settings", async (c) => {
  await requireAdminSession(c);
  return c.json({ success: true, settings: await getLauncherUpdatePolicySettings(c) }, 200);
});

app.put("/panel-api/launcher-update-policy-settings", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const body = parseBody(launcherUpdatePolicySettingsSchema, await c.req.json());
  const settings = await updateLauncherUpdatePolicySettings(c, body.automaticUpdatesEnabled);
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "launcher_automatic_updates_policy_updated",
    entityType: "launcher_update_policy_settings",
    entityId: "global",
    metadata: { automaticUpdatesEnabled: settings.automaticUpdatesEnabled },
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json({ success: true, settings }, 200);
});

app.get("/panel-api/billing/plan-prices", async (c) => {
  await requireAdminSession(c);
  const prices = await listBillingPlanPrices(c);
  return c.json({ success: true, prices }, 200);
});

app.put("/panel-api/billing/plan-prices", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const body = parseBody(billingPlanPriceUpsertSchema, await c.req.json());
  const prices = await upsertBillingPlanPrices(c, body.prices);
  return c.json({ success: true, prices }, 200);
});

app.get("/panel-api/public-feedbacks", async (c) => {
  await requireAdminSession(c);
  const feedbacks = await listPublicFeedbackImages(c, { includeDisabled: true });
  return c.json({ success: true, feedbacks }, 200);
});

app.post("/panel-api/public-feedbacks", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const formData = await c.req.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    throw new HTTPException(400, { message: "Selecione uma imagem de feedback." });
  }

  const feedback = await createPublicFeedbackImage(c, file, {
    title: String(formData.get("title") || ""),
    sortOrder: Number(formData.get("sortOrder") || "0"),
    enabled: String(formData.get("enabled") || "true") !== "false",
  });
  return c.json({ success: true, feedback }, 201);
});

app.put("/panel-api/public-feedbacks/:id", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const body = parseBody(publicFeedbackUpdateSchema, await c.req.json());
  const feedback = await updatePublicFeedbackImage(c, Number(c.req.param("id")), body);
  return c.json({ success: true, feedback }, 200);
});

app.delete("/panel-api/public-feedbacks/:id", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const result = await deletePublicFeedbackImage(c, Number(c.req.param("id")));
  return c.json(result, 200);
});

app.get("/panel-api/partners", async (c) => {
  await requireAdminSession(c);
  const partners = await listPublicPartners(c, { includeInactive: true });
  return c.json({ success: true, partners }, 200);
});

app.post("/panel-api/partners", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const formData = await c.req.formData();
  const file = formData.get("file");
  const partner = await createPublicPartner(c, parsePublicPartnerForm(formData), file instanceof File ? file : null);
  return c.json({ success: true, partner }, 201);
});

app.put("/panel-api/partners/:id", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const formData = await c.req.formData();
  const file = formData.get("file");
  const partner = await updatePublicPartner(c, c.req.param("id"), parsePublicPartnerForm(formData), file instanceof File ? file : null);
  return c.json({ success: true, partner }, 200);
});

app.delete("/panel-api/partners/:id", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const result = await deletePublicPartner(c, c.req.param("id"));
  return c.json(result, 200);
});

app.get("/panel-api/home", async (c) => {
  await requireAdminSession(c);
  const home = await listHomeContent(c, true);
  return c.json({ success: true, home }, 200);
});

app.get("/panel-api/home/steam/:appId", async (c) => {
  await requireAdminSession(c);
  const game = await resolveHomeSteamGame(c, c.req.param("appId"));
  return c.json({ success: true, game }, 200);
});

app.get("/panel-api/home/steam/:appId/image", async (c) => {
  await requireAdminSession(c);
  const game = await resolveHomeSteamGame(c, c.req.param("appId"));
  if (!game.coverUrl) throw new HTTPException(404, { message: "Imagem remota indisponivel." });
  const response = await fetch(game.coverUrl, {
    headers: { Accept: "image/*", "User-Agent": "Merlin/2.0" },
  });
  if (!response.ok || !response.body) throw new HTTPException(502, { message: "Imagem remota indisponivel." });

  const headers = new Headers();
  headers.set("Content-Type", response.headers.get("content-type") || "image/jpeg");
  headers.set("Cache-Control", "private, max-age=300, stale-while-revalidate=86400");
  return new Response(response.body, { status: 200, headers });
});

app.post("/panel-api/home", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const formData = await c.req.formData();
  const file = formData.get("file");
  const item = await createHomeContent(c, parseHomeContentForm(formData), file instanceof File ? file : null);
  return c.json({ success: true, item }, 201);
});

app.put("/panel-api/home/:id", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const formData = await c.req.formData();
  const file = formData.get("file");
  const item = await updateHomeContent(c, c.req.param("id"), parseHomeContentForm(formData), file instanceof File ? file : null);
  return c.json({ success: true, item }, 200);
});

app.put("/panel-api/home-order/:slotType", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const body = parseBody(z.object({ itemIds: z.array(z.number().int().positive()).min(1).max(30) }), await c.req.json());
  const home = await reorderHomeContent(c, c.req.param("slotType"), body.itemIds);
  return c.json({ success: true, home }, 200);
});

app.delete("/panel-api/home/:id", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const result = await deleteHomeContent(c, c.req.param("id"));
  return c.json(result, 200);
});

app.get("/panel-api/release-notes", async (c) => {
  await requireAdminSession(c);
  const releases = await listAdminReleaseNotes(c);
  return c.json({ success: true, releases }, 200);
});

app.post("/panel-api/release-notes", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const formData = await c.req.formData();
  const file = formData.get("file");
  const release = await createReleaseNote(c, parseReleaseNoteForm(formData), file instanceof File ? file : null);
  return c.json({ success: true, release }, 201);
});

app.put("/panel-api/release-notes/:id", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const formData = await c.req.formData();
  const file = formData.get("file");
  const release = await updateReleaseNote(c, c.req.param("id"), parseReleaseNoteForm(formData), file instanceof File ? file : null);
  return c.json({ success: true, release }, 200);
});

app.delete("/panel-api/release-notes/:id", async (c) => {
  await requireAdminSession(c, { mutate: true });
  return c.json(await deleteReleaseNote(c, c.req.param("id")), 200);
});

app.get("/panel-api/release-notes/:id/hero", async (c) => {
  await requireAdminSession(c);
  const object = await getReleaseNoteHero(c, c.req.param("id"));
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=300, stale-while-revalidate=86400");
  return new Response(object.body, { status: 200, headers });
});

app.get("/panel-api/announcements", async (c) => {
  await requireAdminSession(c);
  const announcements = await listAnnouncements(c);
  return c.json({ success: true, announcements }, 200);
});

app.post("/panel-api/announcements", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const formData = await c.req.formData();
  const file = formData.get("file");
  const announcement = await createAnnouncement(
    c,
    parseAnnouncementForm(formData),
    file instanceof File ? file : null
  );
  return c.json({ success: true, announcement }, 201);
});

app.put("/panel-api/announcements/:id", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const formData = await c.req.formData();
  const file = formData.get("file");
  const announcement = await updateAnnouncement(
    c,
    c.req.param("id"),
    parseAnnouncementForm(formData),
    file instanceof File ? file : null
  );
  return c.json({ success: true, announcement }, 200);
});

app.delete("/panel-api/announcements/:id", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const result = await deleteAnnouncement(c, c.req.param("id"));
  return c.json(result, 200);
});

app.get("/panel-api/announcements/:id/image", async (c) => {
  await requireAdminSession(c);
  const { object } = await getAnnouncementImageObject(c, c.req.param("id"));
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=300");
  return new Response(object.body, { status: 200, headers });
});

app.get("/panel-api/payments", async (c) => {
  await requireAdminSession(c);
  const limit = Number(c.req.query("limit") || "120");
  const payload = await listAdminPaymentLogs(c, Number.isFinite(limit) ? limit : 120);
  return c.json(payload, 200);
});

app.get("/panel-api/payments/dashboard", async (c) => {
  await requireAdminSession(c);
  const days = Number(c.req.query("days") || "30");
  c.header("Cache-Control", "no-store");
  return c.json(await getAdminFinanceDashboard(c, days), 200);
});

app.post("/panel-api/payments/checkouts/:sessionId/sync-stripe", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const sessionId = c.req.param("sessionId");
  const result = await reconcileStripeCheckoutSession(c, sessionId);
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "payment_checkout_synced",
    entityType: "checkout",
    entityId: sessionId,
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
    metadata: {
      sessionId,
      paymentStatus: result.paymentStatus,
      stripeStatus: result.stripeStatus,
      subscriptionId: result.subscriptionId,
      invoiceId: result.invoiceId,
    },
  });
  return c.json({ success: true, result }, 200);
});

app.post("/panel-api/custom-games/cleanup", async c => {
  const session = await requireAdminSession(c, {mutate:true});
  const result = await runCustomGameMaintenance(c.env, 'admin');
  if (result.status === 'disabled') return c.json({success:false,error:'A limpeza de dados reais está desativada em staging.'},403);
  if (result.status === 'busy') return c.json({success:false,error:'Já existe uma limpeza em andamento.'},409);
  await writeAdminAuditLog(c,{adminUserId:session.session.admin_user_id,action:'custom_games_cleanup',metadata:result});
  return c.json({success:true,...result});
});

app.get("/panel-api/updates", async (c) => {
  await requireAdminSession(c);
  const latest = await readMerlinUpdateMetadata(c.env);
  return c.json({ update: latest }, 200);
});

app.post("/panel-api/updates/upload/initiate", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const body = parseBody(merlinUpdateUploadInitSchema, await c.req.json());
  const safeName = sanitizeMerlinUpdateFilename(body.filename);

  const upload = await c.env.MERLIN_FILES.createMultipartUpload(MERLIN_UPDATE_OBJECT_KEY, {
    httpMetadata: {
      contentType: "application/vnd.microsoft.portable-executable",
      cacheControl: "no-store",
    },
  });

  return c.json({
    success: true,
    version: body.version,
    uploadId: upload.uploadId,
    objectKey: MERLIN_UPDATE_OBJECT_KEY,
    filename: safeName,
    partSize: OVERRIDE_UPLOAD_PART_SIZE,
    sizeBytes: body.sizeBytes,
    sizeLabel: formatUploadSize(body.sizeBytes),
  }, 200);
});

app.post("/panel-api/updates/upload/part", async (c) => {
  await requireAdminSession(c, { mutate: true });

  const uploadId = String(c.req.query("uploadId") || "").trim();
  const objectKey = String(c.req.query("objectKey") || "").trim();
  const partNumber = Number(c.req.query("partNumber") || "0");

  if (!uploadId || !Number.isInteger(partNumber) || partNumber <= 0) {
    throw new HTTPException(400, { message: "Invalid multipart upload request" });
  }
  if (objectKey !== MERLIN_UPDATE_OBJECT_KEY) {
    throw new HTTPException(400, { message: "Invalid update upload target" });
  }

  const body = c.req.raw.body;
  if (!body) {
    throw new HTTPException(400, { message: "Selecione um arquivo para enviar." });
  }

  const upload = c.env.MERLIN_FILES.resumeMultipartUpload(MERLIN_UPDATE_OBJECT_KEY, uploadId);
  const uploadedPart = await upload.uploadPart(partNumber, body);
  return c.json(uploadedPart, 200);
});

app.post("/panel-api/updates/upload/complete", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const body = parseBody(merlinUpdateUploadCompleteSchema, await c.req.json());

  if (body.objectKey !== MERLIN_UPDATE_OBJECT_KEY) {
    throw new HTTPException(400, { message: "Invalid update upload target" });
  }

  const safeName = sanitizeMerlinUpdateFilename(body.filename);
  const upload = c.env.MERLIN_FILES.resumeMultipartUpload(MERLIN_UPDATE_OBJECT_KEY, body.uploadId);
  const uploadedParts = [...body.uploadedParts].sort((left, right) => left.partNumber - right.partNumber);
  await upload.complete(uploadedParts);

  const metadata = buildMerlinUpdateMetadata(body.version, safeName, body.sizeBytes);
  await c.env.MERLIN_FILES.put(MERLIN_UPDATE_LATEST_JSON_KEY, JSON.stringify(metadata, null, 2), {
    httpMetadata: {
      contentType: "application/json; charset=utf-8",
      cacheControl: "no-store",
    },
  });

  return c.json({
    success: true,
    update: metadata,
  }, 200);
});

app.post("/panel-api/updates/upload/abort", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const body = parseBody(merlinUpdateUploadAbortSchema, await c.req.json());
  if (body.objectKey !== MERLIN_UPDATE_OBJECT_KEY) {
    throw new HTTPException(400, { message: "Invalid update upload target" });
  }

  const upload = c.env.MERLIN_FILES.resumeMultipartUpload(MERLIN_UPDATE_OBJECT_KEY, body.uploadId);
  await upload.abort();

  return c.json({ success: true }, 200);
});

app.delete("/panel-api/overrides/:appId", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const appId = c.req.param("appId");
  if (!/^\d+$/.test(appId)) {
    throw new HTTPException(400, { message: "Invalid appId" });
  }

  const deleted = await deleteOverride(c.env, appId);
  if (!deleted) {
    throw new HTTPException(404, { message: "Override not found" });
  }

  return c.json({ success: true, appId }, 200);
});

app.get("/panel-api/licenses", async (c) => {
  await requireAdminSession(c);
  const licenses = await listLicenses(c);
  return c.json({ licenses }, 200);
});

app.get("/panel-api/licenses/:id", async (c) => {
  await requireAdminSession(c);
  const license = await getLicense(c, parseLicenseId(c.req.param("id")));
  return c.json(mapLicense(license), 200);
});

app.post("/panel-api/licenses", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const body = parseBody(CreateLicenseRequest, await c.req.json());
  const created = await createLicense(c, body, {
    adminUserId: session.session.admin_user_id,
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  if (created.contact_type === "email") {
    queuePublicEmail(c, "admin-welcome-access-key", sendWelcomeAccessKeyEmail(c, {
      email: created.contact,
      name: created.name,
      licenseKey: created.license_key,
    }));
  }
  return c.json(mapLicense(created), 201);
});

app.put("/panel-api/licenses/:id", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const body = parseBody(updateLicenseSchema, await c.req.json());
  const updated = await updateLicense(c, parseLicenseId(c.req.param("id")), {
    ...body,
    hwid: body.hwid ?? null,
  }, {
    adminUserId: session.session.admin_user_id,
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json(mapLicense(updated), 200);
});

app.put("/panel-api/licenses/:id/test", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const body = parseBody(updateTestLicenseSchema, await c.req.json());
  const updated = await updateTestLicense(c, parseLicenseId(c.req.param("id")), body, {
    adminUserId: session.session.admin_user_id,
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json(mapLicense(updated), 200);
});

app.post("/panel-api/licenses/:id/test/reset-usage", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const updated = await resetTestLicenseUsage(c, parseLicenseId(c.req.param("id")), {
    adminUserId: session.session.admin_user_id,
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json(mapLicense(updated), 200);
});

app.post("/panel-api/licenses/:id/send-welcome-email", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const license = await getLicense(c, parseLicenseId(c.req.param("id")));
  if (license.contact_type !== "email") {
    throw new HTTPException(400, { message: "This license contact is not an email" });
  }

  await sendWelcomeAccessKeyEmail(c, {
    email: license.contact,
    name: license.name,
    licenseKey: license.license_key,
  });
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "license_welcome_email_sent",
    entityType: "license",
    entityId: String(license.id),
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
    metadata: { email: license.contact },
  });

  return c.json({ success: true }, 200);
});

app.get("/panel-api/licenses/:id/expiration-reminder", async (c) => {
  await requireAdminSession(c);
  const result = await getExpirationReminderEligibility(c, parseLicenseId(c.req.param("id")));
  return c.json({ eligible: result.eligible, reason: result.eligible ? null : result.reason }, 200);
});

app.get('/panel-api/email/quotas',async c=>{
  await requireAdminSession(c);
  c.header('Cache-Control','no-store');
  return c.json(await getEmailProviderQuotas(c.env),200);
});

app.get("/panel-api/billing-notifications/dashboard", async (c) => {
  await requireAdminSession(c);
  const date = String(c.req.query("date") || "").trim();
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00.000Z`)))) {
    throw new HTTPException(400, { message: "Data inválida." });
  }
  const now = new Date();
  const todayParts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const localPart = (type: string) => todayParts.find((part) => part.type === type)?.value || "";
  const today = `${localPart("year")}-${localPart("month")}-${localPart("day")}`;
  const selected = date || today;
  const distance = (Date.parse(`${selected}T00:00:00.000Z`) - Date.parse(`${today}T00:00:00.000Z`)) / 86_400_000;
  if (!Number.isFinite(distance) || distance < -30 || distance > 14) {
    throw new HTTPException(400, { message: "Consulte até 30 dias atrás ou 14 dias à frente." });
  }
  c.header("Cache-Control", "no-store");
  return c.json(await getBillingNotificationsDashboard(c.env, selected, now), 200);
});

app.post("/panel-api/billing-notifications/:id/retry", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const notificationId = Number(c.req.param("id"));
  if (!Number.isSafeInteger(notificationId) || notificationId <= 0) {
    throw new HTTPException(400, { message: "Aviso inválido." });
  }
  const result = await retryFailedBillingNotification(c.env, notificationId).catch((error: unknown) => {
    if (error instanceof EmailProviderTimeout) {
      throw new HTTPException(504, { message: "O provedor de e-mail demorou para responder. O reenvio não foi confirmado." });
    }
    throw error;
  });
  if (!result.sent) throw new HTTPException(409, { message: result.reason });
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "billing_notification_retried",
    entityType: "billing_notification",
    entityId: String(notificationId),
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json({ success: true }, 200);
});

app.post("/panel-api/licenses/:id/send-expiration-reminder", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const licenseId = parseLicenseId(c.req.param("id"));
  const result = await sendExpirationReminderForLicense(c, licenseId);
  if (!result.eligible) {
    throw new HTTPException(400, { message: result.reason });
  }
  if (!result.sent) {
    throw new HTTPException(409, { message: "O aviso já está em processamento." });
  }
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "billing_expiration_reminder_sent",
    entityType: "license",
    entityId: String(licenseId),
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
    metadata: { provider: result.license.stripe_subscription_id ? "stripe" : "mercadopago", expiresAt: result.license.expires_at },
  });
  return c.json({ success: true }, 200);
});

app.post("/panel-api/licenses/:id/renew", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const body = parseBody(RenewLicenseRequest, await c.req.json());
  const updated = await renewLicense(c, parseLicenseId(c.req.param("id")), body.expiresAt, {
    adminUserId: session.session.admin_user_id,
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json(mapLicense(updated), 200);
});

app.post("/panel-api/licenses/:id/revoke", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const body = parseBody(RevokeLicenseRequest, await c.req.json());
  const updated = await revokeLicense(c, parseLicenseId(c.req.param("id")), body.reason, {
    adminUserId: session.session.admin_user_id,
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json(mapLicense(updated), 200);
});

app.post("/panel-api/licenses/:id/reactivate", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const updated = await reactivateLicense(c, parseLicenseId(c.req.param("id")), {
    adminUserId: session.session.admin_user_id,
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json(mapLicense(updated), 200);
});

app.post("/panel-api/licenses/:id/reset-hwid", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const updated = await resetLicenseHwid(c, parseLicenseId(c.req.param("id")), {
    adminUserId: session.session.admin_user_id,
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json(mapLicense(updated), 200);
});

app.post("/panel-api/licenses/:id/clear-hwid-reset-limit", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const updated = await clearLicenseHwidResetLimit(c, parseLicenseId(c.req.param("id")), {
    adminUserId: session.session.admin_user_id,
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
  });
  return c.json(mapLicense(updated), 200);
});

app.get("/panel-api/licenses/:id/premium-activation-cycle", async (c) => {
  await requireAdminSession(c);
  const summary = await getBronzePremiumActivationCycleSummary(c, parseLicenseId(c.req.param("id")));
  return c.json({ summary }, 200);
});

app.put("/panel-api/licenses/:id/premium-activation-cycle", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const licenseId = parseLicenseId(c.req.param("id"));
  const body = parseBody(UpdateBronzePremiumActivationCycleRequest, await c.req.json());
  const summary = await setBronzePremiumActivationCredits(c, licenseId, body.creditCount);
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "license_bronze_premium_cycle_updated",
    entityType: "license",
    entityId: String(licenseId),
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
    metadata: { ...summary, creditCount: body.creditCount },
  });
  return c.json({ success: true, summary }, 200);
});

app.post("/panel-api/licenses/:id/sync-stripe", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const licenseId = parseLicenseId(c.req.param("id"));
  const result = await reconcileStripeLicense(c, licenseId);
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "payment_license_synced",
    entityType: "license",
    entityId: String(licenseId),
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
    metadata: {
      licenseId,
      sessionId: result.checkout?.sessionId || null,
      subscriptionId: result.subscriptionId,
    },
  });
  const updated = await getLicense(c, licenseId);
  return c.json({ success: true, result, license: mapLicense(updated) }, 200);
});

app.post("/panel-api/licenses/:id/plan-change/preview", async (c) => {
  await requireAdminSession(c);
  const licenseId = parseLicenseId(c.req.param("id"));
  const body = parseBody(subscriptionPlanChangeSchema, await c.req.json());
  const prepaid = await getPrepaidCardContext(c, licenseId);
  const planChange = prepaid
    ? await previewPublicAccessPlanChangeForLicense(c, licenseId, body)
    : await previewSubscriptionPlanChange(c, {
      licenseId,
      targetTier: body.targetTier,
      targetPeriod: body.targetPeriod,
    });
  return c.json({ success: true, planChange }, 200);
});

app.post("/panel-api/licenses/:id/plan-change", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const licenseId = parseLicenseId(c.req.param("id"));
  const body = parseBody(subscriptionPlanChangeSchema, await c.req.json());
  const prepaid = await getPrepaidCardContext(c, licenseId);
  const planChange = prepaid
    ? await createPublicAccessPlanChangeForLicense(c, await getLicense(c, licenseId), body, { returnPath: "/meu-acesso" })
    : await createSubscriptionPlanChange(c, {
      licenseId,
      targetTier: body.targetTier,
      targetPeriod: body.targetPeriod,
    });
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "license_plan_change_requested",
    entityType: "license",
    entityId: String(licenseId),
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
    metadata: "checkoutUrl" in planChange
      ? { status: planChange.status, amountDueNowCents: planChange.amountDueNowCents,
        nextRenewalAt: planChange.nextRenewalAt, hostedCheckout: true }
      : planChange,
  });
  const updated = await getLicense(c, licenseId);
  return c.json({ success: true, planChange, license: mapLicense(updated) }, 201);
});

app.route("/api/public/access/password-reset", publicPasswordResetRoutes);

app.post("/api/public/access/identify", async (c) => {
  const body = parseBody(publicAccessMeSchema, await c.req.json());
  await enforcePublicAccessCredentialsRateLimit(c, body.email);
  await validatePublicAccessCredentials(c, body);
  return c.json({ success: true }, 200);
});

app.post("/api/public/access/launcher-handoff", async (c) => {
  // The handoff only establishes the public account session. It must also work
  // for an expired license so the launcher opens the matching billing account;
  // revoked licenses and every privileged launcher operation stay blocked.
  const license = await requireLauncherSearchLicense(c);
  await enforcePublicAccessKeyRateLimit(c, `launcher-handoff:${license.id}`);
  const handoff = await createLauncherAccessHandoff(c, license.id);
  return c.json({ success: true, ...handoff }, 201);
});

app.post("/api/public/access/handoff/consume", async (c) => {
  const body = parseBody(z.object({ token: z.string().trim().min(1).max(160) }), await c.req.json());
  await enforcePublicAccessKeyRateLimit(c, body.token);
  const session = await consumeLauncherAccessHandoff(c, body.token);
  return c.json({ success: true, ...session }, 200);
});

app.post("/api/public/access/session", async (c) => {
  const body = parseBody(publicAccessSessionSchema, await c.req.json());
  await enforcePublicAccessCredentialsRateLimit(c, body.email);
  await assertRecentPublicEmailVerification(c, body.email);
  const { license } = await validatePublicAccessCredentials(c, body);
  const session = await createPublicAccessSession(c, license.id, body.rememberDevice);
  const access = await getPublicAccessDetailsForLicense(c, license.id);
  return c.json({ success: true, ...session, ...access }, 200);
});

app.get("/api/public/access/session", async (c) => {
  const session = await requirePublicAccessSession(c);
  const access = await getPublicAccessDetailsForLicense(c, session.session.license_id);
  return c.json({ success: true, csrfToken: session.csrfToken, ...access }, 200);
});

app.post("/api/public/access/session/logout", async (c) => {
  await requirePublicAccessSession(c, { mutate: true });
  await revokePublicAccessSession(c);
  return c.json({ success: true }, 200);
});

app.post("/api/public/access/session/plan-change/preview", async (c) => {
  const session = await requirePublicAccessSession(c, { mutate: true });
  const body = parseBody(subscriptionPlanChangeSchema, await c.req.json());
  const planChange = await previewPublicAccessPlanChangeForLicense(c, session.session.license_id, body);
  return c.json({ success: true, planChange }, 200);
});

app.post("/api/public/access/session/plan-change", async (c) => {
  const session = await requirePublicAccessSession(c, { mutate: true });
  const body = parseBody(subscriptionPlanChangeSchema, await c.req.json());
  const license = await getLicense(c, session.session.license_id);
  const planChange = await createPublicAccessPlanChangeForLicense(c, license, body, { returnPath: "/meu-acesso" });
  return c.json({ success: true, planChange }, 201);
});

app.post("/api/public/access/session/plan-change/cancel", async (c) => {
  const session = await requirePublicAccessSession(c, { mutate: true });
  const planChange = await cancelPublicAccessPlanChangeForLicense(c, session.session.license_id);
  return c.json({ success: true, planChange }, 200);
});

const pixPlanTransitionSchema = z.object({
  targetTier: planTierSchema,
  targetPeriod: billingPlanPeriodSchema,
  paymentMethod: z.enum(["pix", "card"]),
  mercadoPagoDeviceId: mercadoPagoDeviceIdSchema.optional(),
});

app.post("/api/public/access/session/pix-plan-transition/preview", async (c) => {
  const session = await requirePublicAccessSession(c, { mutate: true });
  const body = parseBody(pixPlanTransitionSchema, await c.req.json());
  const quote = await previewPixPlanTransition(c, { licenseId: session.session.license_id, ...body });
  return c.json({ success: true, transition: {
    currentTier: quote.currentTier,
    currentPeriod: quote.currentPeriod,
    targetTier: quote.targetTier,
    targetPeriod: quote.targetPeriod,
    paymentMethod: quote.paymentMethod,
    timing: quote.timing,
    amountDueNowCents: quote.amountDueNowCents,
    unusedPixCreditCents: quote.unusedPixCreditCents,
    targetAmountCents: quote.targetPriceCents,
    nextRenewalAt: quote.nextRenewalAt,
    currency: quote.currency,
  } }, 200);
});

app.post("/api/public/access/session/pix-plan-transition", async (c) => {
  const session = await requirePublicAccessSession(c, { mutate: true });
  const body = parseBody(pixPlanTransitionSchema, await c.req.json());
  await reconcilePriorPixPlanTransitions(c, session.session.license_id);
  const quote = await previewPixPlanTransition(c, { licenseId: session.session.license_id, ...body });
  const inProgress = await c.env.merlin_db.prepare(`
    SELECT id FROM checkout_sessions WHERE operation_type = ? AND upgrade_license_id = ?
      AND upgrade_processed_at IS NULL AND status NOT IN ('expired', 'failed', 'canceled') LIMIT 1
  `).bind(PIX_PLAN_TRANSITION_OPERATION, quote.license.id).first<{ id: number }>();
  if (inProgress) throw new HTTPException(409, { message: "Ja existe uma troca de plano em processamento." });

  if (body.paymentMethod === "card") {
    const checkout = await createCardPixTransitionCheckout(c, quote);
    return c.json({ success: true, kind: "card", ...checkout }, 201);
  }
  const pix = await createPublicPixOrder(c, {
    name: quote.license.name,
    contact: quote.license.contact,
    recoveryPin: "",
    acceptedRecoveryNotice: true,
    planType: quote.targetPeriod,
    planTier: quote.targetTier,
    mercadoPagoDeviceId: body.mercadoPagoDeviceId,
  }, quote.timing === "period_end"
    ? { scheduledRenewalLicenseId: quote.license.id }
    : quote.timing === "reactivation"
      ? { reactivationLicenseId: quote.license.id }
      : { immediateTransition: quote });
  return c.json({ success: true, kind: "pix", ...pix }, 201);
});

app.post("/api/public/access/session/billing-portal", async (c) => {
  const session = await requirePublicAccessSession(c, { mutate: true });
  const license = await getLicense(c, session.session.license_id);
  const portal = await createPublicAccessBillingPortalForLicense(c, license, "/meu-acesso?access=portal-return");
  return c.json({ success: true, ...portal }, 200);
});

app.post("/panel-api/payments/checkouts/:sessionId/sync-mercadopago", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const sessionId = c.req.param("sessionId");
  const result = await reconcileMercadoPagoCheckout(c, sessionId);
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "payment_checkout_synced",
    entityType: "checkout",
    entityId: sessionId,
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
    metadata: { provider: "mercadopago", sessionId, ...result },
  });
  return c.json({ success: true, result }, 200);
});

app.post("/api/public/access/session/renewal/pix", async (c) => {
  const session = await requirePublicAccessSession(c, { mutate: true });
  const body = parseBody(z.object({
    mercadoPagoDeviceId: mercadoPagoDeviceIdSchema.optional(),
    planType: billingPlanPeriodSchema.optional(),
    planTier: planTierSchema.optional(),
  }), await c.req.json());
  const license = await getLicense(c, session.session.license_id);
  const expiredRenewal = isEligibleForExpiredPixRenewal(license);
  const earlyRenewal = isEligibleForEarlyPixRenewal(license);
  const cardToPix = isEligibleForExpiredCardToPix(license);
  if (!expiredRenewal && !earlyRenewal && !cardToPix) {
    throw new HTTPException(409, { message: "Esta licenca nao esta elegivel para renovacao Pix." });
  }
  if (cardToPix) await assertExpiredCardToPixReady(c, license);
  const result = await createPublicPixOrder(c, {
    name: license.name,
    contact: license.contact,
    recoveryPin: "",
    acceptedRecoveryNotice: true,
    // A Pix renewal may choose its next recurring plan. When it is paid while
    // access is still active, the selected plan is stored separately and only
    // takes effect after the current paid period ends.
    planType: body.planType || (license.access_type === "annual_subscription" || license.access_type === "annual_manual" ? "annual"
      : license.access_type === "semiannual_subscription" || license.access_type === "semiannual_manual" ? "semiannual" : "monthly"),
    planTier: body.planTier || normalizeStoredPlanTier(license.plan_tier || "ouro", "ouro"),
    mercadoPagoDeviceId: body.mercadoPagoDeviceId,
  }, expiredRenewal || cardToPix
    ? { reactivationLicenseId: license.id, cardToPixVerified: cardToPix }
    : { scheduledRenewalLicenseId: license.id });
  return c.json({ success: true, ...result }, 201);
});

app.post("/api/public/access/session/renewal/card", async (c) => {
  const session = await requirePublicAccessSession(c, { mutate: true });
  const license = await getLicense(c, session.session.license_id);
  const result = await createExpiredCardRenewalCheckout(c, license);
  return c.json({ success: true, ...result }, 201);
});

app.post("/api/public/access/renewal/card", async (c) => {
  const body = parseBody(publicAccessMeSchema, await c.req.json());
  const { license } = await validatePublicAccessCredentials(c, body);
  const result = await createExpiredCardRenewalCheckout(c, license);
  return c.json({ success: true, ...result }, 201);
});

app.post("/api/public/access/plan-change/preview", async (c) => {
  const body = parseBody(publicAccessMeSchema.merge(subscriptionPlanChangeSchema), await c.req.json());
  const planChange = await previewPublicAccessPlanChange(c, body);
  return c.json({ success: true, planChange }, 200);
});

app.post("/api/public/access/plan-change", async (c) => {
  const body = parseBody(publicAccessMeSchema.merge(subscriptionPlanChangeSchema), await c.req.json());
  const planChange = await createPublicAccessPlanChange(c, body);
  return c.json({ success: true, planChange }, 201);
});

app.post("/api/public/access/plan-change/cancel", async (c) => {
  const body = parseBody(publicAccessMeSchema, await c.req.json());
  const planChange = await cancelPublicAccessPlanChange(c, body);
  return c.json({ success: true, planChange }, 200);
});

app.post("/panel-api/licenses/:id/plan-change/cancel", async (c) => {
  const session = await requireAdminSession(c, { mutate: true });
  const licenseId = parseLicenseId(c.req.param("id"));
  const result = await cancelScheduledSubscriptionPlanChange(c, licenseId);
  await writeAdminAuditLog(c, {
    adminUserId: session.session.admin_user_id,
    action: "license_plan_change_canceled",
    entityType: "license",
    entityId: String(licenseId),
    ipHash: session.session.ip_hash,
    userAgentHash: session.session.user_agent_hash,
    metadata: result,
  });
  return c.json({ success: true, result }, 200);
});

app.get("/api/public/access/session/premium/wishlist", async (c) => {
  c.header('Cache-Control','no-store');
  const session = await requirePublicAccessSession(c);
  return c.json({ success: true, wishes: await listPremiumWishes(c, session.session.license_id) });
});

app.delete("/api/public/access/session/premium/wishlist/:appId", async (c) => {
  const session = await requirePublicAccessSession(c, { mutate: true });
  const removed = await removePremiumWish(c, session.session.license_id, c.req.param("appId"));
  return c.json({ success: true, removed });
});

app.post("/api/premium/wishlist/:appId", async (c) => {
  const license = await requireAuthenticatedPremiumLicense(c);
  await savePremiumWish(c, license.id, c.req.param("appId"), await c.req.json());
  return c.json({ success: true }, 201);
});

app.delete('/api/premium/wishlist/:appId',async c=>{
  const license=await requireAuthenticatedPremiumLicense(c);
  return c.json({success:true,removed:await removePremiumWish(c,license.id,c.req.param('appId'))});
});
app.post('/api/premium/slot-watch/:appId',async c=>{
  const license=await requireAuthenticatedPremiumLicense(c);
  await savePremiumSlotWatch(c,license.id,c.req.param('appId'),await c.req.json());
  return c.json({success:true},201);
});
app.delete('/api/premium/slot-watch/:appId',async c=>{
  const license=await requireAuthenticatedPremiumLicense(c);
  await cancelPremiumSlotWatch(c,license.id,c.req.param('appId'));
  return c.json({success:true});
});
app.get('/api/premium/operation-status',async c=>{
  c.header('Cache-Control','no-store');
  const license=await requireReadablePremiumLicense(c);
  const operationId=parseBody(z.string().regex(/^[a-zA-Z0-9_-]{8,120}$/),c.req.query('operationId'));
  return c.json({success:true,...await readPremiumOperation(c,license.id,operationId)});
});

app.get("/api/premium/catalog", async (c) => {
  c.header('Cache-Control','no-store');
  const license = await requireReadablePremiumLicense(c);
  const games = await listPremiumCatalog(c, license.id);

  return c.json({
    success: true,
    games,
  }, 200);
});

app.post("/api/premium/activate", async (c) => {
  const license = await requireAuthenticatedPremiumLicense(c);
  const body = parseBody(premiumActivationRequestSchema, await c.req.json());
  const operationId=body.operationId||crypto.randomUUID();
  await startPremiumOperation(c,license.id,body.appId,operationId);

  let reservation: Awaited<ReturnType<typeof reservePremiumActivation>>;
  try {
    reservation = await reservePremiumActivation(c, license.id, body.appId,{retryGrantId:body.retryGrantId,operationId});
  } catch (error) {
    await finishPremiumOperation(c,license.id,operationId,'failed');
    const game = await getPremiumGame(c, body.appId).catch(() => null);
    await writePremiumActivityLog(c, license, {
      action: "premium_activation_failed",
      status: "denied",
      appId: body.appId,
      gameName: game?.name || null,
      reason: "premium_reservation_failed",
      metadata: {
        stage: "reservation",
        activationType: game?.activationType || null,
        error: getErrorMessage(error),
        httpStatus: getErrorStatus(error),
      },
    });
    throw error;
  }

  if (reservation.game.activationType === "third_party") {
    return c.json({
      success: true,
      appId: body.appId,
      activationType: reservation.game.activationType,
      reservationId: reservation.reservationId,
      activation: {
        appId: body.appId,
        reservationId: reservation.reservationId,
        archiveFileName: `${body.appId}.zip`,
        archiveKey: reservation.game.archiveKey,
        archiveDownloadPath: getPremiumDownloadPath(body.appId),
        archiveDownloadUrl: getPremiumDownloadUrl(c, body.appId),
        launchExecutablePath: reservation.game.launchExecutablePath,
      },
      cooldownUntil: null,
    }, 200);
  }

  const steamAccountId = String(c.env.STEAM_ACCOUNT_ID || "").trim();
  if (!steamAccountId) {
    await failPremiumActivationReservation(
      c,
      reservation.reservationId,
      "configuration",
      "STEAM_ACCOUNT_ID is not configured",
    );
    await writePremiumActivityLog(c, license, {
      action: "premium_activation_failed",
      status: "denied",
      appId: body.appId,
      gameName: reservation.game.name,
      reason: "premium_configuration_failed",
      metadata: {
        stage: "configuration",
        activationType: reservation.game.activationType,
        reservationId: reservation.reservationId,
        error: "STEAM_ACCOUNT_ID is not configured",
      },
    });
    throw new HTTPException(500, { message: "STEAM_ACCOUNT_ID is not configured" });
  }

  let worker: Awaited<ReturnType<typeof callMerlinWorker>> | null = null;
  await claimPremiumGenerationForLicense(c,reservation.reservationId,license.id,body.appId);
  try {
    worker = await callMerlinWorker(c, body.appId, steamAccountId);
    if (!worker.ok) {
      await failPremiumActivationReservation(
        c,
        reservation.reservationId,
        "worker_call",
        worker.error?.upstreamBody || worker.error?.message || "Merlin worker request failed",
      );
      await writePremiumActivityLog(c, license, {
        action: "premium_activation_failed",
        status: "denied",
        appId: body.appId,
        gameName: reservation.game.name,
        reason: "premium_worker_failed",
        metadata: {
          stage: "worker_call",
          activationType: reservation.game.activationType,
          reservationId: reservation.reservationId,
          worker: getPremiumWorkerLogPayload(worker),
        },
      });
      maybeRecordPremiumWorkerAlert(c, {
        licenseId: license.id,
        appId: body.appId,
        gameName: reservation.game.name,
        worker,
        source: "premium_activation",
      });

      return c.json({
        success: false,
        stage: "worker_call",
        error: worker.error?.message || "Merlin worker request failed",
        worker: {
          status: worker.status,
          ok: worker.ok,
          payload: worker.payload,
          error: worker.error,
        },
      }, 502);
    }

    const completion = await completePremiumActivation(c, reservation.reservationId,true);
    const activation = getPremiumActivationPayload(
      worker,
      body.appId,
      steamAccountId,
      reservation.game.archiveKey,
      c,
    );
    await writePremiumActivityLog(c, license, {
      action: "premium_activation_success",
      status: "success",
      appId: body.appId,
      gameName: reservation.game.name,
      metadata: {
        stage: "completed",
        activationType: reservation.game.activationType,
        reservationId: reservation.reservationId,
        archiveKey: reservation.game.archiveKey,
        cooldownUntil: completion.cooldownUntil,
      },
    });

    return c.json({
      success: true,
      appId: body.appId,
      steamAccountId,
      activation,
      cooldownUntil: completion.cooldownUntil,
    }, 200);
  } catch (error) {
    if (!worker || !worker.ok) {
      const failureStage = worker ? "activation_unhandled" : "worker_call";
      const failureReason = worker ? "premium_activation_unhandled" : "premium_worker_unreachable";
      if (!worker) maybeRecordPremiumWorkerAlert(c, { licenseId: license.id, appId: body.appId,
        gameName: reservation.game.name, source: 'premium_activation',
        worker: { status: 502, ok: false, payload: null, error: null } });
      await failPremiumActivationReservation(
        c,
        reservation.reservationId,
        failureStage,
        error instanceof Error ? error.message : "Unknown activation error",
        true,
      );
      await writePremiumActivityLog(c, license, {
        action: "premium_activation_failed",
        status: "denied",
        appId: body.appId,
        gameName: reservation.game.name,
        reason: failureReason,
        metadata: {
          stage: failureStage,
          activationType: reservation.game.activationType,
          reservationId: reservation.reservationId,
          error: getErrorMessage(error),
          worker: getPremiumWorkerLogPayload(worker),
        },
      });
    }
    else await failPremiumActivationReservation(c,reservation.reservationId,'completion',getErrorMessage(error),true);
    throw error;
  }
});

app.post("/api/premium/activate-third-party", async (c) => {
  const license = await requireAuthenticatedPremiumLicense(c);
  const body = parseBody(premiumThirdPartyActivationRequestSchema, await c.req.json());
  const game = await assertPremiumDownloadAccess(c, license.id, body.appId);
  const reservationId = body.reservationId
    || await findPremiumActivationReservationForLicense(c, license.id, body.appId);

  if (!reservationId) {
    throw new HTTPException(409, { message: "Premium activation reservation is not available" });
  }

  await claimPremiumGenerationForLicense(c, reservationId, license.id, body.appId);

  let worker: Awaited<ReturnType<typeof callMerlinWorkerThirdPartyToken>>;
  try {
    worker = await callMerlinWorkerThirdPartyToken(c, body.tokenReq);
  } catch (error) {
    await failPremiumActivationReservationForLicense(
      c,
      reservationId,
      license.id,
      body.appId,
      "worker_call",
      getErrorMessage(error),
      true,
    );
    await writePremiumActivityLog(c, license, {
      action: "premium_activation_failed",
      status: "denied",
      appId: body.appId,
      gameName: game.name,
      reason: "premium_worker_unreachable",
      metadata: {
        stage: "worker_call",
        activationType: game.activationType,
        reservationId,
        error: getErrorMessage(error),
        httpStatus: getErrorStatus(error),
      },
    });
    maybeRecordPremiumWorkerAlert(c, { licenseId: license.id, appId: body.appId,
      gameName: game.name, source: 'premium_third_party_activation',
      worker: { status: 502, ok: false, payload: null, error: null } });
    throw error;
  }
  if (!worker.ok) {
    await failPremiumActivationReservationForLicense(
      c,
      reservationId,
      license.id,
      body.appId,
      "worker_call",
      worker.error?.upstreamBody || worker.error?.message || "Merlin worker request failed",
    );
    await writePremiumActivityLog(c, license, {
      action: "premium_activation_failed",
      status: "denied",
      appId: body.appId,
      gameName: game.name,
      reason: "premium_token_generation_failed",
      metadata: {
        stage: "worker_call",
        activationType: game.activationType,
        reservationId,
        worker: getPremiumWorkerLogPayload(worker),
      },
    });
    maybeRecordPremiumWorkerAlert(c, {
      licenseId: license.id,
      appId: body.appId,
      gameName: game.name,
      worker,
      source: "premium_third_party_activation",
    });

    return c.json({
      success: false,
      stage: "worker_call",
      error: worker.error?.message || "Merlin worker request failed",
      worker: {
        status: worker.status,
        ok: worker.ok,
        payload: worker.payload,
        error: worker.error,
      },
    }, 502);
  }

  const payload = worker.payload && typeof worker.payload === "object" && !Array.isArray(worker.payload)
    ? worker.payload as Record<string, unknown>
    : null;
  const parsed = payload && typeof payload.parsed === "object" && payload.parsed !== null && !Array.isArray(payload.parsed)
    ? payload.parsed as Record<string, unknown>
    : null;
  const activationPayload = typeof payload?.token === "string"
    ? payload.token
    : typeof parsed?.token === "string"
      ? parsed.token
      : null;

  if (!activationPayload) {
    await failPremiumActivationReservationForLicense(
      c,
      reservationId,
      license.id,
      body.appId,
      "worker_payload",
      "Merlin worker did not return an activation payload",
      true,
    );
    await writePremiumActivityLog(c, license, {
      action: "premium_activation_failed",
      status: "denied",
      appId: body.appId,
      gameName: game.name,
      reason: "premium_token_payload_missing",
      metadata: {
        stage: "worker_payload",
        activationType: game.activationType,
        reservationId,
        worker: getPremiumWorkerLogPayload(worker),
      },
    });

    return c.json({
      success: false,
      stage: "worker_payload",
      error: "Merlin worker did not return an activation payload",
      worker: {
        status: worker.status,
        ok: worker.ok,
        payload: worker.payload,
      },
    }, 502);
  }

  let completion: Awaited<ReturnType<typeof completePremiumActivationForLicense>>;
  try {
    completion = await completePremiumActivationForLicense(
      c,
      reservationId,
      license.id,
      body.appId,
      true,
    );
  } catch (error) {
    await failPremiumActivationReservationForLicense(c,reservationId,license.id,body.appId,'completion',getErrorMessage(error),true);
    await writePremiumActivityLog(c, license, {
      action: "premium_activation_failed",
      status: "denied",
      appId: body.appId,
      gameName: game.name,
      reason: "premium_completion_failed",
      metadata: {
        stage: "completion",
        activationType: game.activationType,
        reservationId,
        error: getErrorMessage(error),
        tokenGenerated: true,
      },
    });
    throw error;
  }
  await writePremiumActivityLog(c, license, {
    action: "premium_activation_success",
    status: "success",
    appId: body.appId,
    gameName: game.name,
    metadata: {
      stage: "completed",
      activationType: game.activationType,
      reservationId,
      archiveKey: game.archiveKey,
      cooldownUntil: completion.cooldownUntil,
    },
  });

  return c.json({
    success: true,
    appId: body.appId,
    reservationId,
    cooldownUntil: completion.cooldownUntil,
    activation: {
      appId: body.appId,
      activationPayload,
    },
  }, 200);
});

app.post("/api/premium/activation-events", async (c) => {
  const license = await requireAuthenticatedPremiumLicense(c);
  const body = parseBody(premiumActivationEventSchema, await c.req.json());
  const game = await getPremiumGame(c, body.appId);

  if (body.reservationId && body.cooldownApplied !== true) {
    await failPremiumActivationReservationForLicense(
      c,
      body.reservationId,
      license.id,
      body.appId,
      body.stage,
      body.message || body.reason || null,
    );
  }

  await writePremiumActivityLog(c, license, {
    action: "premium_activation_failed",
    status: "denied",
    appId: body.appId,
    gameName: game?.name || null,
    reason: body.reason || "premium_local_failure",
    metadata: {
      stage: body.stage,
      activationType: body.activationType || game?.activationType || null,
      reservationId: body.reservationId || null,
      cooldownApplied: body.cooldownApplied === true,
      message: body.message || null,
    },
  });

  return c.json({ success: true }, 200);
});

app.get("/api/premium/download", async (c) => {
  const license = await requireAuthenticatedPremiumLicense(c);
  const query = parseBody(activationDownloadQuerySchema, c.req.query());
  if (!c.env.MERLIN_ACTIVATIONS) {
    throw new HTTPException(500, { message: "MERLIN_ACTIVATIONS is not configured" });
  }

  const game = await assertPremiumDownloadAccess(c, license.id, query.appid);
  const object = await c.env.MERLIN_ACTIVATIONS.get(game.archiveKey);
  if (!object) {
    throw new HTTPException(404, { message: "Premium activation archive not found" });
  }

  const headers = new Headers();
  if (typeof object.writeHttpMetadata === "function") {
    object.writeHttpMetadata(headers);
  } else {
    headers.set("Content-Type", "application/zip");
  }
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Disposition", `attachment; filename="${query.appid}.zip"`);
  headers.set("x-merlin-activation-source", "r2-premium");

  return new Response(object.body, {
    status: 200,
    headers,
  });
});

app.get("/api/polls/active", async (c) => {
  const license = await requireAuthenticatedPremiumLicense(c);
  const polls = await listActivePolls(c, license.id);
  return c.json({ success: true, polls }, 200);
});

app.post("/api/polls/:id/vote", async (c) => {
  const license = await requireAuthenticatedPremiumLicense(c);
  const body = parseBody(pollVoteSchema, await c.req.json());
  const poll = await votePoll(c, c.req.param("id"), license.id, body);
  return c.json({ success: true, poll }, 200);
});

app.post("/api/launcher/cloud/credentials", issueCloudCredentials);
app.post("/api/launcher/cloud/revoke", revokeCloudCredentials);
app.get("/api/launcher/cloud/games", listCloudGames);
app.get("/api/launcher/cloud/games/:appId", getCloudGame);
app.get("/api/launcher/cloud/export/:appId/:versionId", getCloudExport);
app.get("/api/launcher/cloud/export/:appId/:versionId/file", getCloudExportFile);
app.post("/api/launcher/cloud/restore", restoreCloudGame);
app.all("/merlin-cloud", handleCloudGateway);
app.all("/merlin-cloud/*", handleCloudGateway);

app.get("/api/home", async (c) => {
  await requireLauncherLicense(c);
  const home = await listHomeContent(c, false);
  return c.json({ success: true, home }, 200);
});

app.get("/api/home/revision", async (c) => {
  await requireLauncherLicense(c);
  return c.json({ success: true, ...(await getHomeContentRevision(c)) }, 200);
});

app.get("/api/home/items/:id/image", async (c) => {
  const image = await getHomeContentImage(c, c.req.param("id"));
  if (image.kind === "r2") {
    const headers = new Headers();
    image.object.writeHttpMetadata(headers);
    headers.set("Cache-Control", "public, max-age=300, stale-while-revalidate=86400");
    return new Response(image.object.body, { status: 200, headers });
  }
  const headers = new Headers();
  headers.set("Content-Type", image.response.headers.get("content-type") || "image/jpeg");
  headers.set("Cache-Control", "public, max-age=300, stale-while-revalidate=86400");
  return new Response(image.response.body, { status: 200, headers });
});

app.get("/api/release-notes", async (c) => {
  await requireLauncherLicense(c);
  const releases = await listPublishedReleaseNotes(c, c.req.query("locale"), c.req.query("version"));
  return c.json({ success: true, releases }, 200);
});

app.get("/api/release-notes/:id/hero", async (c) => {
  const object = await getReleaseNoteHero(c, c.req.param("id"));
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=300, stale-while-revalidate=86400");
  return new Response(object.body, { status: 200, headers });
});

app.get("/api/announcements/eligible", async (c) => {
  const license = await requireLauncherSearchLicense(c);
  const announcement = await getEligibleAnnouncement(c, license.id);
  return c.json({ success: true, announcement }, 200);
});

app.post("/api/announcements/:id/view", async (c) => {
  const license = await requireLauncherSearchLicense(c);
  const result = await recordAnnouncementView(c, c.req.param("id"), license.id);
  return c.json(result, 200);
});

app.post("/api/announcements/:id/dismiss", async (c) => {
  const license = await requireLauncherSearchLicense(c);
  const result = await dismissAnnouncementForever(c, c.req.param("id"), license.id);
  return c.json(result, 200);
});

app.get("/api/announcements/:id/image", async (c) => {
  const { object } = await getAnnouncementImageObject(c, c.req.param("id"));
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=300");
  return new Response(object.body, { status: 200, headers });
});

app.post("/api/activations/generate", async (c) => {
  try {
    requireInternalAdminSecret(c);

    const body = parseBody(activationGenerateSchema, await c.req.json());
    const steamAccountId = body.steamAccountId || String(c.env.STEAM_ACCOUNT_ID || "").trim();
    if (!steamAccountId) {
      return c.json({
        success: false,
        stage: "config",
        error: "STEAM_ACCOUNT_ID is not configured",
      }, 500);
    }

    const worker = await callMerlinWorker(c, body.appId, steamAccountId);
    if (!worker.ok) {
      return c.json({
        success: false,
        stage: "worker_call",
        error: worker.error?.message || "Merlin worker request failed",
        worker,
      }, 502);
    }

    const assetKey = getActivationAssetKey(body.appId);
    const asset = c.env.MERLIN_ACTIVATIONS
      ? await c.env.MERLIN_ACTIVATIONS.head(assetKey)
      : null;
    const activation = getActivationPayload(worker, body.appId, steamAccountId, c);

    return c.json({
      success: true,
      appId: body.appId,
      steamAccountId,
      activation,
      worker,
      activationAsset: {
        bucketBound: Boolean(c.env.MERLIN_ACTIVATIONS),
        key: assetKey,
        exists: Boolean(asset),
        size: asset?.size || 0,
        etag: asset?.etag || null,
        uploaded: asset?.uploaded ? asset.uploaded.toISOString() : null,
      },
    }, 200);
  } catch (error) {
    return c.json({
      success: false,
      stage: "unhandled",
      error: error instanceof Error ? error.message : "Unknown error",
      stack: error instanceof Error ? String(error.stack || "") : null,
    }, 500);
  }
});

app.get("/api/activations/download", async (c) => {
  requireInternalAdminSecret(c);

  const query = parseBody(activationDownloadQuerySchema, c.req.query());
  if (!c.env.MERLIN_ACTIVATIONS) {
    throw new HTTPException(500, { message: "MERLIN_ACTIVATIONS is not configured" });
  }

  const assetKey = getActivationAssetKey(query.appid);
  const object = await c.env.MERLIN_ACTIVATIONS.get(assetKey);
  if (!object) {
    throw new HTTPException(404, { message: "Activation archive not found" });
  }

  const headers = new Headers();
  if (typeof object.writeHttpMetadata === "function") {
    object.writeHttpMetadata(headers);
  } else {
    headers.set("Content-Type", "application/zip");
  }
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Disposition", `attachment; filename="${query.appid}.zip"`);
  headers.set("x-merlin-activation-source", "r2-activation");

  return new Response(object.body, {
    status: 200,
    headers,
  });
});

openapi.get("/api/health", HealthRoute);
app.get('/api/games/catalog-cache',async c=>{
  await requireLauncherSearchLicense(c);
  const requested=c.req.query('appIds');
  let rows;
  if(requested!==undefined){
    const ids=[...new Set(requested.split(',').map(value=>value.trim()))];
    if(ids.length<1||ids.length>100||ids.some(value=>!/^\d+$/.test(value)))throw new HTTPException(400,{message:'Invalid appIds'});
    rows=await c.env.merlin_db.prepare(`SELECT app_id,name,cover_url,cover_source FROM games_catalog WHERE app_id IN (${ids.map(()=>'?').join(',')})`).bind(...ids).all<{app_id:string;name:string;cover_url:string|null;cover_source:string|null}>();
  }else{
    rows=await c.env.merlin_db.prepare('SELECT app_id,name,cover_url,cover_source FROM games_catalog ORDER BY updated_at DESC LIMIT 5000').all<{app_id:string;name:string;cover_url:string|null;cover_source:string|null}>();
  }
  return c.json({games:(rows.results||[]).map(row=>({appid:row.app_id,name:row.name,header_image:row.cover_source==='ryuu_image'?null:row.cover_url}))});
});
openapi.get("/api/version", VersionRoute);
openapi.post("/api/games/search", GamesSearchRoute);
app.post("/api/games/catalog/installed", bodyLimit({ maxSize: 256 }), async c => {
  await requireLauncherSearchLicense(c);
  const { appId } = parseBody(z.object({ appId: z.string().regex(/^\d+$/).max(20) }), await c.req.json());
  const registered = await registerInstalledGameInCatalog(c, appId);
  return c.json({ success: true, registered });
});
const gameImageReportLimit = bodyLimit({ maxSize: 2048 });
const gameImageReportSchema = z.object({ sourceUrl: z.string().max(600).optional() });
const gameImageAppIdSchema = z.string().refine(validImageAppId, "AppID inválido.");
const gameImagesPanelQuery = z.object({
  view: z.enum(["queue", "assets"]).default("queue"),
  cursor: z.string().max(4096).optional(),
  appId: gameImageAppIdSchema.optional(),
});

app.get("/api/public/game-images/:appId", (c) => serveGameImage(c, c.req.raw.method === "HEAD"));

app.post("/api/public/game-images/:appId", gameImageReportLimit, async (c) => {
  const appId = parseBody(gameImageAppIdSchema, c.req.param("appId"));
  if (!c.env.GAME_IMAGE_QUEUE) return c.body(null, 503);
  if (c.req.header("sec-fetch-site") === "cross-site") return c.body(null, 403);
  await enforceGameImageReportRateLimit(c, "");
  const body = parseBody(gameImageReportSchema, await c.req.json());
  c.executionCtx.waitUntil((async () => {
    const votingImage = communityVotingImage(appId);
    if (votingImage) {
      await enqueueGameImage(c.env, appId, "catalog", body.sourceUrl || votingImage);
      return;
    }
    const game = await c.env.merlin_db.prepare(`
      SELECT cover_url FROM catalog_games WHERE app_id = ?
      UNION ALL SELECT cover_url FROM premium_games WHERE app_id = ? AND enabled = 1
      LIMIT 1
    `).bind(appId, appId).first<{ cover_url: string | null }>();
    if (game) await enqueueGameImage(c.env, appId, "catalog", body.sourceUrl || game.cover_url);
  })().catch(() => console.warn("[game-images] catalog-report-failed", { appId })));
  return c.body(null, 202);
});

app.post("/api/games/images/:appId", gameImageReportLimit, async (c) => {
  const license = await requireLauncherLicense(c);
  const appId = parseBody(gameImageAppIdSchema, c.req.param("appId"));
  if (!c.env.GAME_IMAGE_QUEUE) return c.body(null, 503);
  await enforceGameImageReportRateLimit(c, "license:" + license.id);
  const body = parseBody(gameImageReportSchema, await c.req.json());
  queueGameImageInBackground(c, appId, "launcher", body.sourceUrl);
  return c.body(null, 202);
});

app.get("/panel-api/game-images/processing", async (c) => {
  await requireAdminSession(c);
  c.header("Cache-Control", "no-store");
  const [activity, bulkImport] = await Promise.all([listProcessingGameImages(c), getGameImageImportProgress(c.env).catch(() => null)]);
  return c.json({ ...activity, bulkImport });
});

const gameImageDashboardQuery = z.object({
  view: z.enum(["queued", "completed", "failed"]),
  page: z.coerce.number().int().positive().max(100000).default(1),
  appId: gameImageAppIdSchema.optional(),
});

app.get("/panel-api/game-images/dashboard", async (c) => {
  await requireAdminSession(c);
  const query = parseBody(gameImageDashboardQuery, c.req.query());
  c.header("Cache-Control", "no-store");
  try {
    return c.json(await listGameImageDashboard(c, query));
  } catch (error) {
    if (!isGameImageStorageThrottled(error)) throw error;
    c.header("Retry-After", "10");
    return c.json({ success: false, error: "A lista de imagens está temporariamente ocupada. Tente atualizar em instantes." }, 503);
  }
});

app.get("/panel-api/game-images", async (c) => {
  await requireAdminSession(c);
  const { view, cursor, appId } = parseBody(gameImagesPanelQuery, c.req.query());
  c.header("Cache-Control", "no-store");
  return c.json(await listGameImages(c.env, view, cursor, appId));
});

app.post("/panel-api/game-images/:appId", async (c) => {
  await requireAdminSession(c, { mutate: true });
  const appId = parseBody(gameImageAppIdSchema, c.req.param("appId"));
  return c.json({ status: await enqueueGameImage(c.env, appId, "admin") });
});

openapi.get("/api/public/catalog", PublicCatalogRoute);
openapi.get("/api/public/catalog/:appId/cover", PublicCatalogCoverRoute);
openapi.post("/api/public/catalog/consult", PublicCatalogConsultRoute);
app.post("/api/manifests/status-batch", async (c) => {
  await requireLauncherLicense(c);
  const schema = z.object({ appIds: z.array(z.string().regex(/^\d+$/)).min(1).max(20) }).strict();
  let payload: unknown;
  try { payload = await c.req.json(); } catch { throw new HTTPException(400, { message: "Invalid request" }); }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new HTTPException(400, { message: "Invalid appIds" });
  const [overrides, updatePolicy] = await Promise.all([readOverrides(c.env), getLauncherUpdatePolicySettings(c)]);
  return c.json({ success: true, items: [...new Set(parsed.data.appIds)].map(appId => ({
    appId,
    requiresVersionPin: !updatePolicy.automaticUpdatesEnabled || Boolean(overrides[appId]?.manifestOverride?.enabled),
  })) }, 200);
});

app.get("/api/manifests/status", async (c) => {
  await requireLauncherLicense(c);

  const appId = String(c.req.query("appid") || "").trim();
  if (!/^\d+$/.test(appId)) {
    throw new HTTPException(400, { message: "Invalid appid" });
  }

  const [overrides, updatePolicy] = await Promise.all([
    readOverrides(c.env),
    getLauncherUpdatePolicySettings(c),
  ]);
  const requiresVersionPin = !updatePolicy.automaticUpdatesEnabled || Boolean(overrides[appId]?.manifestOverride?.enabled);

  return c.json({
    success: true,
    appId,
    requiresVersionPin,
    automaticUpdatesEnabled: updatePolicy.automaticUpdatesEnabled,
  }, 200);
});

app.post("/api/launcher/billing-portal", async (c) => {
  const license = await requireLauncherLicense(c);
  const result = await createLauncherBillingPortalSession(c, license.id);
  return c.json({ success: true, ...result }, 200);
});

app.get("/api/launcher/access-notice", async (c) => {
  c.header("Cache-Control", "no-store");
  const identity = await requireLauncherSearchLicense(c);
  const license = await getLicense(c, identity.id);
  const recurringPix = !license.stripe_subscription_id
    && ["monthly_subscription", "semiannual_subscription", "semiannual_manual", "annual_subscription", "annual_manual"].includes(license.access_type || "");
  const paidRenewal = recurringPix ? await c.env.merlin_db
    .prepare(`
      SELECT id FROM checkout_sessions
      WHERE provider = 'mercadopago'
        AND scheduled_renewal_license_id = ?
        AND payment_status = 'paid'
        AND renewal_applied_at IS NULL
      LIMIT 1
    `)
    .bind(license.id)
    .first<{ id: number }>() : null;
  const expired = new Date(license.expires_at).getTime() < Date.now();
  return c.json({
    success: true,
    license: {
      expiresAt: license.expires_at.slice(0, 10),
      status: expired ? "expired" : license.status,
      planTier: license.plan_tier || "ouro",
      billing: {
        accessType: license.access_type || "free",
        billingStatus: license.billing_status || "none",
        entitlementExpiresAt: license.expires_at,
        currentPeriodEnd: license.billing_current_period_end || null,
        cancelAtPeriodEnd: license.billing_cancel_at_period_end === 1,
        canManageSubscription: ["monthly_subscription", "semiannual_subscription", "annual_subscription"].includes(license.access_type || "") && Boolean(license.stripe_subscription_id),
        renewalScheduled: Boolean(paidRenewal),
      },
    },
  }, 200);
});

const launcherProfileSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().max(32).nullable().refine(value => !value || /^\+?[\d\s().-]+$/.test(value) &&
    value.replace(/\D/g, "").length >= 8 && value.replace(/\D/g, "").length <= 15),
  emailCode: z.string().trim().regex(/^(?:\d{6}|12345)$/).optional(),
}).strict();

app.get("/api/launcher/profile", async (c) => c.json({ success: true, profile: await getLauncherProfile(c) }, 200));
app.post("/api/launcher/profile/email-verification", async (c) => {
  const body = parseBody(z.object({ email: z.string().trim().email().max(254) }).strict(), await c.req.json());
  return c.json(await startLauncherProfileEmailChange(c, body.email), 200);
});
app.put("/api/launcher/profile", async (c) => {
  const body = parseBody(launcherProfileSchema, await c.req.json());
  return c.json({ success: true, profile: await updateLauncherProfile(c, body) }, 200);
});

app.post("/api/auth/reset-hwid", async (c) => {
  const body = parseBody(launcherHwidResetSchema, await c.req.json());
  await enforceLoginRateLimit(c, body);

  const license = await c.env.merlin_db
    .prepare(`SELECT id, license_key, name, hwid, hwid_reset_at, expires_at, status FROM licenses WHERE license_key = ? LIMIT 1`)
    .bind(body.licenseKey)
    .first<{ id: number; license_key: string; name: string; hwid: string | null; hwid_reset_at: string | null; expires_at: string; status: string }>();
  const now = new Date();
  if (!license || license.status !== "active" || Number.isNaN(new Date(license.expires_at).getTime()) || new Date(license.expires_at) < now) {
    throw new HTTPException(401, { message: "Não foi possível redefinir esta licença." });
  }
  if (!license.hwid) {
    return c.json({ success: true, reset: false, message: "Esta licença já está pronta para ser ativada neste computador." }, 200);
  }

  const resetAt = license.hwid_reset_at ? new Date(license.hwid_reset_at) : null;
  const nextResetAt = resetAt && !Number.isNaN(resetAt.getTime()) ? new Date(resetAt.getTime() + 30 * 24 * 60 * 60 * 1000) : null;
  if (nextResetAt && nextResetAt > now) {
    return c.json({ success: false, code: "hwid_reset_unavailable", retryAt: nextResetAt.toISOString() }, 409);
  }

  const nowIso = now.toISOString();
  const changed = await c.env.merlin_db
    .prepare(`UPDATE licenses SET hwid = NULL, hwid_reset_at = ?, updated_at = ? WHERE id = ? AND hwid IS NOT NULL AND (hwid_reset_at IS NULL OR hwid_reset_at <= ?)`)
    .bind(nowIso, nowIso, license.id, new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString())
    .run();
  if (Number(changed.meta.changes || 0) !== 1) {
    return c.json({ success: false, code: "hwid_reset_unavailable", retryAt: nextResetAt?.toISOString() || null }, 409);
  }

  await writeUserActivityLog(c, {
    licenseId: license.id,
    licenseKey: license.license_key,
    userName: license.name,
    action: "hwid_reset_success",
    status: "success",
    ipAddress: getClientIp(c),
    hwid: body.hwid,
    metadata: { source: "launcher", monthlyLimitDays: 30 },
  });
  return c.json({ success: true, reset: true }, 200);
});

app.post("/api/fixes/license-token", async (c) => {
  const appId = String(c.req.query("appid") || "").trim();
  if (appId !== SPECIAL_CORRECTION_APP_ID) {
    throw new HTTPException(404, { message: "Correction not found" });
  }

  if (!supportsSpecialCorrection(c.req.header("x-merlin-version"))) {
    const error = new HTTPException(426, { message: "Update Merlin to use this correction" }) as HTTPException & {
      code?: string;
      minimumVersion?: string;
    };
    error.code = "launcher_update_required";
    error.minimumVersion = SPECIAL_CORRECTION_MINIMUM_VERSION;
    throw error;
  }

  const license = await requireLauncherLicense(c);
  await enforceManifestsRateLimit(c, license.id);

  const overrides = await readOverrides(c.env);
  if (!overrides[appId]?.fixOverride?.enabled || overrides[appId]?.specialCorrectionEnabled === false) {
    throw new HTTPException(404, { message: "Correction not found" });
  }

  const configuredKey = c.env.LICENSE_FILE_AES_KEY_BASE64?.trim();
  if (!configuredKey) {
    throw new HTTPException(500, { message: "License file processing is not configured" });
  }

  const declaredLength = Number(c.req.header("content-length") || "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_LICENSE_FILE_BYTES) {
    const error = new HTTPException(400, { message: "Could not process license file" }) as HTTPException & { code?: string };
    error.code = "license_file_too_large";
    throw error;
  }

  const licenseBytes = new Uint8Array(await c.req.arrayBuffer());
  try {
    const token = await extractTokenFromLicenseFile(licenseBytes, configuredKey);
    c.header("Cache-Control", "no-store");
    return c.json({ success: true, token }, 200);
  } catch (cause) {
    if (cause instanceof LicenseTokenError) {
      const status = cause.code === "invalid_decryption_key" ? 500 : 400;
      const message = status === 500
        ? "License file processing is not configured"
        : "Could not process license file";
      const error = new HTTPException(status, { message }) as HTTPException & { code?: string };
      error.code = cause.code;
      throw error;
    }
    throw cause;
  }
});

openapi.get("/api/manifests", ManifestsRoute);
openapi.get("/api/fixes/catalog", FixesCatalogRoute);
openapi.get("/api/fixes/download", FixesDownloadRoute);
openapi.post("/api/fixes/vote", FixesVoteRoute);
openapi.post("/api/auth/login", LoginRoute);
openapi.post("/api/public/email-verification/start", PublicEmailVerificationStartRoute);
openapi.post("/api/public/email-verification/verify", PublicEmailVerificationVerifyRoute);

registerCustomGamesRoutes(app);
registerFixImportRoutes(app);

app.onError((error, c) => {
  const status = getErrorStatus(error);
  if (error instanceof HTTPException || status) {
    const errorStatus = status || (error as HTTPException).status;
    const message = error instanceof Error ? error.message : "Request failed";
    const diagnosticError = error as HTTPException & { licenseId?: unknown };
    const logPayload = {
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      status: errorStatus,
      message,
      ...(Number.isInteger(diagnosticError.licenseId) ? { licenseId: diagnosticError.licenseId } : {}),
    };
    if (errorStatus >= 500) {
      logApiError(c, error, errorStatus);
    } else {
      console.warn("[merlin-api:client-error]", logPayload);
    }
    const codedError = error as unknown as { code?: unknown; minimumVersion?: unknown };
    const code = typeof codedError.code === "string" && (errorStatus < 500 || error instanceof HTTPException)
      ? codedError.code
      : undefined;
    return c.json({
      success: false,
      error: errorStatus === 500 || (errorStatus >= 500 && !(error instanceof HTTPException))
        ? "Internal Server Error"
        : message,
      ...(code ? { code } : {}),
      ...(typeof codedError.minimumVersion === "string"
        ? { minimumVersion: codedError.minimumVersion }
        : {}),
    }, errorStatus as 400 | 401 | 403 | 404 | 409 | 426 | 429 | 500 | 502 | 503);
  }

  logApiError(c, error, 500);
  return c.json({ success: false, error: "Internal Server Error" }, 500);
});

app.notFound((c) => {
  const url = new URL(c.req.url);
  const { pathname } = url;

  if (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/panel-api/") ||
    pathname.startsWith("/doc") ||
    pathname.startsWith("/openapi")
  ) {
    return c.json(
      {
        success: false,
        error: "Not Found",
      },
      404,
    );
  }

  return c.env.ASSETS.fetch(c.req.raw);
});

export default {
  fetch: app.fetch,
  async queue(batch: MessageBatch<IntegrityQueueMessage | GameImageMessage>, env: AppBindings, _ctx: ExecutionContext) {
    if (batch.queue === "merlin-game-images" || batch.queue === "merlin-game-images-staging") {
      await consumeGameImages(batch as MessageBatch<GameImageMessage>, env);
      return;
    }
    await consumeCustomGameIndexQueue(batch as MessageBatch<IntegrityQueueMessage>, env);
  },
  async scheduled(controller: ScheduledController, env: AppBindings, _ctx: ExecutionContext) {
    if (env.ENVIRONMENT === 'staging') {
      _ctx.waitUntil(processFixImportQueue(env).catch(() => console.error('[FixImport] processing-failed')));
      return;
    }
    const scheduledAt = new Date(controller.scheduledTime);
    // Each schedule has its own invocation. Never launch game maintenance in an email invocation.
    if (controller.cron === CUSTOM_GAME_CLEANUP_CRON) {
      await runCustomGameMaintenance(env,'cron');
      return;
    }
    if (controller.cron === BILLING_EMAIL_CRON) {
      try { await runBillingNotificationCron(env,scheduledAt); }
      finally { await checkBillingNotificationAlerts(env,new Date(),_ctx); }
      return;
    }
    await runBillingRecoveryJob(env).catch(()=>console.error('[billing-notifications] recovery-failed'));
    if (scheduledAt.getUTCMinutes()%5===0) await checkBillingNotificationAlerts(env,new Date(),_ctx)
      .catch(()=>console.error('[billing-notifications] monitor-failed'));
    await runPremiumNotificationCron(env,scheduledAt).catch(()=>console.error('[PremiumNotifications] dispatch-failed'));
    _ctx.waitUntil(processFixImportQueue(env).catch(() => console.error('[FixImport] processing-failed')));
    _ctx.waitUntil(dispatchGameImageImport(env)
      .catch(() => console.error("[game-images] bulk-import-dispatch-failed"))
      .then(() => syncLegacyWaitingIndex(env))
      .catch(error => console.warn("[game-images] waiting-index-sync-failed", error)));
    _ctx.waitUntil(refreshGameImageDashboardHistory(env));
    _ctx.waitUntil(dispatchPendingIntegrityQueue(env).catch(() => {
      console.error("[CustomGamesIntegrity] queue-dispatch-failed");
    }));
    if (scheduledAt.getUTCMinutes() === 0) _ctx.waitUntil(capturePaidSubscriberSnapshot(env, scheduledAt).catch(() => {
      console.error("[Finance] subscriber-snapshot-failed");
    }));
    if (scheduledAt.getUTCMinutes() !== 0) {
      await Promise.all([runCatalogEnrichment(env), runCatalogAvailabilitySync(env)]);
      return;
    }
    {
      const cronContext = { env, executionCtx: _ctx } as unknown as AppContext;
      await Promise.all([runCatalogAvailabilitySync(env), refreshConfirmedDenuvo(env), applyDuePixScheduledRenewals(cronContext)]);
    }
  },
};
