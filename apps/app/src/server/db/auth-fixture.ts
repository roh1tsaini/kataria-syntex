import { NO_ACCESS } from "@kataria-syntex/shared/access";
import type { Actor } from "../auth/session";

export function fixtureAuth(userId: string): Actor {
  return {
    userId,
    deviceId: "test-device",
    sessionId: "test-session",
    authVersion: 1,
    name: "Test user",
    role: "admin",
    access: NO_ACCESS,
  };
}

export function writeAuthority(userId: string): {
  query: RegExp;
  row: Record<string, string | number | null>;
}[] {
  return [
    {
      query: /^select .* from `users`.*for update$/,
      row: {
        id: userId,
        name: "Test user",
        phone: "+910000000001",
        email: "test@example.com",
        status: "active",
        auth_version: 1,
      },
    },
    {
      query: /^select .* from `devices`.*for update$/,
      row: {
        id: "test-device",
        revoked_at: null,
        last_seen_at: "2026-01-01T00:00:00.000Z",
      },
    },
    {
      query: /^select .* from `sessions`.*for update$/,
      row: {
        id: "test-session",
        revoked_at: null,
        expires_at: "2099-01-01T00:00:00.000Z",
      },
    },
  ];
}
