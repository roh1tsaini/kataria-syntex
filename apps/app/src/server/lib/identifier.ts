import { normalizePhone } from "./phone";

/**
 * Staff identifiers have disjoint formats so a submitted value resolves to
 * at most one identifier type. Phones normalize to E.164; text identifiers
 * are trimmed and lowercased before lookup.
 */
export type IdentifierType = "username" | "phone" | "email";

export type Identifier = {
  type: IdentifierType;
  value: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_INPUT_RE = /^[+()\d\s.-]+$/;
const USERNAME_RE = /^[a-z][a-z0-9._-]{2,31}$/;

export function normalizeUsername(input: string): string | null {
  const username = input.trim().toLowerCase();
  return USERNAME_RE.test(username) ? username : null;
}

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
  const username = normalizeUsername(trimmed);
  return username ? { type: "username", value: username } : null;
}
