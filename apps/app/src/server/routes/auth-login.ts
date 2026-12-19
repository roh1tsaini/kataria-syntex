import { Hono } from "hono";
import { object, string, uuid } from "zod";
import {
  claimLogin,
  listLoginCodes,
  resetStaffAccess,
  startLogin,
} from "../auth/otp-login";
import { startOwnerProof, verifyOwnerProof } from "../auth/owner-access";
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
import {
  sendOwnerPrivateMessage,
  sendPrivateGroupMessage,
} from "../lib/telegram";
import { apiError } from "../lib/api-error";
import {
  authPayload,
  badRequest,
  buildDeviceMeta,
  clientIp,
  setSessionCookie,
  type AuthEnv,
} from "./auth-shared";

/**
 * Unified code login and owner proof routes. Every response and error message
 * stays neutral: it never names a delivery channel or an authenticator, and
 * never reveals whether an account exists or a code was delivered.
 */

const proof = object({
  requestId: uuid().toLowerCase(),
  claimSecret: string().regex(/^[A-Za-z0-9_-]{43}$/),
});
const startBody = proof
  .extend({
    identifier: string().trim().min(1).max(200),
    turnstileToken: string().max(2048).optional(),
  })
  .strict();
const claimBody = proof
  .extend({ ticket: string().max(1400), code: string().regex(/^\d{8}$/) })
  .strict();
const verifyBody = object({ code: string().regex(/^\d{8}$/) }).strict();

export const authLoginRoute = new Hono<AuthEnv>();

authLoginRoute.post("/login/start", async (c) => {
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
        key: `login:start:${await sha256Hex(clientIp(c))}`,
        max: 30,
        windowMs: 15 * 60_000,
      },
    ]))
  )
    return apiError(c, "rate_limited", 429);
  const result = await startLogin(
    db,
    body.data,
    meta,
    c.env.TOTP_ENCRYPTION_KEY,
  );
  // Delivery is fire-and-forget for every identifier kind, so response
  // timing never reveals whether a code was sent, or where it went.
  if (result.notification) {
    const note = result.notification;
    const delivery =
      note.kind === "owner"
        ? sendOwnerPrivateMessage(
            c.env,
            `Threads sign-in\nCode: ${note.otp}\nExpires in 5 minutes. Use it only on the device where you requested it. Never share this code.`,
          )
        : sendPrivateGroupMessage(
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

authLoginRoute.post("/login/claim", async (c) => {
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
        key: `login:claim:${await sha256Hex(clientIp(c))}`,
        max: 60,
        windowMs: 15 * 60_000,
      },
    ]))
  )
    return apiError(c, "rate_limited", 429);
  const result = await claimLogin(db, body.data, meta);
  if (!result) return badRequest(c, "invalid_code");
  const payload = await authPayload(db, result.userId);
  if (!payload) return apiError(c, "unauthorized", 401);
  setSessionCookie(c, result.session.token, payload.user.role);
  if (result.newDevice && result.kind === "staff") {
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

authLoginRoute.get(
  "/login/codes",
  requireAuth,
  requireSuperAdmin,
  async (c) => {
    c.header("Cache-Control", "no-store");
    const query = object({ cursor: uuid().toLowerCase().optional() })
      .strict()
      .safeParse(c.req.query());
    if (!query.success) return badRequest(c, "invalid_request");
    return c.json(
      await listLoginCodes(
        getDb(c.env),
        c.get("auth"),
        c.env.TOTP_ENCRYPTION_KEY,
        query.data.cursor,
      ),
    );
  },
);

authLoginRoute.post(
  "/staff/:id/reset-access",
  requireAuth,
  requireSuperAdmin,
  async (c) => {
    const target = uuid().toLowerCase().safeParse(c.req.param("id"));
    if (!target.success) return badRequest(c, "invalid_request");
    return c.json(
      await resetStaffAccess(getDb(c.env), c.get("auth"), target.data),
    );
  },
);

authLoginRoute.post(
  "/owner/proof/start",
  requireAuth,
  requireSuperAdmin,
  async (c) => {
    const db = getDb(c.env);
    if (
      !(await consumeBudgetsStrict(db, [
        {
          key: `owner:proof:start:${c.get("auth").userId}`,
          max: 10,
          windowMs: 15 * 60_000,
        },
      ]))
    )
      return apiError(c, "rate_limited", 429);
    return c.json(await startOwnerProof(db, c.get("auth"), c.env));
  },
);

authLoginRoute.post(
  "/owner/proof/verify",
  requireAuth,
  requireSuperAdmin,
  async (c) => {
    const body = verifyBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return badRequest(c, "invalid_request");
    const db = getDb(c.env);
    if (
      !(await consumeBudgetsStrict(db, [
        {
          key: `owner:proof:verify:${c.get("auth").userId}`,
          max: 20,
          windowMs: 15 * 60_000,
        },
      ]))
    )
      return apiError(c, "rate_limited", 429);
    const result = await verifyOwnerProof(db, c.get("auth"), body.data.code);
    if (!result) return badRequest(c, "invalid_code");
    return c.json(result);
  },
);
