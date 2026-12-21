import { describe, expect, test } from "bun:test";
import {
  companySchema,
  masterInputSchema,
  masterSearchText,
  newMaster,
  normalizeMasterNameKey,
  quickAddPartyInput,
  quickAddPartySchema,
} from "./masters";
import { firmFromMaster } from "./challan-view";
import type { MasterRecord } from "./masters";

describe("company master details", () => {
  test("normalizes multiple phones and has no separate mobile field", () => {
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
    expect("mobile" in company).toBe(false);
    expect(company.email).toBe("info@katariastex.example");
    expect(company.website).toBe("https://katariastex.example");
  });

  test("keeps phones optional and ignores legacy mobile data", () => {
    const legacy = companySchema.parse({
      kind: "company",
      name: "Legacy firm",
      mobile: "9876543210",
    });
    expect(legacy.phones).toEqual([]);
    expect("mobile" in legacy).toBe(false);
    expect(legacy.email).toBe("");
    expect(legacy.website).toBe("");

    const empty = companySchema.parse({
      kind: "company",
      name: "Blank firm",
      phones: ["", "  "],
    });
    expect(empty.phones).toEqual([]);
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
      email: "",
      website: "",
    });
    expect("mobile" in fresh).toBe(false);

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

  test("firmFromMaster prints every company phone and has no mobile fallback", () => {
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
      firmFromMaster({ ...company, id: "company-1", phones: [] }, "Fallback")
        .mobile,
    ).toBe("");
    const legacy = {
      ...company,
      id: "company-1",
      phones: [],
      mobile: "+91 90000 00000",
    } as unknown as MasterRecord;
    expect(firmFromMaster(legacy, "Fallback").mobile).toBe("");
  });
});

describe("master name duplicate key", () => {
  test("trims, lowercases and collapses internal whitespace", () => {
    expect(normalizeMasterNameKey("  2/40   SPUN ")).toBe("2/40 spun");
    expect(normalizeMasterNameKey("2/40 SPUN")).toBe("2/40 spun");
    expect(normalizeMasterNameKey("300D\tLichi\n")).toBe("300d lichi");
  });
});

describe("job worker details", () => {
  test("keeps alertDays and drops the removed capacityCones field", () => {
    const party = masterInputSchema.parse({
      kind: "party",
      name: "Shree Dyers",
      jobWorker: { alertDays: 5, capacityCones: 80 },
    });
    if (party.kind !== "party") throw new Error("Expected party");
    expect(party.jobWorker).toEqual({ alertDays: 5 });
    expect(party.jobWorker && "capacityCones" in party.jobWorker).toBe(false);

    const blank = masterInputSchema.parse({
      kind: "party",
      name: "Plain party",
    });
    if (blank.kind !== "party") throw new Error("Expected party");
    expect(blank.jobWorker).toBeNull();
  });
});

describe("tare item weights", () => {
  test("accepts a blank or zero weight and keeps a valid weight", () => {
    const omitted = masterInputSchema.parse({
      kind: "tare_item",
      name: "Paper tube",
    });
    if (omitted.kind !== "tare_item") throw new Error("Expected tare item");
    expect(omitted.grams).toBeNull();
    expect(masterSearchText({ ...omitted, id: "tare-1" })).toEqual([
      "Paper tube",
      "0 g",
    ]);

    const blank = masterInputSchema.parse({
      kind: "tare_item",
      name: "Blank tube",
      grams: null,
    });
    if (blank.kind !== "tare_item") throw new Error("Expected tare item");
    expect(blank.grams).toBeNull();

    const zero = masterInputSchema.parse({
      kind: "tare_item",
      name: "Zero tube",
      grams: 0,
    });
    if (zero.kind !== "tare_item") throw new Error("Expected tare item");
    expect(zero.grams).toBe(0);

    const weighted = masterInputSchema.parse({
      kind: "tare_item",
      name: "Weighted tube",
      grams: 42,
    });
    if (weighted.kind !== "tare_item") throw new Error("Expected tare item");
    expect(weighted.grams).toBe(42);

    expect(
      masterInputSchema.safeParse({
        kind: "tare_item",
        name: "Negative tube",
        grams: -1,
      }).success,
    ).toBe(false);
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
