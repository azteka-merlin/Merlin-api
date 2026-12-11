import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { AppBindings, AppContext } from "../types";
import { confirmPublicPasswordReset, requestPublicPasswordReset } from "../lib/public-password-reset";

async function body<T>(c: AppContext, schema: z.ZodType<T>) {
  const result = schema.safeParse(await c.req.json().catch(() => null));
  if (!result.success) throw new HTTPException(400, { message: "Dados inválidos. Confira os campos e tente novamente." });
  return result.data;
}

export const publicPasswordResetRoutes = new Hono<{ Bindings: AppBindings }>();
publicPasswordResetRoutes.post("/request", async c => c.json(await requestPublicPasswordReset(c, await body(c, z.object({
  email: z.string().trim().email().max(254), locale: z.enum(["ptbr", "en", "es", "fr", "de"]).optional(),
}))), 200));
publicPasswordResetRoutes.post("/confirm", async c => c.json(await confirmPublicPasswordReset(c, await body(c, z.object({
  token: z.string().max(160), password: z.string().max(128), confirmPassword: z.string().max(128),
}))), 200));
