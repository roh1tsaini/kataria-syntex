import { normalizePhone } from "./phone";

/**
 * A user signs in with a mobile number or an email address. The two formats
 * are disjoint, so one lookup column is enough; anything else is rejected.
 */
type IdentifierType = "phone" | "email";

export type Identifier = {
  type: IdentifierType;
  value: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_INPUT_RE = /^[+()\d\s.-]+$/;

export function normalizeEmail(input: string): string | null {
  const email = input.trim().toLowerCase();
  return email.length <= 200 && EMAIL_RE.test(email) ? email : null;
}

export function detectIdentifier(input: string): Identifier | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (trimmed.includes("@")) {
    const email = normalizeEmail(trimmed);
    return email ? { type: "email", value: email } : null;
  }
  if (PHONE_INPUT_RE.test(trimmed)) {
    const phone = normalizePhone(trimmed);
    return phone ? { type: "phone", value: phone } : null;
  }
  return null;
}
