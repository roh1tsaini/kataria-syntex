import { Hono } from "hono";
import { z } from "zod";
import {
  activeStaffCodes,
  claimStaffLogin,
  resetStaffAccess,
  startStaffLogin,
} from "../auth/staff-login";
import {
  assertLoginConfiguration,
  issueLoginTicket,
  verifyBrowserChallenge,
  verifyLoginTicket,
} from "../auth/admission";
import { requireAuth } from "../auth/session";
import { requireSuperAdmin } from "../auth/permissions";
import { getDb } from "../lib/db";
import { sha256Hex } from "../lib/token";
import { consumeBudgetsStrict } from "../lib/rate-limit";
import { sendPrivateGroupMessage } from "../lib/telegram";
import { apiError } from "../lib/api-error";
import {
  authPayload,
  badRequest,
  buildDeviceMeta,
  clientIp,
  setSessionCookie,
  type AuthEnv,
} from "./auth-shared";

const proof = z.object({
  requestId: z.uuid().toLowerCase(),
  claimSecret: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
const startBody = proof
  .extend({
    identifier: z.string().trim().min(1).max(200),
    turnstileToken: z.string().max(2048).optional(),
  })
  .strict();
const claimBody = proof
  .extend({ ticket: z.string().max(1400), otp: z.string().regex(/^\d{8}$/) })
  .strict();
export const authStaffLoginRoute = new Hono<AuthEnv>();

authStaffLoginRoute.post("/staff-login/start", async (c) => {
  const body = startBody.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return badRequest(c, "invalid_request");
  const meta = buildDeviceMeta(c);
  if (!meta.installationId) return badRequest(c, "invalid_request");
  await assertLoginConfiguration(c.env.TOTP_ENCRYPTION_KEY);
  await verifyBrowserChallenge(c, body.data.turnstileToken);
  const db = getDb(c.env);
  if (
    !(await consumeBudgetsStrict(db, [
      {
        key: `staff:start:${await sha256Hex(clientIp(c))}`,
        max: 30,
        windowMs: 15 * 60_000,
      },
    ]))
  )
    return apiError(c, "rate_limited", 429);
  const result = await startStaffLogin(
    db,
    body.data,
    meta,
    c.env.TOTP_ENCRYPTION_KEY,
  );
  // Always respond independently of Telegram latency, rejection or unknown staff identifiers.
  if (result.notification) {
    const note = result.notification;
    const delivery = sendPrivateGroupMessage(
      c.env,
      `Staff sign-in: ${note.name}\nDevice: ${note.deviceLabel}\nRequest: ${result.requestId.slice(0, 8)}\nCode: ${note.otp}\nValid for 5 minutes. Give it only to the staff member who requested it.`,
    );
    try {
      c.executionCtx.waitUntil(delivery);
    } catch {
      void delivery;
    }
  }
  const ticket = await issueLoginTicket(
    result.requestId,
    body.data.claimSecret,
    meta.installationId,
    c.env.TOTP_ENCRYPTION_KEY,
  );
  return c.json({
    requestId: result.requestId,
    expiresAt: result.expiresAt,
    ticket,
  });
});

authStaffLoginRoute.post("/staff-login/claim", async (c) => {
  const body = claimBody.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return badRequest(c, "invalid_request");
  const meta = buildDeviceMeta(c);
  if (
    !(await verifyLoginTicket(
      body.data.ticket,
      body.data.requestId,
      body.data.claimSecret,
      meta.installationId,
      c.env.TOTP_ENCRYPTION_KEY,
    ))
  )
    return badRequest(c, "invalid_code");
  const db = getDb(c.env);
  if (
    !(await consumeBudgetsStrict(db, [
      {
        key: `staff:claim:${await sha256Hex(clientIp(c))}`,
        max: 60,
        windowMs: 15 * 60_000,
      },
    ]))
  )
    return apiError(c, "rate_limited", 429);
  const result = await claimStaffLogin(db, body.data, meta);
  if (!result) return badRequest(c, "invalid_code");
  const payload = await authPayload(db, result.userId);
  if (!payload) return apiError(c, "unauthorized", 401);
  setSessionCookie(c, result.session.token, payload.user.role);
  if (result.newDevice) {
    const notice = sendPrivateGroupMessage(
      c.env,
      `New staff sign-in: ${result.name}\nDevice: ${meta.label}\nSign-in completed. No device approval is required.`,
    );
    try {
      c.executionCtx.waitUntil(notice);
    } catch {
      void notice;
    }
  }
  return c.json({ ...payload, token: result.session.token });
});

authStaffLoginRoute.get(
  "/staff-login/codes",
  requireAuth,
  requireSuperAdmin,
  async (c) => {
    c.header("Cache-Control", "no-store");
    const query = z
      .object({ cursor: z.uuid().toLowerCase().optional() })
      .strict()
      .safeParse(c.req.query());
    if (!query.success) return badRequest(c, "invalid_request");
    return c.json(
      await activeStaffCodes(
        getDb(c.env),
        c.get("auth"),
        c.env.TOTP_ENCRYPTION_KEY,
        query.data.cursor,
      ),
    );
  },
);

authStaffLoginRoute.post(
  "/staff/:id/reset-access",
  requireAuth,
  requireSuperAdmin,
  async (c) => {
    const target = z.uuid().toLowerCase().safeParse(c.req.param("id"));
    if (!target.success) return badRequest(c, "invalid_request");
    return c.json(
      await resetStaffAccess(getDb(c.env), c.get("auth"), target.data),
    );
  },
);
