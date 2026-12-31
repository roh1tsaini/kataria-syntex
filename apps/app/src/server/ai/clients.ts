/**
 * AI apps introduce themselves here before a person lets them in. Nothing is
 * stored: the client id is the app's own details signed by this server, so
 * anyone may ask for one and none of it grants anything.
 */
import { array, object, string } from "zod";
import { keyedCodeHash } from "../auth/admission";
import { timingSafeEqual } from "../lib/token";

const MAX_REDIRECTS = 5;

const detailsSchema = object({
  name: string().max(80),
  redirects: array(string().max(500)).min(1).max(MAX_REDIRECTS),
});
export type AiClient = { name: string; redirects: string[] };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** `https`, this computer over `http`, or an installed app's own scheme. */
export function allowedRedirect(value: string): URL | null {
  if (value.length > 500 || /[\s\\<>"']/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.hash || url.username || url.password) return null;
  if (url.protocol === "https:") return url;
  if (url.protocol === "http:") return LOOPBACK.has(url.hostname) ? url : null;
  // An app's private scheme, such as `cursor://`. Never one a browser runs or
  // reads itself.
  return /^[a-z][a-z0-9+.-]{2,40}:$/.test(url.protocol) &&
    value.startsWith(`${url.protocol}//`) &&
    !/^(javascript|data|blob|file|ftp|about|view-source|ws|wss|intent|content|filesystem):$/.test(
      url.protocol,
    )
    ? url
    : null;
}

export const isLoopback = (url: URL) =>
  url.protocol === "http:" && LOOPBACK.has(url.hostname);

/** The same address, or the same address on this computer at another port:
 *  an app there listens on whichever port is free. */
export function redirectMatches(registered: string, asked: string): boolean {
  if (registered === asked) return true;
  const a = allowedRedirect(registered);
  const b = allowedRedirect(asked);
  return Boolean(
    a &&
    b &&
    isLoopback(a) &&
    isLoopback(b) &&
    a.hostname === b.hostname &&
    a.pathname === b.pathname &&
    a.search === b.search,
  );
}

const encode = (text: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const decode = (text: string) =>
  new TextDecoder("utf-8", { fatal: true }).decode(
    Uint8Array.from(
      atob(text.replaceAll("-", "+").replaceAll("_", "/")),
      (char) => char.charCodeAt(0),
    ),
  );

const seal = (secret: string | undefined, body: string) =>
  keyedCodeHash(secret, `ai-client:${body}`);

export async function issueClientId(
  secret: string | undefined,
  client: AiClient,
): Promise<string> {
  const body = encode(JSON.stringify(client));
  return `${body}.${await seal(secret, body)}`;
}

export async function readClientId(
  secret: string | undefined,
  clientId: string,
): Promise<AiClient | null> {
  const [body, mac, extra] = clientId.split(".");
  if (!body || !mac || extra !== undefined) return null;
  if (!timingSafeEqual(mac, await seal(secret, body))) return null;
  try {
    return detailsSchema.parse(JSON.parse(decode(body)));
  } catch {
    return null;
  }
}

const registrationSchema = object({
  client_name: string().trim().max(200).optional(),
  redirect_uris: array(string()).min(1).max(MAX_REDIRECTS),
});

/** Dynamic client registration (RFC 7591). Null when nothing usable was sent. */
export async function registerClient(
  secret: string | undefined,
  body: unknown,
) {
  const parsed = registrationSchema.safeParse(body);
  if (!parsed.success) return null;
  const redirects = parsed.data.redirect_uris;
  if (!redirects.every((uri) => allowedRedirect(uri))) return null;
  const name =
    parsed.data.client_name
      ?.replace(/[^\p{L}\p{N}\p{P}\p{Zs}]/gu, "")
      .slice(0, 80)
      .trim() || "AI app";
  return {
    client_id: await issueClientId(secret, { name, redirects }),
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: name,
    redirect_uris: redirects,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}
