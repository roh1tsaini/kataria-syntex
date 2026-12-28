import { Hono } from "hono";
import { object, string, uuid } from "zod";
import {
  isLoginCode,
  normalizeLoginCode,
} from "@kataria-syntex/shared/auth-core";
import { claimLogin, startLogin } from "../auth/otp-login";
import {
  assertLoginConfiguration,
  issueLoginTicket,
  verifyBrowserChallenge,
  verifyLoginTicket,
} from "../auth/admission";
import { getDb } from "../lib/db";
import { sha256Hex } from "../lib/token";
import { consumeBudgetsStrict } from "../lib/rate-limit";
import { deliver } from "../lib/delivery/index";
import { apiError } from "../lib/api-error";
import {
  afterResponse,
  authPayload,
  badRequest,
  buildDeviceMeta,
  clientIp,
  setSessionCookie,
  type AuthEnv,
} from "./auth-shared";

/**
 * Unified code login routes. Every response and error message stays neutral:
 * it never names a delivery channel, and never reveals whether an account
 * exists or a code was delivered.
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
  .extend({
    ticket: string().max(1400),
    code: string().max(24).transform(normalizeLoginCode).refine(isLoginCode),
  })
  .strict();

export const authLoginRoute = new Hono<AuthEnv>();

authLoginRoute.post("/login/start", async (c) => {
  const body = startBody.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return badRequest(c, "invalid_request");
  const meta = buildDeviceMeta(c);
  if (!meta.installationId) return badRequest(c, "invalid_request");
  await assertLoginConfiguration(c.env.TOTP_ENCRYPTION_KEY);
  await verifyBrowserChallenge(c, body.data.turnstileToken);
  const db = getDb(c.env);
  const [ipHash, deviceHash] = await Promise.all([
    sha256Hex(clientIp(c)),
    sha256Hex(meta.installationId),
  ]);
  if (
    !(await consumeBudgetsStrict(db, [
      {
        key: `login:start:ip:${ipHash}`,
        max: 30,
        windowMs: 15 * 60_000,
      },
      {
        key: `login:start:dev:${deviceHash}`,
        max: 30,
        windowMs: 15 * 60_000,
      },
    ]))
  )
    return apiError(c, "rate_limited", 429);
  const result = await startLogin(db, body.data, meta);
  // Delivery runs after the response for every identifier kind, so response
  // timing never reveals whether anything was sent, or where it went.
  if (result.notice) afterResponse(c, deliver(c.env, result.notice));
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
  const installationId = meta.installationId;
  if (
    !installationId ||
    !(await verifyLoginTicket(
      body.data.ticket,
      body.data.requestId,
      body.data.claimSecret,
      installationId,
      c.env.TOTP_ENCRYPTION_KEY,
    ))
  )
    return badRequest(c, "invalid_code");
  const db = getDb(c.env);
  const [ipHash, deviceHash] = await Promise.all([
    sha256Hex(clientIp(c)),
    sha256Hex(installationId),
  ]);
  if (
    !(await consumeBudgetsStrict(db, [
      {
        key: `login:claim:ip:${ipHash}`,
        max: 60,
        windowMs: 15 * 60_000,
      },
      {
        key: `login:claim:dev:${deviceHash}`,
        max: 60,
        windowMs: 15 * 60_000,
      },
    ]))
  )
    return apiError(c, "rate_limited", 429);
  const result = await claimLogin(
    db,
    body.data,
    meta,
    c.env.TOTP_ENCRYPTION_KEY,
  );
  if (!result) return badRequest(c, "invalid_code");
  if (result.newDevice)
    afterResponse(
      c,
      deliver(c.env, {
        kind: "new-device",
        person: result.person,
        deviceLabel: result.deviceLabel,
        method: "code",
      }),
    );
  const payload = await authPayload(db, result.userId);
  if (!payload) return apiError(c, "unauthorized", 401);
  setSessionCookie(c, result.session.token);
  return c.json({ ...payload, token: result.session.token });
});
