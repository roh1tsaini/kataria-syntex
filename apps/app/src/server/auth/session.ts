import { createMiddleware } from "hono/factory";
import { getCookie, setCookie } from "hono/cookie";
import { and, eq, isNull } from "drizzle-orm";
import { parseUserStatus } from "@kataria-syntex/shared/auth-core";
import {
  NO_ACCESS,
  parseStaffAccess,
  parseUserRole,
  type StaffAccess,
  type UserRole,
} from "@kataria-syntex/shared/access";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import { toDate, toIso } from "../lib/datetime";
import { changedRows, getDb } from "../lib/db";
import type { Db } from "../lib/db";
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
  deviceId: string;
  sessionId: string;
  authVersion: number;
};

/** The signed-in person with their live role and access, read on every request. */
export type Actor = AuthContext & {
  name: string;
  role: UserRole;
  access: StaffAccess;
};

/** An AI app acting through its own connection, never as a person. */
export type AiActor = { connectionId: string; name: string };

/** Whoever may change business records. */
export type Writer = Actor | AiActor;

/** Stored access text. Blank or malformed text always means no access. */
export function readStaffAccess(value: string): StaffAccess {
  if (!value) return NO_ACCESS;
  try {
    return parseStaffAccess(JSON.parse(value)) ?? NO_ACCESS;
  } catch {
    return NO_ACCESS;
  }
}
export type AuthVariables = {
  auth: Actor;
  requestId?: string;
  profile?: AuthUser;
  currentDevice?: { id: string; label: string; platform: string };
};
// Persistent browser cookies need a finite Max-Age, and 400 days is the most a
// browser keeps (Hono refuses more). Activity renews it; server validity is
// still governed by the session row and account/device revocation checks.
const PERSISTENT_COOKIE_MAX_AGE_SECONDS = 400 * 86_400;
const PRESENCE_INTERVAL_MS = 5 * 60 * 1000;

export function sessionCookieMaxAgeSeconds(): number {
  return PERSISTENT_COOKIE_MAX_AGE_SECONDS;
}

type SessionState = {
  userId: string;
  sessionId: string;
  deviceId: string;
  status: string;
  authVersion: number;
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
    !Number.isSafeInteger(row.authVersion) ||
    row.authVersion < 1
  )
    return null;
  if (row.expiresAt !== null) {
    const expiry = toDate(row.expiresAt).getTime();
    if (!Number.isFinite(expiry) || expiry <= now.getTime()) return null;
  }
  return {
    userId: row.userId,
    sessionId: row.sessionId,
    deviceId: row.deviceId,
    authVersion: row.authVersion,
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
      role: users.role,
      access: users.access,
      status: users.status,
      authVersion: users.authVersion,
      createdAt: users.createdAt,
      sessionId: sessions.id,
      deviceId: devices.id,
      deviceLabel: devices.label,
      devicePlatform: devices.platform,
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
  const status = parseUserStatus(row.status);
  const role = parseUserRole(row.role);
  if (!status || status !== "active" || !role)
    return apiError(c, "unauthorized", 401);
  c.header("X-Auth-Version", String(auth.authVersion));
  // Throttle only this device and only before presence writes. Sign-out stays
  // reachable so a throttled device can always end its own session.
  if (!isBurstExempt(c.req.method, c.req.path)) {
    const burst = consumeDeviceBurst(auth.deviceId, now.getTime());
    if (!burst.allowed) {
      const notice = alertDeviceBurst(c.env, auth.deviceId).catch(() => false);
      try {
        c.executionCtx.waitUntil(notice);
      } catch {
        void notice;
      }
      c.header("Retry-After", String(burst.retryAfterSeconds));
      return apiError(c, "rate_limited", 429);
    }
  }
  // Keep presence current without assigning an expiry to persistent sessions.
  const updatePresence =
    now.getTime() - toDate(row.lastSeenAt).getTime() >= PRESENCE_INTERVAL_MS;
  if (updatePresence) {
    if (getCookie(c, "kc_session") === token) {
      setCookie(c, "kc_session", token, {
        httpOnly: true,
        secure: c.req.url.startsWith("https:"),
        sameSite: "Lax",
        path: "/",
        maxAge: sessionCookieMaxAgeSeconds(),
      });
    }
    const presence = db
      .update(devices)
      .set({ lastSeenAt: toIso(now) })
      .where(and(eq(devices.id, auth.deviceId), isNull(devices.revokedAt)))
      .then(
        () => undefined,
        () => undefined,
      );
    // Presence is a side effect of an already-authenticated request, not part
    // of its answer: keep it off the request path. The revocation guard still
    // applies, so a late flush cannot mark a revoked device as active.
    try {
      c.executionCtx.waitUntil(presence);
    } catch {
      void presence;
    }
  }
  const access = readStaffAccess(row.access);
  c.set("auth", { ...auth, name: row.name, role, access });
  c.set("profile", {
    id: auth.userId,
    name: row.name,
    phone: row.phone,
    email: row.email,
    role,
    access,
    status,
    authVersion: auth.authVersion,
    createdAt: row.createdAt,
  });
  c.set("currentDevice", {
    id: auth.deviceId,
    label: row.deviceLabel,
    platform: row.devicePlatform,
  });
  await next();
});

export type DeviceMeta = {
  label: string;
  platform: string;
  userAgent?: string;
  installationId?: string;
};
type ReservedDevice = {
  userId: string;
  installationId: string | null;
  device: typeof devices.$inferSelect | undefined;
};

export async function createSessionForUser(
  d: Db,
  userId: string,
  meta: DeviceMeta,
  security?: {
    approvedAt: string;
  },
  reserved?: ReservedDevice,
): Promise<{ token: string }> {
  const now = new Date();
  const nowIso = toIso(now);
  const account = (
    await d
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
  )[0];
  if (account?.status !== "active") throw new Error("invalid_session_user");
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
    expiresAt: null,
  });
  return { token };
}
