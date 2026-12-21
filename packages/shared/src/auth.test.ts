import { describe, expect, test } from "bun:test";
import {
  parseAuthUser,
  parseUserStatus,
  type AuthUser,
  type UserStatus,
} from "./auth";

const user: AuthUser = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Owner",
  phone: "+919876543210",
  email: null,
  status: "active",
  authVersion: 1,
  createdAt: "2026-11-05T12:00:00.000Z",
};

describe("auth profile contract", () => {
  test("accepts a profile with the exact user fields", () => {
    expect(parseAuthUser(user)).toEqual(user);
  });

  test("accepts optional email and each user status", () => {
    for (const status of ["pending", "active", "disabled"] as const) {
      const profile: AuthUser = {
        ...user,
        email: "owner@example.com",
        status,
      };
      expect(parseAuthUser(profile)).toEqual(profile);
    }
  });

  test("rejects profiles missing a required field", () => {
    for (const key of [
      "id",
      "name",
      "phone",
      "email",
      "status",
      "authVersion",
      "createdAt",
    ] as const) {
      const stale: Record<string, unknown> = { ...user };
      delete stale[key];
      expect(parseAuthUser(stale)).toBeNull();
    }
  });

  test("rejects stale role, username, work-role or permission fields", () => {
    expect(parseAuthUser({ ...user, role: "super_admin" })).toBeNull();
    expect(parseAuthUser({ ...user, username: "owner" })).toBeNull();
    expect(parseAuthUser({ ...user, workRole: null })).toBeNull();
    expect(parseAuthUser({ ...user, permissionVersion: 1 })).toBeNull();
  });

  test("rejects invalid field values", () => {
    const invalid: Record<string, unknown>[] = [
      { ...user, id: "" },
      { ...user, id: "x".repeat(37) },
      { ...user, name: "" },
      { ...user, name: "x".repeat(101) },
      { ...user, phone: null },
      { ...user, phone: "" },
      { ...user, phone: "x".repeat(21) },
      { ...user, email: 7 },
      { ...user, email: "x".repeat(201) },
      { ...user, status: "owner" },
      { ...user, authVersion: 0 },
      { ...user, authVersion: 1.5 },
      { ...user, authVersion: 2_147_483_648 },
      { ...user, createdAt: "" },
      { ...user, createdAt: "x".repeat(25) },
    ];
    for (const profile of invalid) expect(parseAuthUser(profile)).toBeNull();
  });

  test("only recognizes pending, active and disabled statuses", () => {
    const valid: UserStatus[] = ["pending", "active", "disabled"];
    for (const status of valid) expect(parseUserStatus(status)).toBe(status);
    for (const status of ["super_admin", "staff", "owner", "", null, 1])
      expect(parseUserStatus(status)).toBeNull();
  });
});
