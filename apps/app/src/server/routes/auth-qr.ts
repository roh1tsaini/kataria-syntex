import { Hono } from "hono";
import { object, string, union, uuid } from "zod";
import { getDb } from "../lib/db";
import { generateQrClaimSecret, sha256Hex } from "../lib/token";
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
import { requireAuth } from "../auth/session";
import { deliver } from "../lib/delivery/index";
import {
  afterResponse,
  badRequest,
  buildDeviceMeta,
  clientIp,
  setSessionCookie,
  authPayload,
  type AuthEnv,
} from "./auth-shared";
import { apiError } from "../lib/api-error";

export const authQrRoute = new Hono<AuthEnv>();
const id = uuid().toLowerCase();
const startBody = object({
  turnstileToken: string().max(2048).optional(),
}).strict();
const approveBody = union([
  object({
    id,
    suffix: string().min(1).max(8),
  }).strict(),
  object({
    code: string().min(16).max(32),
  }).strict(),
]);
const infoQuery = union([
  object({ id }).strict(),
  object({
    code: string()
      .min(16)
      .max(32)
      .refine((value) => !!normalizeQrCode(value)),
  }).strict(),
]);
const statusBody = object({
  code: string().min(16).max(32),
  claimSecret: string().regex(/^[A-Za-z0-9_-]{43}$/),
  ticket: string().max(1400),
}).strict();

authQrRoute.post("/qr/start", async (c) => {
  const parsed = startBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return badRequest(c, "invalid_request");
  const meta = buildDeviceMeta(c);
  if (!meta.installationId) return badRequest(c, "invalid_request");
  await assertLoginConfiguration(c.env.TOTP_ENCRYPTION_KEY);
  await verifyBrowserChallenge(c, parsed.data.turnstileToken);
  const db = getDb(c.env);
  const [ipHash, deviceHash] = await Promise.all([
    sha256Hex(clientIp(c)),
    sha256Hex(meta.installationId),
  ]);
  if (
    !(await consumeBudgetsStrict(db, [
      {
        key: `qr:start:ip:${ipHash}`,
        max: 30,
        windowMs: 15 * 60_000,
      },
      {
        key: `qr:start:dev:${deviceHash}`,
        max: 30,
        windowMs: 15 * 60_000,
      },
    ]))
  )
    return apiError(c, "qr_rate_limited", 429);
  const claimSecret = generateQrClaimSecret();
  const result = await createQrLogin(db, await sha256Hex(claimSecret), meta);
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

authQrRoute.get("/qr/info", requireAuth, async (c) => {
  const request = infoQuery.safeParse(c.req.query());
  if (!request.success) return badRequest(c, "invalid_request");
  return c.json(
    await qrLoginInfo(
      getDb(c.env),
      request.data,
      c.get("profile")?.name ?? null,
    ),
  );
});

authQrRoute.post("/qr/approve", requireAuth, async (c) => {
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
  const result = await approveQrLogin(db, parsed.data, auth);
  if (result.kind === "expired") return badRequest(c, "qr_code_expired");
  if (result.kind === "not_found") return badRequest(c, "qr_code_invalid");
  if (result.kind === "forbidden") return apiError(c, "forbidden", 403);
  if (result.kind === "code_mismatch") return badRequest(c, "qr_code_mismatch");
  if (result.kind === "already_approved")
    return apiError(c, "qr_already_approved", 409);
  return c.json({
    grantedTo: result.grantedTo,
    grantedName: result.grantedName,
    grantedSelf: result.grantedSelf,
  });
});

authQrRoute.post("/qr/status", async (c) => {
  const parsed = statusBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return badRequest(c, "invalid_request");
  const { claimSecret, ticket } = parsed.data;
  const code = normalizeQrCode(parsed.data.code);
  const meta = buildDeviceMeta(c);
  const installationId = meta.installationId;
  if (
    !code ||
    !installationId ||
    !(await verifyLoginTicket(
      ticket,
      code,
      claimSecret,
      installationId,
      c.env.TOTP_ENCRYPTION_KEY,
    ))
  )
    return badRequest(c, "invalid_code");
  if (
    !consumeFastBudget(`qr:status:ip:${clientIp(c)}`, 240, 60_000) ||
    !consumeFastBudget(`qr:poll:${code}:${clientIp(c)}`, 90, 60_000) ||
    !consumeFastBudget(`qr:status:dev:${installationId}`, 90, 60_000)
  ) {
    c.header("Retry-After", "10");
    return apiError(c, "qr_rate_limited", 429);
  }
  const db = getDb(c.env);
  const [ipHash, codeHash] = await Promise.all([
    sha256Hex(clientIp(c)),
    sha256Hex(code),
  ]);
  if (
    !(await consumeBudgetsStrict(db, [
      {
        key: `qr:status:ip:${ipHash}`,
        max: 180,
        windowMs: 60_000,
      },
      {
        key: `qr:status:code:${codeHash}`,
        max: 60,
        windowMs: 60_000,
      },
    ]))
  ) {
    c.header("Retry-After", "10");
    return apiError(c, "qr_rate_limited", 429);
  }
  const result = await claimQrLogin(
    db,
    code,
    await sha256Hex(claimSecret),
    meta,
  );
  if (result.status !== "ok") return c.json(result);
  if (result.newDevice)
    afterResponse(
      c,
      deliver(c.env, {
        kind: "new-device",
        person: result.person,
        deviceLabel: result.deviceLabel,
        method: "QR",
      }),
    );
  const payload = await authPayload(db, result.userId);
  if (!payload) return apiError(c, "unauthorized", 401);
  setSessionCookie(c, result.session.token);
  return c.json({ status: "ok", token: result.session.token, ...payload });
});
