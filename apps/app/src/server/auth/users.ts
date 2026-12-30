/**
 * Users: reading them, and every change to them. The app routes and the
 * Telegram bot call the same functions, and each change writes its History
 * entry in the same transaction.
 */
import { and, asc, desc, eq, inArray, isNull, max, or } from "drizzle-orm";
import { enum as zEnum, strictObject, string, uuid } from "zod";
import type { output as ZodOutput } from "zod";
import {
  ACCESS_AREAS,
  ACCESS_AREA_LABELS,
  ACCESS_LEVEL_LABELS,
  NO_ACCESS,
  parseStaffAccess,
  parseUserRole,
  USER_ROLE_LABELS,
  type StaffAccess,
  type UserRole,
} from "@kataria-syntex/shared/access";
import {
  parseUserStatus,
  type AuthUser,
} from "@kataria-syntex/shared/auth-core";
import type { HistoryChange } from "@kataria-syntex/shared/history";
import { formatPhone, samePhone } from "@kataria-syntex/shared/phone";
import {
  staffAccessSchema,
  userInputSchema,
  type IssuedCode,
  type ManagedDevice,
  type UserInput,
} from "@kataria-syntex/shared/users";
import { devices, loginCodes, sessions, users } from "../db/schema";
import {
  isDuplicateKey,
  type Database,
  type Db,
  type Transaction,
} from "../lib/db";
import { detectIdentifier, normalizeEmail } from "../lib/identifier";
import { generateId } from "../lib/token";
import {
  historyChanges,
  recordHistory,
  type HistoryFields,
} from "../modules/history";
import {
  lockDevices,
  lockSessionAuthority,
  lockUsers,
  type LockedUser,
} from "./authority";
import { AuthFlowError } from "./errors";
import { managedTransaction, type Manager } from "./management";
import { readStaffAccess, type AuthContext } from "./session";
import { CREATED_CODE_TTL_MS, issueCodeInTx } from "./sign-in-code";

export const userIdSchema = uuid().toLowerCase();

/** A change names only what differs; the app's full UserInput is one too. */
export const userPatchSchema = strictObject({
  name: string().trim().min(1).max(100).optional(),
  phone: string().max(24).nullable().optional(),
  email: string().max(200).nullable().optional(),
  role: zEnum(["admin", "staff"]).optional(),
  access: staffAccessSchema.partial().optional(),
});
export type UserPatch = ZodOutput<typeof userPatchSchema>;

const userColumns = {
  id: users.id,
  name: users.name,
  phone: users.phone,
  email: users.email,
  role: users.role,
  access: users.access,
  status: users.status,
  authVersion: users.authVersion,
  createdAt: users.createdAt,
};

/** A role or status this build cannot read never grants anything. */
export function toAuthUser(row: LockedUser): AuthUser {
  const role = parseUserRole(row.role) ?? "staff";
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    role,
    access: role === "staff" ? readStaffAccess(row.access) : NO_ACCESS,
    status: parseUserStatus(row.status) ?? "disabled",
    authVersion: row.authVersion,
    createdAt: row.createdAt,
  };
}

/** Names are shown in History and in messages, always on one line. */
function cleanName(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
}

function cleanPhone(value: string | null): string | null {
  if (!value?.trim()) return null;
  const identifier = detectIdentifier(value);
  if (identifier?.type !== "phone")
    throw new AuthFlowError("invalid_identifier");
  return identifier.value;
}

function cleanEmail(value: string | null): string | null {
  if (!value?.trim()) return null;
  const email = normalizeEmail(value);
  if (!email) throw new AuthFlowError("invalid_identifier");
  return email;
}

/** The stored forms of whatever the change names. */
export function normalizeUserPatch(patch: UserPatch): UserPatch {
  const next = { ...patch };
  if (patch.name !== undefined) {
    next.name = cleanName(patch.name);
    if (!next.name) throw new AuthFlowError("invalid_request");
  }
  if (patch.phone !== undefined) next.phone = cleanPhone(patch.phone);
  if (patch.email !== undefined) next.email = cleanEmail(patch.email);
  return next;
}

export function parseUserInput(value: unknown): UserInput {
  const parsed = userInputSchema.safeParse(value);
  if (!parsed.success)
    throw new AuthFlowError(
      parsed.error.issues.some((issue) => issue.path[0] === "email")
        ? "invalid_identifier"
        : "invalid_request",
    );
  const input = {
    ...parsed.data,
    name: cleanName(parsed.data.name),
    phone: cleanPhone(parsed.data.phone),
    email: cleanEmail(parsed.data.email),
  };
  if (!input.name || (!input.phone && !input.email))
    throw new AuthFlowError("invalid_request");
  return input;
}

export async function listUsers(
  db: Db,
  roles: readonly UserRole[],
): Promise<AuthUser[]> {
  const rows = await db
    .select(userColumns)
    .from(users)
    .where(inArray(users.role, [...roles]))
    .orderBy(asc(users.name), asc(users.id));
  return rows.map(toAuthUser);
}

/** By user id, phone number or email. */
export async function getUser(db: Db, reference: string): Promise<AuthUser> {
  const id = userIdSchema.safeParse(reference);
  let where;
  if (id.success) where = eq(users.id, id.data);
  else {
    const identifier = detectIdentifier(reference);
    if (!identifier) throw new AuthFlowError("invalid_identifier");
    where =
      identifier.type === "email"
        ? eq(users.email, identifier.value)
        : eq(users.phone, identifier.value);
  }
  const row = (
    await db.select(userColumns).from(users).where(where).limit(1)
  )[0];
  if (!row) throw new AuthFlowError("not_found", 404);
  return toAuthUser(row);
}

/** When each person was last active on any device. */
export async function lastSeenByUser(
  db: Db,
  userIds?: readonly string[],
): Promise<Map<string, string>> {
  const rows = await db
    .select({ userId: devices.userId, lastSeenAt: max(devices.lastSeenAt) })
    .from(devices)
    .where(userIds ? inArray(devices.userId, [...userIds]) : undefined)
    .groupBy(devices.userId);
  return new Map(
    rows.flatMap((row) =>
      row.lastSeenAt ? [[row.userId, row.lastSeenAt] as const] : [],
    ),
  );
}

/** Signed-in devices, most recently used first. */
export async function listUserDevices(
  db: Db,
  userId: string,
): Promise<ManagedDevice[]> {
  return db
    .select({
      id: devices.id,
      label: devices.label,
      platform: devices.platform,
      lastSeenAt: devices.lastSeenAt,
    })
    .from(devices)
    .where(and(eq(devices.userId, userId), isNull(devices.revokedAt)))
    .orderBy(desc(devices.lastSeenAt))
    .limit(100);
}

type Snapshot = {
  name: string;
  phone: string | null;
  email: string | null;
  role: UserRole;
  access: StaffAccess;
};

const identityFields = (user: Snapshot): HistoryFields => ({
  Name: user.name,
  Phone: user.phone ? formatPhone(user.phone) : null,
  Email: user.email,
  Role: USER_ROLE_LABELS[user.role],
});

const accessFields = (access: StaffAccess): HistoryFields => ({
  ...Object.fromEntries(
    ACCESS_AREAS.map((area) => [
      ACCESS_AREA_LABELS[area],
      ACCESS_LEVEL_LABELS[access[area]],
    ]),
  ),
  Delete: access.delete ? "On" : "Off",
});

/** Access is listed only for staff: an admin's access has no meaning to show. */
function userChanges(
  before: Snapshot | null,
  after: Snapshot,
): HistoryChange[] {
  const changes = historyChanges(
    before ? identityFields(before) : {},
    identityFields(after),
  );
  if (after.role === "staff")
    changes.push(
      ...historyChanges(
        accessFields(before?.role === "staff" ? before.access : NO_ACCESS),
        accessFields(after.access),
      ),
    );
  return changes;
}

function nextVersion(current: number) {
  if (!Number.isInteger(current) || current < 1 || current >= 2_147_483_647)
    throw new AuthFlowError("auth_not_ready", 503);
  return current + 1;
}

/** Signs the person out everywhere and voids every code still waiting for them. */
async function revokeAccess(tx: Transaction, userId: string, at: string) {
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
  await voidCodes(tx, userId, at);
}

async function voidCodes(tx: Transaction, userId: string, at: string) {
  await tx
    .update(loginCodes)
    .set({ consumedAt: at })
    .where(and(eq(loginCodes.userId, userId), isNull(loginCodes.consumedAt)));
}

function lockedTarget(
  locked: ReadonlyMap<string, LockedUser>,
  userId: string,
): LockedUser {
  const target = locked.get(userId);
  if (!target) throw new AuthFlowError("not_found", 404);
  return target;
}

/** Call only with every active admin locked, so two changes cannot both pass. */
function assertAnotherAdmin(
  locked: ReadonlyMap<string, LockedUser>,
  targetId: string,
) {
  for (const user of locked.values())
    if (
      user.id !== targetId &&
      user.role === "admin" &&
      user.status === "active"
    )
      return;
  throw new AuthFlowError("last_admin", 409);
}

const storedAccess = (role: UserRole, access: StaffAccess): StaffAccess =>
  (role === "staff" ? parseStaffAccess(access) : null) ?? NO_ACCESS;

async function identifierConflict<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (isDuplicateKey(error))
      throw new AuthFlowError("user_identifier_taken", 409);
    throw error;
  }
}

export async function createUser(
  db: Database,
  manager: Manager,
  value: UserInput,
): Promise<AuthUser> {
  const input = parseUserInput(value);
  return identifierConflict(
    managedTransaction(db, manager, null, async (tx, authority) => {
      authority.assert(input, "authority");
      // /setup runs only on an empty database, so nobody is added before it.
      if (manager.source === "telegram") {
        const developer = (
          await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.role, "developer"))
            .limit(1)
        )[0];
        if (!developer) throw new AuthFlowError("auth_not_ready", 503);
      }
      const at = new Date().toISOString();
      const row = {
        id: generateId(),
        name: input.name,
        phone: input.phone,
        email: input.email,
        role: input.role,
        access: JSON.stringify(storedAccess(input.role, input.access)),
        status: "active",
        authVersion: 1,
        createdAt: at,
      };
      await tx.insert(users).values({ ...row, updatedAt: at });
      const user = toAuthUser(row);
      await recordHistory(tx, authority.history, [
        {
          area: "users",
          action: "added",
          entityId: user.id,
          title: `User ${user.name}`,
          changes: userChanges(null, user),
        },
      ]);
      return user;
    }),
  );
}

export async function updateUser(
  db: Database,
  manager: Manager,
  userId: string,
  value: UserPatch,
): Promise<AuthUser> {
  const patch = normalizeUserPatch(value);
  return identifierConflict(
    managedTransaction(db, manager, userId, async (tx, authority) => {
      const target = lockedTarget(authority.users, userId);
      const before = toAuthUser(target);
      authority.assert(before, "profile");
      const role = patch.role ?? before.role;
      const access = storedAccess(role, {
        ...before.access,
        ...patch.access,
      });
      const next = {
        name: patch.name ?? before.name,
        phone: patch.phone === undefined ? before.phone : patch.phone,
        email: patch.email === undefined ? before.email : patch.email,
        role,
        access,
      };
      if (!next.phone && !next.email)
        throw new AuthFlowError("invalid_request");
      const signsOut =
        !samePhone(next.phone, before.phone) || next.email !== before.email;
      const authorityChanged =
        role !== before.role ||
        JSON.stringify(access) !== JSON.stringify(before.access);
      if (authorityChanged) {
        authority.assert(before, "authority");
        authority.assert(next, "authority");
      }
      if (
        role !== "admin" &&
        before.role === "admin" &&
        target.status === "active"
      )
        assertAnotherAdmin(authority.users, userId);
      const changes = userChanges(before, next);
      if (!changes.length) return before;
      const at = new Date().toISOString();
      // A new version applies role and access at once; only a changed sign-in
      // identifier also signs the person out.
      const authVersion =
        signsOut || authorityChanged
          ? nextVersion(before.authVersion)
          : before.authVersion;
      await tx
        .update(users)
        .set({
          name: next.name,
          phone: next.phone,
          email: next.email,
          role,
          access: JSON.stringify(access),
          authVersion,
          updatedAt: at,
        })
        .where(eq(users.id, userId));
      if (signsOut) await revokeAccess(tx, userId, at);
      await recordHistory(tx, authority.history, [
        {
          area: "users",
          action: "edited",
          entityId: userId,
          title: `User ${next.name}`,
          changes,
        },
      ]);
      return { ...before, ...next, authVersion };
    }),
  );
}

export async function setUserBlocked(
  db: Database,
  manager: Manager,
  userId: string,
  blocked: boolean,
): Promise<AuthUser> {
  return managedTransaction(db, manager, userId, async (tx, authority) => {
    const target = lockedTarget(authority.users, userId);
    const before = toAuthUser(target);
    authority.assert(before, "authority");
    if ((before.status === "disabled") === blocked) return before;
    if (blocked && before.role === "admin" && before.status === "active")
      assertAnotherAdmin(authority.users, userId);
    const at = new Date().toISOString();
    const status = blocked ? "disabled" : "active";
    const authVersion = blocked
      ? nextVersion(before.authVersion)
      : before.authVersion;
    await tx
      .update(users)
      .set({ status, authVersion, updatedAt: at })
      .where(eq(users.id, userId));
    if (blocked) await revokeAccess(tx, userId, at);
    await recordHistory(tx, authority.history, [
      {
        area: "users",
        action: "edited",
        entityId: userId,
        title: `User ${before.name}`,
        changes: [
          {
            field: "Status",
            before: blocked ? "Active" : "Blocked",
            after: blocked ? "Blocked" : "Active",
          },
        ],
      },
    ]);
    return { ...before, status, authVersion };
  });
}

export async function resetUser(
  db: Database,
  manager: Manager,
  userId: string,
): Promise<AuthUser> {
  return managedTransaction(db, manager, userId, async (tx, authority) => {
    const before = toAuthUser(lockedTarget(authority.users, userId));
    authority.assert(before, "details");
    const at = new Date().toISOString();
    const authVersion = nextVersion(before.authVersion);
    await tx
      .update(users)
      .set({ authVersion, updatedAt: at })
      .where(eq(users.id, userId));
    await revokeAccess(tx, userId, at);
    await recordHistory(tx, authority.history, [
      {
        area: "users",
        action: "edited",
        entityId: userId,
        title: `User ${before.name}`,
        changes: [
          { field: "Sign-in", before: null, after: "Signed out everywhere" },
        ],
      },
    ]);
    return { ...before, authVersion };
  });
}

/** A code for someone who cannot request one. The caller delivers it. */
export async function createUserCode(
  db: Database,
  manager: Manager,
  userId: string,
  secret: string | undefined,
): Promise<{ user: AuthUser; issued: IssuedCode }> {
  return managedTransaction(db, manager, userId, async (tx, authority) => {
    const user = toAuthUser(lockedTarget(authority.users, userId));
    authority.assert(user, "details");
    if (user.status === "disabled")
      throw new AuthFlowError("user_blocked", 409);
    // A developer still waiting for setup gets a new code from /setup.
    if (user.status !== "active") throw new AuthFlowError("invalid_request");
    const issued = await issueCodeInTx(tx, user, secret, CREATED_CODE_TTL_MS);
    await recordHistory(tx, authority.history, [
      {
        area: "users",
        action: "added",
        entityId: userId,
        title: `Sign-in code for ${user.name}`,
      },
    ]);
    return { user, issued };
  });
}

/** A manager removes someone's device. */
export async function revokeUserDevice(
  db: Database,
  manager: Manager,
  userId: string,
  deviceId: string,
): Promise<void> {
  await managedTransaction(db, manager, userId, async (tx, authority) => {
    const user = toAuthUser(lockedTarget(authority.users, userId));
    authority.assert(user, "details");
    const device = (await lockDevices(tx, [{ userId, deviceId }])).get(
      deviceId,
    );
    if (!device) throw new AuthFlowError("not_found", 404);
    if (device.revokedAt) return;
    const at = new Date().toISOString();
    await tx
      .update(devices)
      .set({ revokedAt: at })
      .where(and(eq(devices.id, deviceId), eq(devices.userId, userId)));
    await tx
      .update(sessions)
      .set({ revokedAt: at })
      .where(eq(sessions.deviceId, deviceId));
    await voidCodes(tx, userId, at);
    await recordHistory(tx, authority.history, [
      {
        area: "users",
        action: "deleted",
        entityId: deviceId,
        title: `Device ${device.label} of ${user.name}`,
      },
    ]);
  });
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
