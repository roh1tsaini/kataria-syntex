import type { AuthContext } from "../auth/session";
import { WORK_ROLE_PERMISSION_CATALOG } from "@kataria-syntex/shared/work-role-core";

export const fixtureWorkRoleId = "00000000-0000-4000-8000-000000000010";
export const fixtureWorkRoleRow = {
  id: fixtureWorkRoleId,
  name: "Stock team",
  name_key: "stock team",
  permissions: JSON.stringify(WORK_ROLE_PERMISSION_CATALOG),
  all_work_permissions: 1,
  version: 1,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  created_by: "00000000-0000-4000-8000-000000000001",
  updated_by: "00000000-0000-4000-8000-000000000001",
};

export function fixtureAuth(userId: string): AuthContext {
  return {
    userId,
    deviceId: "test-device",
    sessionId: "test-session",
    role: "staff",
    permissionVersion: 1,
    workRoleId: fixtureWorkRoleId,
    workRoleVersion: 1,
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
        role: "staff",
        status: "active",
        permission_version: 1,
        work_role_id: fixtureWorkRoleId,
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
    {
      query: /^select .* from `work_roles`.*for update$/,
      row: fixtureWorkRoleRow,
    },
  ];
}
