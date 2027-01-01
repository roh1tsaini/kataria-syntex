/** The weights typed on a challan form, before anything is saved. */
import {
  tareBreakdown,
  type TareBreakdown,
} from "@kataria-syntex/shared/challan-core";
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import {
  formatKgInput,
  isTooPreciseWeight,
  roundKg,
  weightPrecisionError,
} from "@kataria-syntex/shared/weight";
import { parseNumberField } from "@/store/draft-workspaces";

export type WeighedRow = {
  cones: string;
  grossKg: string;
  packingTareKg: string;
  skipTareIds: string[];
};

export type BoxMetrics = {
  cones: number;
  grossKg: number | null;
  netKg: number | null;
  negativeNet: boolean;
  tare: TareBreakdown;
};

/** The kilograms in a text field, or null when blank, wrong or too precise. */
export function parseWeightField(text: string): number | null {
  if (isTooPreciseWeight(text)) return null;
  const value = parseNumberField(text);
  return value === null || Number.isNaN(value) ? null : roundKg(value);
}

/** A typed weight as it is saved: blank stays blank. */
export const weightToSave = (text: string): string =>
  text.trim() ? formatKgInput(parseWeightField(text) ?? 0) : "";

/** One typed row weighed: valid cones, gross once typed, tare and net. */
export function computeBoxMetrics(
  box: WeighedRow,
  tareItems: readonly TareItemSnapshot[],
): BoxMetrics {
  const rawCones = parseNumberField(box.cones);
  const cones =
    rawCones !== null && Number.isInteger(rawCones) && rawCones >= 0
      ? rawCones
      : 0;
  const grossKg = parseWeightField(box.grossKg);
  const tare = tareBreakdown(
    {
      cones,
      grossKg: String(grossKg ?? 0),
      packingTareKg: String(parseWeightField(box.packingTareKg) ?? 0),
      skipTareIds: box.skipTareIds,
    },
    tareItems,
  );
  const netKg = grossKg === null ? null : tare.netKg;
  return {
    cones,
    grossKg,
    netKg,
    negativeNet: netKg !== null && netKg < 0,
    tare,
  };
}

export type BoxErrors = {
  cones?: string;
  grossKg?: string;
  packingTareKg?: string;
  netKg?: string;
};

const MAX_COUNT = 1_000_000;
const MAX_KG = 100_000_000;

/** What is wrong with a typed whole number, if anything. */
export function wholeNumberError(
  text: string,
  unit: string,
): string | undefined {
  const value = parseNumberField(text);
  if (value === null) return undefined;
  if (!Number.isInteger(value) || value < 0)
    return `Enter a whole number of ${unit}.`;
  return value > MAX_COUNT ? `Too many ${unit} for one row.` : undefined;
}

/**
 * What stops one typed box from saving. Every challan weighs its boxes; job
 * work may send cones without a weight.
 */
export function boxErrors(
  box: WeighedRow,
  tareItems: readonly TareItemSnapshot[],
  weight: "required" | "optional",
): BoxErrors {
  const issues: BoxErrors = {};
  const metrics = computeBoxMetrics(box, tareItems);
  const typed = box.grossKg.trim() !== "";
  const cones = wholeNumberError(box.cones, "cones");
  if (cones) issues.cones = cones;
  if (isTooPreciseWeight(box.grossKg)) issues.grossKg = weightPrecisionError();
  else if (metrics.grossKg !== null && metrics.grossKg > MAX_KG)
    issues.grossKg = "This weight is too large.";
  else if (
    (typed || weight === "required") &&
    (metrics.grossKg === null || metrics.grossKg <= 0)
  )
    issues.grossKg = "Enter a weight above zero.";
  else if (!typed && !cones && metrics.cones === 0)
    issues.cones = "Enter cones or a weight above zero.";
  const packing = packingTareError(box.packingTareKg);
  if (packing) issues.packingTareKg = packing;
  if (!issues.grossKg && metrics.netKg !== null && metrics.netKg <= 0)
    issues.netKg = "Net weight must be above zero.";
  return issues;
}

/** What is wrong with a typed packing tare, if anything. */
export function packingTareError(text: string): string | undefined {
  if (isTooPreciseWeight(text)) return weightPrecisionError();
  const value = parseNumberField(text);
  return value !== null && (Number.isNaN(value) || value < 0)
    ? "Enter zero or a valid packing tare."
    : undefined;
}

/** Every weighed row of a challan added up. An unweighed row adds its cones only. */
export function sumBoxMetrics(rows: readonly BoxMetrics[]) {
  const totals = {
    boxes: rows.length,
    cones: 0,
    grossKg: 0,
    packingTareKg: 0,
    itemsKg: 0,
    netKg: 0,
    hasNegativeNet: false,
  };
  for (const row of rows) {
    totals.cones += row.cones;
    if (row.grossKg === null) continue;
    totals.grossKg += row.grossKg;
    totals.packingTareKg += row.tare.packingTareKg;
    totals.itemsKg += row.tare.itemsKg;
    totals.netKg += row.netKg ?? 0;
    if (row.negativeNet) totals.hasNegativeNet = true;
  }
  return {
    ...totals,
    grossKg: roundKg(totals.grossKg),
    packingTareKg: roundKg(totals.packingTareKg),
    itemsKg: roundKg(totals.itemsKg),
    netKg: roundKg(totals.netKg),
  };
}

/** Rows after some tare items left the challan, or one was left out of rows. */
export function patchTareSkips<
  Row extends { key: string; skipTareIds: string[] },
>(
  rows: readonly Row[],
  change:
    | { keep: readonly TareItemSnapshot[] }
    | { itemId: string; rowKeys: readonly string[]; skip: boolean },
): Row[] {
  return rows.map((row) => {
    if ("keep" in change) {
      const skipTareIds = row.skipTareIds.filter((id) =>
        change.keep.some((item) => item.id === id),
      );
      return skipTareIds.length === row.skipTareIds.length
        ? row
        : { ...row, skipTareIds };
    }
    if (!change.rowKeys.includes(row.key)) return row;
    const others = row.skipTareIds.filter((id) => id !== change.itemId);
    return {
      ...row,
      skipTareIds: change.skip ? [...others, change.itemId] : others,
    };
  });
}
