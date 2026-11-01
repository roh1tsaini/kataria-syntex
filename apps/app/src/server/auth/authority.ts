import { and, eq } from "drizzle-orm";
import { appSettings, devices, sessions, users } from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import { AuthorizationError } from "./errors";
import { authenticatedIdentity, type AuthContext } from "./session";

export type LockedUser = Pick<
  typeof users.$inferSelect,
  | "id"
  | "name"
  | "phone"
  | "email"
  | "role"
  | "status"
  | "permissionVersion"
  | "approvedBy"
  | "approvedAt"
>;
export const OWNER_SETTING_KEY = "super_admin_user_id";

export async function configuredOwnerId(db: Db): Promise<string | null> {
  const row = (
    await db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, OWNER_SETTING_KEY))
      .limit(1)
  )[0];
  return row?.value && row.value.length <= 36 ? row.value : null;
}

/** All involved users precede devices/sessions. Sorting also serializes cross-user approvals. */
export async function lockUsers(
  tx: Transaction,
  userIds: readonly string[],
): Promise<Map<string, LockedUser>> {
  const ids = [...new Set(userIds)].sort();
  if (!ids.length || ids.length > 2 || ids.some((id) => !id || id.length > 36))
    throw new AuthorizationError();
  const result = new Map<string, LockedUser>();
  for (const id of ids) {
    const row = (
      await tx
        .select({
          id: users.id,
          name: users.name,
          phone: users.phone,
          email: users.email,
          role: users.role,
          status: users.status,
          permissionVersion: users.permissionVersion,
          approvedBy: users.approvedBy,
          approvedAt: users.approvedAt,
        })
        .from(users)
        .where(eq(users.id, id))
        .limit(1)
        .for("update")
    )[0];
    if (row) result.set(id, row);
  }
  return result;
}

export async function lockDevices(
  tx: Transaction,
  requested: readonly { userId: string; deviceId: string }[],
) {
  const identities = new Map<string, string>();
  for (const ref of requested) {
    if (
      !ref.deviceId ||
      !ref.userId ||
      (identities.has(ref.deviceId) &&
        identities.get(ref.deviceId) !== ref.userId)
    )
      throw new AuthorizationError();
    identities.set(ref.deviceId, ref.userId);
  }
  if (identities.size > 2) throw new AuthorizationError();
  const result = new Map<string, typeof devices.$inferSelect>();
  for (const [deviceId, userId] of [...identities].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    const device = (
      await tx
        .select()
        .from(devices)
        .where(and(eq(devices.id, deviceId), eq(devices.userId, userId)))
        .limit(1)
        .for("update")
    )[0];
    if (device) result.set(device.id, device);
  }
  return result;
}

/** Call only after lockUsers has acquired every user involved in the operation. */
export async function lockSessionAuthority(
  tx: Transaction,
  auth: AuthContext,
  locked: ReadonlyMap<string, LockedUser>,
  prelockedDevices?: ReadonlyMap<string, typeof devices.$inferSelect>,
) {
  const actor = locked.get(auth.userId);
  if (!actor) throw new AuthorizationError();
  const device = prelockedDevices
    ? prelockedDevices.get(auth.deviceId)
    : (
        await tx
          .select({
            id: devices.id,
            revokedAt: devices.revokedAt,
            lastSeenAt: devices.lastSeenAt,
          })
          .from(devices)
          .where(
            and(eq(devices.id, auth.deviceId), eq(devices.userId, auth.userId)),
          )
          .limit(1)
          .for("update")
      )[0];
  const session = (
    await tx
      .select({
        id: sessions.id,
        expiresAt: sessions.expiresAt,
        revokedAt: sessions.revokedAt,
        totpVerifiedAt: sessions.totpVerifiedAt,
      })
      .from(sessions)
      .where(
        and(
          eq(sessions.id, auth.sessionId),
          eq(sessions.deviceId, auth.deviceId),
        ),
      )
      .limit(1)
      .for("update")
  )[0];
  if (
    !device ||
    ("userId" in device && device.userId !== auth.userId) ||
    !session
  )
    throw new AuthorizationError();
  const current = authenticatedIdentity(
    {
      userId: actor.id,
      deviceId: device.id,
      sessionId: session.id,
      role: actor.role,
      status: actor.status,
      permissionVersion: actor.permissionVersion,
      deviceRevokedAt: device.revokedAt,
      sessionRevokedAt: session.revokedAt,
      expiresAt: session.expiresAt,
      lastSeenAt: device.lastSeenAt,
    },
    new Date(),
  );
  if (
    !current ||
    current.role !== auth.role ||
    current.permissionVersion !== auth.permissionVersion
  )
    throw new AuthorizationError();
  return { actor, device, session };
}

export async function lockSuperAdmin(
  tx: Transaction,
  auth: AuthContext,
  targetUserId?: string,
) {
  const locked = await lockUsers(
    tx,
    targetUserId ? [auth.userId, targetUserId] : [auth.userId],
  );
  const authority = await lockSessionAuthority(tx, auth, locked);
  if (
    authority.actor.role !== "super_admin" ||
    auth.role !== "super_admin" ||
    (await configuredOwnerId(tx)) !== auth.userId
  )
    throw new AuthorizationError();
  return { ...authority, users: locked };
}

export const RECENT_TOTP_MS = 5 * 60_000;
export function recentTotp(
  verifiedAt: string | null,
  now = Date.now(),
): boolean {
  if (!verifiedAt) return false;
  const verified = Date.parse(verifiedAt);
  return (
    Number.isFinite(verified) &&
    verified <= now &&
    now - verified <= RECENT_TOTP_MS
  );
}

export async function superAdminTransaction<T>(
  db: Database,
  auth: AuthContext,
  targetUserId: string | undefined,
  run: (
    tx: Transaction,
    authority: Awaited<ReturnType<typeof lockSuperAdmin>>,
  ) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) =>
    run(tx, await lockSuperAdmin(tx, auth, targetUserId)),
  );
}
