import { createMiddleware } from "hono/factory";
import { getCookie, setCookie } from "hono/cookie";
import { and, eq, gt, isNull } from "drizzle-orm";
import {
  parseUserRole,
  type AuthUser,
  type UserRole,
} from "@kataria-syntex/shared";
import { toDate, toIso } from "../lib/datetime";
import { changedRows, getDb, type Db } from "../lib/db";
import type { Env } from "../env";
import { devices, sessions, users } from "../db/schema";
import { generateId, generateToken, sha256Hex } from "../lib/token";
import { apiError } from "../lib/api-error";
import {
  alertDeviceBurst,
  consumeDeviceBurst,
  isBurstExempt,
} from "../lib/device-burst";

export type AuthContext = {
  userId: string;
  sessionId: string;
  deviceId: string;
  role: UserRole;
  permissionVersion: number;
};
export type AuthVariables = {
  auth: AuthContext;
  requestId?: string;
  profile?: AuthUser;
  currentDevice?: { id: string; label: string; platform: string };
};
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PRESENCE_INTERVAL_MS = 5 * 60 * 1000;

export type SessionState = {
  userId: string;
  sessionId: string;
  deviceId: string;
  role: string;
  status: string;
  permissionVersion: number;
  sessionRevokedAt: string | null;
  deviceRevokedAt: string | null;
  expiresAt: string | null;
  lastSeenAt: string;
};

export function authenticatedIdentity(
  row: SessionState | undefined,
  now: Date,
): AuthContext | null {
  if (
    !row ||
    row.status !== "active" ||
    row.sessionRevokedAt ||
    row.deviceRevokedAt ||
    !row.expiresAt ||
    !Number.isSafeInteger(row.permissionVersion) ||
    row.permissionVersion < 1
  )
    return null;
  const expiry = toDate(row.expiresAt).getTime();
  const role = parseUserRole(row.role);
  if (!role || !Number.isFinite(expiry) || expiry <= now.getTime()) return null;
  return {
    userId: row.userId,
    sessionId: row.sessionId,
    deviceId: row.deviceId,
    role,
    permissionVersion: row.permissionVersion,
  };
}

export const requireAuth = createMiddleware<{
  Bindings: Env;
  Variables: AuthVariables;
}>(async (c, next) => {
  const cookie = getCookie(c, "kc_session");
  const authorization = c.req.header("Authorization");
  const bearer = authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1];
  if ((authorization && !bearer) || (cookie && bearer && cookie !== bearer)) {
    return apiError(c, "unauthorized", 401);
  }
  const token = cookie ?? bearer;
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return apiError(c, "unauthorized", 401);
  }
  const db = getDb(c.env);
  const rows = await db
    .select({
      userId: users.id,
      name: users.name,
      phone: users.phone,
      email: users.email,
      sessionId: sessions.id,
      deviceId: devices.id,
      deviceLabel: devices.label,
      devicePlatform: devices.platform,
      role: users.role,
      status: users.status,
      permissionVersion: users.permissionVersion,
      sessionRevokedAt: sessions.revokedAt,
      deviceRevokedAt: devices.revokedAt,
      expiresAt: sessions.expiresAt,
      lastSeenAt: devices.lastSeenAt,
    })
    .from(sessions)
    .innerJoin(devices, eq(sessions.deviceId, devices.id))
    .innerJoin(users, eq(devices.userId, users.id))
    .where(eq(sessions.tokenHash, await sha256Hex(token)))
    .limit(1);
  const row = rows[0];
  const now = new Date();
  const auth = authenticatedIdentity(row, now);
  if (!auth || !row) return apiError(c, "unauthorized", 401);
  // Throttle only this device and only before renewal/presence writes. Sign-out
  // stays reachable so a throttled device can always end its own session.
  if (!isBurstExempt(c.req.method, c.req.path)) {
    const burst = consumeDeviceBurst(auth.deviceId, now.getTime());
    if (!burst.allowed) {
      const notice = alertDeviceBurst(c.env, auth.deviceId).catch(() => false);
      try {
        c.executionCtx.waitUntil(notice);
      } catch {
        void notice;
      }
      c.header("X-User-Role", auth.role);
      c.header("X-Permission-Version", String(auth.permissionVersion));
      c.header("Retry-After", String(burst.retryAfterSeconds));
      return apiError(c, "rate_limited", 429);
    }
  }
  // Renewal and presence are coalesced. Conditional writes cannot revive revoked sessions.
  if (
    now.getTime() - toDate(row.lastSeenAt).getTime() >= PRESENCE_INTERVAL_MS ||
    toDate(row.expiresAt ?? "").getTime() - now.getTime() <
      SESSION_TTL_MS - PRESENCE_INTERVAL_MS
  ) {
    await db
      .update(sessions)
      .set({ expiresAt: toIso(new Date(now.getTime() + SESSION_TTL_MS)) })
      .where(
        and(
          eq(sessions.id, auth.sessionId),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, toIso(now)),
        ),
      );
    if (getCookie(c, "kc_session") === token) {
      setCookie(c, "kc_session", token, {
        httpOnly: true,
        secure: new URL(c.req.url).protocol === "https:",
        sameSite: "Lax",
        path: "/",
        maxAge: Math.floor(SESSION_TTL_MS / 1000),
      });
    }
    await db
      .update(devices)
      .set({ lastSeenAt: toIso(now) })
      .where(and(eq(devices.id, auth.deviceId), isNull(devices.revokedAt)));
  }
  c.set("auth", auth);
  c.set("profile", {
    id: auth.userId,
    name: row.name,
    phone: row.phone,
    email: row.email,
    role: auth.role,
    permissionVersion: auth.permissionVersion,
  });
  c.set("currentDevice", {
    id: auth.deviceId,
    label: row.deviceLabel,
    platform: row.devicePlatform,
  });
  c.header("X-User-Role", auth.role);
  c.header("X-Permission-Version", String(auth.permissionVersion));
  await next();
});

export type DeviceMeta = {
  label: string;
  platform: string;
  userAgent?: string;
  installationId?: string;
};
export type ReservedDevice = {
  userId: string;
  installationId: string | null;
  device: typeof devices.$inferSelect | undefined;
};

export async function createSessionForUser(
  d: Db,
  userId: string,
  meta: DeviceMeta,
  security?: { approvedAt: string; totpVerifiedAt?: string },
  reserved?: ReservedDevice,
): Promise<{ token: string }> {
  const now = new Date();
  const nowIso = toIso(now);
  const installationId = meta.installationId;
  if (
    installationId !== undefined &&
    !/^[A-Za-z0-9_-]{1,64}$/.test(installationId)
  )
    throw new Error("invalid_installation_id");
  if (
    reserved &&
    (reserved.userId !== userId ||
      reserved.installationId !== (installationId ?? null) ||
      (reserved.device &&
        (reserved.device.userId !== userId ||
          reserved.device.installationId !== (installationId ?? null))))
  )
    throw new Error("invalid_device_reservation");
  const deviceRows = reserved
    ? reserved.device
      ? [reserved.device]
      : []
    : installationId
      ? await d
          .select()
          .from(devices)
          .where(
            and(
              eq(devices.userId, userId),
              eq(devices.installationId, installationId),
            ),
          )
          .limit(1)
      : [];
  let device = deviceRows[0];
  if (device?.revokedAt) {
    const revokedAt = Date.parse(device.revokedAt);
    const approvedAt = security ? Date.parse(security.approvedAt) : NaN;
    if (
      !Number.isFinite(revokedAt) ||
      !Number.isFinite(approvedAt) ||
      approvedAt <= revokedAt ||
      approvedAt > now.getTime() + 5000
    )
      throw new Error("device_revoked");
    // Explicit newer approval may reuse the installation; superseded sessions remain revoked.
    await d
      .update(sessions)
      .set({ revokedAt: nowIso })
      .where(eq(sessions.deviceId, device.id));
    const renewed = await d
      .update(devices)
      .set({
        revokedAt: null,
        label: meta.label,
        userAgent: meta.userAgent ?? null,
        lastSeenAt: nowIso,
      })
      .where(
        and(eq(devices.id, device.id), eq(devices.revokedAt, device.revokedAt)),
      );
    if (changedRows(renewed) !== 1) throw new Error("device_revoked");
  }
  if (!device) {
    const row = {
      id: generateId(),
      userId,
      installationId: installationId ?? null,
      label: meta.label,
      platform: meta.platform,
      userAgent: meta.userAgent ?? null,
      createdAt: nowIso,
      lastSeenAt: nowIso,
      revokedAt: null,
    };
    await d.insert(devices).values(row);
    device = row;
  }
  const token = generateToken();
  await d.insert(sessions).values({
    id: generateId(),
    deviceId: device.id,
    tokenHash: await sha256Hex(token),
    createdAt: nowIso,
    expiresAt: toIso(new Date(now.getTime() + SESSION_TTL_MS)),
    totpVerifiedAt: security?.totpVerifiedAt ?? null,
  });
  return { token };
}
