import { describe, expect, test } from "bun:test";
import {
  WORK_ROLE_PERMISSION_CATALOG,
  workRoleInputSchema,
  workRoleNameKey,
  workRoleAccessSchema,
  workRoleSchema,
} from "./work-role";

describe("work-role contract", () => {
  test("a role can grant masters alone without preceding catalog permissions", () => {
    const at = "2026-11-07T00:00:00.000Z";
    expect(
      workRoleSchema.safeParse({
        id: "00000000-0000-4000-8000-000000000001",
        name: "Masters only",
        permissions: ["masters.manage"],
        allWorkPermissions: false,
        version: 1,
        createdAt: at,
        updatedAt: at,
        createdBy: "00000000-0000-4000-8000-000000000002",
        updatedBy: "00000000-0000-4000-8000-000000000002",
      }).success,
    ).toBe(true);
  });
  test("accepts canonical Telegram actor references without widening work access", () => {
    const at = "2026-11-07T00:00:00.000Z";
    const role = {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Telegram managed",
      permissions: ["stock.view"],
      allWorkPermissions: false,
      version: 1,
      createdAt: at,
      updatedAt: at,
      createdBy: "telegram:9007199254740991",
      updatedBy: "telegram:1234567890123456",
    };
    expect(workRoleSchema.safeParse(role).success).toBe(true);
    for (const reference of [
      "telegram:0",
      "telegram:01",
      "telegram:9007199254740992",
      "telegram:12345678901234567",
      "telegram:+1",
    ]) {
      expect(
        workRoleSchema.safeParse({
          ...role,
          createdBy: reference,
        }).success,
      ).toBe(false);
    }

    const access = workRoleAccessSchema.parse({
      id: role.id,
      name: role.name,
      permissions: ["stock.view"],
      allWorkPermissions: false,
      version: 1,
    });
    expect(access).toEqual({
      id: role.id,
      name: role.name,
      permissions: ["stock.view"],
      allWorkPermissions: false,
      version: 1,
    });
    expect(
      workRoleAccessSchema.safeParse({ ...access, createdBy: role.createdBy })
        .success,
    ).toBe(false);
  });
  test("deduplicates selected permissions and stores all work permissions explicitly", () => {
    const selected = workRoleInputSchema.parse({
      name: " Stock ",
      permissions: [
        "masters.manage",
        "orders.manage",
        "orders.view",
        "masters.manage",
        "stock.view",
      ],
      allWorkPermissions: false,
    });
    expect(selected).toEqual({
      name: "Stock",
      permissions: [
        "stock.view",
        "orders.view",
        "orders.manage",
        "masters.manage",
      ],
      allWorkPermissions: false,
    });

    const all = workRoleInputSchema.parse({
      name: "All work",
      permissions: [],
      allWorkPermissions: true,
    });
    expect(WORK_ROLE_PERMISSION_CATALOG).toEqual([
      "stock.view",
      "orders.view",
      "orders.manage",
      "receipts.manage",
      "job_work.manage",
      "job_work.settle",
      "masters.manage",
      "packing.manage",
      "challans.manage",
      "history.restore",
      "pvc.manage",
    ]);
    expect(all.permissions).toEqual([...WORK_ROLE_PERMISSION_CATALOG]);
    expect(all.allWorkPermissions).toBe(true);
  });

  test("keeps empty permissions empty and rejects permissions outside the catalog", () => {
    expect(
      workRoleInputSchema.parse({
        name: "No access",
        permissions: [],
        allWorkPermissions: false,
      }).permissions,
    ).toEqual([]);
    expect(
      workRoleInputSchema.safeParse({
        name: "Unexpected",
        permissions: ["accounts.manage"],
        allWorkPermissions: false,
      }).success,
    ).toBe(false);
  });

  test("normalizes names for case-insensitive uniqueness", () => {
    expect(workRoleNameKey("  Ｏperator ")).toBe("operator");
    expect(workRoleNameKey("Stock Keeper")).toBe(
      workRoleNameKey("stock keeper"),
    );
  });

  test("does not accept an all-work role whose stored permission list is partial", () => {
    const at = "2026-11-07T00:00:00.000Z";
    expect(
      workRoleSchema.safeParse({
        id: "00000000-0000-4000-8000-000000000001",
        name: "All work",
        permissions: ["stock.view"],
        allWorkPermissions: true,
        version: 1,
        createdAt: at,
        updatedAt: at,
        createdBy: "00000000-0000-4000-8000-000000000002",
        updatedBy: "00000000-0000-4000-8000-000000000002",
      }).success,
    ).toBe(false);
  });
});
