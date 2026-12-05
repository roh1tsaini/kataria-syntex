import { describe, expect, test } from "bun:test";
import {
  detectIdentifier,
  normalizeEmail,
  normalizeUsername,
} from "./identifier";
import { parseAuthUser } from "@kataria-syntex/shared/auth-core";

describe("staff identifier normalization", () => {
  test("autodetects and canonicalizes a mobile number", () => {
    expect(detectIdentifier(" 09876543210 ")).toEqual({
      type: "phone",
      value: "+919876543210",
    });
  });

  test("autodetects an email and lowercases it", () => {
    expect(detectIdentifier(" Staff.Name@Example.COM ")).toEqual({
      type: "email",
      value: "staff.name@example.com",
    });
    expect(normalizeEmail(" Staff.Name@Example.COM ")).toBe(
      "staff.name@example.com",
    );
  });

  test("autodetects usernames without confusing digit-bearing names for phones", () => {
    expect(detectIdentifier(" RoHiT.Team_1 ")).toEqual({
      type: "username",
      value: "rohit.team_1",
    });
    expect(detectIdentifier("a9876543210")).toEqual({
      type: "username",
      value: "a9876543210",
    });
    expect(normalizeUsername(" RoHiT.Team_1 ")).toBe("rohit.team_1");
  });

  test("rejects malformed identifiers and digit-leading usernames", () => {
    expect(detectIdentifier("invalid@email")).toBeNull();
    expect(detectIdentifier("9876543210x")).toBeNull();
    expect(detectIdentifier("ab")).toBeNull();
    expect(normalizeUsername("9staffname")).toBeNull();
  });
});

describe("auth identity profile parsing", () => {
  const profile = {
    id: "staff-id",
    name: "Staff Name",
    phone: "+919876543210",
    email: null,
    username: "staff.name",
    workRole: null,
    role: "staff" as const,
    permissionVersion: 1,
  };

  test("accepts contact identifiers in an auth profile", () => {
    expect(parseAuthUser(profile)).toEqual(profile);
  });

  test("allows the owner profile to omit a username", () => {
    expect(
      parseAuthUser({ ...profile, role: "super_admin", username: null }),
    ).toEqual({
      ...profile,
      role: "super_admin",
      username: null,
    });
  });

  test("rejects profiles missing the declared username field", () => {
    const oldProfile: Record<string, unknown> = { ...profile };
    delete oldProfile.username;
    expect(parseAuthUser(oldProfile)).toBeNull();
    expect(parseAuthUser({ ...profile, username: "Staff.Name" })).toBeNull();
  });
});
