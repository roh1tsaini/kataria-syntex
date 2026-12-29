import { literal, number, object, string } from "zod";
import type { Context } from "hono";
import type { AuthEnv } from "../routes/auth-shared";
import { readBoundedJson } from "../lib/http-json";
import { sha256Hex, timingSafeEqual } from "../lib/token";
import { AuthFlowError } from "./errors";

const TICKET_MS = 10 * 60_000;
const encoder = new TextEncoder();
// One derived key per purpose and isolate; a changed binding replaces it.
const keyCache = new Map<string, { source: string; key: CryptoKey }>();
const ticketSchema = object({
  v: literal(1),
  context: string().min(1).max(128),
  hash: string().regex(/^[a-f0-9]{64}$/),
  installation: string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  expires: number().int().positive(),
}).strict();
function encode(value: Uint8Array) {
  return btoa(String.fromCharCode(...value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
function decode(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid_encoding");
  const raw = atob(
    value.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (value.length % 4)) % 4),
  );
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  if (encode(bytes) !== value) throw new Error("invalid_encoding");
  return bytes;
}
/** Separate keys per purpose from the one server secret. No secret, no sign-in. */
async function derivedKey(value: string | undefined, purpose: string) {
  try {
    if (!value || value.length !== 43) throw new Error();
    const cached = keyCache.get(purpose);
    if (cached?.source === value) return cached.key;
    const material = decode(value);
    if (material.length !== 32) throw new Error();
    const source = await crypto.subtle.importKey(
      "raw",
      material,
      "HKDF",
      false,
      ["deriveKey"],
    );
    const key = await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: encoder.encode("threads:auth:v1"),
        info: encoder.encode(purpose),
      },
      source,
      { name: "HMAC", hash: "SHA-256", length: 256 },
      false,
      ["sign", "verify"],
    );
    // No key material enters a response or log.
    keyCache.set(purpose, { source: value, key });
    return key;
  } catch {
    throw new AuthFlowError("auth_not_ready", 503);
  }
}

const signingKey = (value: string | undefined) =>
  derivedKey(value, "pending-login-admission");

export async function assertLoginConfiguration(
  key: string | undefined,
): Promise<void> {
  await signingKey(key);
}

/**
 * Hash for a short code that has no client secret beside it: without the server
 * key a leaked database row cannot be guessed offline.
 */
export async function keyedCodeHash(
  secret: string | undefined,
  message: string,
): Promise<string> {
  const mac = await crypto.subtle.sign(
    "HMAC",
    await derivedKey(secret, "created-login-code"),
    encoder.encode(message),
  );
  return Array.from(new Uint8Array(mac), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** Admission tickets bound polling to a recently issued request; they never grant a session. */
export async function issueLoginTicket(
  context: string,
  claimSecret: string,
  installation: string,
  key: string | undefined,
  now = Date.now(),
) {
  const parsed = ticketSchema.parse({
    v: 1,
    context,
    hash: await sha256Hex(claimSecret),
    installation,
    expires: now + TICKET_MS,
  });
  const body = encode(encoder.encode(JSON.stringify(parsed)));
  const mac = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      await signingKey(key),
      encoder.encode(body),
    ),
  );
  return `${body}.${encode(mac)}`;
}

export async function verifyLoginTicket(
  ticket: string,
  context: string,
  claimSecret: string,
  installation: string | undefined,
  key: string | undefined,
  now = Date.now(),
): Promise<boolean> {
  if (
    ticket.length > 1400 ||
    !installation ||
    !/^[A-Za-z0-9_-]{43}$/.test(claimSecret)
  )
    return false;
  const parts = ticket.split(".");
  if (parts.length !== 2 || parts[0].length > 1024 || parts[1].length !== 43)
    return false;
  const keyMaterial = await signingKey(key);
  try {
    if (
      !(await crypto.subtle.verify(
        "HMAC",
        keyMaterial,
        decode(parts[1]),
        encoder.encode(parts[0]),
      ))
    )
      return false;
    const parsed = ticketSchema.safeParse(
      JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(decode(parts[0])),
      ),
    );
    return (
      parsed.success &&
      parsed.data.context === context &&
      parsed.data.installation === installation &&
      timingSafeEqual(parsed.data.hash, await sha256Hex(claimSecret)) &&
      parsed.data.expires > now &&
      parsed.data.expires <= now + TICKET_MS
    );
  } catch {
    return false;
  }
}

/** Browser challenges are an extra abuse filter. Native-looking headers never grant API permissions. */
export async function verifyBrowserChallenge(
  c: Context<AuthEnv>,
  token: string | undefined,
): Promise<void> {
  const requestOrigin = new URL(c.req.url);
  const browser =
    c.req.header("origin") === requestOrigin.origin ||
    c.req.header("x-platform") === "web" ||
    ["same-origin", "same-site"].includes(c.req.header("sec-fetch-site") ?? "");
  if (!browser) return;
  if (!token || token.length > 2048)
    throw new AuthFlowError("turnstile_required", 403);
  if (!c.env.TURNSTILE_SECRET_KEY || !c.env.TURNSTILE_SITE_KEY)
    throw new AuthFlowError("auth_not_ready", 503);
  try {
    const response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        body: new URLSearchParams({
          secret: c.env.TURNSTILE_SECRET_KEY,
          response: token,
          remoteip: c.req.header("cf-connecting-ip") ?? "",
          idempotency_key: crypto.randomUUID(),
        }),
        signal: AbortSignal.timeout(5000),
        // Workers reject "error"; a redirect answer fails the ok check below.
        redirect: "manual",
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error();
    }
    const result = await readBoundedJson(response);
    if (
      !result ||
      typeof result !== "object" ||
      !("success" in result) ||
      result.success !== true ||
      !("hostname" in result) ||
      result.hostname !== requestOrigin.hostname ||
      !("action" in result) ||
      result.action !== "app_login"
    )
      throw new Error();
  } catch {
    throw new AuthFlowError("turnstile_failed", 403);
  }
}
