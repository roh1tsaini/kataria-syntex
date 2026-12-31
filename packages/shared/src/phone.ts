import { PHONE_COUNTRY_ROWS } from "./phone-countries";

/**
 * Zod-free phone helpers shared by the app, server, Dev mode and print views.
 * Stored numbers are `+` with the country code and the national digits
 * (`+919876543210`); display groups the digits the way that country writes
 * them (`+91 98765 43210`). A number with no country code is Indian.
 */

export type PhoneCountry = {
  /** Two-letter country code, such as `IN`. */
  iso: string;
  /** Calling code without the plus, such as `91`. */
  code: string;
  min: number;
  max: number;
  groups: readonly number[];
  /** Dialled only inside the country and never stored, such as a leading 0. */
  trunk: string;
  /** First digits that pick this country out of a shared calling code. */
  area: RegExp | null;
};

export const PHONE_COUNTRIES: readonly PhoneCountry[] =
  PHONE_COUNTRY_ROWS.trim()
    .split("\n")
    .map((row) => {
      const [iso, code, digits, groups, trunk, area] = row.split(" ");
      const [min, max] = digits.split("-").map(Number);
      return {
        iso,
        code,
        min,
        max,
        groups: groups === "-" ? [3, 3, 4] : groups.split("-").map(Number),
        trunk: trunk === "-" ? "" : trunk,
        area: area === "-" ? null : new RegExp(`^(?:${area})`),
      };
    });

const byIso = new Map(PHONE_COUNTRIES.map((item) => [item.iso, item]));
const byCode = new Map<string, PhoneCountry[]>();
for (const item of PHONE_COUNTRIES) {
  const sharing = byCode.get(item.code);
  if (sharing) sharing.push(item);
  else byCode.set(item.code, [item]);
}
/** The country a shared calling code means when the digits do not say. */
const MAIN_COUNTRY: Record<string, string> = {
  1: "US",
  7: "RU",
  39: "IT",
  44: "GB",
  47: "NO",
  61: "AU",
  212: "MA",
  262: "RE",
  290: "SH",
  358: "FI",
  590: "GP",
  599: "CW",
};

export function phoneCountry(iso: string): PhoneCountry {
  const found = byIso.get(iso);
  if (!found) throw new Error(`Unknown phone country ${iso}`);
  return found;
}

export const INDIA = phoneCountry("IN");

export const PHONE_INCOMPLETE_MESSAGE = "Enter the full phone number.";

const PHONE_ALLOWED_RE = /^\+?[\d\s().-]+$/;

/** The country and national digits of a value that starts with `+`. */
function splitPlus(
  value: string,
): { country: PhoneCountry; digits: string } | null {
  const digits = value.replace(/\D/g, "");
  // No calling code is the start of another, so the first match is the one.
  for (const length of [1, 2, 3]) {
    const sharing = byCode.get(digits.slice(0, length));
    if (!sharing || digits.length < length) continue;
    const national = digits.slice(length);
    const country =
      sharing.find((item) => item.area?.test(national)) ??
      phoneCountry(MAIN_COUNTRY[sharing[0].code] ?? sharing[0].iso);
    return { country, digits: national };
  }
  return null;
}

/** National digits as typed or pasted for one country, cut to its length. */
export function nationalDigits(raw: string, country = INDIA): string {
  let digits = raw.replace(/\D/g, "");
  // The country code typed again in front of a whole number.
  if (
    digits.startsWith(country.code) &&
    digits.length >= country.code.length + country.max
  )
    digits = digits.slice(country.code.length);
  if (country.trunk === "0") digits = digits.replace(/^0+/, "");
  else if (country.trunk && digits.length > country.max)
    digits = digits.startsWith(country.trunk) ? digits.slice(1) : digits;
  // Eleven digits starting with 91 wait for the twelfth.
  const waiting =
    country === INDIA && digits.length === 11 && digits.startsWith("91");
  return waiting ? digits : digits.slice(0, country.max);
}

/** Reads a field value or a stored number: its country and national digits. */
export function readPhone(value: string): {
  country: PhoneCountry;
  digits: string;
} {
  const trimmed = value.trim();
  const split = trimmed.startsWith("+") ? splitPlus(trimmed) : null;
  if (split) return split;
  return { country: INDIA, digits: nationalDigits(trimmed) };
}

/** Groups national digits as the country writes them, whole or half typed. */
export function groupDigits(digits: string, country: PhoneCountry): string {
  const parts: string[] = [];
  let from = 0;
  country.groups.forEach((size, index) => {
    if (from >= digits.length) return;
    const last = index === country.groups.length - 1;
    parts.push(digits.slice(from, last ? undefined : from + size));
    from += size;
  });
  return parts.join(" ");
}

/**
 * Normalizes a phone number to its stored form, or returns null. A number with
 * a `+` belongs to that country; one without is Indian and may carry a leading
 * `0` or `91`. Companies and parties may hold landlines.
 */
export function toPhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || !PHONE_ALLOWED_RE.test(trimmed)) return null;
  if (trimmed.startsWith("+")) {
    const split = splitPlus(trimmed);
    if (!split) return null;
    const { country } = split;
    const digits =
      country.trunk === "0" && split.digits.length > country.max
        ? split.digits.replace(/^0/, "")
        : split.digits;
    return digits.length >= country.min && digits.length <= country.max
      ? `+${country.code}${digits}`
      : null;
  }
  let digits = trimmed.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith(INDIA.code))
    digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0"))
    digits = digits.slice(1);
  return digits.length === INDIA.max ? `+${INDIA.code}${digits}` : null;
}

/**
 * Formats a whole number as `+91 98765 43210`. Any other text is returned
 * trimmed and unchanged.
 */
export function formatPhone(value: string): string {
  const trimmed = value.trim();
  const bare = /^\d{5}[\s-]?\d{5}$/.test(trimmed);
  const stored = trimmed.startsWith("+") || bare ? toPhone(trimmed) : null;
  if (!stored) return trimmed;
  const { country, digits } = readPhone(stored);
  return `+${country.code} ${groupDigits(digits, country)}`;
}

/** Compares two phone values after normalizing both. */
export function samePhone(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const left = a?.trim() ?? "";
  const right = b?.trim() ?? "";
  if (!left && !right) return true;
  if (!left || !right) return false;
  return (toPhone(left) ?? left) === (toPhone(right) ?? right);
}

/**
 * The national digits of a typed search that looks like a phone number, so
 * `98765`, `9876543210`, `+91 98765 43210` and `09876543210` all match stored
 * numbers. Returns null when the query is not a phone-like string.
 */
export function phoneSearchTerm(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || !PHONE_ALLOWED_RE.test(trimmed)) return null;
  if (trimmed.includes(".")) return null;
  const { digits } = readPhone(toPhone(trimmed) ?? trimmed);
  return digits.length >= 3 ? digits : null;
}
