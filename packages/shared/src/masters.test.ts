import { describe, expect, test } from "bun:test";
import {
  companySchema,
  masterInputSchema,
  masterSearchText,
  newMaster,
  quickAddPartyInput,
  quickAddPartySchema,
} from "./masters";
import { firmFromMaster } from "./challan-view";

describe("company master details", () => {
  test("normalizes multiple phones and syncs mobile to the first number", () => {
    const company = companySchema.parse({
      kind: "company",
      name: "Kataria Syntex",
      phones: [
        " +91 98765 43210 ",
        "",
        "   ",
        "+91 98765 43210",
        "+91 90000 00000",
      ],
      mobile: "+91 11111 11111",
      email: " info@katariastex.example ",
      website: " https://katariastex.example ",
    });
    expect(company.phones).toEqual(["+91 98765 43210", "+91 90000 00000"]);
    expect(company.mobile).toBe("+91 98765 43210");
    expect(company.email).toBe("info@katariastex.example");
    expect(company.website).toBe("https://katariastex.example");
  });

  test("keeps legacy mobile data as the first phone", () => {
    const legacy = companySchema.parse({
      kind: "company",
      name: "Legacy firm",
      mobile: "9876543210",
    });
    expect(legacy.phones).toEqual(["9876543210"]);
    expect(legacy.mobile).toBe("9876543210");
    expect(legacy.email).toBe("");
    expect(legacy.website).toBe("");

    const empty = companySchema.parse({
      kind: "company",
      name: "Blank firm",
      phones: ["", "  "],
    });
    expect(empty.phones).toEqual([]);
    expect(empty.mobile).toBe("");
  });

  test("validates optional email and caps phone count", () => {
    const invalid = masterInputSchema.safeParse({
      kind: "company",
      name: "Bad email",
      email: "not-an-email",
    });
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      expect(invalid.error.issues[0]?.message).toBe(
        "Enter a valid email address",
      );
    }
    expect(
      masterInputSchema.safeParse({
        kind: "company",
        name: "Blank email",
        email: "   ",
      }).success,
    ).toBe(true);
    expect(
      masterInputSchema.safeParse({
        kind: "company",
        name: "Too many phones",
        phones: Array.from(
          { length: 11 },
          (_, index) => `90000000${String(index).padStart(2, "0")}`,
        ),
      }).success,
    ).toBe(false);
  });

  test("rejects an invalid phone entry in the phone list", () => {
    const invalid = companySchema.safeParse({
      kind: "company",
      name: "Bad phone",
      phones: ["+91 98765 43210", "call-me"],
    });
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      expect(invalid.error.issues[0]?.message).toBe(
        "Enter a valid phone number.",
      );
    }
    expect(
      companySchema.safeParse({
        kind: "company",
        name: "Blank phone rows",
        phones: ["", "   "],
      }).success,
    ).toBe(true);
  });

  test("newMaster and search text include the company detail fields", () => {
    const fresh = newMaster("company");
    expect(fresh).toMatchObject({
      kind: "company",
      name: "Untitled",
      phones: [],
      mobile: "",
      email: "",
      website: "",
    });

    const company = masterInputSchema.parse({
      kind: "company",
      name: "Kataria Syntex",
      address: "Ring road",
      phones: ["+91 98765 43210", "+91 90000 00000"],
      email: "office@katariastex.example",
      website: "katariastex.example",
    });
    if (company.kind !== "company") throw new Error("Expected company");
    const text = masterSearchText({ ...company, id: "company-1" }).join(" ");
    expect(text).toContain("+91 90000 00000");
    expect(text).toContain("office@katariastex.example");
    expect(text).toContain("katariastex.example");
  });

  test("firmFromMaster prints every company phone on challans", () => {
    const company = masterInputSchema.parse({
      kind: "company",
      name: "Kataria Syntex",
      phones: ["+91 98765 43210", "+91 90000 00000"],
    });
    if (company.kind !== "company") throw new Error("Expected company");
    expect(
      firmFromMaster({ ...company, id: "company-1" }, "Fallback").mobile,
    ).toBe("+91 98765 43210, +91 90000 00000");
    expect(
      firmFromMaster(
        {
          ...company,
          id: "company-1",
          phones: [],
          mobile: "+91 90000 00000",
        },
        "Fallback",
      ).mobile,
    ).toBe("+91 90000 00000");
  });
});

describe("quick-add party shortcut", () => {
  test("an omitted or blank delivery address keeps a zero-location party", () => {
    const omitted = quickAddPartySchema.parse({ name: "Supplier Co" });
    expect(omitted.deliveryAddress).toBe("");
    const blank = quickAddPartySchema.parse({
      name: "Supplier Co",
      deliveryAddress: "   ",
    });
    expect(blank.deliveryAddress).toBe("");

    for (const body of [omitted, blank]) {
      const input = quickAddPartyInput(body, () => "loc-1");
      expect(input.kind).toBe("party");
      expect(input.name).toBe("Supplier Co");
      expect(input.locations).toEqual([]);
      // The general address is never touched by the shortcut.
      expect(input.address).toBe("");
    }
  });

  test("a delivery address becomes the first location with a fresh id", () => {
    const body = quickAddPartySchema.parse({
      name: "Supplier Co",
      deliveryAddress: "  Warehouse 5, Ring Road  ",
    });
    expect(body.deliveryAddress).toBe("Warehouse 5, Ring Road");
    const input = quickAddPartyInput(body, () => "loc-1");
    expect(input.locations).toEqual([
      { id: "loc-1", address: "Warehouse 5, Ring Road" },
    ]);
    expect(input.address).toBe("");
    // The result parses as a full party master input.
    expect(masterInputSchema.safeParse(input).success).toBe(true);
  });

  test("rejects a missing name and a delivery address over 1000 chars", () => {
    expect(quickAddPartySchema.safeParse({}).success).toBe(false);
    expect(
      quickAddPartySchema.safeParse({
        name: "Supplier Co",
        deliveryAddress: "x".repeat(1001),
      }).success,
    ).toBe(false);
    expect(
      quickAddPartySchema.safeParse({
        name: "Supplier Co",
        deliveryAddress: "x".repeat(1000),
      }).success,
    ).toBe(true);
  });
});
