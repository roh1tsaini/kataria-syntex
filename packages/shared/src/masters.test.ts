import { describe, expect, test } from "bun:test";
import {
  companySchema,
  masterInputSchema,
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

  test("newMaster includes the company detail fields", () => {
    const fresh = newMaster("company");
    expect(fresh).toMatchObject({
      kind: "company",
      name: "Untitled",
      phones: [],
      email: "",
      website: "",
    });
    expect("mobile" in fresh).toBe(false);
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

describe("party job worker settings", () => {
  test("drops the removed jobWorker field", () => {
    const party = masterInputSchema.parse({
      kind: "party",
      name: "Shree Dyers",
      jobWorker: { alertDays: 5 },
    });
    if (party.kind !== "party") throw new Error("Expected party");
    expect("jobWorker" in party).toBe(false);
  });
});

describe("tare item weights", () => {
  test("accepts a blank or zero weight and keeps a valid kg weight", () => {
    const omitted = masterInputSchema.parse({
      kind: "tare_item",
      name: "Paper tube",
    });
    if (omitted.kind !== "tare_item") throw new Error("Expected tare item");
    expect(omitted.weightKg).toBeNull();
    expect(omitted.appliesTo).toBe("cone");

    const blank = masterInputSchema.parse({
      kind: "tare_item",
      name: "Blank tube",
      weightKg: null,
    });
    if (blank.kind !== "tare_item") throw new Error("Expected tare item");
    expect(blank.weightKg).toBeNull();

    const zero = masterInputSchema.parse({
      kind: "tare_item",
      name: "Zero tube",
      weightKg: 0,
    });
    if (zero.kind !== "tare_item") throw new Error("Expected tare item");
    expect(zero.weightKg).toBe(0);

    const weighted = masterInputSchema.parse({
      kind: "tare_item",
      name: "Weighted tube",
      weightKg: 0.042,
      appliesTo: "row",
    });
    if (weighted.kind !== "tare_item") throw new Error("Expected tare item");
    expect(weighted.weightKg).toBe(0.042);
    expect(weighted.appliesTo).toBe("row");

    expect(
      masterInputSchema.safeParse({
        kind: "tare_item",
        name: "Negative tube",
        weightKg: -1,
      }).success,
    ).toBe(false);
    expect(
      masterInputSchema.safeParse({
        kind: "tare_item",
        name: "Too heavy tube",
        weightKg: 100_000.001,
      }).success,
    ).toBe(false);
    expect(
      masterInputSchema.safeParse({
        kind: "tare_item",
        name: "Too precise tube",
        weightKg: 0.0001,
      }).success,
    ).toBe(false);
    expect(
      masterInputSchema.safeParse({
        kind: "tare_item",
        name: "Bad applies",
        appliesTo: "bag",
      }).success,
    ).toBe(false);
  });
});

describe("party address validation", () => {
  test("requires title and address and enforces unique titles case-insensitively", () => {
    expect(
      masterInputSchema.safeParse({
        kind: "party",
        name: "Supplier Co",
        locations: [{ id: "loc-1", title: "  ", address: "Plot 1" }],
      }).success,
    ).toBe(false);
    expect(
      masterInputSchema.safeParse({
        kind: "party",
        name: "Supplier Co",
        locations: [{ id: "loc-1", title: "Office", address: "  " }],
      }).success,
    ).toBe(false);
    const dup = masterInputSchema.safeParse({
      kind: "party",
      name: "Supplier Co",
      locations: [
        { id: "loc-1", title: "Office", address: "Plot 1" },
        { id: "loc-2", title: "  office  ", address: "Plot 2" },
      ],
    });
    expect(dup.success).toBe(false);
    if (!dup.success) {
      expect(dup.error.issues[0]?.path).toEqual(["locations", 1, "title"]);
      expect(dup.error.issues[0]?.message).toBe(
        "Address titles must be unique.",
      );
    }
    const distinct = masterInputSchema.safeParse({
      kind: "party",
      name: "Supplier Co",
      locations: [
        { id: "loc-1", title: "Office", address: "Plot 1" },
        { id: "loc-2", title: "Factory", address: "Plot 2" },
      ],
    });
    expect(distinct.success).toBe(true);
    expect(
      masterInputSchema.safeParse({
        kind: "party",
        name: "Supplier Co",
        locations: [{ id: "loc-1", title: "x".repeat(121), address: "Plot 1" }],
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
      expect("address" in input).toBe(false);
      expect("city" in input).toBe(false);
      expect("state" in input).toBe(false);
    }
  });

  test("a delivery address defaults title to Main when blank and keeps a supplied title", () => {
    const untitled = quickAddPartySchema.parse({
      name: "Supplier Co",
      deliveryAddress: "  Warehouse 5, Ring Road  ",
    });
    expect(untitled.deliveryAddress).toBe("Warehouse 5, Ring Road");
    const defaultInput = quickAddPartyInput(untitled, () => "loc-1");
    expect(defaultInput.locations).toEqual([
      { id: "loc-1", title: "Main", address: "Warehouse 5, Ring Road" },
    ]);
    expect(masterInputSchema.safeParse(defaultInput).success).toBe(true);

    const titled = quickAddPartySchema.parse({
      name: "Supplier Co",
      deliveryAddressTitle: "  Factory  ",
      deliveryAddress: "Plot 12, GIDC",
    });
    const titledInput = quickAddPartyInput(titled, () => "loc-2");
    expect(titledInput.locations).toEqual([
      { id: "loc-2", title: "Factory", address: "Plot 12, GIDC" },
    ]);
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
