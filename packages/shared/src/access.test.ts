import { describe, expect, test } from "bun:test";
import {
  ACCESS_AREAS,
  NO_ACCESS,
  canDelete,
  canEdit,
  canManageUser,
  canView,
  parseStaffAccess,
  type AccessHolder,
  type StaffAccess,
} from "./access";

const staff = (access: Partial<StaffAccess>): AccessHolder => ({
  role: "staff",
  access: { ...NO_ACCESS, ...access },
});

describe("staff access", () => {
  test("new staff see nothing", () => {
    for (const area of ACCESS_AREAS)
      expect(canView(staff({}), area)).toBe(false);
  });
  test("view never allows editing or deleting", () => {
    const user = staff({ orders: "view", delete: true });
    expect(canView(user, "orders")).toBe(true);
    expect(canEdit(user, "orders")).toBe(false);
    expect(canDelete(user, "orders")).toBe(false);
  });
  test("delete needs edit in that area and the switch", () => {
    expect(canDelete(staff({ orders: "edit" }), "orders")).toBe(false);
    const user = staff({ orders: "edit", delete: true });
    expect(canDelete(user, "orders")).toBe(true);
    expect(canDelete(user, "masters")).toBe(false);
  });
  test("admins ignore stored access", () => {
    const admin: AccessHolder = { role: "admin", access: NO_ACCESS };
    for (const area of ACCESS_AREAS) expect(canDelete(admin, area)).toBe(true);
  });
});

describe("managing people", () => {
  const who = (role: AccessHolder["role"]): AccessHolder => ({
    role,
    access: NO_ACCESS,
  });
  test("each role manages only the roles below it", () => {
    expect(canManageUser(who("developer"), who("admin"))).toBe(true);
    expect(canManageUser(who("developer"), who("developer"))).toBe(false);
    expect(canManageUser(who("admin"), who("staff"))).toBe(true);
    expect(canManageUser(who("admin"), who("admin"))).toBe(false);
    expect(canManageUser(who("admin"), who("developer"))).toBe(false);
    expect(canManageUser(who("staff"), who("staff"))).toBe(false);
  });
});

describe("stored access", () => {
  test("rejects missing, extra and unknown values", () => {
    expect(parseStaffAccess(NO_ACCESS)).toEqual(NO_ACCESS);
    const { orders: _orders, ...missing } = NO_ACCESS;
    expect(parseStaffAccess(missing)).toBeNull();
    expect(parseStaffAccess({ ...NO_ACCESS, extra: true })).toBeNull();
    expect(parseStaffAccess({ ...NO_ACCESS, orders: "admin" })).toBeNull();
    expect(parseStaffAccess({ ...NO_ACCESS, tracker: "edit" })).toBeNull();
    expect(parseStaffAccess(null)).toBeNull();
  });
});
