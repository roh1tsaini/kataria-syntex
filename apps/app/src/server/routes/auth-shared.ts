import { type Context } from "hono";

import { setCookie, deleteCookie } from "hono/cookie";
import { eq } from "drizzle-orm";
import { type Db } from "../lib/db";
import type { Env } from "../env";
import { users, workRoles } from "../db/schema";
import { parseUserRole } from "@kataria-syntex/shared/auth-core";
import type { UserRole } from "@kataria-syntex/shared/auth-core";
import { DEVICE_LABELS } from "@kataria-syntex/shared/devices";
import type { ApiCode } from "@kataria-syntex/shared/errors";
import { apiError } from "../lib/api-error";
import { workRoleAccessFromRow } from "../auth/work-access";

import {
  sessionCookieMaxAgeSeconds,
  type AuthVariables,
  type DeviceMeta,
} from "../auth/session";

export type AuthEnv = { Bindings: Env; Variables: AuthVariables };
type AuthCtx = Context<AuthEnv>;

const SESSION_COOKIE = "kc_session";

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
  // These land verbatim in devices rows on unauthenticated endpoints;
  // clamp them so a client can't store arbitrary-size strings (the devices
  // schema caps label at 100).
  return {
    label: label.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 100),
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
 * (not client-spoofable), so it is the only source used here;
 * X-Forwarded-For is spoofable and must never key a budget.
 */
export function clientIp(c: AuthCtx): string {
  return c.req.header("cf-connecting-ip") ?? "127.0.0.1";
}

export function setSessionCookie(
  c: AuthCtx,
  token: string,
  role: UserRole = "super_admin",
) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isHttpsRequest(c),
    sameSite: "Lax",
    path: "/",
    maxAge: sessionCookieMaxAgeSeconds(role),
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

/**
 * The signed-in record. Rows and the work role arrive together, and only the
 * columns the payload shows are read.
 */
export async function authPayload(d: Db, userId: string) {
  const row = (
    await d
      .select({
        id: users.id,
        phone: users.phone,
        email: users.email,
        username: users.username,
        name: users.name,
        role: users.role,
        status: users.status,
        permissionVersion: users.permissionVersion,
        workRole: workRoles,
      })
      .from(users)
      .leftJoin(workRoles, eq(users.workRoleId, workRoles.id))
      .where(eq(users.id, userId))
  )[0];
  const role = parseUserRole(row?.role);
  if (!row || row.status !== "active" || !role) return null;
  return {
    user: {
      id: row.id,
      phone: row.phone,
      email: row.email,
      username: row.username,
      name: row.name,
      role,
      permissionVersion: row.permissionVersion,
      workRole:
        role === "super_admin" ? null : workRoleAccessFromRow(row.workRole),
    },
  };
}
