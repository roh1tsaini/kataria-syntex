import { and, asc, eq, gt, inArray, isNull } from "drizzle-orm";
import {
  parseUserStatus,
  type AuthUser,
} from "@kataria-syntex/shared/auth-core";
import { devices, loginCodes, sessions, users } from "../db/schema";
import { isDuplicateKey, type Database, type Db } from "../lib/db";
import { generateId } from "../lib/token";
import { normalizePhone } from "../lib/phone";
import { detectIdentifier } from "../lib/identifier";
import type { TelegramActionInput } from "../db/telegram-admin";
import type { AuthContext } from "./session";
import {
  configuredOwnerId,
  lockDevices,
  lockSessionAuthority,
  lockUsers,
} from "./authority";
import { AuthFlowError } from "./errors";
import { managementMutation, type TelegramManagementActor } from "./management";
import {
  requireUserCreateInput,
  requireUserId,
  requireUserUpdateInput,
  userIdSchema,
  type UserCreateInput,
  type UserUpdateInput,
} from "./staff-inputs";

function nextVersion(current: number) {
  if (!Number.isInteger(current) || current < 1 || current >= 2_147_483_647)
    throw new AuthFlowError("auth_not_ready", 503);
  return current + 1;
}

const userFields = {
  id: users.id,
  name: users.name,
  phone: users.phone,
  email: users.email,
  status: users.status,
  authVersion: users.authVersion,
  createdAt: users.createdAt,
};

type UserRow = {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  status: string;
  authVersion: number;
  createdAt: string;
};

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    status: parseUserStatus(row.status) ?? "disabled",
    authVersion: row.authVersion,
    createdAt: row.createdAt,
  };
}

function readPageSize(limit: number): number {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50)
    throw new AuthFlowError("invalid_request");
  return limit;
}

export async function listUsers(db: Db, cursor?: string, limit = 50) {
  const pageSize = readPageSize(limit);
  const rows = await db
    .select(userFields)
    .from(users)
    .where(cursor ? gt(users.id, cursor) : undefined)
    .orderBy(asc(users.id))
    .limit(pageSize + 1);
  return {
    users: rows.slice(0, pageSize).map(toAuthUser),
    nextCursor:
      rows.length > pageSize ? (rows[pageSize - 1]?.id ?? null) : null,
  };
}

export async function getUser(db: Db, reference: string): Promise<AuthUser> {
  const parsedId = userIdSchema.safeParse(reference);
  let where;
  if (parsedId.success) where = eq(users.id, parsedId.data);
  else {
    const identifier = detectIdentifier(reference);
    if (!identifier) throw new AuthFlowError("invalid_identifier");
    where =
      identifier.type === "email"
        ? eq(users.email, identifier.value)
        : eq(users.phone, identifier.value);
  }
  const row = (
    await db.select(userFields).from(users).where(where).limit(1)
  )[0];
  if (!row) throw new AuthFlowError("not_found", 404);
  return toAuthUser(row);
}

function userCreateActionFor(input: UserCreateInput): TelegramActionInput {
  const payload: Record<string, string | null> = {
    name: input.name,
    phone: input.phone,
  };
  if (input.email !== undefined) payload.email = input.email;
  return { kind: "user.create", payload: { input: payload } };
}

export function userCreateAction(input: UserCreateInput): TelegramActionInput {
  return userCreateActionFor(requireUserCreateInput(input));
}

function userUpdateActionFor(
  userId: string,
  input: UserUpdateInput,
): TelegramActionInput {
  const payload: Record<string, string | null> = {};
  if (input.name !== undefined) payload.name = input.name;
  if (input.phone !== undefined) payload.phone = input.phone;
  if (input.email !== undefined) payload.email = input.email;
  if (input.status !== undefined) payload.status = input.status;
  return { kind: "user.update", payload: { userId, input: payload } };
}

export function userUpdateAction(
  userId: string,
  input: UserUpdateInput,
): TelegramActionInput {
  return userUpdateActionFor(
    requireUserId(userId),
    requireUserUpdateInput(input),
  );
}

export function userResetAction(userId: string): TelegramActionInput {
  return {
    kind: "user.reset",
    payload: { userId: requireUserId(userId) },
  };
}

function deviceRevokeActionFor(
  userId: string,
  deviceId: string,
): TelegramActionInput {
  return { kind: "device.revoke", payload: { userId, deviceId } };
}

export function deviceRevokeAction(
  userId: string,
  deviceId: string,
): TelegramActionInput {
  return deviceRevokeActionFor(requireUserId(userId), requireUserId(deviceId));
}

export async function createUser(
  db: Database,
  actor: TelegramManagementActor,
  rawInput: UserCreateInput,
) {
  const input = requireUserCreateInput(rawInput);
  const action = userCreateActionFor(input);
  try {
    return await managementMutation(db, actor, action, async (tx) => {
      if (!(await configuredOwnerId(tx)))
        throw new AuthFlowError("auth_not_ready", 503);
      const at = new Date().toISOString();
      const id = generateId();
      await tx.insert(users).values({
        id,
        name: input.name,
        phone: input.phone,
        email: input.email ?? null,
        status: "active",
        authVersion: 1,
        createdAt: at,
        updatedAt: at,
      });
      return { result: { id }, subjectId: id };
    });
  } catch (error) {
    if (isDuplicateKey(error)) throw new AuthFlowError("invalid_request", 409);
    throw error;
  }
}

export async function updateUser(
  db: Database,
  actor: TelegramManagementActor,
  targetId: string,
  rawInput: UserUpdateInput,
) {
  const userId = requireUserId(targetId);
  const input = requireUserUpdateInput(rawInput);
  const action = userUpdateActionFor(userId, input);
  try {
    return await managementMutation(
      db,
      actor,
      action,
      async (tx, authority) => {
        const target = authority.users.get(userId);
        if (!target) throw new AuthFlowError("not_found", 404);
        const at = new Date().toISOString();
        const nextPhone = input.phone ?? target.phone;
        const nextEmail =
          input.email === undefined ? target.email : input.email;
        const nextStatus = input.status ?? target.status;
        if (
          input.phone !== undefined &&
          normalizePhone(input.phone) !== input.phone
        )
          throw new AuthFlowError("invalid_identifier");
        const identifierChanged =
          nextPhone !== target.phone || nextEmail !== target.email;
        const disabling =
          input.status === "disabled" && target.status !== "disabled";
        const authVersion = disabling
          ? nextVersion(target.authVersion)
          : target.authVersion;
        await tx
          .update(users)
          .set({
            name: input.name ?? target.name,
            phone: nextPhone,
            email: nextEmail,
            status: nextStatus,
            authVersion,
            updatedAt: at,
          })
          .where(eq(users.id, userId));
        if (identifierChanged || input.status !== undefined) {
          await tx
            .update(loginCodes)
            .set({ consumedAt: at })
            .where(
              and(eq(loginCodes.userId, userId), isNull(loginCodes.consumedAt)),
            );
        }
        if (disabling) {
          await tx
            .update(devices)
            .set({ revokedAt: at })
            .where(and(eq(devices.userId, userId), isNull(devices.revokedAt)));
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
                    .where(eq(devices.userId, userId)),
                ),
                isNull(sessions.revokedAt),
              ),
            );
        }
        return { result: { ok: true as const }, subjectId: userId };
      },
      userId,
    );
  } catch (error) {
    if (isDuplicateKey(error)) throw new AuthFlowError("invalid_request", 409);
    throw error;
  }
}

export async function resetUserAccess(
  db: Database,
  actor: TelegramManagementActor,
  targetId: string,
) {
  const userId = requireUserId(targetId);
  const action = userResetAction(userId);
  return managementMutation(
    db,
    actor,
    action,
    async (tx, authority) => {
      const target = authority.users.get(userId);
      if (!target) throw new AuthFlowError("not_found", 404);
      const at = new Date().toISOString();
      const authVersion = nextVersion(target.authVersion);
      await tx
        .update(users)
        .set({ authVersion, updatedAt: at })
        .where(eq(users.id, userId));
      await tx
        .update(devices)
        .set({ revokedAt: at })
        .where(and(eq(devices.userId, userId), isNull(devices.revokedAt)));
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
                .where(eq(devices.userId, userId)),
            ),
            isNull(sessions.revokedAt),
          ),
        );
      await tx
        .update(loginCodes)
        .set({ consumedAt: at })
        .where(
          and(eq(loginCodes.userId, userId), isNull(loginCodes.consumedAt)),
        );
      return { result: { ok: true as const }, subjectId: userId };
    },
    userId,
  );
}

/** Any active user may revoke one of their own devices. */
export async function revokeOwnDevice(
  db: Database,
  auth: AuthContext,
  deviceId: string,
): Promise<{ ok: true; revokedCurrent: boolean }> {
  return db.transaction(async (tx) => {
    const locked = await lockUsers(tx, [auth.userId]);
    const prelocked = await lockDevices(tx, [
      { userId: auth.userId, deviceId: auth.deviceId },
      { userId: auth.userId, deviceId },
    ]);
    await lockSessionAuthority(tx, auth, locked, prelocked);
    const target = locked.get(auth.userId);
    const device = prelocked.get(deviceId);
    if (!target || !device || device.userId !== auth.userId)
      throw new AuthFlowError("not_found", 404);
    const at = new Date().toISOString();
    await tx
      .update(users)
      .set({
        authVersion: nextVersion(target.authVersion),
        updatedAt: at,
      })
      .where(eq(users.id, auth.userId));
    await tx
      .update(devices)
      .set({ revokedAt: at })
      .where(and(eq(devices.id, deviceId), eq(devices.userId, auth.userId)));
    await tx
      .update(sessions)
      .set({ revokedAt: at })
      .where(eq(sessions.deviceId, deviceId));
    if (device.installationId) {
      await tx
        .update(loginCodes)
        .set({ consumedAt: at })
        .where(
          and(
            eq(loginCodes.userId, auth.userId),
            eq(loginCodes.installationId, device.installationId),
            isNull(loginCodes.consumedAt),
          ),
        );
    }
    return { ok: true as const, revokedCurrent: deviceId === auth.deviceId };
  });
}

export async function revokeManagedDevice(
  db: Database,
  actor: TelegramManagementActor,
  targetId: string,
  rawDeviceId: string,
) {
  const userId = requireUserId(targetId);
  const deviceId = requireUserId(rawDeviceId);
  const action = deviceRevokeActionFor(userId, deviceId);
  return managementMutation(
    db,
    actor,
    action,
    async (tx, authority) => {
      const target = authority.users.get(userId);
      if (!target) throw new AuthFlowError("not_found", 404);
      const prelocked = await lockDevices(tx, [{ userId, deviceId }]);
      const device = prelocked.get(deviceId);
      if (!device || device.userId !== userId)
        throw new AuthFlowError("not_found", 404);
      const at = new Date().toISOString();
      await tx
        .update(devices)
        .set({ revokedAt: at })
        .where(and(eq(devices.id, deviceId), eq(devices.userId, userId)));
      await tx
        .update(sessions)
        .set({ revokedAt: at })
        .where(eq(sessions.deviceId, deviceId));
      await tx
        .update(loginCodes)
        .set({ consumedAt: at })
        .where(
          and(eq(loginCodes.userId, userId), isNull(loginCodes.consumedAt)),
        );
      return { result: { ok: true as const }, subjectId: deviceId };
    },
    userId,
  );
}

export async function listDevices(
  db: Db,
  userId: string,
  cursor?: string,
  limit = 50,
) {
  const pageSize = readPageSize(limit);
  const id = requireUserId(userId);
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
      and(eq(devices.userId, id), cursor ? gt(devices.id, cursor) : undefined),
    )
    .orderBy(asc(devices.id))
    .limit(pageSize + 1);
  return {
    devices: rows.slice(0, pageSize),
    nextCursor:
      rows.length > pageSize ? (rows[pageSize - 1]?.id ?? null) : null,
  };
}
