import { describe, expect, test } from "bun:test";
import {
  rawEntryCreateSchema,
  rawEntryInputSchema,
  rawEntrySchema,
} from "@kataria-syntex/shared";
import { readJson } from "../../src/server/lib/validate";

const receipt = {
  date: "2026-10-28",
  supplierId: "supplier",
  ownerId: "owner",
  netKg: 12.345,
};

describe("receipt input contract", () => {
  test.each([
    0,
    -1,
    0.0001,
    0.0009,
    1.0001,
    12.3456,
    100_000_001,
    Infinity,
    NaN,
    "12.345",
  ])("rejects invalid stock weight %j", (netKg) => {
    expect(rawEntryInputSchema.safeParse({ ...receipt, netKg }).success).toBe(
      false,
    );
  });
  test.each([
    "2026-02-29",
    "2026-02-30",
    "2026-04-31",
    "2026-13-01",
    "2026-00-01",
    "2026-10-00",
    "28/10/2026",
    "2026-10-28T12:00:00Z",
  ])("rejects impossible or non-calendar date %s", (date) => {
    expect(rawEntryInputSchema.safeParse({ ...receipt, date }).success).toBe(
      false,
    );
  });
  test("normalizes identifiers and optional blanks and preserves gram precision", () => {
    expect(
      rawEntryCreateSchema.parse({
        ...receipt,
        companyId: " company ",
        supplierId: " supplier ",
        netKg: 12.346,
        lotNo: "  ",
      }),
    ).toEqual({
      ...receipt,
      entryKind: "receipt",
      companyId: "company",
      netKg: 12.346,
      lotNo: null,
      grossKg: null,
      tareKg: null,
      bags: null,
      eachBagKg: null,
      cones: null,
      boxes: null,
      notes: null,
      denier: null,
      doNo: null,
      challanNo: null,
      invoiceNo: null,
      creditNoteWithStock: false,
    });
    expect(
      rawEntryInputSchema.parse({
        ...receipt,
        date: "2028-02-29",
        netKg: 0.001,
      }).netKg,
    ).toBe(0.001);
  });
  test.each([
    ["net only", {}, null, null],
    ["net with gross only", { grossKg: 13 }, 13, null],
    ["net with zero tare only", { tareKg: 0 }, null, 0],
    ["net with positive tare only", { tareKg: 0.25 }, null, 0.25],
    ["gross and tare", { grossKg: 13, tareKg: 0.655 }, 13, 0.655],
  ])("preserves %s as entered", (_label, weights, grossKg, tareKg) => {
    const parsed = rawEntryInputSchema.parse({ ...receipt, ...weights });
    expect(parsed.grossKg).toBe(grossKg);
    expect(parsed.tareKg).toBe(tareKg);
  });
  test.each([
    { grossKg: 13, tareKg: 0.654 },
    { grossKg: 12, tareKg: 0.5 },
    { grossKg: 12.345, tareKg: 12.345 },
    { grossKg: 12, tareKg: 12.001 },
    { tareKg: -0.001 },
  ])("rejects impossible or discrepant entered weights: %j", (weights) => {
    expect(
      rawEntryInputSchema.safeParse({ ...receipt, ...weights }).success,
    ).toBe(false);
  });
  test("retains zero tare and rejects excess gross and tare precision", () => {
    expect(
      rawEntryInputSchema.parse({
        ...receipt,
        grossKg: 12.345,
        tareKg: 0,
        netKg: 12.345,
      }),
    ).toMatchObject({ grossKg: 12.345, tareKg: 0, netKg: 12.345 });
    for (const measurements of [{ grossKg: 12.3454 }, { tareKg: 0.0004 }]) {
      const input = { ...receipt, ...measurements };
      expect(rawEntryInputSchema.safeParse(input).success).toBe(false);
      expect(
        rawEntryCreateSchema.safeParse({ ...input, companyId: "company" })
          .success,
      ).toBe(false);
    }
  });
  test("derives net from gross and tare without requiring a separate net value", () => {
    expect(
      rawEntryInputSchema.parse({
        ...receipt,
        netKg: null,
        grossKg: 13,
        tareKg: 0.655,
      }),
    ).toMatchObject({ netKg: 12.345, grossKg: 13, tareKg: 0.655 });
    const { netKg: _netKg, ...withoutNet } = receipt;
    expect(
      rawEntryInputSchema.parse({
        ...withoutNet,
        grossKg: 13,
        tareKg: 0.655,
      }).netKg,
    ).toBe(12.345);
  });
  test("retains an unweighed receipt and known counts through the entry contract", () => {
    const input = rawEntryInputSchema.parse({
      date: "2026-10-28",
      supplierId: null,
      ownerId: "owner",
      netKg: null,
      bags: 0,
      cones: 27,
    });
    expect(input).toMatchObject({
      netKg: null,
      grossKg: null,
      tareKg: null,
      bags: 0,
      cones: 27,
    });
    const entry = rawEntrySchema.parse({
      id: "receipt",
      ...input,
      supplierName: null,
      ownerType: "company",
      ownerName: "Owner",
      createdAt: "2026-10-28T00:00:00.000Z",
    });
    expect(entry).toMatchObject({
      netKg: null,
      bags: 0,
      cones: 27,
    });
  });
  test.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity])(
    "rejects invalid receipt count %j",
    (count) => {
      expect(
        rawEntryInputSchema.safeParse({ ...receipt, bags: count }).success,
      ).toBe(false);
    },
  );
  test("allows a missing sender and trims optional reference notes", () => {
    expect(
      rawEntryInputSchema.parse({
        ...receipt,
        supplierId: null,
        notes: "  Printed box reference 06-26  ",
      }),
    ).toMatchObject({
      supplierId: null,
      notes: "Printed box reference 06-26",
    });
    expect(
      rawEntryInputSchema.parse({ ...receipt, notes: "  " }),
    ).toMatchObject({ notes: null });
    expect(
      rawEntryInputSchema.safeParse({ ...receipt, notes: "n".repeat(1001) })
        .success,
    ).toBe(false);
  });
  test.each(["supplierId", "ownerId", "companyId"])(
    "rejects a whitespace-only %s",
    (field) => {
      expect(
        rawEntryCreateSchema.safeParse({
          ...receipt,
          companyId: "company",
          [field]: "  ",
        }).success,
      ).toBe(false);
    },
  );
  test.each([null, [], {}, { ...receipt, netKg: 0 }])(
    "JSON body validation rejects invalid shapes: %j",
    async (input) => {
      expect(
        await readJson({ json: async () => input }, rawEntryInputSchema),
      ).toBeNull();
    },
  );
  test("calculates netKg from bags × eachBagKg unless gross and tare set net, and trims purchase refs", () => {
    const merchant = rawEntryInputSchema.parse({
      date: "2026-10-28",
      supplierId: "supplier",
      ownerId: "owner",
      bags: 20,
      eachBagKg: 42.8,
      cones: 240,
      boxes: 12,
      doNo: "  DO-412  ",
      challanNo: "  GC-88  ",
      invoiceNo: "  INV-2026-118  ",
      creditNoteWithStock: true,
    });
    expect(merchant).toMatchObject({
      entryKind: "receipt",
      bags: 20,
      eachBagKg: 42.8,
      netKg: 856,
      cones: 240,
      boxes: 12,
      doNo: "DO-412",
      challanNo: "GC-88",
      invoiceNo: "INV-2026-118",
      creditNoteWithStock: true,
    });
    expect(
      rawEntryInputSchema.safeParse({
        ...receipt,
        eachBagKg: 40,
        bags: null,
      }).success,
    ).toBe(false);
    expect(
      rawEntryInputSchema.safeParse({
        ...receipt,
        eachBagKg: 40,
        bags: 0,
      }).success,
    ).toBe(false);
    const weighed = rawEntryInputSchema.parse({
      ...receipt,
      grossKg: 100,
      tareKg: 10,
      netKg: 90,
      bags: 2,
      eachBagKg: 40,
    });
    expect(weighed.netKg).toBe(90);
  });
  test("opening_stock clears supplier, purchase refs and credit note flag", () => {
    const opening = rawEntryCreateSchema.parse({
      companyId: "company",
      entryKind: "opening_stock",
      date: "2026-04-01",
      supplierId: "supplier",
      ownerId: "owner",
      netKg: 500,
      doNo: "DO-1",
      challanNo: "CH-1",
      invoiceNo: "INV-1",
      creditNoteWithStock: true,
      boxes: 10,
    });
    expect(opening).toMatchObject({
      entryKind: "opening_stock",
      supplierId: null,
      doNo: null,
      challanNo: null,
      invoiceNo: null,
      creditNoteWithStock: false,
      boxes: 10,
      netKg: 500,
    });
  });
  test("malformed JSON is a client error rather than an unhandled exception", async () => {
    expect(
      await readJson(
        {
          json: async () => {
            throw new SyntaxError("malformed JSON");
          },
        },
        rawEntryInputSchema,
      ),
    ).toBeNull();
  });
});
