import { describe, expect, test } from "bun:test";
import { resolveRawStockSummary } from "./raw-stock";
import {
  rawStockActionResultSchema,
  rawStockRegisterSchema,
} from "./raw-stock-operation";

const check = {
  id: "check",
  userId: "user",
  stockRevision: 2,
  at: "2026-11-07T09:00:00.000Z",
  remainingKg: 20,
  allocatedKgAtCheck: 90,
};
const stock = resolveRawStockSummary({
  receiptKg: 80,
  allocatedKg: 90,
  stockRevision: 2,
  latestCheck: check,
  quantityReviewRequired: false,
  allMaterialMoved: false,
});
const result = {
  entryId: "entry",
  stock,
  record: {
    id: "check",
    batchId: "batch",
    kind: "physical_check",
    stockRevision: 2,
    userId: "user",
    at: check.at,
    evidence: {
      kind: "physical_check",
      remainingKg: 20,
      allocatedKgAtCheck: 90,
    },
  },
};

describe("stock operation proof validation", () => {
  test("accepts a complete check proof but never fills missing evidence", () => {
    expect(rawStockActionResultSchema.safeParse(result).success).toBe(true);
    expect(
      rawStockActionResultSchema.safeParse({ entryId: "entry", stock }).success,
    ).toBe(false);
    expect(
      rawStockActionResultSchema.safeParse({
        ...result,
        record: { ...result.record, stockRevision: 3 },
      }).success,
    ).toBe(false);
  });
  test("a mismatched check or available amount is not proof of this observation", () => {
    expect(
      rawStockActionResultSchema.safeParse({
        ...result,
        stock: { ...stock, availableKg: 19 },
      }).success,
    ).toBe(false);
    expect(
      rawStockActionResultSchema.safeParse({
        ...result,
        stock: { ...stock, latestCheck: { ...check, id: "another-check" } },
      }).success,
    ).toBe(false);
  });
  test("register receipts require matching stock summaries", () => {
    const entry = {
      id: "entry",
      entryKind: "receipt",
      date: "2026-11-01",
      supplierId: null,
      supplierName: null,
      ownerId: "company",
      ownerType: "company",
      ownerName: "Company",
      lotNo: null,
      netKg: 80,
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
      createdAt: check.at,
    };
    expect(
      rawStockRegisterSchema.safeParse({
        entries: [entry],
        stock: { entry: stock },
      }).success,
    ).toBe(true);
    expect(rawStockRegisterSchema.safeParse({ entries: [entry] }).success).toBe(
      false,
    );
    expect(
      rawStockRegisterSchema.safeParse({ entries: [entry], stock: {} }).success,
    ).toBe(false);
    expect(
      rawStockRegisterSchema.safeParse({
        entries: [entry],
        stock: { entry: { ...stock, receiptKg: 81 } },
      }).success,
    ).toBe(false);
  });
});
