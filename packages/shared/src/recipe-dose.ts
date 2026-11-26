/**
 * Recipe doses are stored as grams per kg of yarn. Staff read and write them
 * as percent on weight of yarn, so 0.500% is 5 g/kg. Conversions shift the
 * decimal point in the typed text, so a value never picks up float noise.
 */
export type DoseUnit = "percent" | "grams_per_kg";

export const DOSE_UNIT_LABEL: Record<DoseUnit, string> = {
  percent: "%",
  grams_per_kg: "g/kg",
};

/** Percent always shows at least three decimals, like the dye-house card. */
const MIN_DECIMALS: Record<DoseUnit, number> = {
  percent: 3,
  grams_per_kg: 0,
};

type Decimal = { whole: string; fraction: string };

/**
 * Reads typed dose text. The shop's three-group card form `0.000.500` keeps
 * its last dot as the decimal point, so it reads as 0.500.
 */
function readDecimal(text: string): Decimal | null {
  const trimmed = text.trim().replace(/,/g, "");
  if (!/^\d*(?:\.\d*)*$/.test(trimmed) || !/\d/.test(trimmed)) return null;
  const last = trimmed.lastIndexOf(".");
  const whole = (last < 0 ? trimmed : trimmed.slice(0, last)).replace(
    /\./g,
    "",
  );
  const fraction = last < 0 ? "" : trimmed.slice(last + 1);
  return { whole, fraction };
}

function writeDecimal({ whole, fraction }: Decimal, minDecimals: number) {
  const head = whole.replace(/^0+(?=\d)/, "") || "0";
  const tail = fraction.replace(/0+$/, "").padEnd(minDecimals, "0");
  return tail ? `${head}.${tail}` : head;
}

/** Multiplies by ten (`places` 1) or divides by ten (`places` -1). */
function shift({ whole, fraction }: Decimal, places: 1 | -1): Decimal {
  if (places === 1) {
    return {
      whole: whole + (fraction[0] ?? "0"),
      fraction: fraction.slice(1),
    };
  }
  const padded = whole.padStart(1, "0");
  return {
    whole: padded.slice(0, -1),
    fraction: padded.slice(-1) + fraction,
  };
}

/** A finite number as plain decimal text, never exponent form. */
function numberText(value: number): string {
  const text = String(value);
  if (!/e/i.test(text)) return text;
  return value.toFixed(20).replace(/\.?0+$/, "");
}

/** Normalises typed text for its unit, or returns it unchanged if unreadable. */
export function formatDoseText(text: string, unit: DoseUnit): string {
  const decimal = readDecimal(text);
  return decimal ? writeDecimal(decimal, MIN_DECIMALS[unit]) : text;
}

/** Stored grams per kg shown in a unit, exactly. */
export function doseTextFromGramsPerKg(
  gramsPerKg: number,
  unit: DoseUnit,
): string {
  const decimal = readDecimal(numberText(gramsPerKg));
  if (!decimal) return "";
  return writeDecimal(
    unit === "percent" ? shift(decimal, -1) : decimal,
    MIN_DECIMALS[unit],
  );
}

/** Converts typed text between units, or returns it unchanged if unreadable. */
export function convertDoseText(
  text: string,
  from: DoseUnit,
  to: DoseUnit,
): string {
  if (from === to) return text;
  const decimal = readDecimal(text);
  if (!decimal) return text;
  return writeDecimal(
    shift(decimal, to === "percent" ? -1 : 1),
    MIN_DECIMALS[to],
  );
}

/** Grams per kg from typed text in a unit; null when blank, NaN if invalid. */
export function gramsPerKgFromDoseText(
  text: string,
  unit: DoseUnit,
): number | null {
  if (!text.trim()) return null;
  const decimal = readDecimal(text);
  if (!decimal) return Number.NaN;
  const grams = unit === "percent" ? shift(decimal, 1) : decimal;
  return Number(writeDecimal(grams, 0));
}
