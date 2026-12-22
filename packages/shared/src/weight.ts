/**
 * The package's one definition of kilogram weight rules.
 *
 * Weights are stored and summed in kilograms with at most three decimal
 * places. The module imports nothing, so a page can use a helper without
 * loading a Zod schema.
 */

/**
 * Strict three-decimal test for a stored number: nothing may sit past the
 * third decimal, not even float noise. Used where the value is compared again
 * after a round trip through the API.
 */
export function hasAtMostThreeDecimals(value: number): boolean {
  return value === roundKg(value);
}

/** Rounds a kilogram value to three decimal places and never returns -0. */
export function roundKg(value: number): number {
  return Math.round(value * 1000) / 1000 + 0;
}

/**
 * Whether typed weight text asks for more than three decimal places, in
 * exponent form included. Such text is rejected, never silently rounded.
 */
export function isTooPreciseWeight(text: string): boolean {
  const raw = text.trim();
  if (!raw) return false;
  if (/^[+-]?(\d+\.?\d*|\.\d+)[eE][+-]?\d+$/.test(raw)) return true;
  const match = /^[+-]?(\d*)(?:\.(\d*))?$/.exec(raw);
  if (!match) return false;
  const fraction = (match[2] ?? "").replace(/0+$/, "");
  return fraction.length > 3;
}

/** The precision complaint for typed weight text in kilograms. */
export function weightPrecisionError(): string {
  return "Enter up to 3 decimal places (kg).";
}

/**
 * Reads typed kilogram text as a number. Blank, null, undefined or unreadable
 * text reads as zero, and the result is rounded to three decimal places.
 */
export function parseKg(value: string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const text = value.trim();
  if (!text) return 0;
  const kg = Number(text);
  return Number.isFinite(kg) ? roundKg(kg) : 0;
}

/**
 * Formats a kilogram value for a form input: blank for null or undefined,
 * otherwise up to three decimals with trailing zeros trimmed ("1.5", "12",
 * "0"). The result is never "-0".
 */
export function formatKgInput(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "";
  const fixed = roundKg(value).toFixed(3);
  return fixed.replace(/\.?0+$/, "") || "0";
}
