import { type Context } from "hono";

import { setCookie, deleteCookie } from "hono/cookie";
import { eq } from "drizzle-orm";
import { type Db } from "../lib/db";
import type { Env } from "../env";
import { users } from "../db/schema";
import {
  type ApiCode,
  DEVICE_LABELS,
  parseUserRole,
} from "@kataria-syntex/shared";
import { apiError } from "../lib/api-error";

import {
  SESSION_TTL_MS,
  type AuthVariables,
  type DeviceMeta,
} from "../auth/session";

export type AuthEnv = { Bindings: Env; Variables: AuthVariables };
type AuthCtx = Context<AuthEnv>;

const SESSION_COOKIE = "kc_session";
const SESSION_MAX_AGE = Math.floor(SESSION_TTL_MS / 1000);

export function badRequest(c: AuthCtx, message: ApiCode) {
  return apiError(c, message, 400);
}

export function buildDeviceMeta(c: AuthCtx): DeviceMeta {
  const platform = (c.req.header("x-platform") ?? "web").toLowerCase();
  const userAgent = c.req.header("user-agent");
  const fingerprint = c.req.header("x-device-fingerprint") ?? null;
  const label =
    c.req.header("x-device-label") ??
    (platform === "web"
      ? fingerprint
        ? `Browser ${fingerprint.slice(0, 6)}`
        : DEVICE_LABELS.web
      : platform === "android"
        ? DEVICE_LABELS.android
        : DEVICE_LABELS.desktop);
  // These land verbatim in devices rows on unauthenticated endpoints —
  // clamp them so a client can't store arbitrary-size strings (the devices
  // schema caps label at 100).
  return {
    label: label.slice(0, 100),
    platform:
      platform === "web" || platform === "android" ? platform : "desktop",
    userAgent: userAgent?.slice(0, 500),
    installationId:
      fingerprint && /^[A-Za-z0-9_-]{16,64}$/.test(fingerprint)
        ? fingerprint
        : undefined,
  };
}

function isHttpsRequest(c: AuthCtx): boolean {
  return new URL(c.req.url).protocol === "https:";
}

/**
 * Client IP for rate-limit budgets.
 *
 * CF-Connecting-IP is set by Cloudflare's edge to the true client address
 * (not client-spoofable), so it is the only source used here —
 * X-Forwarded-For is spoofable and must never key a budget.
 */
export function clientIp(c: AuthCtx): string {
  return c.req.header("cf-connecting-ip") ?? "127.0.0.1";
}

export function setSessionCookie(c: AuthCtx, token: string) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isHttpsRequest(c),
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
}

export function clearSessionCookie(c: AuthCtx) {
  deleteCookie(c, SESSION_COOKIE, {
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    secure: isHttpsRequest(c),
  });
}

export async function authPayload(d: Db, userId: string) {
  const userRows = await d.select().from(users).where(eq(users.id, userId));
  const user = userRows[0];
  const role = parseUserRole(user?.role);
  if (!user || user.status !== "active" || !role) return null;
  return {
    user: {
      id: user.id,
      phone: user.phone,
      email: user.email,
      name: user.name,
      role,
      permissionVersion: user.permissionVersion,
    },
  };
}
