import { Hono } from "hono";
import { z } from "zod";
import { requireAuth } from "../auth/session";
import { requireSuperAdmin } from "../auth/permissions";
import {
  finishOwnerEnrollment,
  proveOwnerLogin,
  refreshOwnerProof,
  startOwnerEnrollment,
} from "../auth/owner-login";
import { getDb } from "../lib/db";
import { consumeBudgetsStrict } from "../lib/rate-limit";
import { sha256Hex } from "../lib/token";
import { sendOwnerMessage } from "../lib/telegram";
import { normalizePhone } from "../lib/phone";
import {
  issueLoginTicket,
  verifyBrowserChallenge,
  verifyLoginTicket,
} from "../auth/admission";
import { normalizeQrCode } from "../auth/qr-login";
import { apiError } from "../lib/api-error";
import {
  type AuthEnv,
  authPayload,
  badRequest,
  buildDeviceMeta,
  clientIp,
  setSessionCookie,
} from "./auth-shared";

const sixDigits = z.string().regex(/^\d{6}$/);
const claimSecret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const enrollmentProof = z.object({
  identifier: z
    .string()
    .min(10)
    .max(24)
    .regex(/^[+()\d\s.-]+$/),
  code: sixDigits,
  claimSecret,
});
const enrollmentStart = enrollmentProof
  .extend({ turnstileToken: z.string().max(2048).optional() })
  .strict();
const enrollmentFinish = enrollmentProof
  .extend({
    requestId: z.uuid().toLowerCase(),
    totp: sixDigits,
    ticket: z.string().max(1400),
  })
  .strict();
const ownerLoginProof = z
  .object({
    code: z.string().min(16).max(32),
    claimSecret,
    totp: sixDigits,
    method: z.enum(["telegram", "device"]),
    ticket: z.string().max(1400),
  })
  .strict();
const recentProof = z.object({ code: sixDigits }).strict();
export const authOwnerRoute = new Hono<AuthEnv>();

async function ownerBudget(
  db: ReturnType<typeof getDb>,
  ip: string,
  scope: string,
) {
  return consumeBudgetsStrict(db, [
    {
      key: `owner:${scope}:ip:${await sha256Hex(ip)}`,
      max: 15,
      windowMs: 15 * 60_000,
    },
    { key: `owner:${scope}:global`, max: 30, windowMs: 15 * 60_000 },
  ]);
}

authOwnerRoute.post("/owner/enrollment/start", async (c) => {
  const parsed = enrollmentStart.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return badRequest(c, "invalid_request");
  const phone = normalizePhone(parsed.data.identifier);
  if (!phone || !buildDeviceMeta(c).installationId)
    return badRequest(c, "invalid_request");
  await verifyBrowserChallenge(c, parsed.data.turnstileToken);
  const db = getDb(c.env);
  if (!(await ownerBudget(db, clientIp(c), "enroll")))
    return apiError(c, "rate_limited", 429);
  const result = await startOwnerEnrollment(
    db,
    { ...parsed.data, identifier: phone },
    buildDeviceMeta(c),
    c.env.TOTP_ENCRYPTION_KEY,
  );
  if (!result) return badRequest(c, "invalid_code");
  const installation = buildDeviceMeta(c).installationId;
  if (!installation) return badRequest(c, "invalid_request");
  const ticket = await issueLoginTicket(
    `owner_enrollment:${result.requestId}`,
    parsed.data.claimSecret,
    installation,
    c.env.TOTP_ENCRYPTION_KEY,
  );
  return c.json({ ...result, ticket });
});

authOwnerRoute.post("/owner/enrollment/confirm", async (c) => {
  const parsed = enrollmentFinish.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return badRequest(c, "invalid_request");
  const phone = normalizePhone(parsed.data.identifier);
  if (!phone) return badRequest(c, "invalid_request");
  if (
    !(await verifyLoginTicket(
      parsed.data.ticket,
      `owner_enrollment:${parsed.data.requestId}`,
      parsed.data.claimSecret,
      buildDeviceMeta(c).installationId,
      c.env.TOTP_ENCRYPTION_KEY,
    ))
  )
    return badRequest(c, "invalid_code");
  const db = getDb(c.env);
  if (!(await ownerBudget(db, clientIp(c), "enroll")))
    return apiError(c, "rate_limited", 429);
  const result = await finishOwnerEnrollment(
    db,
    { ...parsed.data, identifier: phone },
    buildDeviceMeta(c),
    c.env.TOTP_ENCRYPTION_KEY,
  );
  if (!result) return badRequest(c, "invalid_code");
  const payload = await authPayload(db, result.userId);
  if (!payload) return apiError(c, "unauthorized", 401);
  setSessionCookie(c, result.session.token, payload.user.role);
  await sendOwnerMessage(
    c.env,
    "Kataria Syntex: Super Admin authenticator confirmed. Previous Super Admin sessions and pending approvals have been invalidated. If you did not make this change, use /recover in this private chat.",
  );
  return c.json({ status: "ok", token: result.session.token, ...payload });
});

authOwnerRoute.post("/owner/prove", async (c) => {
  const parsed = ownerLoginProof.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return badRequest(c, "invalid_request");
  if (
    !(await verifyLoginTicket(
      parsed.data.ticket,
      normalizeQrCode(parsed.data.code),
      parsed.data.claimSecret,
      buildDeviceMeta(c).installationId,
      c.env.TOTP_ENCRYPTION_KEY,
    ))
  )
    return badRequest(c, "invalid_code");
  const db = getDb(c.env);
  if (!(await ownerBudget(db, clientIp(c), "totp")))
    return apiError(c, "rate_limited", 429);
  const result = await proveOwnerLogin(
    db,
    parsed.data,
    buildDeviceMeta(c),
    c.env.TOTP_ENCRYPTION_KEY,
  );
  if (!result) return badRequest(c, "invalid_code");
  if (result.otp) {
    const delivered = await sendOwnerMessage(
      c.env,
      `Kataria Syntex Super Admin sign-in\nCode: ${result.otp}\nExpires in 5 minutes. Use only on the device where you entered your authenticator code.`,
    );
    return c.json({
      status: "approved",
      delivery: delivered ? "delivered" : "unavailable",
      expiresAt: result.expiresAt,
    });
  }
  return c.json({ status: "pending", expiresAt: result.expiresAt });
});

authOwnerRoute.post(
  "/owner/totp/verify",
  requireAuth,
  requireSuperAdmin,
  async (c) => {
    const parsed = recentProof.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badRequest(c, "invalid_request");
    const db = getDb(c.env);
    if (
      !(await consumeBudgetsStrict(db, [
        {
          key: `owner:recent:${c.get("auth").userId}`,
          max: 10,
          windowMs: 15 * 60_000,
        },
      ]))
    )
      return apiError(c, "rate_limited", 429);
    if (
      !(await refreshOwnerProof(
        db,
        c.get("auth"),
        parsed.data.code,
        c.env.TOTP_ENCRYPTION_KEY,
      ))
    )
      return badRequest(c, "invalid_code");
    return c.json({ ok: true, validForSeconds: 300 });
  },
);
