import { and, asc, eq, inArray } from "drizzle-orm";
import { appSettings, devices, sessions, users } from "../db/schema";
import type { Db, Transaction } from "../lib/db";
import { AuthorizationError } from "./errors";
import { OWNER_SETTING_KEY } from "./owner-setting";
import { authenticatedIdentity, type AuthContext } from "./session";

export type LockedUser = Pick<
  typeof users.$inferSelect,
  "id" | "name" | "phone" | "email" | "status" | "authVersion" | "createdAt"
>;

/** An owner setting is one user id, so a longer value is not an owner. */
function ownerIdFrom(value: string | null | undefined): string | null {
  return value && value.length <= 36 ? value : null;
}

export async function configuredOwnerId(db: Db): Promise<string | null> {
  const row = (
    await db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, OWNER_SETTING_KEY))
      .limit(1)
  )[0];
  return ownerIdFrom(row?.value);
}

/**
 * All involved users precede devices/sessions. One ascending id order keeps
 * the lock order the same for every caller, in a single round trip.
 */
export async function lockUsers(
  tx: Transaction,
  userIds: readonly string[],
): Promise<Map<string, LockedUser>> {
  const ids = [...new Set(userIds)].sort();
  if (!ids.length || ids.length > 2 || ids.some((id) => !id || id.length > 36))
    throw new AuthorizationError();
  const rows = await tx
    .select({
      id: users.id,
      name: users.name,
      phone: users.phone,
      email: users.email,
      status: users.status,
      authVersion: users.authVersion,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(inArray(users.id, ids))
    .orderBy(asc(users.id))
    .for("update");
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * One ascending locking read for every requested device, the same order
 * `lockUsers` uses. A device listed for another user is not returned.
 */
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
  if (identities.size === 0) return result;
  const rows = await tx
    .select()
    .from(devices)
    .where(inArray(devices.id, [...identities.keys()].sort()))
    .orderBy(asc(devices.id))
    .for("update");
  for (const device of rows)
    if (identities.get(device.id) === device.userId)
      result.set(device.id, device);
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
            userId: devices.userId,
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
      status: actor.status,
      authVersion: actor.authVersion,
      deviceRevokedAt: device.revokedAt,
      sessionRevokedAt: session.revokedAt,
      expiresAt: session.expiresAt,
      lastSeenAt: device.lastSeenAt,
    },
    new Date(),
  );
  if (!current || current.authVersion !== auth.authVersion)
    throw new AuthorizationError();
  return { actor, device, session };
}
