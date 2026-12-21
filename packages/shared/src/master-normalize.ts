/**
 * Zod-free master helpers shared by the server, the demo API and the client:
 * the name length limit, the duplicate-name key and the packing tare formula.
 */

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

/**
 * Packing tare: `tare = (cones × per-cone weight) + cover weight`, in grams.
 * Staff may still enter the tare by hand; this is only the default.
 */
export function tareLessGrams(
  cheese: number,
  perConeGrams: number,
  coverGrams: number,
): number {
  return cheese * perConeGrams + coverGrams;
}
