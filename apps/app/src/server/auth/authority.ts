import { and, asc, eq, inArray } from "drizzle-orm";
import { parseUserRole } from "@kataria-syntex/shared/auth-core";
import { appSettings, devices, sessions, users } from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import { AuthorizationError, RecentOwnerProofRequiredError } from "./errors";
import { OWNER_SETTING_KEY } from "./owner-setting";
import {
  authenticatedIdentity,
  recentOwnerProof,
  type AuthContext,
} from "./session";

export { recentOwnerProof };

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
 * All involved users precede devices/sessions. One ascending id order both
 * serializes cross-user approvals and keeps the lock order the same for every
 * caller, in a single round trip. Only user rows are locked: a joined
 * `FOR UPDATE` also locks every joined row, so joining the single owner setting
 * here would queue every write transaction behind it. A caller that needs the
 * configured owner reads it with `configuredOwnerId` in its own statement.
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
      role: users.role,
      status: users.status,
      permissionVersion: users.permissionVersion,
      approvedBy: users.approvedBy,
      approvedAt: users.approvedAt,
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
  // The owner check above proves the configured owner is the caller.
  return { ...authority, users: locked, ownerUserId: auth.userId };
}

/**
 * @deprecated Use `recentOwnerProof` from "./session". Kept while Wave 1
 * call sites migrate; remove once none remain.
 */
export const recentTotp = recentOwnerProof;

/**
 * Throws when an owner step-up proof is not recent enough for a sensitive
 * owner action. Pass the session's proof timestamp (`sessions.totpVerifiedAt`,
 * read through lockSessionAuthority). The client then runs
 * POST /api/auth/owner/proof/start, then /verify, then retries the action.
 */
export function requireRecentOwnerProof(
  verifiedAt: string | null,
  now = Date.now(),
): void {
  if (!recentOwnerProof(verifiedAt, now))
    throw new RecentOwnerProofRequiredError();
}

/** A participant in a QR approval decision, read from a locked user row. */
export type QrApprovalParty = Readonly<{
  userId: string;
  role: string;
  status: string;
}>;

export type QrApprovalInput = Readonly<{
  /** The signed-in user asking to approve. */
  approver: QrApprovalParty;
  /**
   * The account the request would sign in, resolved server-side from the
   * request's identifier, never from client-supplied ids. For an unbound
   * (self) request this is the approver; for a named request it is the
   * named user.
   */
  target: QrApprovalParty;
  /** The configured owner's user id, or null when no owner is configured. */
  configuredOwnerId: string | null;
}>;

/**
 * QR approval authorization matrix:
 * - Self (approver is the target): any active signed-in user approves their
 *   own new device. This covers unbound (self) requests and named requests
 *   for the approver's own account, including the configured owner
 *   approving self.
 * - Cross-account: only the configured owner, and only for a named staff
 *   target. A request naming the owner (or any super admin) is self-only.
 * - Anything else is rejected: staff never approve another account.
 *   owner_proof requests never reach this check; they verify a code instead.
 */
export function canApproveQrLogin(input: QrApprovalInput): boolean {
  const { approver, target, configuredOwnerId } = input;
  const approverRole = parseUserRole(approver.role);
  const targetRole = parseUserRole(target.role);
  if (!approverRole || !targetRole) return false;
  if (approver.status !== "active" || target.status !== "active") return false;
  // Self-approval: grants only the approver's own account, whatever the role.
  if (approver.userId === target.userId) return true;
  // Cross-account: the configured owner only, and a staff target only.
  if (!configuredOwnerId || approver.userId !== configuredOwnerId) return false;
  if (target.userId === configuredOwnerId) return false;
  return targetRole !== "super_admin";
}

/** Throws AuthorizationError unless canApproveQrLogin accepts the decision. */
export function assertQrApprovalAllowed(input: QrApprovalInput): void {
  if (!canApproveQrLogin(input)) throw new AuthorizationError();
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
