import { describe, expect, test } from "bun:test";
import { parseUserRole } from "@kataria-syntex/shared";
import { getTableName } from "drizzle-orm";
import type {
  devices as deviceTable,
  sessions as sessionTable,
} from "../db/schema";
import type { Db, Transaction } from "../lib/db";
import {
  authenticatedIdentity,
  createSessionForUser,
  type SessionState,
} from "./session";
import { assertBusinessWriteAccess, AuthorizationError } from "./permissions";

const now = new Date("2026-01-01T00:00:00.000Z");
const state: SessionState = {
  userId: "u",
  deviceId: "d",
  sessionId: "s",
  role: "admin",
  status: "active",
  permissionVersion: 1,
  sessionRevokedAt: null,
  deviceRevokedAt: null,
  expiresAt: "2027-01-01T00:00:00.000Z",
  lastSeenAt: now.toISOString(),
};
const auth = {
  userId: "u",
  deviceId: "d",
  sessionId: "s",
  role: "admin" as const,
  permissionVersion: 1,
};
function transaction(
  user: object,
  device: object,
  session: object,
): Transaction {
  const rows = [user, device, session];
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
    expires?: string;
  } = {},
): Transaction {
  return transaction(
    {
      id: "u",
      role: overrides.role ?? "admin",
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
      expiresAt: overrides.expires ?? "2099-01-01T00:00:00.000Z",
    },
  );
}
describe("session authorization", () => {
  test("roles are narrowed and invalid states are rejected", () => {
    expect(parseUserRole("owner")).toBeNull();
    expect(authenticatedIdentity(state, now)?.role).toBe("admin");
    for (const patch of [
      { role: "owner" },
      { status: "disabled" },
      { sessionRevokedAt: now.toISOString() },
      { deviceRevokedAt: now.toISOString() },
      { expiresAt: now.toISOString() },
      { expiresAt: null },
      { expiresAt: "bad" },
    ])
      expect(authenticatedIdentity({ ...state, ...patch }, now)).toBeNull();
  });
  test("write authorization rechecks authoritative state", async () => {
    await expect(
      assertBusinessWriteAccess(tx(), auth),
    ).resolves.toBeUndefined();
    for (const patch of [
      { role: "packer" },
      { role: "unknown" },
      { status: "disabled" },
      { version: 2 },
      { deviceRevoked: now.toISOString() },
      { sessionRevoked: now.toISOString() },
      { expires: now.toISOString() },
    ])
      await expect(
        assertBusinessWriteAccess(tx(patch), auth),
      ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      assertBusinessWriteAccess(tx(), { ...auth, role: "packer" }),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });
});

test("different installations and missing identities create independent devices", async () => {
  const inserted: Record<string, unknown>[] = [];
  const db = {
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => [] }) }),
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
  const devices = inserted.filter((row) => "installationId" in row);
  expect(devices).toHaveLength(4);
  expect(new Set(devices.map((row) => row.id)).size).toBe(4);
  expect(devices.map((row) => row.installationId)).toEqual([
    "first",
    "second",
    null,
    null,
  ]);
});

test("new explicit device approval revokes every old token before reusing the installation", async () => {
  const changes: { table: string; values: Record<string, unknown> }[] = [];
  const device = { id: "device", revokedAt: "2025-01-01T00:00:00.000Z" };
  const db = {
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => [device] }) }),
    }),
    update: (table: typeof deviceTable | typeof sessionTable) => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          changes.push({ table: getTableName(table), values });
          return { rowsAffected: 1 };
        },
      }),
    }),
    insert: (table: typeof sessionTable) => ({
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
