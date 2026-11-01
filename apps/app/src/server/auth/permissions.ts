import { createMiddleware } from "hono/factory";
import { and, eq } from "drizzle-orm";
import { parseUserRole } from "@kataria-syntex/shared";
import type { Env } from "../env";
import { getDb, type Database, type Transaction } from "../lib/db";
import { configuredOwnerId } from "./authority";
import { AuthorizationError } from "./errors";
import { apiError } from "../lib/api-error";
import { devices, sessions, users } from "../db/schema";
import {
  authenticatedIdentity,
  type AuthContext,
  type AuthVariables,
} from "./session";

export { AuthorizationError } from "./errors";

export const requireSuperAdmin = createMiddleware<{
  Bindings: Env;
  Variables: AuthVariables;
}>(async (c, next) => {
  if (
    c.get("auth")?.role !== "super_admin" ||
    (await configuredOwnerId(getDb(c.env))) !== c.get("auth").userId
  )
    return apiError(c, "forbidden", 403);
  await next();
});

export const requireBusinessAdmin = createMiddleware<{
  Bindings: Env;
  Variables: AuthVariables;
}>(async (c, next) => {
  const role = parseUserRole(c.get("auth")?.role);
  if (role !== "admin" && role !== "super_admin")
    return apiError(c, "forbidden", 403);
  await next();
});

/** Lock order for business writes and role/offboarding operations: user, device, session, then business rows.
 * Hold these locks through commit; role changes and revocations must acquire the same locks in that order. */
export async function assertBusinessWriteAccess(
  tx: Transaction,
  auth: AuthContext,
): Promise<void> {
  const user = (
    await tx
      .select({
        id: users.id,
        role: users.role,
        status: users.status,
        permissionVersion: users.permissionVersion,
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
      role: user.role,
      status: user.status,
      permissionVersion: user.permissionVersion,
      sessionRevokedAt: session.revokedAt,
      deviceRevokedAt: device.revokedAt,
      expiresAt: session.expiresAt,
      lastSeenAt: device.lastSeenAt,
    },
    new Date(),
  );
  if (
    !current ||
    current.permissionVersion !== auth.permissionVersion ||
    (current.role !== "admin" && current.role !== "super_admin") ||
    (auth.role !== "admin" && auth.role !== "super_admin")
  )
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
