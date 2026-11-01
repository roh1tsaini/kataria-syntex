const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const PERIOD = 30;

function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let result = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += BASE32[(value >>> bits) & 31];
    }
  }
  if (bits) result += BASE32[(value << (5 - bits)) & 31];
  return result;
}

/** Accept canonical, unpadded uppercase Base32 secrets of 10 to 64 bytes. */
export function parseTotpSecret(secret: string): Uint8Array<ArrayBuffer> {
  if (
    secret.length < 16 ||
    secret.length > 103 ||
    !/^[A-Z2-7]+$/.test(secret)
  ) {
    throw new Error("invalid_totp_secret");
  }
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of secret) {
    value = (value << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 255);
    }
  }
  const result = new Uint8Array(bytes);
  if (result.length > 64 || encodeBase32(result) !== secret) {
    throw new Error("invalid_totp_secret");
  }
  return result;
}

export function generateTotpSecret(): string {
  return encodeBase32(crypto.getRandomValues(new Uint8Array(20)));
}

function validCounter(counter: number): boolean {
  return Number.isSafeInteger(counter) && counter >= 0;
}

/** Generate an RFC 6238 code for a time-step counter. */
export async function totpCode(
  secret: string,
  counter: number,
  digits: 6 | 8 = 6,
): Promise<string> {
  if (!validCounter(counter) || (digits !== 6 && digits !== 8))
    throw new Error("invalid_totp_parameters");
  const key = await crypto.subtle.importKey(
    "raw",
    parseTotpSecret(secret),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const message = new ArrayBuffer(8);
  new DataView(message).setBigUint64(0, BigInt(counter));
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
  const offset = digest[digest.length - 1] & 15;
  const number =
    ((digest[offset] & 127) * 0x1000000 +
      (digest[offset + 1] << 16) +
      (digest[offset + 2] << 8) +
      digest[offset + 3]) %
    10 ** digits;
  return String(number).padStart(digits, "0");
}

/** Return a newer matching counter, or null. Persist it with an atomic compare-and-set. */
export async function verifyTotp(
  secret: string,
  code: string,
  nowMs: number,
  lastAcceptedCounter: number | null,
  digits: 6 | 8 = 6,
): Promise<number | null> {
  if (
    !Number.isSafeInteger(nowMs) ||
    nowMs < 0 ||
    (lastAcceptedCounter !== null && !validCounter(lastAcceptedCounter)) ||
    (digits !== 6 && digits !== 8)
  )
    throw new Error("invalid_totp_parameters");
  if (!new RegExp(`^[0-9]{${digits}}$`).test(code)) return null;
  const current = Math.floor(nowMs / 1000 / PERIOD);
  let accepted: number | null = null;
  for (const counter of [current - 1, current, current + 1]) {
    if (!validCounter(counter)) continue;
    const expected = await totpCode(secret, counter, digits);
    let difference = 0;
    for (let i = 0; i < digits; i++)
      difference |= expected.charCodeAt(i) ^ code.charCodeAt(i);
    if (
      difference === 0 &&
      (lastAcceptedCounter === null || counter > lastAcceptedCounter)
    )
      accepted = counter;
  }
  return accepted;
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function decodeBase64url(
  value: string,
  maxLength: number,
): Uint8Array<ArrayBuffer> {
  if (!value || value.length > maxLength || !/^[A-Za-z0-9_-]+$/.test(value))
    throw new Error("invalid_encoding");
  const binary = atob(
    value.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (value.length % 4)) % 4),
  );
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (base64url(bytes) !== value) throw new Error("invalid_encoding");
  return bytes;
}

async function encryptionKey(encodedKey: string): Promise<CryptoKey> {
  const bytes = decodeBase64url(encodedKey, 43);
  if (bytes.length !== 32) throw new Error("invalid_totp_key");
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

function additionalData(ownerId: string): Uint8Array<ArrayBuffer> {
  if (!ownerId || ownerId.length > 256) throw new Error("invalid_totp_owner");
  return encoder.encode(JSON.stringify(["kataria-syntex-totp", "v1", ownerId]));
}

/** Envelope format: v1.base64url(iv).base64url(ciphertext and tag). */
export async function encryptTotpSecret(
  secret: string,
  ownerId: string,
  encodedKey: string,
): Promise<string> {
  parseTotpSecret(secret);
  const key = await encryptionKey(encodedKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: additionalData(ownerId) },
    key,
    encoder.encode(secret),
  );
  return `v1.${base64url(iv)}.${base64url(new Uint8Array(ciphertext))}`;
}

/** Reject malformed or unauthenticated envelopes with the same sanitized error. */
export async function decryptTotpSecret(
  envelope: string,
  ownerId: string,
  encodedKey: string,
): Promise<string> {
  try {
    if (envelope.length > 192) throw new Error();
    const parts = envelope.split(".");
    if (parts.length !== 3 || parts[0] !== "v1") throw new Error();
    const iv = decodeBase64url(parts[1], 16);
    const ciphertext = decodeBase64url(parts[2], 159);
    if (iv.length !== 12 || ciphertext.length < 32 || ciphertext.length > 119)
      throw new Error();
    const key = await encryptionKey(encodedKey);
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: additionalData(ownerId) },
      key,
      ciphertext,
    );
    const secret = decoder.decode(plaintext);
    parseTotpSecret(secret);
    return secret;
  } catch {
    throw new Error("invalid_totp_envelope");
  }
}

export function totpUri(secret: string, accountName: string): string {
  parseTotpSecret(secret);
  if (!accountName.trim() || accountName.length > 256)
    throw new Error("invalid_totp_account");
  const issuer = "Kataria Syntex";
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
