/**
 * The package's one definition of the kilogram to gram rule.
 *
 * Weights are stored and summed as integer grams so that repeated additions
 * cannot drift, and are shown as kilograms only at the edge. Every schema that
 * accepts a typed weight and every resolver that adds weights uses these
 * helpers, so one tolerance rule protects all of them. The module imports
 * nothing, so a page can use a helper without loading a Zod schema.
 */

export const GRAMS_PER_KG = 1000;

/** Measured weight as integer grams. */
export function toGrams(kg: number): number {
  return Math.round(kg * GRAMS_PER_KG);
}

/** Integer grams back to the kilogram value the document shows. */
export function fromGrams(grams: number): number {
  return grams / GRAMS_PER_KG;
}

/**
 * A typed weight stops at whole grams. The tolerance is four float steps of
 * the gram value, which accepts 36.65 but rejects 36.6501 on every platform.
 */
export function hasGramPrecision(value: number): boolean {
  const grams = value * GRAMS_PER_KG;
  return (
    Math.abs(grams - Math.round(grams)) <=
    Number.EPSILON * Math.max(1, Math.abs(grams)) * 4
  );
}

/**
 * The same rule for worker weights, which are also added together: a value
 * whose grams would not fit a safe integer is rejected here rather than
 * silently losing digits when the lifetime balance is summed.
 */
export function hasSafeGramPrecision(value: number): boolean {
  const grams = value * GRAMS_PER_KG;
  return Number.isSafeInteger(Math.round(grams)) && hasGramPrecision(value);
}

/**
 * Strict three-decimal test for a stored number: nothing may sit past the
 * third decimal, not even the float noise `hasGramPrecision` tolerates. Used
 * where the value is compared again after a round trip through the API.
 */
export function hasAtMostThreeDecimals(value: number): boolean {
  return value === Math.round(value * GRAMS_PER_KG) / GRAMS_PER_KG;
}
