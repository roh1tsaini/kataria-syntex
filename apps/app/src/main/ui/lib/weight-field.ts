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

/** Packing tare as it is saved: blank stays blank. */
export const packingTareToSave = (text: string): string =>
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
