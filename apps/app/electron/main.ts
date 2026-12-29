/**
 * Electron main process: threads. desktop shell.
 *
 * Security posture (Electron best practices):
 * - contextIsolation always on, nodeIntegration off, sandboxed preload
 * - renderer talks ONLY to the tiny `window.desktop` bridge (see preload.ts)
 * - session tokens live encrypted in the OS keychain via safeStorage,
 *   never in localStorage and never exposed to the renderer in plaintext
 *   beyond the single round-trip over IPC
 * - API calls happen here (net.fetch): no renderer CORS, one place for
 *   credentials handling
 * - external links open in the OS browser; in-window navigation away from
 *   the app is blocked
 * - the desktop-only WhatsApp tab (whatsapp/window.ts) runs official
 *   WhatsApp Web in one sandboxed session per account with no preload; only
 *   the app-owned attach card gets a narrow bridge
 */
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  Tray,
  nativeTheme,
  net,
  powerMonitor,
  protocol,
  safeStorage,
  shell,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
} from "electron";
import { join, sep, extname } from "node:path";
import { pathToFileURL } from "node:url";
import {
  readFile,
  writeFile,
  rename,
  rm,
  unlink,
  stat,
} from "node:fs/promises";
import {
  freshResume,
  loadDesktopState,
  flushDesktopState,
  saveDesktopState,
  trackWindow,
  visibleBounds,
  type DesktopState,
} from "./state";
import { APP_BRAND } from "@kataria-syntex/shared/business";
import { isPrintPaper } from "@kataria-syntex/shared/print-paper";
import { releaseVersion } from "@kataria-syntex/shared/semver";
import { APP_PERMISSIONS_POLICY } from "../src/permissions-policy";
import { initUpdater, type AppIdle } from "./updater";
import {
  getStartupSettings,
  repairStartupEntry,
  setStartupOpenAtLogin,
  wasStartedWithSystem,
} from "./startup";
import { STARTUP_ARG } from "./startup-support";
import { WHATSAPP_IPC_CHANNELS } from "./whatsapp/types";

// Resolve the data folder before the brand name is set for menus and dialogs:
// the brand ends in a dot, which is not a safe Windows folder name.
const userDataDir = app.getPath("userData");
app.setName(APP_BRAND.name);
app.setPath("userData", userDataDir);

/** The desktop shell denies camera outright: scanning is phone-only. The
 *  shared policy keeps `camera=(self)` for Android WebView and phone web;
 *  here it becomes `camera=()` so the renderer never exposes camera access. */
const DESKTOP_PERMISSIONS_POLICY = APP_PERMISSIONS_POLICY.replace(
  "camera=(self)",
  "camera=()",
);

// The packaged SPA must not load from file://: Chromium blocks ES-module
// scripts (CORS, null origin) and CSP 'self' matches nothing there, leaving
// a black window. A privileged custom scheme gives the renderer a real
// origin; the handler in whenReady serves dist/ under app://bundle/*.
protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    // `codeCache` keeps V8's compiled JS for the app's chunks on disk: without
    // it Chromium compiles every script again on each launch, which shows up as
    // a slower first paint after every start.
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      codeCache: true,
    },
  },
]);

const DEV = process.env.KC_DEV === "1" && !app.isPackaged;
// Local Vite dev server origin. Dev mode sets KC_DEV_ORIGIN to its own port.
const DEV_ORIGIN = process.env.KC_DEV_ORIGIN ?? "http://localhost:1420";
// Baked at build time from APP_URL via electron/build.ts (--define
// KC_API_ORIGIN); dev overrides with localhost. A packaged build without the
// define must fail loudly: a placeholder origin would silently dead-end
// every API call.
const API_ORIGIN =
  process.env.KC_API_ORIGIN ?? (DEV ? "http://localhost:3000" : "");
if (!DEV && !API_ORIGIN.startsWith("https://")) {
  throw new Error(
    "KC_API_ORIGIN missing, so rebuild the desktop bundle via electron/build.ts",
  );
}

// Runtime paths only: Bun's bundler replaces __dirname with the build
// machine's source directory, which is fiction once the app is installed.
// getAppPath() is resources/app.asar when packaged, apps/app in dev.
const APP_ROOT = app.getAppPath();

/** The single shell window: window-control IPC operates on this. */
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
// Closing the window hides it, so the next open reuses the warm renderer.
// Only an explicit Quit or update path may destroy it.
let quitting = false;

/** Geometry + theme from the last session; onReady() fills it before the
 *  first window is created. */
let initialState: DesktopState = {};

/** The background the shell already paints, so a repeated theme report from
 *  the renderer writes nothing and repaints nothing. */
let lastThemeBackground: string | null = null;

/** The `--card` the renderer last reported: the canvas behind WhatsApp's
 *  first paint. Kept here because the WhatsApp module may not be loaded when
 *  the report arrives; it reads this through the host's cardColor(). */
let lastCardBackground: string | null = null;

// ── WhatsApp tab, loaded on first use ───────────────────────────────────────
// The desktop WhatsApp tab is a second renderer plus ~3,100 lines of main
// process code. A launch that only signs in and shows the dashboard needs
// neither, so the module is imported when the tab is presented or the warm
// guest starts (spec.md:1037) and not before.

type WhatsAppModule = typeof import("./whatsapp/window");

let wa: WhatsAppModule | null = null;
let waLoading: Promise<WhatsAppModule> | null = null;

/** The shell side of the WhatsApp module's host contract. */
function whatsAppHost() {
  const appOrigin = DEV ? DEV_ORIGIN : "app://bundle";
  return {
    appPageUrl: (page: string) => `${appOrigin}/${page}`,
    preloadDir: join(APP_ROOT, "dist-electron", "whatsapp"),
    dataDir: app.getPath("userData"),
    devTools: DEV,
    getWindow: () => mainWindow,
    // Until the renderer reports its `--card`, the default card colors.
    cardColor: () =>
      lastCardBackground ??
      (nativeTheme.shouldUseDarkColors ? "#1b1b1d" : "#ffffff"),
    isTrustedAppSender: isTrustedSender,
  };
}

/** Imports the WhatsApp module once and initializes it. A failed load is
 *  forgotten so the next call retries. */
function loadWhatsApp(): Promise<WhatsAppModule> {
  waLoading ??= import("./whatsapp/window")
    .then((mod) => {
      // The forwarders exist only to bridge the load: the module registers
      // its own handlers in initWhatsApp, so ours are dropped first (a
      // channel cannot be registered twice). Any call already awaiting the
      // load still answers through callWhatsAppIpc.
      for (const channel of WHATSAPP_IPC_CHANNELS)
        ipcMain.removeHandler(channel);
      try {
        mod.initWhatsApp(whatsAppHost());
      } catch (error) {
        // Nothing usable initialized: put the forwarders back so the next call
        // retries the load instead of finding no handler at all. Init can fail
        // after registering some of its own handlers, so every channel is
        // cleared first: a second `handle` on one throws "second handler for
        // …" and would replace the real failure.
        for (const channel of WHATSAPP_IPC_CHANNELS)
          ipcMain.removeHandler(channel);
        registerWhatsAppIpc();
        throw error;
      }
      wa = mod;
      return mod;
    })
    .catch((error: unknown) => {
      waLoading = null;
      throw error;
    });
  return waLoading;
}

/** Every WhatsApp channel is registered here, at launch, and forwards once
 *  the module is loaded, so the renderer never talks to a missing handler. */
function registerWhatsAppIpc(): void {
  for (const channel of WHATSAPP_IPC_CHANNELS) {
    ipcMain.handle(
      channel,
      async (event: IpcMainInvokeEvent, ...args: unknown[]) => {
        let mod: WhatsAppModule;
        try {
          mod = await loadWhatsApp();
        } catch (error) {
          console.error("whatsapp_load_failed", channel, error);
          throw new Error("whatsapp_unavailable");
        }
        return mod.callWhatsAppIpc(channel, event, ...args);
      },
    );
  }
}

// ── Origin & sender guards ──────────────────────────────────────────────────
// One place decides what counts as "inside the app": navigation, window
// opens, and permission grants all compare parsed origins, never string
// prefixes, where `https://app.example.com.evil.com` starts with
// `https://app.example.com` and would be trusted.

/** Protocol+host equality. `app://bundle/x` and `app://bundle` share an
 *  origin; `…workers.dev.evil.com` does not share one with `…workers.dev`. */
function sameOrigin(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.protocol === y.protocol && x.host === y.host;
  } catch {
    return false;
  }
}

/** A theme color in the one form Electron accepts and this shell stores:
 *  strict `#rrggbb` hex, lowercased. Anything else (a color function, a
 *  named color, an overlong string) is refused rather than handed to a
 *  native API that may throw or misread it. */
const STRICT_HEX_COLOR = /^#[0-9a-f]{6}$/i;

function strictHexColor(value: unknown): string | null {
  return typeof value === "string" && STRICT_HEX_COLOR.test(value)
    ? value.toLowerCase()
    : null;
}

/** The app's own surface for in-window navigation: the Vite dev server in
 *  development, the packaged bundle otherwise. The API origin is never a
 *  navigation target: the window loads only the bundle, and handing the
 *  top frame to the API origin would let a page response replace the app
 *  (release downloads go to the OS browser via isReleaseUrl instead). */
function isInternalUrl(raw: string): boolean {
  if (DEV) return sameOrigin(raw, DEV_ORIGIN);
  return sameOrigin(raw, "app://bundle");
}

// ── app://bundle responses ──────────────────────────────────────────────────

/** Immutable bundle assets kept in memory. The renderer re-requests them on
 *  every reload, and only these carry a content hash, so memory is safe for
 *  exactly this set. Bounded so a large build cannot pin the heap. */
type CachedAsset = { body: Uint8Array<ArrayBuffer>; type: string };

const ASSET_CACHE_MAX_BYTES = 16 * 1024 * 1024;
const assetCache = new Map<string, CachedAsset>();
let assetCacheBytes = 0;

/** Types served for immutable assets. An extension outside this map keeps the
 *  net.fetch path, where Chromium decides. */
const ASSET_MIME_TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

/** Headers the shell always sets, so a file response never overrides them. */
const SECURITY_HEADERS = new Set([
  "x-frame-options",
  "content-security-policy",
  "permissions-policy",
]);

/** The shell's own response policy for app://bundle. public/_headers does not
 *  reach this document (app:// is served from disk, not by the assets layer),
 *  so the framing policy is set here too. The QR approve screen grants a
 *  session; a shell window that can be framed is a shell window whose Approve
 *  button can be clicked elsewhere. Custom protocols are cached by Chromium
 *  against the request URL, and an installed update reuses the same
 *  app://bundle/ URLs, so hashed assets are immutable and everything unhashed
 *  is revalidated (microsoft/vscode#148541). */
function secureHeaders(immutable: boolean): Headers {
  const headers = new Headers();
  headers.set(
    "Cache-Control",
    immutable ? "public, max-age=31536000, immutable" : "no-store",
  );
  headers.set("X-Frame-Options", "DENY");
  headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  headers.set("Permissions-Policy", DESKTOP_PERMISSIONS_POLICY);
  return headers;
}

/** An already-read immutable asset, with the same policy as a disk read. */
function assetResponse(body: Uint8Array<ArrayBuffer>, type: string): Response {
  const headers = secureHeaders(true);
  headers.set("Content-Type", type);
  headers.set("Content-Length", String(body.byteLength));
  return new Response(body, { status: 200, headers });
}

/** Keeps an asset's bytes while the build stays under the cap; a file that
 *  would exceed it is still served, just read from disk again next time. */
function rememberAsset(
  file: string,
  body: Uint8Array<ArrayBuffer>,
  type: string,
): void {
  if (assetCache.has(file)) return;
  // The 16 MB cap covers a whole build's hashed assets. Past it the cache
  // stops admitting instead of evicting: the file is still served, one disk
  // read later, and nothing already cached is dropped for it.
  if (assetCacheBytes + body.byteLength > ASSET_CACHE_MAX_BYTES) return;
  assetCache.set(file, { body, type });
  assetCacheBytes += body.byteLength;
}

/** Links leave the app only over the web: `file:`, `smb:`, UNC paths and
 *  custom schemes must never reach the OS handler. */
function isSafeExternalUrl(raw: string): boolean {
  try {
    const { protocol } = new URL(raw);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

function openExternal(raw: string): void {
  if (isSafeExternalUrl(raw)) void shell.openExternal(raw);
}

/** Only the app's own published release files may be handed to the browser. */
function isReleaseUrl(raw: string): boolean {
  try {
    return (
      sameOrigin(raw, API_ORIGIN) &&
      new URL(raw).pathname.startsWith("/releases/")
    );
  } catch {
    return false;
  }
}

/**
 * Require the shell window's top frame and the app renderer's own origin
 * before granting access to privileged IPC.
 */
function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return false;
  if (event.sender !== win.webContents || event.sender.isDestroyed())
    return false;
  const frame = event.senderFrame;
  return (
    !!frame &&
    frame === event.sender.mainFrame &&
    sameOrigin(frame.url, DEV ? DEV_ORIGIN : "app://bundle")
  );
}

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  // A second launch must not race the first for the encrypted token file.
  app.quit();
} else {
  app.on("before-quit", () => {
    quitting = true;
  });

  app.on("second-instance", (_event, argv) => {
    // The computer's own start must not bring forward an app already open.
    if (!argv.includes(STARTUP_ARG)) showMainWindow();
  });

  app
    .whenReady()
    .then(onReady)
    .catch((error: unknown) => {
      console.error("startup_failed", error);
      app.quit();
    });

  // The main window hides on close, so window-all-closed is not a quit signal.
  // Tray Quit, the application menu and updater flows still use app.quit().

  // Quit waits here for the last window bounds and theme to reach disk, and
  // closes the WhatsApp surfaces. Both are bounded: a slow disk must never
  // keep the window from closing.
  app.on("will-quit", (event) => {
    tray?.destroy();
    tray = null;
    wa?.closeWhatsApp();
    if (quitDrained) return;
    quitDrained = true;
    event.preventDefault();
    void Promise.race([
      flushDesktopState(),
      settleAfter(STATE_FLUSH_TIMEOUT_MS),
    ])
      .catch(() => {})
      .finally(() => app.quit());
  });

  // A main-process throw must surface in the logs, not vanish into an
  // invisible unhandled rejection with no window on screen.
  process.on("uncaughtException", (error) => {
    console.error("main_uncaught", error);
  });
  process.on("unhandledRejection", (reason) => {
    console.error("main_unhandled_rejection", reason);
  });
}

/** Resolves after `ms` without holding the process open on its own. */
function settleAfter(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });
}

/** Set once quit has already waited for the queued desktop-state writes. */
let quitDrained = false;

/** Deadline for the desktop-state flush on quit. */
const STATE_FLUSH_TIMEOUT_MS = 500;

let startupComplete = false;

const TOKEN_FILE = () => join(app.getPath("userData"), "session.token");

// One in-memory copy is authoritative for this process: the keychain decrypt
// is expensive to run per API call, and the single-instance lock guarantees
// no other process mutates the file behind us.
let tokenCache: { value: string | null } | null = null;

/** The read in flight while the first caller waits. Startup fires several API
 *  calls at once; sharing one read means one disk read and one synchronous
 *  keychain decrypt on the main thread instead of one per call. */
let tokenRead: Promise<string | null> | null = null;

function readToken(): Promise<string | null> {
  if (tokenCache) return Promise.resolve(tokenCache.value);
  tokenRead ??= loadToken().finally(() => {
    tokenRead = null;
  });
  return tokenRead;
}

/** Counts token writes and clears, so a read that began before one can
 *  never overwrite the cache with the value it set out to read. */
let tokenVersion = 0;

async function loadToken(): Promise<string | null> {
  const version = tokenVersion;
  let value: string | null = null;
  try {
    const raw = await readFile(TOKEN_FILE(), "utf8");
    if (raw) {
      value = safeAvailable()
        ? safeStorageDecrypt(Buffer.from(raw, "base64"))
        : // Encryption unavailable: dev convenience only, never packaged.
          app.isPackaged
          ? null
          : raw;
    }
  } catch {
    value = null;
  }
  // A writeToken or clear landed while this read was in flight: its value
  // is newer, so this answer must not replace it in the cache.
  if (version !== tokenVersion) return tokenCache?.value ?? value;
  tokenCache = { value };
  return value;
}

function safeAvailable(): boolean {
  return safeStorage.isEncryptionAvailable();
}

function safeStorageDecrypt(buf: Buffer): string | null {
  try {
    return safeStorage.decryptString(buf);
  } catch {
    return null;
  }
}

/** Token writes land one at a time on the same `.tmp` file; a failed write
 *  must not poison the queue for the next one. */
let tokenWriteChain: Promise<void> = Promise.resolve();

function writeToken(token: string | null): Promise<void> {
  // The version bumps at call time, not when the queued write runs: an
  // in-flight loadToken must lose to this write from the moment it starts.
  const version = ++tokenVersion;
  const run = async (): Promise<void> => {
    const file = TOKEN_FILE();
    if (!token) {
      if (version === tokenVersion) tokenCache = { value: null };
      await unlink(file).catch(() => {});
      return;
    }
    const payload = safeAvailable()
      ? safeStorage.encryptString(token).toString("base64")
      : // Encryption unavailable: plaintext outside packaged builds only.
        app.isPackaged
        ? null
        : token;
    if (payload === null)
      throw new Error("safeStorage unavailable in packaged build");
    // Same-directory `.tmp` + rename: a crash mid-write leaves the previous
    // token file intact instead of a truncated one that reads as signed
    // out. Mode 0600 from creation, matching accounts.ts: the token file
    // holds a credential, so it never exists world-readable, even briefly.
    const temp = `${file}.tmp`;
    await writeFile(temp, payload, { encoding: "utf8", mode: 0o600 });
    try {
      await rename(temp, file);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {});
      throw error;
    }
    if (version === tokenVersion) tokenCache = { value: token };
  };
  const queued = tokenWriteChain.then(run, run);
  tokenWriteChain = queued.catch(() => {});
  return queued;
}

type ApiRequest = {
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
};

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

/** Largest request body the bridge forwards, in bytes: twice the server's
 *  128 KiB JSON cap, so no legitimate call is refused. */
const MAX_API_BODY_BYTES = 256 * 1024;

/** Longest session token the keychain write accepts. A real one is a few
 *  hundred bytes. */
const MAX_TOKEN_LENGTH = 8 * 1024;

function parseApiRequest(raw: unknown): ApiRequest | null {
  if (raw === null || typeof raw !== "object") return null;
  const req = raw as Record<string, unknown>;
  if (typeof req.path !== "string" || !req.path.startsWith("/")) return null;
  const method =
    req.method === undefined ? "GET" : String(req.method).toUpperCase();
  if (!ALLOWED_METHODS.has(method)) return null;
  const headers: Record<string, string> = {};
  if (req.headers !== null && typeof req.headers === "object") {
    for (const [key, value] of Object.entries(
      req.headers as Record<string, unknown>,
    )) {
      if (typeof value === "string") headers[key] = value;
    }
  }
  const body = typeof req.body === "string" ? req.body : undefined;
  // The server caps JSON bodies at 128 KiB (bounded-json.ts); twice that
  // leaves headroom for the bridge's own framing without letting a
  // renderer pin an unbounded string in memory on its way through main.
  if (
    body !== undefined &&
    Buffer.byteLength(body, "utf8") > MAX_API_BODY_BYTES
  )
    return null;
  const timeoutMs =
    typeof req.timeoutMs === "number" && req.timeoutMs > 0
      ? Math.min(req.timeoutMs, 120_000)
      : 30_000;
  return { path: req.path, method, headers, body, timeoutMs };
}

/** Headers the bridge owns: a renderer-supplied host, origin, cookie or
 *  authorization would override the request's own authority, so they are
 *  dropped instead. Authorization is only ever attached by main itself,
 *  from the token store, after this filter has run. */
const RESTRICTED_HEADERS = new Set([
  "host",
  "origin",
  "cookie",
  "authorization",
]);

/** The API origin, parsed once. Cached as null when it is unusable so the
 *  request fails instead of the process. */
let apiOriginUrl: URL | null | undefined;

function apiOrigin(): URL | null {
  if (apiOriginUrl === undefined) {
    try {
      apiOriginUrl = new URL(API_ORIGIN);
    } catch {
      apiOriginUrl = null;
    }
  }
  return apiOriginUrl;
}

function invalidRequest() {
  return { status: 0, body: { error: "invalid_request" }, headers: {} };
}

async function handleApi(raw: unknown) {
  // The warm WhatsApp guest waits for an API-quiet window, so every call
  // through this funnel pushes its start back (see whatsapp/window.ts).
  wa?.noteWhatsAppApiActivity();
  const req = parseApiRequest(raw);
  if (!req) return invalidRequest();
  const origin = apiOrigin();
  if (!origin) return invalidRequest();
  // `${API_ORIGIN}/api${req.path}` alone trusts the renderer's path: `/../`
  // segments or an absolute URL would reach the API origin outside /api/.
  // Parse the result and require both the origin and the /api/ prefix.
  let url: string;
  try {
    const target = new URL(`${API_ORIGIN}/api${req.path}`);
    if (target.origin !== origin.origin || !target.pathname.startsWith("/api/"))
      return invalidRequest();
    url = target.toString();
  } catch {
    return invalidRequest();
  }
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(req.headers ?? {})) {
    if (RESTRICTED_HEADERS.has(key.toLowerCase())) continue;
    headers[key] = value;
  }
  // Version gate (server/lib/version-gate.ts): the packaged build always
  // announces itself: app.getVersion() beats anything the renderer claims.
  headers["X-App-Version"] = releaseVersion(app.getVersion());
  const token = await readToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), req.timeoutMs);
  const method = req.method;
  try {
    const res = await net.fetch(url, {
      method,
      // Bearer-only transport: without this, net.fetch stores the login
      // Set-Cookie in the default session's jar and replays it on every
      // later call, a second credential the keychain logout cannot reach.
      credentials: "omit",
      // The API origin is pinned: a redirect must fail the call instead of
      // carrying the bearer token (attached above) to another origin.
      redirect: "error",
      headers,
      // net.fetch rejects a body on GET/HEAD, so forward it only where it
      // belongs instead of letting the request fail as a network error.
      body: method === "GET" || method === "HEAD" ? undefined : req.body,
      signal: ctrl.signal,
    });
    let body: unknown = null;
    if (res.status !== 204) {
      try {
        body = await res.json();
      } catch {
        // Non-JSON 2xx (captive portal, truncated body): the renderer
        // classifies a null body on a success status as a network error.
        body = null;
      }
    }
    const authorityHeaders: Record<string, string> = {};
    for (const name of ["X-Auth-Version"]) {
      const value = res.headers.get(name);
      if (value !== null) authorityHeaders[name] = value;
    }
    return { status: res.status, body, headers: authorityHeaders };
  } catch {
    // The renderer's client names its own timeout the same way the fetch
    // transport does, so read retries skip a request that already waited.
    return {
      status: 0,
      body: { error: ctrl.signal.aborted ? "timeout" : "network_error" },
      headers: {},
    };
  } finally {
    clearTimeout(timer);
  }
}

function registerIpc(): void {
  ipcMain.handle("kc:print", async (event, raw: unknown) => {
    if (
      !isTrustedSender(event) ||
      typeof raw !== "object" ||
      raw === null ||
      !("html" in raw) ||
      typeof raw.html !== "string" ||
      raw.html.length > 2_000_000 ||
      !("title" in raw) ||
      typeof raw.title !== "string" ||
      raw.title.length > 100 ||
      ("paper" in raw && raw.paper !== undefined && !isPrintPaper(raw.paper))
    )
      throw new Error("invalid_print_request");
    const paper =
      "paper" in raw && isPrintPaper(raw.paper) ? raw.paper : "a5-portrait";
    const printWindow = new BrowserWindow({
      show: false,
      title: raw.title,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
      },
    });
    printWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    // The sheet is app-generated HTML in a hidden window: it may load its
    // own data URL and nothing else: no navigation, frame navigation or
    // redirect may leave it (the overlay view blocks the same way). The
    // one intended URL is allowed explicitly so the guard can be attached
    // before the load it must not block.
    const printTarget = `data:text/html;charset=utf-8,${encodeURIComponent(raw.html)}`;
    printWindow.webContents.on("will-navigate", (event) => {
      if (event.url !== printTarget) event.preventDefault();
    });
    printWindow.webContents.on("will-frame-navigate", (event) => {
      if (event.url !== printTarget) event.preventDefault();
    });
    printWindow.webContents.on("will-redirect", (event) => {
      if (event.url !== printTarget) event.preventDefault();
    });
    try {
      await printWindow.loadURL(printTarget);
      await new Promise<void>((resolve, reject) => {
        // A driver that accepts the job and never calls back would leave this
        // channel hanging and the hidden window alive, so the dialog gets two
        // minutes and then the caller hears that the printer did not answer.
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new Error("The printer did not respond. Try again."));
        }, 120_000);
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (error) reject(error);
          else resolve();
        };
        printWindow.webContents.print(
          {
            silent: false,
            printBackground: false,
            pageSize: paper.startsWith("a4") ? "A4" : "A5",
            landscape: paper.endsWith("landscape"),
            margins: {
              marginType:
                paper === "a5-landscape" || paper === "a4-portrait"
                  ? "none"
                  : "printableArea",
            },
          },
          (success, reason) => {
            if (success || reason.toLowerCase().includes("cancel")) finish();
            else
              finish(
                new Error("Could not print. Check the printer and try again."),
              );
          },
        );
      });
    } finally {
      printWindow.destroy();
    }
  });
  ipcMain.handle("kc:set-token", (event, token: unknown) => {
    if (!isTrustedSender(event)) return;
    if (token !== null && typeof token !== "string") return;
    // A session token is a few hundred bytes: a renderer bug must not queue a
    // multi-megabyte keychain encrypt on the main thread.
    if (typeof token === "string" && token.length > MAX_TOKEN_LENGTH) return;
    return writeToken(token);
  });
  ipcMain.handle("kc:api", (event, raw: unknown) =>
    isTrustedSender(event) ? handleApi(raw) : invalidRequest(),
  );
  // The renderer reports its resolved background, card and theme preference so
  // the next launch paints in the user's theme instead of flashing the built-in
  // default and prefers-color-scheme follows the app's mode.
  ipcMain.handle("kc:theme", (event, ...args: unknown[]) => {
    if (!isTrustedSender(event)) return;
    const [background, card, preference] = args;
    // Both colors are accepted only in strict `#rrggbb` form (see
    // strictHexColor): anything else is dropped before it can reach a
    // native API or the persisted desktop state. The two are independent;
    // a bad background must not swallow a good card color, or vice versa.
    const hexCard = strictHexColor(card);
    // WhatsApp's canvas sits on the app's card color inside its frame. The
    // color is remembered even while the WhatsApp module is not loaded: it
    // reads it through cardColor() when its first guest opens, and a repeat
    // never reaches the module at all.
    if (hexCard !== null && hexCard !== lastCardBackground) {
      lastCardBackground = hexCard;
      wa?.setWhatsAppBackgroundColor(hexCard);
    }
    // System keeps following the OS; an explicit app mode also drives
    // prefers-color-scheme in every renderer, including WhatsApp's guest.
    if (
      (preference === "light" ||
        preference === "dark" ||
        preference === "system") &&
      nativeTheme.themeSource !== preference
    )
      nativeTheme.themeSource = preference;
    const hexBackground = strictHexColor(background);
    if (hexBackground === null) return;
    // The renderer reports on every appearance pass; a color the shell already
    // paints must not rewrite the state file or reset the window background.
    if (hexBackground === lastThemeBackground) return;
    lastThemeBackground = hexBackground;
    saveDesktopState({ backgroundColor: hexBackground });
    initialState = { ...initialState, backgroundColor: hexBackground };
    const win = mainWindow;
    if (!win || win.isDestroyed()) return;
    try {
      win.setBackgroundColor(hexBackground);
    } catch {
      // An unexpected color string must not take the window down.
    }
  });
  // macOS update flow only: hand a published release URL to the OS browser.
  // Locked to the app's own origin and /releases/* so the bridge can never be
  // a general link-opener.
  ipcMain.handle("kc:open-external", (event, raw: unknown) => {
    if (!isTrustedSender(event)) return;
    if (typeof raw !== "string" || !isReleaseUrl(raw)) return;
    void shell.openExternal(raw);
  });
  // Custom title bar (frameless shell): the renderer draws its own controls;
  // macOS keeps native traffic lights and never calls these.
  ipcMain.handle("kc:win:minimize", (event) => {
    if (isTrustedSender(event)) mainWindow?.minimize();
  });
  ipcMain.handle("kc:win:toggle-maximize", (event) => {
    if (!isTrustedSender(event)) return false;
    const win = mainWindow;
    if (!win) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  ipcMain.handle("kc:win:close", (event) => {
    if (isTrustedSender(event)) mainWindow?.close();
  });
  ipcMain.handle("kc:win:is-maximized", (event) =>
    isTrustedSender(event) ? (mainWindow?.isMaximized() ?? false) : false,
  );
  ipcMain.handle("kc:startup:get", (event) =>
    isTrustedSender(event)
      ? getStartupSettings()
      : { supported: false, openAtLogin: false },
  );
  ipcMain.handle("kc:startup:set", (event, openAtLogin: unknown) => {
    if (!isTrustedSender(event) || typeof openAtLogin !== "boolean") {
      return getStartupSettings();
    }
    return setStartupOpenAtLogin(openAtLogin);
  });
}

/** The last key, click or movement in any window, WhatsApp included. */
let lastInputAt = Date.now();

function trackInput(): void {
  const touch = (): void => {
    lastInputAt = Date.now();
  };
  app.on("web-contents-created", (_event, contents) => {
    contents.on("input-event", touch);
  });
  // Waking the computer is a person arriving, not ten quiet minutes.
  let locked = false;
  powerMonitor.on("resume", touch);
  powerMonitor.on("lock-screen", () => {
    locked = true;
  });
  powerMonitor.on("unlock-screen", () => {
    locked = false;
    touch();
  });
  ipcMain.handle("kc:idle", (event): AppIdle => {
    const win = mainWindow;
    if (!isTrustedSender(event) || !win || win.isDestroyed())
      return { seconds: 0, away: false, busy: true };
    return {
      seconds: Math.floor((Date.now() - lastInputAt) / 1_000),
      away: locked || win.isMinimized() || !win.isVisible(),
      // The only other window is a sheet on its way to the printer.
      busy:
        (wa?.whatsAppHasFiles() ?? false) ||
        BrowserWindow.getAllWindows().some((other) => other !== win),
    };
  });
}

/** An update nobody asked for must not bring the window forward. */
function rememberWindowForRestart(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  const mode = win.isMinimized()
    ? "minimized"
    : !win.isVisible()
      ? "hidden"
      : win.isFocused()
        ? null
        : "inactive";
  if (mode) saveDesktopState({ resume: { mode, at: Date.now() } });
}

function showMainWindow(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) {
    if (startupComplete) createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray(): void {
  if (tray) return;
  tray = new Tray(join(APP_ROOT, "resources", "icon.png"));
  tray.setToolTip(APP_BRAND.name);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Open ${APP_BRAND.name}`, click: showMainWindow },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]),
  );
  tray.on("click", showMainWindow);
}

function createWindow(startMinimized = false): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    showMainWindow();
    return;
  }
  // Geometry from the last session, but only when it still lands on a
  // connected display.
  const restored = visibleBounds(initialState.bounds);
  const win = new BrowserWindow({
    title: APP_BRAND.name,
    width: restored?.width ?? 1280,
    height: restored?.height ?? 820,
    ...(restored ? { x: restored.x, y: restored.y } : {}),
    minWidth: 960,
    minHeight: 640,
    show: false,
    // Use the last renderer background or the default canvas on first launch.
    // Re-check the stored value so a hand-edited state file never reaches the
    // window constructor in a form Electron rejects.
    backgroundColor:
      strictHexColor(initialState.backgroundColor) ??
      (nativeTheme.shouldUseDarkColors ? "#0a0a0b" : "#f5f5f7"),
    // macOS keeps native traffic lights over the app surface; Windows/Linux
    // hide the system bar entirely: the renderer draws the chrome.
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    webPreferences: {
      preload: join(APP_ROOT, "dist-electron", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // DevTools is a development tool: a production business app never
      // exposes its internals to whoever walks past the machine.
      devTools: DEV,
    },
  });
  mainWindow = win;
  win.on("maximize", () => win.webContents.send("kc:win:maximized", true));
  win.on("unmaximize", () => win.webContents.send("kc:win:maximized", false));
  // The warm guest starts one second after the first frame; a window closed
  // inside that second must not leave the timer (and its later load) behind.
  let warmGuestTimer: ReturnType<typeof setTimeout> | null = null;
  // Close hides rather than destroys the warm renderer. An explicit Quit or
  // updater path sets `quitting`, which lets the real close through.
  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });
  // A destroyed window must not linger as `mainWindow`: every window-control
  // IPC and second-instance focus would then throw "Object has been destroyed".
  win.on("closed", () => {
    if (warmGuestTimer !== null) {
      clearTimeout(warmGuestTimer);
      warmGuestTimer = null;
    }
    if (mainWindow === win) mainWindow = null;
    wa?.closeWhatsApp();
  });
  // A reload or renderer crash closes the WhatsApp tab; the preloaded page
  // stays for the next share.
  win.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) wa?.closeWhatsAppTab();
  });
  win.webContents.on("render-process-gone", () => wa?.closeWhatsAppTab());
  // The warm guest (spec.md:1037) starts from the ready-to-show handler
  // below: the module loads after the shell's first frame, not in the same
  // moment React mounts, and the guest itself waits for an API-quiet window.
  trackWindow(win);
  const resume =
    freshResume(initialState.resume, Date.now()) ??
    (startMinimized ? "minimized" : null);
  if (initialState.resume) {
    initialState = { ...initialState, resume: undefined };
    saveDesktopState({ resume: undefined });
  }
  // Maximizing shows a window, so one that stays away maximizes when opened.
  if (initialState.maximized) {
    if (resume === "minimized") win.once("restore", () => win.maximize());
    else if (resume === "hidden") win.once("show", () => win.maximize());
    else win.maximize();
  }

  // Camera scanning is phone-only: no permission handler is registered, so
  // Chromium denies every permission request (including media) by default.

  // The UI is an app, not a web page: pinch, ctrl-wheel and the keyboard
  // zoom accelerators must all leave the layout exactly as designed.
  win.webContents.setVisualZoomLevelLimits(1, 1);
  win.webContents.on("zoom-changed", () => win.webContents.setZoomLevel(0));
  win.webContents.on("before-input-event", (event, input) => {
    const mod = process.platform === "darwin" ? input.meta : input.control;
    if (!mod) return;
    if (["+", "=", "-", "_", "0"].includes(input.key)) event.preventDefault();
  });

  win.once("ready-to-show", () => {
    if (resume === "inactive") win.showInactive();
    else if (resume === "minimized") win.minimize();
    else if (resume !== "hidden") win.show();
    warmGuestTimer = setTimeout(() => {
      warmGuestTimer = null;
      void loadWhatsApp().then(
        (mod) => mod.preloadWhatsApp(),
        (error: unknown) => console.error("whatsapp_load_failed", error),
      );
    }, 1_000);
  });

  // Desktop grammar: right-click offers the standard editing commands on
  // editable fields and selections, and nothing else gets a menu.
  win.webContents.on("context-menu", (_event, params) => {
    let template: MenuItemConstructorOptions[];
    if (params.isEditable) {
      template = [
        { role: "cut", enabled: params.editFlags.canCut },
        { role: "copy", enabled: params.editFlags.canCopy },
        { role: "paste", enabled: params.editFlags.canPaste },
        { type: "separator" },
        { role: "selectAll" },
      ];
    } else if (params.selectionText) {
      template = [{ role: "copy" }];
    } else {
      return;
    }
    Menu.buildFromTemplate(template).popup({ window: win });
  });

  // External links → OS browser; never navigate the window elsewhere. Only
  // real web URLs leave the app (openExternal rejects file:/smb:/custom
  // schemes), and in-app navigation is limited to the app's own origins.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (isInternalUrl(url)) return;
    event.preventDefault();
    openExternal(url);
  });
  // A server redirect is not a will-navigate, so an origin the window may never
  // show would otherwise be one 302 away. Same rule, no external hand-off: the
  // user never asked to leave the app here.
  win.webContents.on("will-redirect", (event, url) => {
    if (isInternalUrl(url)) return;
    event.preventDefault();
  });

  // show:false until ready-to-show: a failed load would otherwise leave an
  // invisible, unusable app with no window and no log.
  win.webContents.on(
    "did-fail-load",
    (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame) return;
      console.error("renderer_load_failed", code, description, url);
      win.show();
    },
  );

  if (DEV) {
    void win.loadURL(DEV_ORIGIN).catch((error: unknown) => {
      console.error("renderer_load_failed", error);
      win.show();
    });
  } else {
    // Directory root, not index.html: the router treats the URL path as a
    // route, and "/index.html" is not one.
    void win.loadURL("app://bundle/").catch((error: unknown) => {
      console.error("renderer_load_failed", error);
      win.show();
    });
  }
}

function installApplicationMenu(): void {
  // Dev keeps the default menu (Reload, DevTools). Packaged Windows/Linux
  // ship no menu bar: the app is the chrome, and the default menu's
  // accelerators (Ctrl+R wiping form state, DevTools) have no place in a
  // production business app.
  if (DEV) return;
  if (process.platform !== "darwin") {
    Menu.setApplicationMenu(null);
    return;
  }
  // macOS needs a menu for app lifecycle and the standard Edit accelerators,
  // but the View submenu (Reload, DevTools, page zoom) must never reach
  // production.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      { role: "editMenu" },
      { role: "windowMenu" },
    ]),
  );
}

async function onReady(): Promise<void> {
  installApplicationMenu();
  // Restore the previous window geometry + theme before the first paint.
  const statePromise = loadDesktopState();

  // Serve the packaged renderer: app://bundle/<path> → APP_ROOT/dist/<path>.
  // Host is ignored; only the path matters, and it may not escape dist/.
  // Paths with no file behind them (deep links, reload on a sub-route, …) fall
  // back to index.html: the SPA router owns every URL, same contract as the
  // web deployment's single-page-application not_found handling.
  const distRoot = join(APP_ROOT, "dist");
  const fileCache = new Map<string, Promise<boolean>>();
  protocol.handle("app", async (request) => {
    const { pathname } = new URL(request.url);
    const rel = pathname.replace(/^\/+/, "") || "index.html";
    const file = join(distRoot, rel);
    if (file !== distRoot && !file.startsWith(distRoot + sep)) {
      return new Response("forbidden", { status: 403 });
    }
    // Only content-hashed bundles under assets/ are immutable (see
    // secureHeaders), so only they may be served from memory.
    const immutable = rel.startsWith("assets/");
    const cached = immutable ? assetCache.get(file) : undefined;
    if (cached) return assetResponse(cached.body, cached.type);
    let fileCheck = fileCache.get(file);
    if (!fileCheck) {
      fileCheck = stat(file)
        .then((s) => s.isFile())
        .catch(() => false);
      if (fileCache.size < 4096) fileCache.set(file, fileCheck);
    }
    const isFile = await fileCheck;
    if (isFile && immutable) {
      const type = ASSET_MIME_TYPES[extname(rel).toLowerCase()];
      // An unknown extension keeps the net.fetch path: Chromium sniffs it.
      if (type) {
        const body = await readFile(file).catch(() => null);
        if (body) {
          // An exact, unpooled copy: what the cache holds and what Response
          // accepts as a body.
          const bytes = new Uint8Array(body);
          rememberAsset(file, bytes, type);
          return assetResponse(bytes, type);
        }
      }
    }
    const target = isFile ? file : join(distRoot, "index.html");
    const res = await net.fetch(pathToFileURL(target).toString());
    // Keep the file's own type/length headers; the cache and security policy
    // below are the shell's to decide.
    const headers = secureHeaders(isFile && immutable);
    res.headers.forEach((value, key) => {
      const name = key.toLowerCase();
      if (name === "cache-control" || SECURITY_HEADERS.has(name)) return;
      headers.set(key, value);
    });
    return new Response(res.body, { status: res.status, headers });
  });

  registerIpc();
  registerWhatsAppIpc();
  trackInput();
  initUpdater(
    isTrustedSender,
    () => mainWindow,
    (quiet) => {
      quitting = true;
      if (quiet) rememberWindowForRestart();
    },
  );
  initialState = await statePromise;
  lastThemeBackground = initialState.backgroundColor ?? null;
  createWindow(wasStartedWithSystem());
  createTray();
  repairStartupEntry();
  // Warm the token cache while Chromium starts the renderer: the first
  // `kc:api` call then reads memory instead of waiting for the file read and
  // the synchronous keychain decrypt. A failure here is the same "signed out"
  // answer that call gives, so it is not logged twice.
  void readToken().catch(() => {});
  startupComplete = true;
  app.on("activate", () => {
    showMainWindow();
  });
}
