/**
 * Shell-agnostic API client.
 * The adapter supplies request credentials and can override fetch.
 */

import { hasUpdateFloor } from "@kataria-syntex/shared/semver";
import {
  isStockOperationReference,
  type StockOperationReference,
} from "@kataria-syntex/shared/stock-operation-core";
import { core, type CoreStorage, type PlatformAdapter } from "./adapter";
import { randomId } from "./id";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    /** The error's body, for the few codes that say more than their name. */
    public readonly body?: unknown,
  ) {
    super(code);
  }

  /**
   * True when the response is a transport-level failure: offline, a failed
   * IPC bridge call, or a proxy reporting a dead upstream (502/504). This does
   * not prove the request never reached the server: a write may have committed
   * before its acknowledgement was lost, so callers must reconcile uncertain
   * writes instead of assuming they failed.
   */
  get isNetworkError(): boolean {
    return (
      this.code === "network_error" ||
      this.code === "timeout" ||
      ((this.status === 502 || this.status === 504) &&
        this.code === `http_${this.status}`)
    );
  }
}

/**
 * Late-bound hooks so session changes and 426 update_required can be handled
 * without a circular import (the auth and updates stores wire them at boot).
 */
let onUpdateRequired: ((minVersion: string) => void) | null = null;
let onAuthChanged: ((version: number, session: unknown) => void) | null = null;
let onForbidden: (() => void) | null = null;
let onUnauthorized: ((session: unknown) => void) | null = null;
let authVersionContext: () => number | null = () => null;
/**
 * Identity of the session a request is sent under. An auth-version change
 * must ignore an answer that a newer sign-in or sign-out supersedes; a dead
 * session must not, so its answer carries this value and only a real session
 * change can invalidate it.
 */
let sessionContext: (() => unknown) | null = null;
export function setAuthHandlers(handlers: {
  authChanged: (version: number, session: unknown) => void;
  forbidden: () => void;
  authVersion: () => number | null;
  unauthorized: (session: unknown) => void;
  session?: () => unknown;
}): void {
  onAuthChanged = handlers.authChanged;
  onForbidden = handlers.forbidden;
  authVersionContext = handlers.authVersion;
  onUnauthorized = handlers.unauthorized;
  sessionContext = handlers.session ?? null;
}

/**
 * Auth flows that answer 401 when the credential the caller just submitted is
 * wrong: a bad code, a stale ticket. None of them says anything about the
 * session this device already holds, so they must never end it. These are the
 * pre-authentication endpoints only: `/auth/login/start`, `/auth/login/claim`,
 * `/auth/qr/start` and `/auth/qr/status` are reached before a session exists.
 * Authenticated routes such as `/auth/qr/info` and `/auth/qr/approve` are
 * deliberately absent: a 401 there means the session itself is dead.
 * `/auth/me` and `/auth/logout` are the other two exceptions: the auth store
 * reconciles both itself.
 */
const LOGIN_FLOW_PATHS = [
  "/auth/config",
  "/auth/login/start",
  "/auth/login/claim",
  "/auth/qr/start",
  "/auth/qr/status",
];

/**
 * A 401 from a session-scoped route means the server no longer honours this
 * session; a 401 from a login flow only means that attempt failed.
 */
function unauthorizedMeansSessionDeath(path: string, status: number): boolean {
  if (status !== 401) return false;
  if (path === "/auth/me" || path === "/auth/logout") return false;
  return !LOGIN_FLOW_PATHS.some((p) => path === p || path.startsWith(p));
}
export function setUpdateRequiredHandler(
  fn: (minVersion: string) => void,
): void {
  onUpdateRequired = fn;
}

function reconcileAuthVersion(headers: Headers, session: unknown): void {
  const raw = headers.get("X-Auth-Version");
  if (raw === null) return;
  const version = Number(raw);
  if (!Number.isSafeInteger(version) || version < 1) return;
  const current = authVersionContext();
  if (current === null || current === version) return;
  onAuthChanged?.(version, session);
}

/** Extracts the force-update floor from a 426 body and raises the dialog.
 * The sentinel (no breaking change shipped) is truthy as a string, so filter
 * it here too, so a malformed body can never raise the dialog. */
function raiseUpdateRequired(data: unknown): void {
  if (!onUpdateRequired) return;
  const raw =
    data !== null && typeof data === "object" && "minVersion" in data
      ? (data as { minVersion: unknown }).minVersion
      : undefined;
  if (typeof raw === "string" && hasUpdateFloor(raw)) onUpdateRequired(raw);
}

/** Absolute API origin, "" means same-origin (web dev proxy). */
export function apiOrigin(): string {
  return core().apiBaseUrl;
}

const FINGERPRINT_KEY = "auth.deviceFingerprint";

/**
 * A stable installation ID lets the server track and revoke sessions per
 * device. Persist it in the adapter's storage.
 */
function deviceFingerprint(storage: CoreStorage): string | null {
  try {
    let fp = storage.get(FINGERPRINT_KEY);
    if (!fp) {
      fp = randomId();
      storage.set(FINGERPRINT_KEY, fp);
    }
    return fp;
  } catch {
    return null;
  }
}

async function clientHeaders(
  adapter: PlatformAdapter,
): Promise<Record<string, string>> {
  const headers = await adapter.requestHeaders?.();
  const fp = deviceFingerprint(adapter.storage);
  return {
    ...headers,
    "X-App-Version": adapter.appVersion,
    ...(fp ? { "X-Device-Fingerprint": fp } : {}),
  };
}

/**
 * Transport-level failure (server unreachable, or the request's own timeout
 * fired) → ApiError(0, code). "timeout" stays a network error for write
 * reconciliation, but reads can tell it apart and skip the silent retry:
 * a dropped packet fails fast, a timed-out read already waited once.
 */
function networkError(
  code: "network_error" | "timeout" = "network_error",
): ApiError {
  return new ApiError(0, code);
}

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Fixed operation-reference headers for a write. Validation runs before any
 * transport, token or storage access. The caller owns the reference and must
 * reuse it for an explicit retry; this client never generates or refreshes it.
 */
function stockOperationHeaders(
  method: string,
  operation: StockOperationReference | undefined,
): Record<string, string> {
  if (operation === undefined) return {};
  if (
    !isStockOperationReference(operation) ||
    !WRITE_METHODS.has(method.toUpperCase())
  )
    throw new ApiError(400, "invalid_request");
  return {
    "X-Operation-Id": operation.id,
    "X-Operation-Created-At": operation.createdAt,
  };
}

/**
 * One classifier for both transports: Electron's IPC bridge and fetch
 * must agree on what counts as success, an API error, or a network failure.
 */
function classify<T>(status: number, body: unknown): T {
  if (status < 200 || status >= 300) {
    let code = `http_${status}`;
    if (body !== null && typeof body === "object" && "error" in body) {
      const err = (body as { error: unknown }).error;
      if (typeof err === "string" && err) code = err;
    }
    if (status === 426 || code === "update_required") raiseUpdateRequired(body);
    throw new ApiError(status, code, body);
  }
  if (status === 204) return undefined as T;
  // A 2xx with an empty/HTML body (captive portal, truncated response) must
  // classify as a network error rather than crashing on an unexpected null body.
  if (body === null || body === undefined) throw networkError();
  return body as T;
}

export async function api<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    timeoutMs?: number;
    signal?: AbortSignal;
    operation?: StockOperationReference;
  } = {},
): Promise<T> {
  const {
    method = "GET",
    body,
    timeoutMs = 30_000,
    operation,
    signal,
  } = options;
  const operationHeaderValues = stockOperationHeaders(method, operation);
  const a = core();
  // Captured before the first await: a 401 or auth-version change answers the
  // session this request was sent under, however many reconciles happen while
  // it is in flight.
  const session = sessionContext?.();
  let headers: Record<string, string>;
  try {
    headers = { ...(await clientHeaders(a)), ...operationHeaderValues };
  } catch {
    throw networkError();
  }

  if (a.transport) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    let res: { status: number; body: unknown; headers: Record<string, string> };
    try {
      const transport = a.transport(path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        timeoutMs,
      });
      if (signal) {
        let abort: (() => void) | undefined;
        const cancelled = new Promise<never>((_, reject) => {
          abort = () => reject(new DOMException("Aborted", "AbortError"));
          signal.addEventListener("abort", abort, { once: true });
          if (signal.aborted) abort();
        });
        try {
          res = await Promise.race([transport, cancelled]);
        } finally {
          if (abort) signal.removeEventListener("abort", abort);
        }
      } else res = await transport;
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    } catch (error) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      throw networkError();
    }
    // Before classify throws: a dead session must be dropped even when the
    // caller swallows the error.
    if (unauthorizedMeansSessionDeath(path, res.status))
      onUnauthorized?.(session);
    else if (path !== "/auth/me") {
      reconcileAuthVersion(new Headers(res.headers), session);
      if (res.status === 403) onForbidden?.();
    }
    return classify<T>(res.status, res.body);
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${a.apiBaseUrl}/api${path}`, {
      method,
      credentials: a.fetchCredentials ?? "same-origin",
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: signal ? AbortSignal.any([ctrl.signal, signal]) : ctrl.signal,
    });
  } catch {
    // A caller's own abort is not a network failure. Reporting it as one shows
    // an offline message and invites a retry for work the caller cancelled.
    // The internal timeout aborts a different signal; it classifies as
    // "timeout" so read retries skip a request that already waited in full.
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    throw networkError(ctrl.signal.aborted ? "timeout" : "network_error");
  } finally {
    clearTimeout(timer);
  }

  if (unauthorizedMeansSessionDeath(path, res.status))
    onUnauthorized?.(session);
  else if (path !== "/auth/me") {
    reconcileAuthVersion(res.headers, session);
    if (res.status === 403) onForbidden?.();
  }
  if (res.status === 204) return undefined as T;
  let resBody: unknown;
  try {
    resBody = await res.json();
  } catch {
    // Unparseable body: on a 2xx that's a captive portal / truncated
    // response, so classify it as a network error. On an error status it's just a
    // non-JSON error body; classify keeps the http_ fallback code.
    if (res.ok) throw networkError();
    return classify<T>(res.status, undefined);
  }
  return classify<T>(res.status, resBody);
}
