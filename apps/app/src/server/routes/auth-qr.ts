import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../lib/db";
import { generateQrClaimSecret, sha256Hex } from "../lib/token";
import { normalizePhone } from "../lib/phone";
import { consumeBudgetsStrict } from "../lib/rate-limit";
import { consumeFastBudget } from "../lib/fast-budget";
import {
  createQrLogin,
  approveQrLogin,
  claimQrLogin,
  qrLoginInfo,
  normalizeQrCode,
} from "../auth/qr-login";
import {
  assertLoginConfiguration,
  issueLoginTicket,
  verifyBrowserChallenge,
  verifyLoginTicket,
} from "../auth/admission";
import { sendOwnerMessage } from "../lib/telegram";
import { requireAuth } from "../auth/session";
import { requireSuperAdmin } from "../auth/permissions";
import { superAdminTransaction } from "../auth/authority";
import {
  badRequest,
  buildDeviceMeta,
  clientIp,
  setSessionCookie,
  authPayload,
  type AuthEnv,
} from "./auth-shared";
import { apiError } from "../lib/api-error";

export const authQrRoute = new Hono<AuthEnv>();
const id = z.uuid().toLowerCase();
const startBody = z
  .object({
    identifier: z
      .string()
      .min(10)
      .max(24)
      .regex(/^[+()\d\s.-]+$/)
      .optional(),
    purpose: z.literal("owner"),
    turnstileToken: z.string().max(2048).optional(),
  })
  .strict();
const approveBody = z.union([
  z
    .object({
      id,
      suffix: z.string().min(1).max(8),
      targetUserId: id,
      claimMethod: z.enum(["qr", "otp"]).optional(),
    })
    .strict(),
  z
    .object({
      code: z.string().min(16).max(32),
      targetUserId: id,
      claimMethod: z.enum(["qr", "otp"]).optional(),
    })
    .strict(),
]);
const requestProof = z.object({
  code: z.string().min(16).max(32),
  claimSecret: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  ticket: z.string().max(1400),
});
const statusBody = requestProof
  .extend({
    otp: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
  })
  .strict();

authQrRoute.post("/qr/start", async (c) => {
  const parsed = startBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return badRequest(c, "invalid_request");
  const meta = buildDeviceMeta(c);
  const phone = parsed.data.identifier
    ? normalizePhone(parsed.data.identifier)
    : null;
  if (!meta.installationId || (parsed.data.identifier && !phone))
    return badRequest(c, "invalid_identifier");
  await assertLoginConfiguration(c.env.TOTP_ENCRYPTION_KEY);
  await verifyBrowserChallenge(c, parsed.data.turnstileToken);
  const db = getDb(c.env);
  if (
    !(await consumeBudgetsStrict(db, [
      {
        key: `qr:start:${await sha256Hex(clientIp(c))}`,
        max: 30,
        windowMs: 15 * 60_000,
      },
    ]))
  )
    return apiError(c, "qr_rate_limited", 429);
  const claimSecret = generateQrClaimSecret();
  const result = await createQrLogin(
    db,
    phone ? { type: "phone", value: phone } : null,
    await sha256Hex(claimSecret),
    meta,
  );
  const ticket = await issueLoginTicket(
    result.code,
    claimSecret,
    meta.installationId,
    c.env.TOTP_ENCRYPTION_KEY,
  );
  return c.json({
    code: result.code,
    claimSecret,
    payload: `${new URL(c.req.url).origin}/login/scan/${result.id}`,
    expiresAt: result.expiresAt.toISOString(),
    ticket,
  });
});

authQrRoute.get("/qr/info", requireAuth, requireSuperAdmin, async (c) => {
  const request = z
    .union([
      z.object({ id }).strict(),
      z
        .object({
          code: z
            .string()
            .min(16)
            .max(32)
            .refine((value) => !!normalizeQrCode(value)),
        })
        .strict(),
    ])
    .safeParse(c.req.query());
  if (!request.success) return badRequest(c, "invalid_request");
  return c.json(
    await superAdminTransaction(getDb(c.env), c.get("auth"), undefined, (tx) =>
      qrLoginInfo(
        tx,
        "id" in request.data ? request.data.id : { code: request.data.code },
      ),
    ),
  );
});

authQrRoute.post("/qr/approve", requireAuth, requireSuperAdmin, async (c) => {
  const parsed = approveBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return badRequest(c, "invalid_request");
  const auth = c.get("auth");
  const db = getDb(c.env);
  if (
    !(await consumeBudgetsStrict(db, [
      { key: `qr:approve:${auth.userId}`, max: 60, windowMs: 15 * 60_000 },
    ]))
  )
    return apiError(c, "qr_rate_limited", 429);
  const { targetUserId, claimMethod, ...ref } = parsed.data;
  if (targetUserId !== auth.userId) return apiError(c, "forbidden", 403);
  const result = await approveQrLogin(db, ref, auth, targetUserId, {
    claimMethod,
  });
  if (result.kind === "expired") return badRequest(c, "qr_code_expired");
  if (result.kind === "not_found") return badRequest(c, "qr_code_invalid");
  if (result.kind === "unknown_target") return apiError(c, "forbidden", 403);
  if (result.kind === "code_mismatch") return badRequest(c, "qr_code_mismatch");
  if (result.kind === "already_approved")
    return apiError(c, "qr_already_approved", 409);
  const delivery = await sendOwnerMessage(
    c.env,
    result.otp
      ? `Owner sign-in code: ${result.otp}. Valid for 5 minutes. Never give this code to staff.`
      : "Owner device sign-in approved.",
  );
  return c.json({
    status: "ok",
    grantedTo: result.grantedTo,
    grantedName: result.grantedName,
    grantedSelf: result.grantedTo === auth.userId,
    ...(result.otp ? { otp: result.otp } : {}),
    delivery: delivery ? "delivered" : "failed",
  });
});

authQrRoute.post("/qr/status", async (c) => {
  const parsed = statusBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return badRequest(c, "invalid_request");
  const { claimSecret, ticket, otp } = parsed.data;
  const code = normalizeQrCode(parsed.data.code);
  const meta = buildDeviceMeta(c);
  if (
    !code ||
    !(await verifyLoginTicket(
      ticket,
      code,
      claimSecret,
      meta.installationId,
      c.env.TOTP_ENCRYPTION_KEY,
    ))
  )
    return badRequest(c, "invalid_code");
  if (!consumeFastBudget(`qr:poll:${code}:${clientIp(c)}`, 90, 60_000)) {
    c.header("Retry-After", "10");
    return apiError(c, "qr_rate_limited", 429);
  }
  const db = getDb(c.env);
  const result = await claimQrLogin(
    db,
    code,
    await sha256Hex(claimSecret),
    meta,
    otp,
  );
  if (result.status !== "ok") return c.json(result);
  const payload = await authPayload(db, result.userId);
  if (!payload) return apiError(c, "unauthorized", 401);
  setSessionCookie(c, result.session.token, payload.user.role);
  return c.json({ status: "ok", token: result.session.token, ...payload });
});
