/**
 * `kc:api`: the renderer's API calls, made here so there is no renderer CORS
 * and the session token never reaches renderer script.
 */
import { app, net } from "electron";
import { releaseVersion } from "@kataria-syntex/shared/semver";
import { API_ORIGIN } from "./origin";
import { readToken } from "./session-token";

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

/** Largest request body the bridge forwards, in bytes: twice the server's
 *  128 KiB JSON cap, so no legitimate call is refused. */
const MAX_BODY_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;

/** Headers the bridge owns. A renderer-supplied one would override the
 *  request's own authority, so it is dropped; main adds the bearer itself. */
const OWNED_HEADERS = new Set(["host", "origin", "cookie", "authorization"]);

type ApiRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  timeoutMs: number;
};

/** Appending the path alone trusts it: `/../` segments or an absolute address
 *  would reach the API origin outside /api/, so the result is checked. */
function apiUrl(path: string): string | null {
  try {
    const origin = new URL(API_ORIGIN);
    const target = new URL(`${API_ORIGIN}/api${path}`);
    return target.origin === origin.origin &&
      target.pathname.startsWith("/api/")
      ? target.toString()
      : null;
  } catch {
    return null;
  }
}

function parseRequest(raw: unknown): ApiRequest | null {
  if (raw === null || typeof raw !== "object") return null;
  const { path, method, headers, body, timeoutMs } = raw as Record<
    string,
    unknown
  >;
  if (typeof path !== "string" || !path.startsWith("/")) return null;
  const url = apiUrl(path);
  const verb = method === undefined ? "GET" : String(method).toUpperCase();
  if (!url || !METHODS.has(verb)) return null;
  const text = typeof body === "string" ? body : undefined;
  if (text !== undefined && Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES)
    return null;
  const kept: Record<string, string> = {};
  if (headers !== null && typeof headers === "object")
    for (const [name, value] of Object.entries(headers))
      if (typeof value === "string" && !OWNED_HEADERS.has(name.toLowerCase()))
        kept[name] = value;
  return {
    url,
    method: verb,
    headers: kept,
    // net.fetch rejects a body on GET, so it goes only where it belongs.
    body: verb === "GET" ? undefined : text,
    timeoutMs:
      typeof timeoutMs === "number" && timeoutMs > 0
        ? Math.min(timeoutMs, MAX_TIMEOUT_MS)
        : DEFAULT_TIMEOUT_MS,
  };
}

export function invalidRequest() {
  return { status: 0, body: { error: "invalid_request" }, headers: {} };
}

export async function handleApi(raw: unknown) {
  const request = parseRequest(raw);
  if (!request) return invalidRequest();
  const { url, method, headers, body, timeoutMs } = request;
  // The packaged build always announces itself: the server's version gate
  // beats anything the renderer claims.
  headers["X-App-Version"] = releaseVersion(app.getVersion());
  const token = await readToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await net.fetch(url, {
      method,
      // Bearer-only transport: without this, net.fetch keeps the login
      // Set-Cookie and replays it on every later call, a second credential the
      // keychain logout cannot reach.
      credentials: "omit",
      // A redirect must fail instead of carrying the bearer to another origin.
      redirect: "error",
      headers,
      body,
      signal: ctrl.signal,
    });
    // A body that is not JSON (a captive portal, a cut-off answer) reads as
    // null, which the renderer treats as a network error on a success status.
    const answer: unknown =
      res.status === 204 ? null : await res.json().catch(() => null);
    const authVersion = res.headers.get("X-Auth-Version");
    return {
      status: res.status,
      body: answer,
      headers: authVersion === null ? {} : { "X-Auth-Version": authVersion },
    };
  } catch {
    // Named the way the fetch transport names its own timeout, so read retries
    // skip a request that already waited.
    return {
      status: 0,
      body: { error: ctrl.signal.aborted ? "timeout" : "network_error" },
      headers: {},
    };
  } finally {
    clearTimeout(timer);
  }
}
