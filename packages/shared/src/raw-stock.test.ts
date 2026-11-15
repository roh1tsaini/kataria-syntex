import { describe, expect, test } from "bun:test";
import {
  rawStockPhysicalCheckInputSchema,
  rawStockWeightCorrectionInputSchema,
  resolveRawStockSummary,
  type RawStockCheckSnapshot,
  type ResolveRawStockSummaryInput,
} from "./raw-stock";

const checkedStock: RawStockCheckSnapshot = {
  id: "check-1",
  remainingKg: 20,
  allocatedKgAtCheck: 90,
  stockRevision: 2,
  userId: "user-1",
  at: "2026-11-07T09:00:00.000Z",
};

function resolve(overrides: Partial<ResolveRawStockSummaryInput> = {}) {
  return resolveRawStockSummary({
    stockRevision: 2,
    receiptKg: 80,
    allocatedKg: 90,
    allMaterialMoved: false,
    quantityReviewRequired: false,
    latestCheck: null,
    ...overrides,
  });
}

describe("raw stock schemas", () => {
  test("three-decimal measurements stay valid near the upper weight limit", () => {
    for (const remainingKg of [12_345_678.001, 99_999_999.999, 100_000_000])
      expect(
        rawStockPhysicalCheckInputSchema.safeParse({
          remainingKg,
          expectedRevision: 1,
        }).success,
      ).toBe(true);
  });
  test("physical checks allow zero, enforce precision, bounds and safe revisions", () => {
    expect(
      rawStockPhysicalCheckInputSchema.parse({
        remainingKg: 0,
        expectedRevision: 1,
      }),
    ).toEqual({ remainingKg: 0, expectedRevision: 1 });
    expect(
      rawStockPhysicalCheckInputSchema.safeParse({
        remainingKg: 1.0001,
        expectedRevision: 1,
      }).success,
    ).toBe(false);
    expect(
      rawStockPhysicalCheckInputSchema.safeParse({
        remainingKg: 100_000_000.001,
        expectedRevision: 1,
      }).success,
    ).toBe(false);
    expect(
      rawStockPhysicalCheckInputSchema.safeParse({
        remainingKg: 1,
        expectedRevision: Number.MAX_SAFE_INTEGER + 1,
      }).success,
    ).toBe(false);
    expect(
      rawStockPhysicalCheckInputSchema.safeParse({
        remainingKg: 1,
        expectedRevision: 1,
        extra: true,
      }).success,
    ).toBe(false);
  });

  test("receipt corrections derive net and validate measurements and reason", () => {
    expect(
      rawStockWeightCorrectionInputSchema.parse({
        netKg: null,
        grossKg: 2.5,
        tareKg: 0.5,
        reason: "  corrected from supplier slip  ",
        expectedRevision: 1,
      }),
    ).toMatchObject({ netKg: 2, reason: "corrected from supplier slip" });

    for (const input of [
      {
        netKg: 2,
        grossKg: 1,
        tareKg: null,
        reason: "fix",
        expectedRevision: 1,
      },
      { netKg: 1, grossKg: 2, tareKg: 0.5, reason: "fix", expectedRevision: 1 },
      {
        netKg: null,
        grossKg: 0,
        tareKg: null,
        reason: "fix",
        expectedRevision: 1,
      },
      {
        netKg: null,
        grossKg: null,
        tareKg: -0.001,
        reason: "fix",
        expectedRevision: 1,
      },
      {
        netKg: null,
        grossKg: null,
        tareKg: null,
        reason: "   ",
        expectedRevision: 1,
      },
      {
        netKg: 1.0001,
        grossKg: null,
        tareKg: null,
        reason: "fix",
        expectedRevision: 1,
      },
    ])
      expect(rawStockWeightCorrectionInputSchema.safeParse(input).success).toBe(
        false,
      );
  });
});

describe("raw stock resolver", () => {
  test("lifetime allocation is not capped at one receipt measurement", () => {
    expect(
      resolve({
        allocatedKg: 100_000_005,
        latestCheck: { ...checkedStock, allocatedKgAtCheck: 100_000_000 },
      }),
    ).toMatchObject({ availableKg: 15, requiresCheck: false });
  });
  test("checked remainder consumes later moves and keeps the discrepancy visible", () => {
    expect(resolve({ latestCheck: checkedStock })).toMatchObject({
      receiptRemainingKg: -10,
      availableKg: 20,
      differenceKg: 30,
      requiresCheck: false,
    });
    expect(
      resolve({ stockRevision: 3, allocatedKg: 95, latestCheck: checkedStock }),
    ).toMatchObject({
      receiptRemainingKg: -15,
      availableKg: 15,
      differenceKg: 30,
      requiresCheck: false,
    });
  });

  test("paper corrections do not reset a physical check's consumption basis", () => {
    expect(
      resolve({ receiptKg: 100, latestCheck: checkedStock }),
    ).toMatchObject({
      receiptRemainingKg: 10,
      availableKg: 20,
      differenceKg: 10,
    });
    expect(
      resolve({ receiptKg: 100, allocatedKg: 95, latestCheck: checkedStock }),
    ).toMatchObject({
      receiptRemainingKg: 5,
      availableKg: 15,
      differenceKg: 10,
    });
  });

  test("negative paper balance is held until checked, while original unknown stays unknown", () => {
    expect(resolve()).toMatchObject({
      receiptRemainingKg: -10,
      availableKg: 0,
      requiresCheck: true,
    });
    expect(resolve({ receiptKg: null, allocatedKg: 0 })).toMatchObject({
      receiptRemainingKg: null,
      availableKg: null,
      requiresCheck: false,
    });
  });

  test("zero checks and explicit closure never release stock", () => {
    const zeroCheck = {
      ...checkedStock,
      remainingKg: 0,
      allocatedKgAtCheck: 0,
    };
    expect(
      resolve({ receiptKg: 10, allocatedKg: 0, latestCheck: zeroCheck }),
    ).toMatchObject({
      availableKg: 0,
      requiresCheck: false,
      differenceKg: -10,
    });
    expect(
      resolve({
        allocatedKg: 90,
        latestCheck: checkedStock,
        allMaterialMoved: true,
      }),
    ).toMatchObject({ availableKg: 0, allMaterialMoved: true });
  });

  test("review holds need a check at the current revision", () => {
    expect(
      resolve({
        receiptKg: null,
        quantityReviewRequired: true,
        latestCheck: null,
      }),
    ).toMatchObject({ availableKg: 0, requiresCheck: true });
    expect(
      resolve({
        quantityReviewRequired: true,
        latestCheck: { ...checkedStock, stockRevision: 2 },
      }),
    ).toMatchObject({ availableKg: 20, requiresCheck: false });
  });

  test("backwards allocations and checked-stock overconsumption require a new check", () => {
    expect(
      resolve({ allocatedKg: 85, latestCheck: checkedStock }),
    ).toMatchObject({
      availableKg: 0,
      requiresCheck: true,
      differenceKg: null,
    });
    expect(
      resolve({ allocatedKg: 111, latestCheck: checkedStock }),
    ).toMatchObject({
      availableKg: 0,
      requiresCheck: true,
      differenceKg: null,
    });
  });
});
