import { HTTPException } from "hono/http-exception";
import type { AppContext } from "../types";
import { getPublicAppOrigin } from "./public-origin";
import { hashRecoveryPin, isValidRecoverySecret, RECOVERY_SECRET_DESCRIPTION } from "./recovery-pin";
import { enforcePublicAccessKeyRateLimit } from "./rate-limit";
import { clearPublicAccessSessionCookie } from "./public-access-session";
import { sendTransactionalEmail } from "./email-transport";

const TTL_MS = 30 * 60_000;
const INVALID_LINK = "Este link é inválido ou expirou. Solicite um novo link para redefinir sua senha.";
type ResetRow = { id: string; license_id: number; email: string; prior_password_hash: string; license_key: string };

async function tokenHash(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("");
}

function assertOrigin(c: AppContext) {
  const origin = c.req.header("origin");
  if (origin && origin !== getPublicAppOrigin(c)) throw new HTTPException(403, { message: "Solicitação não permitida." });
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
}

const emailCopy = {
  ptbr: ["Redefina sua senha do Merlin", "Recebemos uma solicitação para redefinir a senha do seu acesso Merlin.", "Criar nova senha", "Este link expira em 30 minutos e só pode ser usado uma vez.", "Se você não fez esta solicitação, ignore este e-mail. Sua senha permanece a mesma."],
  en: ["Reset your Merlin password", "We received a request to reset your Merlin access password.", "Create a new password", "This link expires in 30 minutes and can only be used once.", "If you did not request this, ignore this email. Your password remains unchanged."],
  es: ["Restablece tu contraseña de Merlin", "Recibimos una solicitud para restablecer tu contraseña de acceso a Merlin.", "Crear nueva contraseña", "Este enlace caduca en 30 minutos y solo se puede usar una vez.", "Si no lo solicitaste, ignora este correo. Tu contraseña no cambiará."],
  fr: ["Réinitialisez votre mot de passe Merlin", "Nous avons reçu une demande de réinitialisation de votre mot de passe Merlin.", "Créer un nouveau mot de passe", "Ce lien expire dans 30 minutes et ne peut être utilisé qu’une seule fois.", "Si vous n’êtes pas à l’origine de cette demande, ignorez cet e-mail. Votre mot de passe reste inchangé."],
  de: ["Merlin-Passwort zurücksetzen", "Wir haben eine Anfrage zum Zurücksetzen deines Merlin-Passworts erhalten.", "Neues Passwort erstellen", "Dieser Link läuft nach 30 Minuten ab und kann nur einmal verwendet werden.", "Falls du dies nicht angefordert hast, ignoriere diese E-Mail. Dein Passwort bleibt unverändert."],
} as const;

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
}

export function renderPasswordResetEmail(url: string, locale: string) {
  const copy = emailCopy[locale as keyof typeof emailCopy] || emailCopy.ptbr;
  const [subject, intro, action, expiry, ignore] = copy;
  return { subject, text: `${intro}\n\n${action}: ${url}\n\n${expiry}\n\n${ignore}`,
    html: `<!doctype html><html><body style="margin:0;background:#0b0d14;color:#f5f3ff;font-family:Arial,Helvetica,sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:32px 16px"><table role="presentation" width="560" style="width:100%;max-width:560px;border:1px solid #a855f7;border-radius:18px;background:#111322"><tr><td style="padding:32px"><p style="margin:0 0 24px;color:#c4b5fd;font-size:24px;font-weight:700">Merlin</p><h1 style="font-size:24px;line-height:1.3">${escapeHtml(subject)}</h1><p style="font-size:16px;line-height:1.6">${escapeHtml(intro)}</p><p style="margin:28px 0"><a href="${escapeHtml(url)}" style="display:inline-block;padding:14px 20px;background:#7c3aed;color:#ffffff;border-radius:10px;text-decoration:none;font-size:16px;font-weight:700">${escapeHtml(action)}</a></p><p style="font-size:16px;line-height:1.6">${escapeHtml(expiry)}</p><p style="margin-top:24px;color:#b7b4c7;font-size:14px;line-height:1.6">${escapeHtml(ignore)}</p></td></tr></table></td></tr></table></body></html>` };
}

export async function requestPublicPasswordReset(c: AppContext, input: { email: string; locale?: string }) {
  assertOrigin(c);
  const email = input.email.trim().toLowerCase();
  await enforcePublicAccessKeyRateLimit(c, `password-reset:${email}`);
  const license = await c.env.merlin_db.prepare(`SELECT id, recovery_pin_hash, status FROM licenses
    WHERE contact_type='email' AND lower(contact)=?
    ORDER BY id DESC LIMIT 1`).bind(email).first<{ id: number; recovery_pin_hash: string | null; status: string }>();
  // Keep account status and internal details out of the public response.
  if (!license || license.status === "revoked") return { success: false };
  // Empty represents a legacy account without a password in the existing reset
  // table. The confirmation must still match that exact state atomically.
  const priorPasswordHash = license.recovery_pin_hash || "";
  const now = new Date();
  const at = now.toISOString();
  const id = crypto.randomUUID();
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2, "0")).join("");
  const result = await c.env.merlin_db.prepare(`INSERT INTO public_password_resets
    (id,license_id,email,prior_password_hash,token_hash,created_at,expires_at)
    SELECT ?,id,?,?,?, ?,? FROM licenses
    WHERE id=? AND COALESCE(recovery_pin_hash,'')=? AND lower(contact)=? AND contact_type='email' AND status<>'revoked'
      AND NOT EXISTS(SELECT 1 FROM public_password_resets WHERE license_id=? AND created_at>?)
      AND (SELECT count(*) FROM public_password_resets WHERE license_id=? AND created_at>?)<3`)
    .bind(id, email, priorPasswordHash, await tokenHash(token), at, new Date(now.getTime() + TTL_MS).toISOString(),
      license.id, priorPasswordHash, email, license.id, new Date(now.getTime() - 60_000).toISOString(),
      license.id, new Date(now.getTime() - 60 * 60_000).toISOString()).run();
  if (Number(result.meta?.changes || 0) !== 1) return { success: true };
  const url = new URL("/meu-acesso", getPublicAppOrigin(c));
  url.hash = new URLSearchParams({ "reset-password": token, locale: input.locale || "ptbr" }).toString();
  const deliver = async () => {
    try {
      await sendTransactionalEmail(c.env, {
        from: String(c.env.EMAIL_FROM || "Merlin <onboarding@resend.dev>"), to: [email],
        ...renderPasswordResetEmail(url.toString(), input.locale || "ptbr"),
      }, `password-reset-${id}`);
    } catch {
      await c.env.merlin_db.prepare("UPDATE public_password_resets SET consumed_at=? WHERE id=? AND consumed_at IS NULL").bind(at, id).run();
      console.error("[password-reset] email delivery failed", { resetId: id });
    }
  };
  const delivery = deliver();
  try { c.executionCtx.waitUntil(delivery); }
  catch { await delivery; }
  return { success: true };
}

export async function confirmPublicPasswordReset(c: AppContext, input: { token: string; password: string; confirmPassword: string }) {
  assertOrigin(c);
  await enforcePublicAccessKeyRateLimit(c, "");
  if (!isValidRecoverySecret(input.password)) throw new HTTPException(400, { message: RECOVERY_SECRET_DESCRIPTION });
  if (input.password !== input.confirmPassword) throw new HTTPException(400, { message: "As senhas não coincidem." });
  if (!/^[a-f0-9]{64}$/.test(input.token)) throw new HTTPException(400, { message: INVALID_LINK });
  const hash = await tokenHash(input.token);
  let now = new Date().toISOString();
  const row = await c.env.merlin_db.prepare(`SELECT r.id,r.license_id,r.email,r.prior_password_hash,l.license_key
    FROM public_password_resets r JOIN licenses l ON l.id=r.license_id
    WHERE r.token_hash=? AND r.consumed_at IS NULL AND r.expires_at>?
      AND COALESCE(l.recovery_pin_hash,'')=r.prior_password_hash AND lower(l.contact)=r.email
      AND l.contact_type='email' AND l.status<>'revoked'`).bind(hash, now).first<ResetRow>();
  if (!row) throw new HTTPException(400, { message: INVALID_LINK });
  const passwordHash = await hashRecoveryPin(c, { licenseKey: row.license_key, recoveryPin: input.password });
  now = new Date().toISOString();
  const consumeId = crypto.randomUUID();
  const ownedClaim = "EXISTS(SELECT 1 FROM public_password_resets WHERE id=? AND consume_id=?)";
  const result = await c.env.merlin_db.batch([
    c.env.merlin_db.prepare(`UPDATE public_password_resets SET consumed_at=?,consume_id=?
      WHERE id=? AND consumed_at IS NULL AND expires_at>?
        AND EXISTS(SELECT 1 FROM licenses WHERE id=? AND COALESCE(recovery_pin_hash,'')=? AND lower(contact)=?
          AND contact_type='email' AND status<>'revoked')`)
      .bind(now, consumeId, row.id, now, row.license_id, row.prior_password_hash, row.email),
    c.env.merlin_db.prepare(`UPDATE licenses SET recovery_pin_hash=?,updated_at=? WHERE id=? AND ${ownedClaim}`)
      .bind(passwordHash, now, row.license_id, row.id, consumeId),
    c.env.merlin_db.prepare(`UPDATE public_access_sessions SET revoked_at=?,revoke_reason='password_reset'
      WHERE license_id=? AND revoked_at IS NULL AND ${ownedClaim}`).bind(now, row.license_id, row.id, consumeId),
    c.env.merlin_db.prepare(`UPDATE launcher_access_handoffs SET consumed_at=?
      WHERE license_id=? AND consumed_at IS NULL AND ${ownedClaim}`).bind(now, row.license_id, row.id, consumeId),
    c.env.merlin_db.prepare(`UPDATE public_password_resets SET consumed_at=?
      WHERE license_id=? AND consumed_at IS NULL AND ${ownedClaim}`).bind(now, row.license_id, row.id, consumeId),
  ]);
  if (Number(result[0]?.meta?.changes || 0) !== 1) throw new HTTPException(400, { message: INVALID_LINK });
  clearPublicAccessSessionCookie(c);
  return { success: true };
}
