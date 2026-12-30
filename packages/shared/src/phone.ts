/**
 * Zod-free Indian phone helpers shared by the app, server, Dev mode and print
 * views. Stored numbers use `+91XXXXXXXXXX`; display always reads
 * `+91 98765 43210`.
 */

export const INDIA_CODE = "+91";

export const PHONE_INCOMPLETE_MESSAGE =
  "Enter all 10 digits of the phone number.";

const PHONE_ALLOWED_RE = /^\+?[\d\s().-]+$/;
const TEN_DIGITS_RE = /^\d{10}$/;
const FORMATTABLE_PHONE_RE = /^(?:\+91\s*)?(\d{5})[\s-]?(\d{5})$/;

/**
 * Extracts national digits for a phone input:
 * - keeps digits only
 * - drops a leading `+91`, a leading `91` once 12 or more digits are present,
 *   or leading `0`
 * - allows 11 digits starting with `91` while typing until the 12th arrives
 * - cuts every other value to at most 10 digits
 */
export function nationalDigits(raw: string): string {
  const trimmed = raw.trimStart();
  const hasPlus91 = trimmed.startsWith(INDIA_CODE);
  let digits = trimmed.replace(/\D/g, "");
  if (hasPlus91) {
    digits = digits.slice(2);
    if (digits.length > 10 && digits.startsWith("0")) {
      digits = digits.replace(/^0+/, "");
    }
    return digits.slice(0, 10);
  }
  if (digits.startsWith("91") && digits.length >= 12) {
    digits = digits.slice(2);
    if (digits.length > 10 && digits.startsWith("0")) {
      digits = digits.replace(/^0+/, "");
    }
    return digits.slice(0, 10);
  }
  if (digits.startsWith("91") && digits.length === 11) {
    return digits;
  }
  if (digits.startsWith("0")) {
    digits = digits.replace(/^0+/, "");
  }
  return digits.slice(0, 10);
}

/**
 * Normalizes an Indian phone number to `+91XXXXXXXXXX`, or returns null.
 * Accepts 10 digits alone, or with a leading `0`, `91` or `+91`. Companies
 * and parties may hold landlines, so this accepts any 10 national digits.
 */
export function toIndianPhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || !PHONE_ALLOWED_RE.test(trimmed)) return null;
  const hasPlus = trimmed.startsWith("+");
  if (hasPlus && !trimmed.startsWith(INDIA_CODE)) return null;
  let digits = trimmed.replace(/\D/g, "");
  if (hasPlus) {
    digits = digits.slice(2);
  } else if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  return TEN_DIGITS_RE.test(digits) ? `${INDIA_CODE}${digits}` : null;
}

/**
 * Formats a stored `+91` number or a bare 10-digit number as
 * `+91 98765 43210`. Any other string is returned trimmed and unchanged.
 */
export function formatPhone(value: string): string {
  const trimmed = value.trim();
  const match = FORMATTABLE_PHONE_RE.exec(trimmed);
  if (!match) return trimmed;
  return `${INDIA_CODE} ${match[1]} ${match[2]}`;
}

/**
 * Compares two phone values after normalizing Indian numbers so a stored bare
 * 10-digit number counts as the same number as `+91XXXXXXXXXX`.
 */
export function samePhone(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const left = a?.trim() ?? "";
  const right = b?.trim() ?? "";
  if (!left && !right) return true;
  if (!left || !right) return false;
  return (toIndianPhone(left) ?? left) === (toIndianPhone(right) ?? right);
}

/**
 * Normalizes a typed search query when it looks like a phone number so
 * `98765`, `9876543210`, `+91 98765 43210` and `09876543210` all match stored
 * numbers. Returns null when the query is not a phone-like string.
 */
export function phoneSearchTerm(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || !PHONE_ALLOWED_RE.test(trimmed)) return null;
  if (trimmed.includes(".")) return null;
  const normalized = toIndianPhone(trimmed);
  if (normalized) return normalized.slice(INDIA_CODE.length);
  const digits = nationalDigits(trimmed);
  return digits.length >= 3 ? digits : null;
}
