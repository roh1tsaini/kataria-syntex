import { and, asc, eq, gt, inArray, isNull, ne } from "drizzle-orm";
import { devices, sessions, users } from "../db/schema";
import { type Database, isDuplicateKey } from "../lib/db";
import { generateId } from "../lib/token";
import { normalizePhone } from "../lib/phone";
import { parseUserRole, type StaffAccount } from "@kataria-syntex/shared";
import type { AuthContext } from "./session";
import {
  configuredOwnerId,
  lockDevices,
  lockSessionAuthority,
  lockSuperAdmin,
  lockUsers,
} from "./authority";
import { requireRecentOwnerProof } from "./owner-login";
import { AuthFlowError, AuthorizationError } from "./errors";
import { saveRegistrationsEnabled } from "./registration";

type StaffRole = "admin" | "packer";
function nextVersion(current: number) {
  if (!Number.isInteger(current) || current < 1 || current >= 2_147_483_647)
    throw new AuthFlowError("auth_not_ready", 503);
  return current + 1;
}
const staffFields = {
  id: users.id,
  name: users.name,
  phone: users.phone,
  role: users.role,
  status: users.status,
  permissionVersion: users.permissionVersion,
};

export async function listStaff(db: Database, cursor?: string) {
  const ownerId = await configuredOwnerId(db);
  if (!ownerId) throw new AuthorizationError();
  const rows = await db
    .select(staffFields)
    .from(users)
    .where(
      and(ne(users.id, ownerId), cursor ? gt(users.id, cursor) : undefined),
    )
    .orderBy(asc(users.id))
    .limit(51);
  return {
    staff: rows.slice(0, 50).map((row): StaffAccount => ({
      ...row,
      role: parseUserRole(row.role),
      status:
        row.status === "active" || row.status === "pending"
          ? row.status
          : "disabled",
    })),
    nextCursor: rows.length > 50 ? (rows[49]?.id ?? null) : null,
  };
}

export async function createStaff(
  db: Database,
  auth: AuthContext,
  input: { name: string; phone: string; role: StaffRole },
) {
  if (normalizePhone(input.phone) !== input.phone)
    throw new AuthFlowError("invalid_identifier");
  const candidate = (
    await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.phone, input.phone))
      .limit(1)
  )[0];
  try {
    return await db.transaction(async (tx) => {
      const authority = await lockSuperAdmin(tx, auth, candidate?.id);
      requireRecentOwnerProof(authority.session.totpVerifiedAt);
      const existing = candidate
        ? authority.users.get(candidate.id)
        : undefined;
      if (
        candidate &&
        (!existing ||
          existing.id === auth.userId ||
          existing.phone !== input.phone ||
          existing.status !== "pending")
      )
        throw new AuthFlowError("invalid_request", 409);
      const at = new Date().toISOString();
      const id = existing?.id ?? generateId();
      if (existing) {
        await tx
          .update(users)
          .set({
            name: input.name,
            role: input.role,
            status: "active",
            permissionVersion: nextVersion(existing.permissionVersion),
            approvedBy: auth.userId,
            approvedAt: at,
            updatedAt: at,
          })
          .where(eq(users.id, id));
        await tx
          .update(devices)
          .set({ revokedAt: at })
          .where(and(eq(devices.userId, id), isNull(devices.revokedAt)));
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
                  .where(eq(devices.userId, id)),
              ),
              isNull(sessions.revokedAt),
            ),
          );
      } else
        await tx.insert(users).values({
          id,
          phone: input.phone,
          name: input.name,
          role: input.role,
          status: "active",
          approvedBy: auth.userId,
          approvedAt: at,
          createdAt: at,
          updatedAt: at,
        });
      return { id };
    });
  } catch (error) {
    if (isDuplicateKey(error)) throw new AuthFlowError("invalid_request", 409);
    throw error;
  }
}

export async function updateStaff(
  db: Database,
  auth: AuthContext,
  targetId: string,
  input: {
    name?: string;
    phone?: string;
    role?: StaffRole;
    status?: "active" | "disabled";
  },
) {
  if (targetId === auth.userId) throw new AuthorizationError();
  return db.transaction(async (tx) => {
    const authority = await lockSuperAdmin(tx, auth, targetId);
    requireRecentOwnerProof(authority.session.totpVerifiedAt);
    const target = authority.users.get(targetId);
    if (!target || target.role === "super_admin")
      throw new AuthFlowError("not_found", 404);
    const phone = input.phone ?? target.phone;
    if (
      ((input.status ?? target.status) === "active" ||
        input.phone !== undefined) &&
      (!phone || normalizePhone(phone) !== phone)
    )
      throw new AuthFlowError("invalid_identifier");
    const at = new Date().toISOString();
    await tx
      .update(users)
      .set({
        ...input,
        permissionVersion: nextVersion(target.permissionVersion),
        approvedBy: auth.userId,
        approvedAt: at,
        updatedAt: at,
      })
      .where(eq(users.id, targetId));
    // Role changes keep sessions usable; every request reads the current user permissions.
    // Disabling an account also retires its tokens so reactivation cannot resurrect them.
    if (input.status === "disabled") {
      await tx
        .update(devices)
        .set({ revokedAt: at })
        .where(and(eq(devices.userId, targetId), isNull(devices.revokedAt)));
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
                .where(eq(devices.userId, targetId)),
            ),
            isNull(sessions.revokedAt),
          ),
        );
    }
    return { ok: true };
  });
}

/** Both self-service and Super Admin revocation take the target user lock before any device/session locks. */
export async function revokeDevice(
  db: Database,
  auth: AuthContext,
  targetUserId: string,
  deviceId: string,
  ownerAction = false,
) {
  return db.transaction(async (tx) => {
    if (!ownerAction && targetUserId !== auth.userId)
      throw new AuthorizationError();
    const locked = await lockUsers(tx, [auth.userId, targetUserId]);
    const prelocked = await lockDevices(tx, [
      { userId: auth.userId, deviceId: auth.deviceId },
      { userId: targetUserId, deviceId },
    ]);
    const authority = await lockSessionAuthority(tx, auth, locked, prelocked);
    if (ownerAction || auth.role === "super_admin") {
      if (
        auth.role !== "super_admin" ||
        (await configuredOwnerId(tx)) !== auth.userId
      )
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

export async function setPublicRegistration(
  db: Database,
  auth: AuthContext,
  enabled: boolean,
) {
  await db.transaction(async (tx) => {
    const authority = await lockSuperAdmin(tx, auth);
    requireRecentOwnerProof(authority.session.totpVerifiedAt);
    await saveRegistrationsEnabled(tx, enabled);
  });
}

export async function staffDevices(
  db: Database,
  userId: string,
  cursor?: string,
) {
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
    .limit(51);
  return {
    devices: rows.slice(0, 50),
    nextCursor: rows.length > 50 ? (rows[49]?.id ?? null) : null,
  };
}
