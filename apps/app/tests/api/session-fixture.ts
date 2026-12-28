import {
  NO_ACCESS,
  type StaffAccess,
  type UserRole,
} from "@kataria-syntex/shared/access";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";

const token = "A".repeat(43);
export const headers = {
  Authorization: `Bearer ${token}`,
  "X-App-Version": APP_VERSION,
};
export const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;

type SessionOverrides = {
  userId?: string;
  name?: string;
  phone?: string | null;
  email?: string | null;
  role?: UserRole;
  access?: StaffAccess;
  status?: string;
  authVersion?: number;
  createdAt?: string;
  sessionId?: string;
  deviceId?: string;
  deviceLabel?: string;
  devicePlatform?: string;
  sessionRevokedAt?: string | null;
  deviceRevokedAt?: string | null;
  expiresAt?: string | null;
  lastSeenAt?: string;
};

/**
 * Session read reply matching the column order of requireAuth's select. The
 * default person is an admin, so a route test reaches its own subject; access
 * tests pass staff with exactly the rights they mean.
 */
export function sessionReply(overrides: SessionOverrides = {}) {
  const now = new Date();
  const userId = overrides.userId ?? "staff";
  const columns: [string, string | number | null][] = [
    ["id", userId],
    ["name", overrides.name ?? "Staff member"],
    [
      "phone",
      overrides.phone === undefined ? "+919987654321" : overrides.phone,
    ],
    ["email", overrides.email === undefined ? null : overrides.email],
    ["role", overrides.role ?? "admin"],
    ["access", JSON.stringify(overrides.access ?? NO_ACCESS)],
    ["status", overrides.status ?? "active"],
    ["auth_version", overrides.authVersion ?? 1],
    ["created_at", overrides.createdAt ?? "2026-01-01T00:00:00.000Z"],
    ["id", overrides.sessionId ?? "session"],
    ["id", overrides.deviceId ?? "device"],
    ["label", overrides.deviceLabel ?? "Browser"],
    ["platform", overrides.devicePlatform ?? "web"],
    ["revoked_at", overrides.sessionRevokedAt ?? null],
    ["revoked_at", overrides.deviceRevokedAt ?? null],
    [
      "expires_at",
      overrides.expiresAt === undefined
        ? new Date(now.getTime() + 30 * 86_400_000).toISOString()
        : overrides.expiresAt,
    ],
    ["last_seen_at", overrides.lastSeenAt ?? now.toISOString()],
  ];
  return Response.json(
    {
      rows: [
        columns.map(([, value]) => (value === null ? null : String(value))),
      ],
      types: columns.map(([name]) => ({
        name,
        type: name === "auth_version" ? "INT" : "VARCHAR",
      })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}
