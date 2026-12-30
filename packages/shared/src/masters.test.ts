import { describe, expect, test } from "bun:test";
import {
  companySchema,
  masterInputSchema,
  newMaster,
  normalizeMasterNameKey,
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
    expect(company.phones).toEqual(["+919876543210", "+919000000000"]);
    expect("mobile" in company).toBe(false);
    expect(company.email).toBe("info@katariastex.example");
    expect(company.website).toBe("https://katariastex.example");
  });

  test("accepts Indian landlines and rejects foreign numbers", () => {
    const company = companySchema.parse({
      kind: "company",
      name: "Surat Mill",
      phones: ["0261-2345678"],
    });
    expect(company.phones).toEqual(["+912612345678"]);
    expect(
      companySchema.safeParse({
        kind: "company",
        name: "Foreign",
        phones: ["+1 555 123 4567"],
      }).success,
    ).toBe(false);
    const party = masterInputSchema.parse({
      kind: "party",
      name: "Surat Party",
      mobile: "02612345678",
    });
    expect(party.kind).toBe("party");
    if (party.kind === "party") expect(party.mobile).toBe("+912612345678");
  });

  test("keeps phones optional and drops blank entries", () => {
    const empty = companySchema.parse({
      kind: "company",
      name: "Blank firm",
      phones: ["", "  "],
    });
    expect(empty.phones).toEqual([]);
    expect(empty.email).toBe("");
    expect(empty.website).toBe("");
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
        "Enter all 10 digits of the phone number.",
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
  test("requires address text and enforces unique addresses case-insensitively", () => {
    expect(
      masterInputSchema.safeParse({
        kind: "party",
        name: "Supplier Co",
        locations: [{ id: "loc-1", address: "  " }],
      }).success,
    ).toBe(false);
    const dup = masterInputSchema.safeParse({
      kind: "party",
      name: "Supplier Co",
      locations: [
        { id: "loc-1", address: "Plot 1" },
        { id: "loc-2", address: "  plot 1  " },
      ],
    });
    expect(dup.success).toBe(false);
    if (!dup.success) {
      expect(dup.error.issues[0]?.path).toEqual(["locations", 1, "address"]);
      expect(dup.error.issues[0]?.message).toBe(
        "Each address must be different.",
      );
    }
    const distinct = masterInputSchema.safeParse({
      kind: "party",
      name: "Supplier Co",
      locations: [
        { id: "loc-1", address: "Plot 1" },
        { id: "loc-2", address: "Plot 2" },
      ],
    });
    expect(distinct.success).toBe(true);
    expect(
      masterInputSchema.safeParse({
        kind: "party",
        name: "Supplier Co",
        locations: [
          { id: "loc-1", address: "Plot 1, GIDC" },
          { id: "loc-2", address: "  plot 1, gidc  " },
        ],
      }).success,
    ).toBe(false);
  });
});
