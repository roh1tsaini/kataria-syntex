import { INDIA, readPhone, toPhone } from "@kataria-syntex/shared/phone";

/**
 * Phone normalization for user sign-in accounts: any country's number in its
 * stored form, or null when invalid. A number without a country code is
 * Indian, and an Indian account needs a mobile number, starting with 6 to 9.
 */
export function normalizePhone(input: string): string | null {
  const normalized = toPhone(input);
  if (!normalized) return null;
  const { country, digits } = readPhone(normalized);
  return country === INDIA && !/^[6-9]/.test(digits) ? null : normalized;
}
