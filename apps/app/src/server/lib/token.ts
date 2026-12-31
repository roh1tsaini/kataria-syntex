/**
 * Opaque session tokens + SHA-256 hashing.
 * Only the hash is stored in SQL; the raw token is shown to the client once.
 */
import {
  LOGIN_CODE_ALPHABET,
  LOGIN_CODE_LENGTH,
} from "@kataria-syntex/shared/auth-core";

/** One encoder per isolate: `Buffer` would drag `nodejs_compat` into the Worker. */
const TEXT_ENCODER = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function generateToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    TEXT_ENCODER.encode(input),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Constant-time compare of two equal-length ASCII secrets (hex digests). */
export function timingSafeEqual(a: string, b: string): boolean {
  const ab = TEXT_ENCODER.encode(a);
  const bb = TEXT_ENCODER.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

/**
 * Uniform characters from the look-alike-free sign-in alphabet. Bytes above the
 * last full multiple of its length are redrawn, so no character is favoured.
 */
function randomCode(length: number): string {
  const size = LOGIN_CODE_ALPHABET.length;
  const max = Math.floor(256 / size) * size;
  const chars: string[] = [];
  const buf = new Uint8Array(1);
  while (chars.length < length) {
    crypto.getRandomValues(buf);
    if (buf[0] < max) chars.push(LOGIN_CODE_ALPHABET[buf[0] % size]);
  }
  return chars.join("");
}

/** A sign-in code, requested or created. Stored only as a hash. */
export function generateLoginCode(): string {
  return randomCode(LOGIN_CODE_LENGTH);
}

/**
 * QR login codes: 16 chars from a 31-char alphabet ≈ 2^79 search space,
 * making online guessing impossible while staying single-use + 10-min TTL.
 * The QR payload URL never carries the code (it carries the row id), so
 * only someone looking at the waiting device's screen can read the code: the
 * approver types its last 4 characters (or all 16 in the in-app entry form).
 */
export function generateQrLoginCode(): string {
  const parts = randomCode(16).match(/.{4}/g);
  if (!parts) throw new Error("qr_code_match_failed");
  return parts.join("-");
}

/** The one-time code that lets one AI app in: `ABCD-EFGH-JKLM`. */
export function generateAiCode(): string {
  return randomCode(12).replace(/(.{4})(?=.)/g, "$1-");
}

export function generateId(): string {
  return crypto.randomUUID();
}

/**
 * Secret half of a QR login. The waiting device keeps this to itself and must
 * present it to claim the session; only its SHA-256 is stored server-side.
 * A captured QR (screenshot, forwarded link, shoulder-surfed photo) carries
 * the request id alone and can prove nothing.
 */
export function generateQrClaimSecret(): string {
  return generateToken();
}
