import { and, eq } from "drizzle-orm";
import type { Database, Transaction } from "../lib/db";
import {
  aiConnections,
  appSettings,
  devices,
  sessions,
  users,
} from "../db/schema";
import { AI_SWITCH_KEY } from "../ai/switch";
import {
  authenticatedIdentity,
  type AiActor,
  type AuthContext,
} from "./session";
import { AuthorizationError } from "./errors";

export { AuthorizationError } from "./errors";

/** Lock order for business writes: user, device, session, then business rows. */
async function assertBusinessWriteAccess(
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

/** A connection switched off or removed while its change was on the way. */
async function assertAiWriteAccess(
  tx: Transaction,
  actor: AiActor,
): Promise<void> {
  const [allowed] = await tx
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, AI_SWITCH_KEY))
    .limit(1);
  const [connection] = await tx
    .select({ id: aiConnections.id, offAt: aiConnections.offAt })
    .from(aiConnections)
    .where(eq(aiConnections.id, actor.connectionId))
    .limit(1)
    .for("update");
  if (allowed?.value !== "on" || !connection || connection.offAt)
    throw new AuthorizationError();
}

export async function businessTransaction<T>(
  db: Database,
  auth: AuthContext | AiActor,
  write: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    if ("connectionId" in auth) await assertAiWriteAccess(tx, auth);
    else await assertBusinessWriteAccess(tx, auth);
    return write(tx);
  });
}
