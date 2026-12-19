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

/** Preset party roles; staff may add their own tags beside them. */
export const PARTY_ROLE_TAGS = [
  "supplier",
  "customer",
  "job worker",
  "broker",
] as const;

/**
 * Duplicate key for a master name: trimmed, case-folded, spaces collapsed,
 * so `2/40  SPUN` and `2/40 spun` are one name.
 */
export function masterNameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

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
