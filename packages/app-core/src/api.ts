/**
 * Shell-agnostic API client.
 * Transport: the adapter's Electron IPC bridge when present, plain fetch
 * everywhere else (web uses the HttpOnly cookie; Android sends the persisted
 * Bearer token). Auth and error-code rules are identical on every shell.
 */

import { DEVICE_LABELS, hasUpdateFloor } from "@kataria-syntex/shared";
import { parseUserRole, type UserRole } from "@kataria-syntex/shared";
import {
  stockOperationReferenceSchema,
  type StockOperationReference,
} from "@kataria-syntex/shared";
import { core } from "./adapter";
import { randomId } from "./id";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(code);
  }

  /**
   * True when the response is a transport-level failure — offline, a failed
   * IPC bridge call, or a proxy reporting a dead upstream (502/504). This does
   * not prove the request never reached the server: a write may have committed
   * before its acknowledgement was lost, so callers must reconcile uncertain
   * writes instead of assuming they failed.
   */
  get isNetworkError(): boolean {
    return (
      this.code === "network_error" ||
      ((this.status === 502 || this.status === 504) &&
        this.code === `http_${this.status}`)
    );
  }
}

/**
 * Late-bound hook so a 426 update_required raises the blocking update dialog
 * without a circular import (the updates store wires it at boot).
 */
let onUpdateRequired: ((minVersion: string) => void) | null = null;
let onPermission:
  | ((
      role: UserRole,
      version: number,
      context: number,
      workRoleVersion: number,
    ) => void)
  | null = null;
let onForbidden: (() => void) | null = null;
let permissionContext: () => number = () => 0;
export function setPermissionHandlers(
  permission: (
    role: UserRole,
    version: number,
    context: number,
    workRoleVersion: number,
  ) => void,
  forbidden: () => void,
  context: () => number,
): void {
  onPermission = permission;
  onForbidden = forbidden;
  permissionContext = context;
}
export function setUpdateRequiredHandler(
  fn: (minVersion: string) => void,
): void {
  onUpdateRequired = fn;
}

function reconcileAuthority(headers: Headers, context: number) {
  const role = parseUserRole(headers.get("X-User-Role"));
  const rawVersion = headers.get("X-Permission-Version");
  const rawWorkVersion = headers.get("X-Work-Role-Version");
  if (rawVersion === null || rawWorkVersion === null) return;
  const version = Number(rawVersion);
  const workVersion = Number(rawWorkVersion);
  if (
    role &&
    Number.isSafeInteger(version) &&
    version >= 1 &&
    Number.isSafeInteger(workVersion) &&
    workVersion >= 0
  )
    onPermission?.(role, version, context, workVersion);
}

/** Extracts the force-update floor from a 426 body and raises the dialog.
 * The sentinel (no breaking change shipped) is truthy as a string — filter
 * it here too, so a malformed body can never raise the dialog. */
function raiseUpdateRequired(data: unknown): void {
  if (!onUpdateRequired) return;
  const raw =
    data !== null && typeof data === "object" && "minVersion" in data
      ? (data as { minVersion: unknown }).minVersion
      : undefined;
  if (typeof raw === "string" && hasUpdateFloor(raw)) onUpdateRequired(raw);
}

/** Absolute API origin — "" means same-origin (web dev proxy). */
export function apiOrigin(): string {
  return core().apiBaseUrl;
}

const FINGERPRINT_KEY = "auth.deviceFingerprint";

/**
 * A stable per-browser installation id, persisted in adapter storage. Sent
 * on every web request so the server can give each physical machine its own
 * device row (otherwise every web login reuses one "Web browser" device and
 * revoking it kills every browser's session at once).
 */
function deviceFingerprint(): string | null {
  try {
    let fp = core().storage.get(FINGERPRINT_KEY);
    if (!fp) {
      fp = randomId();
      core().storage.set(FINGERPRINT_KEY, fp);
    }
    return fp;
  } catch {
    return null;
  }
}

function deviceHeaders(): Record<string, string> {
  const a = core();
  // Version gate: every client announces its build (the Electron main process
  // overrides with the packaged app.getVersion() for the desktop shell).
  const fp = deviceFingerprint();
  const version: Record<string, string> = {
    "X-App-Version": a.appVersion,
    ...(fp ? { "X-Device-Fingerprint": fp } : {}),
  };
  if (a.host === "electron")
    return {
      ...version,
      "X-Platform": "desktop",
      "X-Device-Label": DEVICE_LABELS.desktop,
    };
  if (a.host === "android")
    return {
      ...version,
      "X-Platform": "android",
      "X-Device-Label": DEVICE_LABELS.android,
    };
  return { ...version, "X-Platform": "web" };
}

/** Network-level failure (server unreachable) → ApiError(0, "network_error"). */
function networkError(): ApiError {
  return new ApiError(0, "network_error");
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
  const parsed = stockOperationReferenceSchema.safeParse(operation);
  if (!parsed.success || !WRITE_METHODS.has(method.toUpperCase()))
    throw new ApiError(400, "invalid_request");
  return {
    "X-Operation-Id": parsed.data.id,
    "X-Operation-Created-At": parsed.data.createdAt,
  };
}

/**
 * One classifier for both transports — Electron's IPC bridge and fetch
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
    throw new ApiError(status, code);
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
    token?: string;
    timeoutMs?: number;
    operation?: StockOperationReference;
  } = {},
): Promise<T> {
  const {
    method = "GET",
    body,
    token,
    timeoutMs = 30_000,
    operation,
  } = options;
  const operationHeaderValues = stockOperationHeaders(method, operation);
  const a = core();
  const context = permissionContext();

  // Electron routes API calls through the main-process net.fetch bridge —
  // no renderer CORS, no cookie flags, no Node in the renderer. The main
  // process attaches the keychain token itself, so skip the read here.
  if (a.transport) {
    let res: { status: number; body: unknown; headers: Record<string, string> };
    try {
      res = await a.transport(path, {
        method,
        headers: { ...deviceHeaders(), ...operationHeaderValues },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        timeoutMs,
      });
    } catch {
      throw networkError();
    }
    if (path !== "/auth/me")
      reconcileAuthority(new Headers(res.headers), context);
    if (res.status === 403 && path !== "/auth/me") onForbidden?.();
    return classify<T>(res.status, res.body);
  }

  // The Android app authenticates via the persisted Bearer token; web uses
  // the HttpOnly cookie. An explicit `token` always wins.
  const resolvedToken = token ?? (await a.readToken());
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${a.apiBaseUrl}/api${path}`, {
      method,
      // Non-web hosts have no cookie — omit credentials so the client never
      // tries to send cross-origin cookie flags.
      credentials: a.host === "web" ? "include" : "omit",
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(resolvedToken ? { Authorization: `Bearer ${resolvedToken}` } : {}),
        ...deviceHeaders(),
        ...operationHeaderValues,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch {
    throw networkError();
  } finally {
    clearTimeout(timer);
  }

  if (path !== "/auth/me") reconcileAuthority(res.headers, context);
  if (res.status === 403 && path !== "/auth/me") onForbidden?.();
  if (res.status === 204) return undefined as T;
  let resBody: unknown;
  try {
    resBody = await res.json();
  } catch {
    // Unparseable body: on a 2xx that's a captive portal / truncated
    // response — classify as a network error. On an error status it's just a
    // non-JSON error body; classify keeps the http_ fallback code.
    if (res.ok) throw networkError();
    return classify<T>(res.status, undefined);
  }
  return classify<T>(res.status, resBody);
}
