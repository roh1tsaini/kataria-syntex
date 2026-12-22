/**
 * Zod-free master helpers shared by the server, the demo API and the client:
 * the name length limit, the duplicate-name key and the tare formula.
 */
import { roundKg } from "./weight";

/**
 * Name limits for a master record. The form field and the route schema read the
 * same number, so a longer name is refused before it is typed and again when it
 * is sent.
 */
export const MASTER_NAME_MAX_LENGTH = 120;

/**
 * Duplicate key for a master name: trimmed, case-folded, spaces collapsed,
 * so `2/40  SPUN` and `2/40 spun` are one name. Every master kind uses this
 * same key.
 */
export function normalizeMasterNameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Alias for `normalizeMasterNameKey`. */
export const masterNameKey = normalizeMasterNameKey;

/** How a tare item's kilogram weight applies to a packing row or challan row. */
export const TARE_APPLIES_TO = ["cone", "row"] as const;
export type TareAppliesTo = (typeof TARE_APPLIES_TO)[number];

export const TARE_APPLIES_TO_LABELS: Record<TareAppliesTo, string> = {
  cone: "Per cone",
  row: "Per row",
};

export function formatTareAppliesTo(appliesTo: TareAppliesTo): string {
  return TARE_APPLIES_TO_LABELS[appliesTo];
}

export type TareFormulaItem = {
  weightKg?: number | null;
  appliesTo: TareAppliesTo;
};

/**
 * One tare item's contribution in kilograms: a per-cone item multiplies by
 * the row's cone count, and a per-row item stays its own weight. Blank or
 * zero cones make a per-cone item zero, while a per-row item still counts.
 */
export function tareItemFormulaKg(
  item: TareFormulaItem,
  cones: number | string | null | undefined,
): number {
  const weightKg = item.weightKg ?? 0;
  if (item.appliesTo === "row") return roundKg(weightKg);
  const count = typeof cones === "number" ? cones : Number(cones ?? "");
  const safeCones = Number.isFinite(count) && count > 0 ? count : 0;
  return roundKg(safeCones * weightKg);
}
