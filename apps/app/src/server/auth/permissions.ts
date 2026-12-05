import { createMiddleware } from "hono/factory";
import { and, eq } from "drizzle-orm";
import {
  WORK_ROLE_PERMISSION_CATALOG,
  canWork,
} from "@kataria-syntex/shared/work-role-core";
import type { WorkPermission } from "@kataria-syntex/shared/work-role-core";
import type { Env } from "../env";
import { getDb, type Database, type Transaction } from "../lib/db";
import { configuredOwnerId } from "./authority";
import { AuthorizationError } from "./errors";
import { apiError } from "../lib/api-error";
import { devices, sessions, users } from "../db/schema";
import { readWorkRoleAccess } from "./work-access";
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
  const auth = c.get("auth");
  if (auth?.role !== "super_admin") return apiError(c, "forbidden", 403);
  // requireAuth resolves the configured owner with the session row, so this
  // check costs no extra query. A chain that reached this middleware without
  // that read falls back to a direct lookup instead of 403-ing the owner on
  // ordering alone.
  const configuredOwner = c.get("configuredOwner");
  const isOwner =
    configuredOwner === undefined
      ? (await configuredOwnerId(getDb(c.env))) === auth.userId
      : configuredOwner;
  if (!isOwner) return apiError(c, "forbidden", 403);
  await next();
});

/** Managing a workflow includes reading that workflow; reference reads serve all assigned work roles. */
export function requireWorkPermission(
  permission: WorkPermission,
  options: {
    referenceRead?: boolean;
    readOnly?: boolean;
    readPermissions?: readonly WorkPermission[];
    includeStockView?: boolean;
  } = {},
) {
  return createMiddleware<{ Bindings: Env; Variables: AuthVariables }>(
    async (c, next) => {
      const person = c.get("profile");
      const read = c.req.method === "GET" || c.req.method === "HEAD";
      const choices: WorkPermission[] =
        read && options.referenceRead
          ? [...WORK_ROLE_PERMISSION_CATALOG]
          : read && !options.readOnly
            ? [
                ...(options.includeStockView === false
                  ? []
                  : ["stock.view" as const]),
                permission,
                ...(options.readPermissions ?? []),
              ]
            : [permission];
      if (!choices.some((choice) => canWork(person, choice)))
        return apiError(c, "forbidden", 403);
      const required = read
        ? choices.filter((choice) => canWork(person, choice)).slice(0, 1)
        : [permission];
      if (
        !read &&
        c.req.path.endsWith("/restore") &&
        permission !== "history.restore"
      ) {
        if (!canWork(person, "history.restore"))
          return apiError(c, "forbidden", 403);
        required.push("history.restore");
      }
      c.set("auth", {
        ...c.get("auth"),
        workPermissions: [
          ...new Set([...(c.get("auth").workPermissions ?? []), ...required]),
        ],
      });
      await next();
    },
  );
}

/** Lock order for business writes and role/offboarding operations: user, device, session, then business rows.
 * Hold these locks through commit; role changes and revocations must acquire the same locks in that order. */
export async function assertBusinessWriteAccess(
  tx: Transaction,
  auth: AuthContext,
  required: WorkPermission | readonly WorkPermission[],
): Promise<void> {
  const user = (
    await tx
      .select({
        id: users.id,
        role: users.role,
        status: users.status,
        permissionVersion: users.permissionVersion,
        workRoleId: users.workRoleId,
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
    current.role !== auth.role
  )
    throw new AuthorizationError();
  if (current.role !== "super_admin") {
    const role = await readWorkRoleAccess(tx, user.workRoleId, true);
    const actions = [
      ...new Set([
        ...(typeof required === "string" ? [required] : required),
        ...(auth.workPermissions ?? []),
      ]),
    ];
    if (
      !role ||
      role.id !== auth.workRoleId ||
      role.version !== auth.workRoleVersion ||
      !actions.length ||
      !actions.every((permission) =>
        canWork({ role: current.role, workRole: role }, permission),
      )
    )
      throw new AuthorizationError();
  }
}

export async function businessTransaction<T>(
  db: Database,
  auth: AuthContext,
  permission: WorkPermission | readonly WorkPermission[],
  write: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await assertBusinessWriteAccess(tx, auth, permission);
    return write(tx);
  });
}
