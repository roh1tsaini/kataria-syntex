import { AuthFlowError } from "./errors";

/**
 * Encrypted view of a live sign-in code, readable only by the owner-only
 * code listing. The key derivation (salt and info) is unchanged from the
 * retired staff-login-crypto module so codes encrypted before the unified
 * login rollout still decrypt; only the exported names changed.
 *
 * Owner codes are never stored encrypted anywhere: they exist only as a
 * hash and reach the owner through the private delivery path.
 */

const encoder = new TextEncoder();
function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
function decode(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error();
  const bytes = Uint8Array.from(
    atob(
      value.replace(/-/g, "+").replace(/_/g, "/") +
        "=".repeat((4 - (value.length % 4)) % 4),
    ),
    (char) => char.charCodeAt(0),
  );
  if (encode(bytes) !== value) throw new Error();
  return bytes;
}
async function key(material: string | undefined) {
  try {
    if (!material || material.length !== 43) throw new Error();
    const bytes = decode(material);
    if (bytes.length !== 32) throw new Error();
    const source = await crypto.subtle.importKey("raw", bytes, "HKDF", false, [
      "deriveKey",
    ]);
    return await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: encoder.encode("kataria-syntex:auth:v1"),
        info: encoder.encode("staff-login-code"),
      },
      source,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  } catch {
    throw new AuthFlowError("auth_not_ready", 503);
  }
}

/** Request-bound, purpose-separated encryption lets only authorized owner views recover a live code. */
export async function sealLoginCode(
  code: string,
  requestId: string,
  material: string | undefined,
) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(requestId) },
    await key(material),
    encoder.encode(code),
  );
  return `v1.${encode(iv)}.${encode(new Uint8Array(ciphertext))}`;
}

export async function openLoginCode(
  envelope: string,
  requestId: string,
  material: string | undefined,
) {
  try {
    if (envelope.length > 128) throw new Error();
    const [version, nonce, ciphertext, extra] = envelope.split(".");
    if (version !== "v1" || !nonce || !ciphertext || extra !== undefined)
      throw new Error();
    const iv = decode(nonce);
    if (iv.length !== 12) throw new Error();
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(requestId) },
      await key(material),
      decode(ciphertext),
    );
    const code = new TextDecoder().decode(plaintext);
    if (!/^\d{8}$/.test(code)) throw new Error();
    return code;
  } catch {
    throw new AuthFlowError("auth_not_ready", 503);
  }
}
