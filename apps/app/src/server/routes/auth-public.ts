import { Hono } from "hono";
import { z } from "zod";
import { requestEnrollment } from "../auth/enrollment";
import { registrationsEnabled } from "../auth/registration";
import {
  assertLoginConfiguration,
  issueLoginTicket,
  verifyBrowserChallenge,
} from "../auth/admission";
import { getDb } from "../lib/db";
import { normalizePhone } from "../lib/phone";
import { generateQrClaimSecret, sha256Hex } from "../lib/token";
import { consumeBudgetsStrict } from "../lib/rate-limit";
import {
  type AuthEnv,
  badRequest,
  buildDeviceMeta,
  clientIp,
} from "./auth-shared";
import { apiError } from "../lib/api-error";

const signup = z
  .object({
    identifier: z
      .string()
      .min(10)
      .max(24)
      .regex(/^[+()\d\s.-]+$/),
    name: z.string().trim().min(1).max(60),
    turnstileToken: z.string().max(2048).optional(),
  })
  .strict();
export const authPublicRoute = new Hono<AuthEnv>();

authPublicRoute.get("/config", async (c) =>
  c.json({
    registrationEnabled: await registrationsEnabled(getDb(c.env)),
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY ?? null,
  }),
);

authPublicRoute.post("/signup", async (c) => {
  const parsed = signup.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return badRequest(c, "invalid_request");
  const phone = normalizePhone(parsed.data.identifier);
  const meta = buildDeviceMeta(c);
  if (!phone || !meta.installationId)
    return badRequest(c, "invalid_identifier");
  await assertLoginConfiguration(c.env.TOTP_ENCRYPTION_KEY);
  await verifyBrowserChallenge(c, parsed.data.turnstileToken);
  const db = getDb(c.env);
  if (
    !(await consumeBudgetsStrict(db, [
      {
        key: `enrollment:${await sha256Hex(clientIp(c))}`,
        max: 10,
        windowMs: 15 * 60_000,
      },
    ]))
  )
    return apiError(c, "rate_limited", 429);
  const claimSecret = generateQrClaimSecret();
  const ticketContext = await requestEnrollment(
    db,
    phone,
    parsed.data.name,
    await sha256Hex(claimSecret),
    meta,
  );
  const ticket = await issueLoginTicket(
    ticketContext.code,
    claimSecret,
    meta.installationId,
    c.env.TOTP_ENCRYPTION_KEY,
  );
  return c.json({
    code: ticketContext.code,
    claimSecret,
    payload: `${new URL(c.req.url).origin}/login/scan/${ticketContext.id}`,
    expiresAt: ticketContext.expiresAt.toISOString(),
    ticket,
  });
});
