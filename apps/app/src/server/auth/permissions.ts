import { and, eq, gt, isNull, or } from "drizzle-orm";
import type { Database, Transaction } from "../lib/db";
import {
  aiConnections,
  appSettings,
  devices,
  sessions,
  users,
} from "../db/schema";
import { AI_SWITCH_KEY } from "../ai/switch";
import type { AiActor, AuthContext } from "./session";
import { AuthorizationError } from "./errors";

export { AuthorizationError } from "./errors";

/**
 * Locks the writer's user, device and session rows and rechecks all three in
 * one read, so a sign-out, block or access change cannot pass a write.
 */
async function assertBusinessWriteAccess(
  tx: Transaction,
  auth: AuthContext,
): Promise<void> {
  const [allowed] = await tx
    .select({ id: users.id })
    .from(users)
    .innerJoin(devices, eq(devices.userId, users.id))
    .innerJoin(sessions, eq(sessions.deviceId, devices.id))
    .where(
      and(
        eq(users.id, auth.userId),
        eq(users.status, "active"),
        eq(users.authVersion, auth.authVersion),
        eq(devices.id, auth.deviceId),
        isNull(devices.revokedAt),
        eq(sessions.id, auth.sessionId),
        isNull(sessions.revokedAt),
        or(
          isNull(sessions.expiresAt),
          gt(sessions.expiresAt, new Date().toISOString()),
        ),
      ),
    )
    .limit(1)
    .for("update");
  if (!allowed) throw new AuthorizationError();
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

/**
 * Every business write runs here. Read committed: a write that waited for the
 * firm's lock must then see what the write before it saved, where a repeatable
 * read would keep showing the rows as they were when it began.
 */
export async function businessTransaction<T>(
  db: Database,
  auth: AuthContext | AiActor,
  write: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(
    async (tx) => {
      if ("connectionId" in auth) await assertAiWriteAccess(tx, auth);
      else await assertBusinessWriteAccess(tx, auth);
      return write(tx);
    },
    { isolationLevel: "read committed" },
  );
}
