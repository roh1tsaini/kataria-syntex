/**
 * The package's one definition of the kilogram to gram rule.
 *
 * Weights are stored and summed as integer grams so that repeated additions
 * cannot drift, and are shown as kilograms only at the edge. The module
 * imports nothing, so a page can use a helper without loading a Zod schema.
 */

export const GRAMS_PER_KG = 1000;

/**
 * Strict three-decimal test for a stored number: nothing may sit past the
 * third decimal, not even float noise. Used where the value is compared again
 * after a round trip through the API.
 */
export function hasAtMostThreeDecimals(value: number): boolean {
  return value === Math.round(value * GRAMS_PER_KG) / GRAMS_PER_KG;
}

/**
 * Whether typed weight text asks for more than whole-gram precision, in
 * exponent form included. Such text is rejected, never silently rounded.
 * Grams hold no fraction at all, because the stock unit is kg.
 */
export function isTooPreciseWeight(
  text: string,
  unit: "kg" | "g" = "kg",
): boolean {
  const raw = text.trim();
  if (!raw) return false;
  if (/^[+-]?(\d+\.?\d*|\.\d+)[eE][+-]?\d+$/.test(raw)) return true;
  const match = /^[+-]?(\d*)(?:\.(\d*))?$/.exec(raw);
  if (!match) return false;
  const fraction = (match[2] ?? "").replace(/0+$/, "");
  return fraction.length + (unit === "g" ? 3 : 0) > 3;
}

/** The precision complaint for typed weight text in the given unit. */
export function weightPrecisionError(unit: "kg" | "g" = "kg"): string {
  return unit === "g" ? "Enter whole grams." : "Use up to 3 decimal places.";
}
