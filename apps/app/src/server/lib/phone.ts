import { INDIA_CODE, toIndianPhone } from "@kataria-syntex/shared/phone";

/**
 * Indian mobile normalization for user sign-in accounts.
 * Accepts 10 digits (alone or with a leading 0, 91 or +91) starting with 6 to 9.
 * Returns +91XXXXXXXXXX or null when invalid.
 */
export function normalizePhone(input: string): string | null {
  const normalized = toIndianPhone(input);
  if (!normalized) return null;
  const national = normalized.slice(INDIA_CODE.length);
  return /^[6-9]/.test(national) ? normalized : null;
}
