import { describe, expect, test } from "bun:test";
import { parseUserRole } from "@kataria-syntex/shared/auth-core";
import { WORK_ROLE_PERMISSION_CATALOG } from "@kataria-syntex/shared/work-role-core";
import { getTableName } from "drizzle-orm";
import { devices, sessions, users } from "../db/schema";
import type { Db, Transaction } from "../lib/db";
import { lockSessionAuthority, type LockedUser } from "./authority";
import {
  authenticatedIdentity,
  createSessionForUser,
  sessionCookieMaxAgeSeconds,
  type SessionState,
} from "./session";
import { assertBusinessWriteAccess, AuthorizationError } from "./permissions";

const now = new Date("2026-01-01T00:00:00.000Z");
const state: SessionState = {
  userId: "u",
  deviceId: "d",
  sessionId: "s",
  role: "staff",
  status: "active",
  permissionVersion: 1,
  sessionRevokedAt: null,
  deviceRevokedAt: null,
  expiresAt: "2027-01-01T00:00:00.000Z",
  lastSeenAt: now.toISOString(),
};
const workRoleId = "00000000-0000-4000-8000-000000000010";
const workRole = {
  id: workRoleId,
  name: "Stock team",
  nameKey: "stock team",
  permissions: JSON.stringify(WORK_ROLE_PERMISSION_CATALOG),
  allWorkPermissions: 1,
  version: 1,
  createdAt: now.toISOString(),
  updatedAt: now.toISOString(),
  createdBy: "00000000-0000-4000-8000-000000000001",
  updatedBy: "00000000-0000-4000-8000-000000000001",
};
const auth = {
  workRoleId,
  workRoleVersion: 1,
  userId: "u",
  deviceId: "d",
  sessionId: "s",
  role: "staff" as const,
  permissionVersion: 1,
};
function transaction(
  user: object,
  device: object,
  session: object,
  role: object = workRole,
): Transaction {
  const rows = [user, device, session, role];
  return {
    select: () => ({
      from: () => ({
        where: () => ({ limit: () => ({ for: async () => [rows.shift()] }) }),
      }),
    }),
  } as unknown as Transaction;
}
function tx(
  overrides: {
    role?: string;
    status?: string;
    version?: number;
    deviceRevoked?: string | null;
    sessionRevoked?: string | null;
    expires?: string | null;
    roleVersion?: number;
    emptyRole?: boolean;
  } = {},
): Transaction {
  return transaction(
    {
      id: "u",
      workRoleId,
      role: overrides.role ?? "staff",
      status: overrides.status ?? "active",
      permissionVersion: overrides.version ?? 1,
    },
    {
      id: "d",
      revokedAt: overrides.deviceRevoked ?? null,
      lastSeenAt: now.toISOString(),
    },
    {
      id: "s",
      revokedAt: overrides.sessionRevoked ?? null,
      expiresAt:
        overrides.expires === undefined
          ? "2099-01-01T00:00:00.000Z"
          : overrides.expires,
    },
    {
      ...workRole,
      version: overrides.roleVersion ?? 1,
      ...(overrides.emptyRole
        ? { permissions: "[]", allWorkPermissions: 0 }
        : {}),
    },
  );
}
describe("session authorization", () => {
  test("roles are narrowed and invalid states are rejected", () => {
    expect(parseUserRole("owner")).toBeNull();
    expect(authenticatedIdentity(state, now)?.role).toBe("staff");
    for (const patch of [
      { role: "owner" },
      { status: "disabled" },
      { sessionRevokedAt: now.toISOString() },
      { deviceRevokedAt: now.toISOString() },
      { expiresAt: now.toISOString() },
      { expiresAt: "bad" },
    ])
      expect(authenticatedIdentity({ ...state, ...patch }, now)).toBeNull();
    expect(
      authenticatedIdentity({ ...state, expiresAt: null }, now),
    ).toMatchObject({ userId: state.userId, role: "staff" });
    for (const patch of [
      { role: "super_admin" },
      { status: "disabled" },
      { sessionRevokedAt: now.toISOString() },
      { deviceRevokedAt: now.toISOString() },
    ])
      expect(
        authenticatedIdentity({ ...state, expiresAt: null, ...patch }, now),
      ).toBeNull();
    expect(sessionCookieMaxAgeSeconds("staff")).toBe(2_147_483_647);
    expect(sessionCookieMaxAgeSeconds("super_admin")).toBe(30 * 24 * 60 * 60);
  });
  test("write authorization rechecks authoritative state", async () => {
    await expect(
      assertBusinessWriteAccess(tx(), auth, "receipts.manage"),
    ).resolves.toBeUndefined();
    await expect(
      assertBusinessWriteAccess(tx({ expires: null }), auth, "receipts.manage"),
    ).resolves.toBeUndefined();
    for (const patch of [
      { emptyRole: true },
      { roleVersion: 2 },
      { role: "unknown" },
      { status: "disabled" },
      { version: 2 },
      { deviceRevoked: now.toISOString() },
      { sessionRevoked: now.toISOString() },
      { expires: now.toISOString() },
      { status: "disabled", expires: null },
      { deviceRevoked: now.toISOString(), expires: null },
      { sessionRevoked: now.toISOString(), expires: null },
    ])
      await expect(
        assertBusinessWriteAccess(tx(patch), auth, "receipts.manage"),
      ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      assertBusinessWriteAccess(
        tx({ role: "super_admin", expires: null }),
        {
          ...auth,
          role: "super_admin",
        },
        "receipts.manage",
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      assertBusinessWriteAccess(
        tx(),
        { ...auth, workRoleVersion: 2 },
        "receipts.manage",
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  test("locked session authority accepts persistent staff and keeps revocation checks", async () => {
    const actor: LockedUser = {
      id: "u",
      name: "Staff",
      phone: null,
      email: null,
      role: "staff",
      status: "active",
      permissionVersion: 1,
      approvedBy: null,
      approvedAt: null,
    };
    const locked = new Map([[actor.id, actor]]);
    const device = {
      id: "d",
      userId: "u",
      revokedAt: null,
      lastSeenAt: now.toISOString(),
    };
    const persistentStaff = {
      id: "s",
      revokedAt: null,
      expiresAt: null,
      totpVerifiedAt: null,
    };

    await expect(
      lockSessionAuthority(
        transaction(device, persistentStaff, {}),
        auth,
        locked,
      ),
    ).resolves.toMatchObject({ actor, session: persistentStaff });
    await expect(
      lockSessionAuthority(
        transaction(
          device,
          {
            ...persistentStaff,
            revokedAt: now.toISOString(),
          },
          {},
        ),
        auth,
        locked,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      lockSessionAuthority(
        transaction(device, persistentStaff, {}),
        auth,
        new Map([[actor.id, { ...actor, status: "disabled" }]]),
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      lockSessionAuthority(
        transaction(device, persistentStaff, {}),
        auth,
        new Map([[actor.id, { ...actor, permissionVersion: 2 }]]),
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });
});

test("different installations and missing identities create independent devices", async () => {
  const inserted: Record<string, unknown>[] = [];
  const db = {
    select: () => ({
      from: (table: typeof users | typeof devices) => ({
        where: () => ({
          limit: async () =>
            getTableName(table) === "users"
              ? [{ role: "staff", status: "active" }]
              : [],
        }),
      }),
    }),
    insert: () => ({
      values: async (row: Record<string, unknown>) => {
        inserted.push(row);
      },
    }),
  } as unknown as Db;
  const meta = { label: "Phone", platform: "android" };
  await createSessionForUser(db, "u", { ...meta, installationId: "first" });
  await createSessionForUser(db, "u", { ...meta, installationId: "second" });
  await createSessionForUser(db, "u", meta);
  await createSessionForUser(db, "u", meta);
  const deviceRows = inserted.filter((row) => "installationId" in row);
  expect(deviceRows).toHaveLength(4);
  expect(new Set(deviceRows.map((row) => row.id)).size).toBe(4);
  expect(deviceRows.map((row) => row.installationId)).toEqual([
    "first",
    "second",
    null,
    null,
  ]);
});

test("staff sessions have no expiry while owner sessions keep their deadline", async () => {
  const inserted: { table: string; values: Record<string, unknown> }[] = [];
  const createDb = (role: string) =>
    ({
      select: () => ({
        from: (table: typeof users | typeof devices) => ({
          where: () => ({
            limit: async () =>
              getTableName(table) === "users"
                ? [{ role, status: "active" }]
                : [],
          }),
        }),
      }),
      insert: (table: typeof devices | typeof sessions) => ({
        values: async (values: Record<string, unknown>) => {
          inserted.push({ table: getTableName(table), values });
        },
      }),
    }) as unknown as Db;
  const meta = { label: "Browser", platform: "web" };

  await createSessionForUser(createDb("staff"), "staff", meta);
  await createSessionForUser(createDb("super_admin"), "owner", meta);

  const sessionRows = inserted.filter((row) => row.table === "sessions");
  expect(sessionRows[0]?.values.expiresAt).toBeNull();
  expect(sessionRows[1]?.values.expiresAt).toEqual(expect.any(String));
});

test("new explicit device approval revokes every old token before reusing the installation", async () => {
  const changes: { table: string; values: Record<string, unknown> }[] = [];
  const device = { id: "device", revokedAt: "2025-01-01T00:00:00.000Z" };
  const db = {
    select: () => ({
      from: (table: typeof users | typeof devices) => ({
        where: () => ({
          limit: async () =>
            getTableName(table) === "users"
              ? [{ role: "staff", status: "active" }]
              : [device],
        }),
      }),
    }),
    update: (table: typeof devices | typeof sessions) => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          changes.push({ table: getTableName(table), values });
          return { rowsAffected: 1 };
        },
      }),
    }),
    insert: (table: typeof sessions) => ({
      values: async (values: Record<string, unknown>) => {
        changes.push({ table: getTableName(table), values });
      },
    }),
  } as unknown as Db;
  const meta = {
    label: "Phone",
    platform: "android",
    installationId: "installation-id",
  };
  await expect(createSessionForUser(db, "u", meta)).rejects.toThrow(
    "device_revoked",
  );
  expect(changes).toHaveLength(0);
  await createSessionForUser(db, "u", meta, {
    approvedAt: new Date().toISOString(),
  });
  expect(changes.map((change) => change.table)).toEqual([
    "sessions",
    "devices",
    "sessions",
  ]);
  expect(changes[0]?.values.revokedAt).toEqual(expect.any(String));
  expect(changes[1]?.values.revokedAt).toBeNull();
  expect(changes[2]?.values.tokenHash).toEqual(expect.any(String));
  expect(changes[2]?.values).not.toHaveProperty("token");
});
