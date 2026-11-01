import { describe, expect, test } from "bun:test";
import {
  stockOperationReferenceSchema,
  type StockOperationReference,
} from "@kataria-syntex/shared";

const reference: StockOperationReference = {
  id: "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b4",
  createdAt: "2026-10-30T12:34:56.789Z",
};

describe("stock operation reference schema", () => {
  test("accepts the canonical caller reference unchanged", () => {
    expect(stockOperationReferenceSchema.parse(reference)).toEqual(reference);
  });

  test.each([
    ["an uppercase id", { ...reference, id: reference.id.toUpperCase() }],
    ["a shortened id", { ...reference, id: reference.id.slice(0, 35) }],
    ["a missing id", { createdAt: reference.createdAt }],
    ["a missing createdAt", { id: reference.id }],
    [
      "a timestamp without milliseconds",
      { ...reference, createdAt: "2026-10-30T12:34:56Z" },
    ],
    [
      "a timestamp with an offset",
      { ...reference, createdAt: "2026-10-30T18:04:56.789+05:30" },
    ],
    [
      "a timestamp past the safe date range",
      { ...reference, createdAt: "+275760-09-13T00:00:00.001Z" },
    ],
    ["an extra property", { ...reference, scope: "raw-material.create" }],
  ])("rejects %s", (_name, value) => {
    expect(stockOperationReferenceSchema.safeParse(value).success).toBe(false);
  });

  test("accepts the canonical edges of the safe date range without throwing", () => {
    for (const createdAt of [
      "-271821-04-20T00:00:00.000Z",
      "+275760-09-13T00:00:00.000Z",
    ]) {
      expect(() =>
        stockOperationReferenceSchema.safeParse({ ...reference, createdAt }),
      ).not.toThrow();
      expect(
        stockOperationReferenceSchema.safeParse({ ...reference, createdAt })
          .success,
      ).toBe(true);
    }
  });
});
