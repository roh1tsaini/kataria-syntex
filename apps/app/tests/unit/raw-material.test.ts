import { describe, expect, test } from "bun:test";
import {
  rawEntryCreateSchema,
  rawEntryInputSchema,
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
    100_000_001,
    Infinity,
    NaN,
    "12.345",
    null,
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
  test("normalizes identifiers and optional blanks and rounds once to grams", () => {
    expect(
      rawEntryCreateSchema.parse({
        ...receipt,
        companyId: " company ",
        supplierId: " supplier ",
        netKg: 12.3456,
        lotNo: "  ",
      }),
    ).toEqual({
      ...receipt,
      companyId: "company",
      netKg: 12.346,
      lotNo: null,
      grossKg: null,
      denier: null,
      challanNo: null,
    });
    expect(
      rawEntryInputSchema.parse({
        ...receipt,
        date: "2028-02-29",
        netKg: 0.001,
      }).netKg,
    ).toBe(0.001);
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
