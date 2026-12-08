import { describe, expect, test } from "bun:test";
import { normalizePvcLedgerPage } from "./pvc-tubes-api";

const item = {
  id: "tube-1",
  supplierId: "supplier-1",
  supplierName: "Supplier One",
  size: "57x170",
  piecesPerBag: 350,
  lossPercent: 2,
  openingKg: 0,
  openingYear: "2026-27",
  createdAt: "2026-04-01T04:00:00.000Z",
  updatedAt: "2026-04-01T04:00:00.000Z",
  totals: {
    inKg: 28,
    inBags: 1,
    inPieces: 350,
    outKg: 0,
    allowanceKg: 0,
    netOutKg: 0,
    returnKg: 0,
    openingKg: 0,
    balanceKg: 28,
    weightPerPieceKg: 0.08,
  },
};

const row = {
  id: "entry-1",
  itemId: "tube-1",
  direction: "in" as const,
  date: "2026-11-01",
  challanNo: null,
  bags: 1,
  pieces: 350,
  kg: 28,
  allowanceKg: 0,
  lossPercent: 2,
  createdAt: "2026-11-01T04:00:00.000Z",
  updatedAt: "2026-11-01T04:00:00.000Z",
  balanceKg: 28,
};

const cursor = {
  beforeDate: "2026-11-01",
  beforeCreatedAt: "2026-11-01T04:00:00.000Z",
  beforeId: "entry-1",
};

describe("normalizePvcLedgerPage", () => {
  test("parses a real paginated page with its cursor", () => {
    const page = normalizePvcLedgerPage({
      item,
      rows: [row],
      hasMore: true,
      nextCursor: cursor,
    });
    expect(page.item).toEqual(item);
    expect(page.rows).toEqual([row]);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toEqual(cursor);
  });

  test("normalizes a legacy full ledger to a single page", () => {
    const page = normalizePvcLedgerPage({ item, rows: [row] });
    expect(page).toEqual({
      item,
      rows: [row],
      hasMore: false,
      nextCursor: null,
    });
  });
});
