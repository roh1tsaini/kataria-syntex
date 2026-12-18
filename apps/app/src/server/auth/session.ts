import { createMiddleware } from "hono/factory";
import { getCookie, setCookie } from "hono/cookie";
import { and, eq, gt, isNull } from "drizzle-orm";
import { parseUserRole } from "@kataria-syntex/shared/auth-core";
import type { AuthUser, UserRole } from "@kataria-syntex/shared/auth-core";
import type { WorkPermission } from "@kataria-syntex/shared/work-role-core";
import { toDate, toIso } from "../lib/datetime";
import { changedRows, getDb, type Db } from "../lib/db";
import type { Env } from "../env";
import { appSettings, devices, sessions, users } from "../db/schema";
import { generateId, generateToken, sha256Hex } from "../lib/token";
import { apiError } from "../lib/api-error";
import { OWNER_SETTING_KEY } from "./owner-setting";
import { workRoleAccessFromRow } from "./work-access";
import { workRoles } from "../db/work-roles";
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
  workRoleId?: string | null;
  workRoleVersion?: number;
  workPermissions?: WorkPermission[];
};
export type AuthVariables = {
  auth: AuthContext;
  /** True when this account is the configured super admin, read with the session. */
  configuredOwner?: boolean;
  requestId?: string;
  profile?: AuthUser;
  currentDevice?: { id: string; label: string; platform: string };
};
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// Persistent browser cookies need a finite Max-Age; server validity is still
// governed by the session row and owner/staff revocation checks.
const PERSISTENT_COOKIE_MAX_AGE_SECONDS = 2_147_483_647;
const PRESENCE_INTERVAL_MS = 5 * 60 * 1000;

export function sessionCookieMaxAgeSeconds(role: UserRole): number {
  return role === "super_admin"
    ? Math.floor(SESSION_TTL_MS / 1000)
    : PERSISTENT_COOKIE_MAX_AGE_SECONDS;
}

/**
 * Owner step-up proof recency window: a sensitive owner action needs a proof
 * code verified within this window (POST /api/auth/owner/proof/verify).
 */
export const OWNER_PROOF_RECENCY_MS = 5 * 60_000;

/**
 * True when an owner step-up proof timestamp is still recent enough to
 * authorize a sensitive owner action. Reads the existing
 * `sessions.totpVerifiedAt` column; the legacy column name is kept for a
 * zero-migration rollout and now stamps the owner's last proof code
 * verification, not an authenticator check.
 */
export function recentOwnerProof(
  verifiedAt: string | null,
  now = Date.now(),
): boolean {
  if (!verifiedAt) return false;
  const verified = Date.parse(verifiedAt);
  return (
    Number.isFinite(verified) &&
    verified <= now &&
    now - verified <= OWNER_PROOF_RECENCY_MS
  );
}

/**
 * Stamps an owner step-up proof on a live session row (the existing
 * `sessions.totpVerifiedAt` column). Callers must already hold the session
 * lock and have proven the session belongs to the configured owner
 * (lockSuperAdmin); this write only guards revocation. Returns true when the
 * row was stamped.
 */
export async function markOwnerProofVerified(
  d: Db,
  sessionId: string,
  verifiedAt: Date | string = new Date(),
): Promise<boolean> {
  const at = typeof verifiedAt === "string" ? verifiedAt : toIso(verifiedAt);
  const stamped = await d
    .update(sessions)
    .set({ totpVerifiedAt: at })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
  return changedRows(stamped) === 1;
}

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
  const role = row ? parseUserRole(row.role) : null;
  if (
    !row ||
    !role ||
    row.status !== "active" ||
    row.sessionRevokedAt ||
    row.deviceRevokedAt ||
    !Number.isSafeInteger(row.permissionVersion) ||
    row.permissionVersion < 1
  )
    return null;
  if (row.expiresAt === null) {
    if (role === "super_admin") return null;
  } else {
    const expiry = toDate(row.expiresAt).getTime();
    if (!Number.isFinite(expiry) || expiry <= now.getTime()) return null;
  }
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
      username: users.username,
      phone: users.phone,
      email: users.email,
      sessionId: sessions.id,
      deviceId: devices.id,
      deviceLabel: devices.label,
      devicePlatform: devices.platform,
      role: users.role,
      status: users.status,
      permissionVersion: users.permissionVersion,
      workRoleId: users.workRoleId,
      sessionRevokedAt: sessions.revokedAt,
      deviceRevokedAt: devices.revokedAt,
      expiresAt: sessions.expiresAt,
      lastSeenAt: devices.lastSeenAt,
      workRole: workRoles,
      ownerSettingValue: appSettings.value,
    })
    .from(sessions)
    .innerJoin(devices, eq(sessions.deviceId, devices.id))
    .innerJoin(users, eq(devices.userId, users.id))
    .leftJoin(workRoles, eq(users.workRoleId, workRoles.id))
    // The configured owner resolves with the session: a super admin check must
    // not cost another round trip. The join matches the setting key only, so the
    // comparison below stays a byte-exact JavaScript match instead of a
    // case-insensitive collation that a stored id could satisfy loosely.
    .leftJoin(appSettings, eq(appSettings.key, OWNER_SETTING_KEY))
    .where(eq(sessions.tokenHash, await sha256Hex(token)))
    .limit(1);
  const row = rows[0];
  const now = new Date();
  const auth = authenticatedIdentity(row, now);
  if (!auth || !row) return apiError(c, "unauthorized", 401);
  const workRole =
    auth.role === "super_admin" ? null : workRoleAccessFromRow(row.workRole);
  auth.workRoleId = workRole?.id ?? null;
  auth.workRoleVersion = workRole?.version ?? 0;
  c.header("X-Work-Role-Version", String(auth.workRoleVersion));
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
  // Keep presence current without assigning an expiry to persistent staff sessions.
  const updatePresence =
    now.getTime() - toDate(row.lastSeenAt).getTime() >= PRESENCE_INTERVAL_MS;
  const renewSession =
    row.expiresAt !== null &&
    (updatePresence ||
      toDate(row.expiresAt).getTime() - now.getTime() <
        SESSION_TTL_MS - PRESENCE_INTERVAL_MS);
  if (renewSession || updatePresence) {
    const writes: PromiseLike<unknown>[] = [];
    if (renewSession) {
      writes.push(
        db
          .update(sessions)
          .set({ expiresAt: toIso(new Date(now.getTime() + SESSION_TTL_MS)) })
          .where(
            and(
              eq(sessions.id, auth.sessionId),
              isNull(sessions.revokedAt),
              gt(sessions.expiresAt, toIso(now)),
            ),
          ),
      );
    }
    if (getCookie(c, "kc_session") === token) {
      setCookie(c, "kc_session", token, {
        httpOnly: true,
        secure: c.req.url.startsWith("https:"),
        sameSite: "Lax",
        path: "/",
        maxAge: sessionCookieMaxAgeSeconds(auth.role),
      });
    }
    if (updatePresence) {
      writes.push(
        db
          .update(devices)
          .set({ lastSeenAt: toIso(now) })
          .where(and(eq(devices.id, auth.deviceId), isNull(devices.revokedAt))),
      );
    }
    // Presence and renewal are side effects of an already-authenticated
    // request, not part of its answer: keep them off the request path so the
    // first tap after a pause never waits for them. The revocation and expiry
    // guards above still apply, so a late flush cannot resurrect a revoked
    // session or device, and a failed flush leaves the stored values
    // unchanged, so the next request retries it.
    const flush = Promise.all(writes).catch(() => undefined);
    try {
      c.executionCtx.waitUntil(flush);
    } catch {
      void flush;
    }
  }
  c.set("auth", auth);
  // Exact byte comparison: a stored id is the owner only when it equals this
  // user's id character for character.
  c.set(
    "configuredOwner",
    Boolean(row.ownerSettingValue && row.ownerSettingValue === row.userId),
  );
  c.set("profile", {
    id: auth.userId,
    name: row.name,
    username: row.username,
    phone: row.phone,
    email: row.email,
    role: auth.role,
    permissionVersion: auth.permissionVersion,
    workRole,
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
    /** Owner step-up proof timestamp, stored in the legacy `sessions.totpVerifiedAt` column. */
    ownerProofVerifiedAt?: string;
    /** @deprecated Use `ownerProofVerifiedAt`; kept while Wave 1 call sites migrate. */
    totpVerifiedAt?: string;
  },
  reserved?: ReservedDevice,
): Promise<{ token: string }> {
  const now = new Date();
  const nowIso = toIso(now);
  // Base the lifetime on the account's current role, not caller-supplied login metadata.
  const account = (
    await d
      .select({ role: users.role, status: users.status })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
  )[0];
  const role = parseUserRole(account?.role);
  if (!role || account?.status !== "active")
    throw new Error("invalid_session_user");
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
    expiresAt:
      role === "super_admin"
        ? toIso(new Date(now.getTime() + SESSION_TTL_MS))
        : null,
    // Legacy column name, kept for a zero-migration rollout: stamps the
    // owner's step-up proof verification, not an authenticator check.
    totpVerifiedAt:
      security?.ownerProofVerifiedAt ?? security?.totpVerifiedAt ?? null,
  });
  return { token };
}
