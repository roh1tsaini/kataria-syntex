import { describe, expect, test } from "bun:test";
import { parseAuthUser, parseUserRole, type AuthUser } from "./auth";
import type { WorkRoleAccess } from "./work-role";

const ownerId = "00000000-0000-4000-8000-000000000001";
const workRoleId = "00000000-0000-4000-8000-000000000010";

const workRole: WorkRoleAccess = {
  id: workRoleId,
  name: "Operator",
  permissions: ["stock.view"],
  allWorkPermissions: false,
  version: 1,
};

const owner: AuthUser = {
  id: ownerId,
  phone: null,
  email: null,
  username: null,
  name: "Owner",
  role: "super_admin",
  workRole: null,
  permissionVersion: 1,
};

describe("auth profile contract", () => {
  test("accepts the owner with an explicit null work role", () => {
    expect(parseAuthUser(owner)).toEqual(owner);
  });

  test("accepts staff with a validated work role", () => {
    const staff: AuthUser = {
      ...owner,
      id: "00000000-0000-4000-8000-000000000002",
      phone: "+919876543210",
      username: "staff.name",
      name: "Staff",
      role: "staff",
      workRole,
    };
    expect(parseAuthUser(staff)).toEqual(staff);
  });

  test("rejects a profile that omits the work-role field", () => {
    const stale: Record<string, unknown> = { ...owner };
    delete stale.workRole;
    expect(parseAuthUser(stale)).toBeNull();
  });

  test("rejects a profile with an invalid work role", () => {
    expect(
      parseAuthUser({
        ...owner,
        role: "staff",
        workRole: { ...workRole, permissions: ["accounts.manage"] },
      }),
    ).toBeNull();
  });

  test("only recognizes the owner and staff roles", () => {
    expect(parseUserRole("super_admin")).toBe("super_admin");
    expect(parseUserRole("staff")).toBe("staff");
    expect(parseUserRole("admin")).toBeNull();
    expect(parseUserRole("packer")).toBeNull();
    expect(parseUserRole("owner")).toBeNull();
  });
});
