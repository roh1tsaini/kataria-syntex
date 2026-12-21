import { and, eq } from "drizzle-orm";
import type { Database, Transaction } from "../lib/db";
import { devices, sessions, users } from "../db/schema";
import { authenticatedIdentity, type AuthContext } from "./session";
import { AuthorizationError } from "./errors";

export { AuthorizationError } from "./errors";

/** Lock order for business writes: user, device, session, then business rows. */
export async function assertBusinessWriteAccess(
  tx: Transaction,
  auth: AuthContext,
): Promise<void> {
  const user = (
    await tx
      .select({
        id: users.id,
        name: users.name,
        phone: users.phone,
        email: users.email,
        status: users.status,
        authVersion: users.authVersion,
      })
      .from(users)
      .where(eq(users.id, auth.userId))
      .limit(1)
      .for("update")
  )[0];
  const device = (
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
        revokedAt: sessions.revokedAt,
        expiresAt: sessions.expiresAt,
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
  if (!user || !device || !session) throw new AuthorizationError();
  const current = authenticatedIdentity(
    {
      userId: user.id,
      sessionId: session.id,
      deviceId: device.id,
      status: user.status,
      authVersion: user.authVersion,
      sessionRevokedAt: session.revokedAt,
      deviceRevokedAt: device.revokedAt,
      expiresAt: session.expiresAt,
      lastSeenAt: device.lastSeenAt,
    },
    new Date(),
  );
  if (!current || current.authVersion !== auth.authVersion)
    throw new AuthorizationError();
}

export async function businessTransaction<T>(
  db: Database,
  auth: AuthContext,
  write: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await assertBusinessWriteAccess(tx, auth);
    return write(tx);
  });
}
