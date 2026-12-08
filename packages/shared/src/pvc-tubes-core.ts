/**
 * PVC-tube stock: a stocked consumable owned per supplier, kept completely
 * outside yarn stock weights. Pure types and arithmetic live here so the
 * bundle can import them without pulling the Zod schemas (AGENTS.md
 * Section 6.1). Rules: spec.md "Raw yarn, PVC cones and dyeing".
 */

import { istCalendarParts } from "./job-work-core";

export const PVC_LEDGER_DIRECTIONS = ["in", "out", "return"] as const;
export type PvcLedgerDirection = (typeof PVC_LEDGER_DIRECTIONS)[number];

/** Duplicate-safe saves: one scope per write, keyed by the caller's reference. */
export const PVC_TUBE_ITEM_OPERATION_SCOPE = "pvc-tubes.item";
export const PVC_TUBE_ENTRY_OPERATION_SCOPE = "pvc-tubes.entry";

/** The shop's words: tubes come in, go out to dyers, and come back used. */
export const PVC_DIRECTION_LABELS: Record<PvcLedgerDirection, string> = {
  in: "Inward",
  out: "Outward",
  return: "Returned",
};

const GRAMS_PER_KG = 1000;

/** A financial year runs 1 April to 31 March and reads as `2026-27`. */
export const PVC_OPENING_YEAR_PATTERN = /^\d{4}-\d{2}$/;

export function pvcFinancialYear(date = new Date()): string {
  const { year: calendarYear, month } = istCalendarParts(date);
  const year = month >= 4 ? calendarYear : calendarYear - 1;
  return `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
}

export function kgToGrams(kg: number): number {
  return Math.round(kg * GRAMS_PER_KG);
}

export function gramsToKg(grams: number): number {
  return grams / GRAMS_PER_KG;
}

/** The outward loss allowance is a share of the tubes issued out. */
export function pvcAllowanceGrams(kg: number, lossPercent: number): number {
  return Math.round((kgToGrams(kg) * lossPercent) / 100);
}

export function pvcAllowanceKg(kg: number, lossPercent: number): number {
  return gramsToKg(pvcAllowanceGrams(kg, lossPercent));
}

export function pvcWeightPerPieceKg(kg: number, pieces: number): number | null {
  if (
    !Number.isFinite(kg) ||
    !Number.isFinite(pieces) ||
    kg <= 0 ||
    pieces <= 0
  )
    return null;
  return Math.round((kgToGrams(kg) / pieces) * 10) / 10 / GRAMS_PER_KG;
}

export function hasAtMostThreeDecimals(value: number): boolean {
  return value === Math.round(value * 1000) / 1000;
}

export type PvcTubeEntry = {
  id: string;
  itemId: string;
  direction: PvcLedgerDirection;
  /** YYYY-MM-DD, as entered. */
  date: string;
  challanNo: string | null;
  bags: number | null;
  pieces: number | null;
  kg: number;
  /** Outward only: the allowance taken off that row when it was saved. */
  allowanceKg: number;
  /** Outward only: the item's allowance percentage at that save. */
  lossPercent: number;
  createdAt: string;
  updatedAt: string;
};

export type PvcTubeTotals = {
  inKg: number;
  inBags: number;
  inPieces: number;
  outKg: number;
  allowanceKg: number;
  /** Outward weight after its allowance: what really left the shop. */
  netOutKg: number;
  returnKg: number;
  openingKg: number;
  /** Opening + inward + returned − (outward − allowance). */
  balanceKg: number;
  /** Inward kg divided by inward pieces; null until pieces are recorded. */
  weightPerPieceKg: number | null;
};

export type PvcTubeItem = {
  id: string;
  supplierId: string;
  supplierName: string;
  /** Tube size as the supplier prints it, such as `57x170`. */
  size: string;
  piecesPerBag: number;
  lossPercent: number;
  openingKg: number;
  openingYear: string;
  createdAt: string;
  updatedAt: string;
  totals: PvcTubeTotals;
};

/** One ledger row with the supplier balance it leaves behind. */
export type PvcTubeLedgerRow = PvcTubeEntry & { balanceKg: number };

export type PvcTubeLedger = {
  item: PvcTubeItem;
  /** Newest first. */
  rows: PvcTubeLedgerRow[];
};

export type PvcTubeItemList = { items: PvcTubeItem[] };

/** Keyset position in ledger order (date, createdAt, id), newest first. */
export type PvcTubeLedgerCursor = {
  beforeDate: string;
  beforeCreatedAt?: string;
  beforeId: string;
};

/** One ledger page with the cursor for the next older page. */
export type PvcTubeLedgerPage = PvcTubeLedger & {
  hasMore: boolean;
  nextCursor: PvcTubeLedgerCursor | null;
};

export function pvcTubeTotals(
  item: { openingKg: number },
  entries: readonly Pick<
    PvcTubeEntry,
    "direction" | "kg" | "allowanceKg" | "bags" | "pieces"
  >[],
): PvcTubeTotals {
  let inGrams = 0;
  let inBags = 0;
  let inPieces = 0;
  let outGrams = 0;
  let allowanceGrams = 0;
  let returnGrams = 0;
  for (const entry of entries) {
    const grams = kgToGrams(entry.kg);
    if (entry.direction === "in") {
      inGrams += grams;
      inBags += entry.bags ?? 0;
      inPieces += entry.pieces ?? 0;
    } else if (entry.direction === "out") {
      outGrams += grams;
      allowanceGrams += kgToGrams(entry.allowanceKg);
    } else {
      returnGrams += grams;
    }
  }
  const openingGrams = kgToGrams(item.openingKg);
  return {
    inKg: gramsToKg(inGrams),
    inBags,
    inPieces,
    outKg: gramsToKg(outGrams),
    allowanceKg: gramsToKg(allowanceGrams),
    netOutKg: gramsToKg(outGrams - allowanceGrams),
    returnKg: gramsToKg(returnGrams),
    openingKg: gramsToKg(openingGrams),
    balanceKg: gramsToKg(
      openingGrams + inGrams + returnGrams - (outGrams - allowanceGrams),
    ),
    weightPerPieceKg:
      inPieces > 0 ? pvcWeightPerPieceKg(gramsToKg(inGrams), inPieces) : null,
  };
}

function ledgerOrder(a: PvcTubeEntry, b: PvcTubeEntry): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Oldest first, each row carrying the balance after it; the UI reverses. */
export function pvcLedgerRows(
  item: { openingKg: number },
  entries: readonly PvcTubeEntry[],
): PvcTubeLedgerRow[] {
  let balance = kgToGrams(item.openingKg);
  return [...entries].sort(ledgerOrder).map((entry) => {
    const grams = kgToGrams(entry.kg);
    if (entry.direction === "in") balance += grams;
    else if (entry.direction === "out")
      balance -= grams - kgToGrams(entry.allowanceKg);
    else balance += grams;
    return { ...entry, balanceKg: gramsToKg(balance) };
  });
}

const PIECE_WEIGHT_FORMAT = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 4,
});

/** Per-piece tube weight reads like the workbook: `0.0809`. */
export function formatPvcPieceWeight(kg: number | null): string {
  return kg === null ? "Not counted" : PIECE_WEIGHT_FORMAT.format(kg);
}
