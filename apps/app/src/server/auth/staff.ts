import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  sql,
} from "drizzle-orm";
import { devices, sessions, users } from "../db/schema";
import {
  type Database,
  type Db,
  isDuplicateKey,
  type Transaction,
} from "../lib/db";
import { generateId } from "../lib/token";
import { normalizePhone } from "../lib/phone";
import { workRoleFromRow, workRoles } from "../db/work-roles";
import type { TelegramActionInput } from "../db/telegram-admin";
import type {
  CreateStaffInput,
  StaffAccount,
  UpdateStaffInput,
} from "@kataria-syntex/shared/auth";
import type { AuthContext } from "./session";
import {
  configuredOwnerId,
  lockDevices,
  lockSessionAuthority,
  lockUsers,
  requireRecentOwnerProof,
} from "./authority";
import { AuthFlowError, AuthorizationError } from "./errors";
import {
  isTelegramManagementActor,
  managementMutation,
  type ManagementActor,
} from "./management";
import {
  requireStaffCreateInput,
  requireStaffId,
  requireStaffUpdateInput,
} from "./staff-inputs";

function nextVersion(current: number) {
  if (!Number.isInteger(current) || current < 1 || current >= 2_147_483_647)
    throw new AuthFlowError("auth_not_ready", 503);
  return current + 1;
}
const staffFields = {
  id: users.id,
  name: users.name,
  phone: users.phone,
  email: users.email,
  username: users.username,
  workRoleId: users.workRoleId,
  workRoleName: sql<string | null>`${workRoles.name}`.as("work_role_name"),
  status: users.status,
  permissionVersion: users.permissionVersion,
};

function readPageSize(limit: number): number {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50)
    throw new AuthFlowError("invalid_request");
  return limit;
}

export async function listStaff(db: Db, cursor?: string, limit = 50) {
  const pageSize = readPageSize(limit);
  const ownerId = await configuredOwnerId(db);
  if (!ownerId) throw new AuthorizationError();
  const rows = await db
    .select(staffFields)
    .from(users)
    .leftJoin(workRoles, eq(users.workRoleId, workRoles.id))
    .where(
      and(
        ne(users.id, ownerId),
        eq(users.role, "staff"),
        isNotNull(users.phone),
        isNotNull(users.username),
        cursor ? gt(users.id, cursor) : undefined,
      ),
    )
    .orderBy(asc(users.id))
    .limit(pageSize + 1);
  return {
    staff: rows.slice(0, pageSize).flatMap((row): StaffAccount[] => {
      // Incomplete pending public requests are not owner-created staff accounts.
      if (!row.phone || !row.username) return [];
      return [
        {
          ...row,
          phone: row.phone,
          username: row.username,
          role: "staff",
          workRoleId: row.workRoleId ?? null,
          workRoleName: row.workRoleName ?? null,
          status:
            row.status === "active" || row.status === "pending"
              ? row.status
              : "disabled",
        },
      ];
    }),
    nextCursor:
      rows.length > pageSize ? (rows[pageSize - 1]?.id ?? null) : null,
  };
}

function staffCreateActionFor(input: CreateStaffInput): TelegramActionInput {
  const payload: Record<string, string | null> = {
    name: input.name,
    username: input.username,
    phone: input.phone,
    workRoleId: input.workRoleId,
  };
  if (input.email !== undefined) payload.email = input.email;
  return { kind: "staff.create", payload: { input: payload } };
}

export function staffCreateAction(
  input: CreateStaffInput,
): TelegramActionInput {
  return staffCreateActionFor(requireStaffCreateInput(input));
}

function staffUpdateActionFor(
  staffId: string,
  input: UpdateStaffInput,
): TelegramActionInput {
  const payload: Record<string, string | null> = {};
  if (input.name !== undefined) payload.name = input.name;
  if (input.username !== undefined) payload.username = input.username;
  if (input.phone !== undefined) payload.phone = input.phone;
  if (input.email !== undefined) payload.email = input.email;
  if (input.workRoleId !== undefined) payload.workRoleId = input.workRoleId;
  if (input.status !== undefined) payload.status = input.status;
  return { kind: "staff.update", payload: { staffId, input: payload } };
}

export function staffUpdateAction(
  staffId: string,
  input: UpdateStaffInput,
): TelegramActionInput {
  return staffUpdateActionFor(
    requireStaffId(staffId),
    requireStaffUpdateInput(input),
  );
}

export function staffResetAction(staffId: string): TelegramActionInput {
  return {
    kind: "staff.reset",
    payload: { staffId: requireStaffId(staffId) },
  };
}

function staffDeviceRevokeActionFor(
  staffId: string,
  deviceId: string,
): TelegramActionInput {
  return { kind: "device.revoke", payload: { staffId, deviceId } };
}

export function staffDeviceRevokeAction(
  staffId: string,
  deviceId: string,
): TelegramActionInput {
  return staffDeviceRevokeActionFor(
    requireStaffId(staffId),
    requireStaffId(deviceId),
  );
}

export async function createStaff(
  db: Database,
  actor: ManagementActor,
  rawInput: CreateStaffInput,
) {
  // Registration is Telegram-only: staff accounts are created exclusively by
  // an authorized private-chat Telegram actor whose same-actor, same-chat
  // confirmation is consumed inside managementMutation. HTTP session actors
  // cannot create staff here even if a route still reaches this function.
  if (!isTelegramManagementActor(actor)) throw new AuthorizationError();
  const input = requireStaffCreateInput(rawInput);
  const action = staffCreateActionFor(input);
  try {
    return await managementMutation(
      db,
      actor,
      action,
      async (tx, authority) => {
        // The chosen role is resolved only after the owner/user/device/session authority locks.
        const workRole = await lockWorkRole(tx, input.workRoleId);
        const at = new Date().toISOString();
        const id = generateId();
        await tx.insert(users).values({
          id,
          name: input.name,
          username: input.username,
          phone: input.phone,
          email: input.email ?? null,
          role: "staff",
          workRoleId: workRole.id,
          status: "active",
          approvedBy: authority.ownerUserId,
          approvedAt: at,
          createdAt: at,
          updatedAt: at,
        });
        return { result: { id }, subjectId: id };
      },
    );
  } catch (error) {
    if (isDuplicateKey(error)) throw new AuthFlowError("invalid_request", 409);
    throw error;
  }
}

export async function updateStaff(
  db: Database,
  actor: ManagementActor,
  targetId: string,
  rawInput: UpdateStaffInput,
) {
  const staffId = requireStaffId(targetId);
  const input = requireStaffUpdateInput(rawInput);
  const action = staffUpdateActionFor(staffId, input);
  try {
    return await managementMutation(
      db,
      actor,
      action,
      async (tx, authority) => {
        const target = authority.users.get(staffId);
        if (
          !target ||
          target.role === "super_admin" ||
          target.id === authority.ownerUserId
        )
          throw new AuthFlowError("not_found", 404);
        if (target.status === "pending" && input.status === "active")
          throw new AuthFlowError("invalid_request", 409);
        const phone = input.phone ?? target.phone;
        if (
          ((input.status ?? target.status) === "active" ||
            input.phone !== undefined) &&
          (!phone || normalizePhone(phone) !== phone)
        )
          throw new AuthFlowError("invalid_identifier");
        // The authority lock carries every sign-in identifier except username and role.
        const current = (
          await tx
            .select({ username: users.username, workRoleId: users.workRoleId })
            .from(users)
            .where(eq(users.id, staffId))
            .limit(1)
        )[0];
        // Only a real access or sign-in identity change retires live codes; a name edit does not.
        const accessChanged =
          (input.status !== undefined && input.status !== target.status) ||
          (input.phone !== undefined && input.phone !== target.phone) ||
          (input.email !== undefined &&
            input.email !== (target.email ?? null)) ||
          (input.username !== undefined &&
            input.username !== current?.username) ||
          (input.workRoleId !== undefined &&
            input.workRoleId !== current?.workRoleId);
        // The chosen role is resolved only after the owner/user/device/session authority locks.
        const workRole =
          input.workRoleId === undefined
            ? null
            : await lockWorkRole(tx, input.workRoleId);
        const at = new Date().toISOString();
        await tx
          .update(users)
          .set({
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.username !== undefined
              ? { username: input.username }
              : {}),
            ...(input.phone !== undefined ? { phone: input.phone } : {}),
            ...(input.email !== undefined ? { email: input.email } : {}),
            ...(workRole ? { workRoleId: workRole.id } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            role: "staff",
            permissionVersion: accessChanged
              ? nextVersion(target.permissionVersion)
              : target.permissionVersion,
            approvedBy: authority.ownerUserId,
            approvedAt: at,
            updatedAt: at,
          })
          .where(eq(users.id, staffId));
        // A role, access or sign-in identifier change advances `permission_version`, so
        // existing sessions take the new access on their next request and pending
        // staff-login codes stop matching, all without revoking a session; a pure
        // display-name edit leaves the version unchanged.
        // Disabling an account also retires its tokens so reactivation cannot resurrect them.
        if (input.status === "disabled") {
          await tx
            .update(devices)
            .set({ revokedAt: at })
            .where(and(eq(devices.userId, staffId), isNull(devices.revokedAt)));
          await tx
            .update(sessions)
            .set({ revokedAt: at })
            .where(
              and(
                inArray(
                  sessions.deviceId,
                  tx
                    .select({ id: devices.id })
                    .from(devices)
                    .where(eq(devices.userId, staffId)),
                ),
                isNull(sessions.revokedAt),
              ),
            );
        }
        return { result: { ok: true as const }, subjectId: staffId };
      },
      staffId,
    );
  } catch (error) {
    if (isDuplicateKey(error)) throw new AuthFlowError("invalid_request", 409);
    throw error;
  }
}

/** Resolve a chosen work role after session authority is locked and validate its stored access. */
async function lockWorkRole(tx: Transaction, id: string) {
  const row = (
    await tx
      .select()
      .from(workRoles)
      .where(eq(workRoles.id, id))
      .limit(1)
      .for("update")
  )[0];
  if (!row) throw new AuthFlowError("invalid_request");
  try {
    return workRoleFromRow(row);
  } catch {
    throw new AuthFlowError("auth_not_ready", 503);
  }
}

/** Both self-service and authorized management revocation take the user locks first. */
export async function revokeDevice(
  db: Database,
  actor: ManagementActor,
  targetUserId: string,
  deviceId: string,
  ownerAction = false,
) {
  if (!ownerAction && !isTelegramManagementActor(actor)) {
    return revokeOwnDevice(db, actor, targetUserId, deviceId);
  }
  const staffId = requireStaffId(targetUserId);
  const targetDeviceId = requireStaffId(deviceId);
  const action = staffDeviceRevokeActionFor(staffId, targetDeviceId);
  return managementMutation(
    db,
    actor,
    action,
    async (tx, authority) => {
      const target = authority.users.get(staffId);
      if (
        !target ||
        target.role === "super_admin" ||
        target.id === authority.ownerUserId
      )
        throw new AuthFlowError("not_found", 404);
      const prelocked = await lockDevices(tx, [
        { userId: staffId, deviceId: targetDeviceId },
      ]);
      const device = prelocked.get(targetDeviceId);
      if (!device || device.userId !== staffId)
        throw new AuthFlowError("not_found", 404);
      const at = new Date().toISOString();
      await tx
        .update(devices)
        .set({ revokedAt: at })
        .where(
          and(eq(devices.id, targetDeviceId), eq(devices.userId, staffId)),
        );
      await tx
        .update(sessions)
        .set({ revokedAt: at })
        .where(eq(sessions.deviceId, targetDeviceId));
      // Invalidates approvals issued before revocation, even if this installation is later approved again.
      await tx
        .update(users)
        .set({
          permissionVersion: nextVersion(target.permissionVersion),
          updatedAt: at,
        })
        .where(eq(users.id, staffId));
      return {
        result: {
          ok: true as const,
          revokedCurrent:
            !isTelegramManagementActor(actor) &&
            targetDeviceId === actor.deviceId,
        },
        subjectId: targetDeviceId,
      };
    },
    staffId,
  );
}

/** Staff self-service stays session-bound and does not write management audit. */
async function revokeOwnDevice(
  db: Database,
  auth: AuthContext,
  targetUserId: string,
  deviceId: string,
) {
  if (targetUserId !== auth.userId) throw new AuthorizationError();
  return db.transaction(async (tx) => {
    const locked = await lockUsers(tx, [auth.userId, targetUserId]);
    const prelocked = await lockDevices(tx, [
      { userId: auth.userId, deviceId: auth.deviceId },
      { userId: targetUserId, deviceId },
    ]);
    const authority = await lockSessionAuthority(tx, auth, locked, prelocked);
    if (auth.role === "super_admin") {
      if ((await configuredOwnerId(tx)) !== auth.userId)
        throw new AuthorizationError();
      requireRecentOwnerProof(authority.session.totpVerifiedAt);
    }
    const target = locked.get(targetUserId);
    const device = prelocked.get(deviceId);
    if (!target || !device || device.userId !== targetUserId)
      throw new AuthFlowError("not_found", 404);
    const at = new Date().toISOString();
    await tx
      .update(devices)
      .set({ revokedAt: at })
      .where(and(eq(devices.id, deviceId), eq(devices.userId, targetUserId)));
    await tx
      .update(sessions)
      .set({ revokedAt: at })
      .where(eq(sessions.deviceId, deviceId));
    // Invalidates approvals issued before revocation, even if this installation is later approved again.
    await tx
      .update(users)
      .set({
        permissionVersion: nextVersion(target.permissionVersion),
        updatedAt: at,
      })
      .where(eq(users.id, targetUserId));
    return { ok: true, revokedCurrent: deviceId === auth.deviceId };
  });
}

export async function staffDevices(
  db: Db,
  userId: string,
  cursor?: string,
  limit = 50,
) {
  const pageSize = readPageSize(limit);
  const ownerId = await configuredOwnerId(db);
  if (!ownerId || userId === ownerId) throw new AuthFlowError("not_found", 404);
  const rows = await db
    .select({
      id: devices.id,
      label: devices.label,
      platform: devices.platform,
      lastSeenAt: devices.lastSeenAt,
      revokedAt: devices.revokedAt,
    })
    .from(devices)
    .where(
      and(
        eq(devices.userId, userId),
        cursor ? gt(devices.id, cursor) : undefined,
      ),
    )
    .orderBy(asc(devices.id))
    .limit(pageSize + 1);
  return {
    devices: rows.slice(0, pageSize),
    nextCursor:
      rows.length > pageSize ? (rows[pageSize - 1]?.id ?? null) : null,
  };
}
