import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";

export const token = "A".repeat(43);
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
  phone?: string;
  email?: string | null;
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
  ownerSettingValue?: string | null;
};

/**
 * Session read reply matching the column order of requireAuth's select:
 * users (id, name, phone, email, status, auth_version, created_at), sessions
 * (id, revoked_at, expires_at), devices (id, label, platform, revoked_at,
 * last_seen_at), app_settings (value).
 */
export function sessionReply(overrides: SessionOverrides = {}) {
  const now = new Date();
  const userId = overrides.userId ?? "staff";
  const values: (string | number | null)[] = [
    userId,
    overrides.name ?? "Staff member",
    overrides.phone ?? "+919987654321",
    overrides.email === undefined ? null : overrides.email,
    overrides.status ?? "active",
    overrides.authVersion ?? 1,
    overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    overrides.sessionId ?? "session",
    overrides.deviceId ?? "device",
    overrides.deviceLabel ?? "Browser",
    overrides.devicePlatform ?? "web",
    overrides.sessionRevokedAt ?? null,
    overrides.deviceRevokedAt ?? null,
    overrides.expiresAt === undefined
      ? new Date(now.getTime() + 30 * 86_400_000).toISOString()
      : overrides.expiresAt,
    overrides.lastSeenAt ?? now.toISOString(),
    overrides.ownerSettingValue === undefined
      ? null
      : overrides.ownerSettingValue,
  ];
  const names = [
    "id",
    "name",
    "phone",
    "email",
    "status",
    "auth_version",
    "created_at",
    "id",
    "id",
    "label",
    "platform",
    "revoked_at",
    "revoked_at",
    "expires_at",
    "last_seen_at",
    "value",
  ];
  return Response.json(
    {
      rows: [values.map((value) => (value === null ? null : String(value)))],
      types: names.map((name, index) => ({
        name,
        type: index === 5 ? "INT" : "VARCHAR",
      })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}
