/**
 * Web/Electron/Android shell adapter: apps/app's implementation of app-core's
 * PlatformAdapter seam (see packages/app-core/src/adapter.ts), plus the
 * shell-specific bits that never leave this app: host detection and the custom
 * title-bar window controls.
 *
 * Electron exposes a tiny `window.desktop` API via contextBridge (see
 * electron/preload.ts); web is everything else. The Android app is a
 * Capacitor shell (apps/android) wrapping this same bundle; its native
 * branch lives below, with plugins imported lazily so browsers never pull
 * native code.
 */

import {
  configureCore,
  type CoreStorage,
  type PdfShareTarget,
  type PlatformAdapter,
} from "@kataria-syntex/app-core/adapter";
import { DEVICE_LABELS } from "@kataria-syntex/shared/devices";
import { parseQrScanId } from "@kataria-syntex/shared/next-path";
import type { DesktopBridge } from "../../../electron/preload";
import { bakedApiOrigin, detectHost } from "./platform-origin";

export { detectHost };

// ── Android native modules (imported lazily, once) ──────────────────────────

/** Shares one load per module or plugin. A failed load is forgotten so the
 *  next call retries instead of replaying the same rejection. */
export function loadOnce<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return () =>
    (pending ??= load().catch((error: unknown) => {
      pending = undefined;
      throw error;
    }));
}

const capacitorCore = loadOnce(() => import("@capacitor/core"));
export const capacitorApp = loadOnce(() => import("@capacitor/app"));
const capacitorNetwork = loadOnce(() => import("@capacitor/network"));
const capacitorPreferences = loadOnce(() => import("@capacitor/preferences"));

/** One of the app's own Kotlin plugins, registered once. The Capacitor proxy
 *  answers every property, `then` included, so a promise must never resolve to
 *  the proxy itself: awaiting it would hang. It travels inside an object. */
export function androidPlugin<T>(name: string): () => Promise<{ plugin: T }> {
  return loadOnce(async () => {
    const { registerPlugin } = await capacitorCore();
    return { plugin: registerPlugin<T>(name) };
  });
}

/** The Electron IPC bridge (see electron/preload.ts). Null on web.
 * Everything that touches window.desktop outside this file goes through
 * here (or desktopWindow below) so the bridge surface stays in one module. */
export function desktopBridge(): DesktopBridge | null {
  if (detectHost() !== "electron") return null;
  return window.desktop ?? null;
}

/** Web and the desktop app attach the calculator column on wide layouts. The
 *  Android shell gives the calculator the full-screen page at every width. */
export function supportsAttachedCalculator(): boolean {
  const host = detectHost();
  return host === "web" || host === "electron";
}

const appAppearance = androidPlugin<{
  setTheme(options: { light: boolean; background: string }): Promise<void>;
}>("AppAppearance");

/** Colors the native shells already take as-is: opaque hex, and `rgb()` with
 *  whole components. Both skip the canvas parse below. */
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const RGB_COLOR = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;

/** One offscreen 2D context for the whole app: parsing a color must never
 *  allocate a canvas. Undefined until first use, null when unavailable. */
let colorContext: CanvasRenderingContext2D | null | undefined;

function normalizeContext(): CanvasRenderingContext2D | null {
  if (colorContext === undefined) {
    try {
      colorContext = document.createElement("canvas").getContext("2d");
    } catch {
      colorContext = null;
    }
  }
  return colorContext;
}

function hexComponent(text: string): string {
  const value = Math.min(255, Math.max(0, Number.parseInt(text, 10)));
  return value.toString(16).padStart(2, "0");
}

/** A CSS color as `#rrggbb`, the one form both native shells accept
 *  (`Color.parseColor` on Android, `setBackgroundColor` on Electron).
 *  Undefined when this shell cannot read the value as a color. */
export function normalizeColorHex(value: string): string | undefined {
  const color = value.trim();
  if (!color) return undefined;
  if (HEX_COLOR.test(color)) return color.toLowerCase();
  const rgb = RGB_COLOR.exec(color);
  if (rgb) {
    return `#${hexComponent(rgb[1])}${hexComponent(rgb[2])}${hexComponent(rgb[3])}`;
  }
  // Anything else (fractional rgb(), hsl(), color(), named colors) goes
  // through canvas, which resolves the same syntax in the same color space.
  const context = normalizeContext();
  if (!context) return undefined;
  context.fillStyle = "#000000";
  context.fillStyle = color;
  const fromBlack = context.fillStyle;
  context.fillStyle = "#ffffff";
  context.fillStyle = color;
  const fromWhite = context.fillStyle;
  if (fromBlack !== fromWhite) return undefined;
  return typeof fromBlack === "string" && HEX_COLOR.test(fromBlack)
    ? fromBlack.toLowerCase()
    : undefined;
}

/** The appearance a native shell already has: an identical sync must never
 *  cross the bridge again. */
let sentAppearance = "";

/** Save the desktop canvas (and the card color behind WhatsApp) and keep
 *  Android's system bars readable. */
export function syncNativeAppearance(
  theme: "light" | "dark",
  background: string,
  card?: string,
  preference?: "light" | "dark" | "system",
): void {
  const host = detectHost();
  const desktop = desktopBridge();
  if (host === "web") return;
  const light = theme === "light";
  // Both shells take strict `#rrggbb` only. An unreadable background syncs
  // nothing; an unreadable card syncs as absent.
  const hexBackground = normalizeColorHex(background);
  if (!hexBackground) return;
  const hexCard = card === undefined ? undefined : normalizeColorHex(card);
  const next = [light, hexBackground, hexCard, desktop && preference].join();
  if (next === sentAppearance) return;
  sentAppearance = next;
  const sent = desktop
    ? desktop.setThemeBackground(hexBackground, hexCard, preference)
    : appAppearance().then(({ plugin }) =>
        plugin.setTheme({ light, background: hexBackground }),
      );
  // A failed call keeps the shell as it was, and the next sync tries again.
  sent.catch(() => {
    if (sentAppearance === next) sentAppearance = "";
  });
}

/** True only in a plain browser tab: not Electron, not Android. Gates the
 * install/download surface: the native shells ARE the app. (No installed-PWA
 * case: the app ships no web manifest, so standalone display mode cannot
 * happen.) */
export function isPlainBrowser(): boolean {
  return detectHost() === "web";
}

/** True when running inside the Android Capacitor shell. */
export function isAndroid(): boolean {
  return detectHost() === "android";
}

/** Work tabs are available on wide web and desktop layouts. */
export function supportsWorkTabs(): boolean {
  return detectHost() !== "android";
}

/** macOS Electron reports as desktop but has no self-install path (unsigned
 *  builds cannot be replaced by electron-updater), so it is the one socket
 *  that updates by downloading the published dmg through the release
 *  manifest instead of an updater feed. */
export function usesManifestUpdateFlow(): boolean {
  return desktopBridge()?.platform === "darwin";
}

/** What a forced update offers on this host: the dialog's copy and its
 *  action both come from this, so no UI file branches on platform:
 *  - `reload` (web): index.html revalidates, so a reload runs the fresh shell;
 *  - `restart` (Windows/Linux): restart into the silently staged build;
 *  - `download` (macOS): hand the published dmg to the OS browser;
 *  - `install` (Android): hand the staged APK to the system installer. */
export type UpdateAction = "reload" | "restart" | "download" | "install";

export function updateAction(): UpdateAction {
  const host = detectHost();
  if (host === "android") return "install";
  if (host !== "electron") return "reload";
  return usesManifestUpdateFlow() ? "download" : "restart";
}

/** Retry the same user action after an Android or macOS handoff failed.
 *  Android install failures retry the installer because the staged APK is
 *  still in cache; macOS retries the dmg download. */
export function retryUpdateUsesAction(failure: string | null): boolean {
  const host = detectHost();
  if (host === "android") {
    return (
      failure === "install_blocked" ||
      failure === "install_failed" ||
      failure === "stalled"
    );
  }
  return (
    host === "electron" &&
    usesManifestUpdateFlow() &&
    failure === "download_failed"
  );
}

// ── Android storage (Capacitor Preferences behind a sync map) ───────────────

/** Session-authoritative mirror of the offline KV. Preferences is async but
 *  the offline engine reads synchronously, so every read serves this map:
 *  hydrated once at boot (see hydrateAndroidStorage) with each set/delete
 *  written through to Preferences in the background. A write that lands
 *  before hydration finishes wins, because hydration only fills keys the
 *  session has not touched yet.
 *
 *  Preferences holds offline caches only, never a credential. The session
 *  token goes to the keystore-backed SecureToken plugin. */
const androidMemory = new Map<string, string>();
const androidTouched = new Set<string>();

function androidStorage(): CoreStorage {
  return {
    get(key) {
      return androidMemory.get(key) ?? null;
    },
    set(key, value) {
      androidTouched.add(key);
      androidMemory.set(key, value);
      void capacitorPreferences()
        .then(({ Preferences }) => Preferences.set({ key, value }))
        .catch(() => {
          // native store unavailable, so the memory map still serves this session
        });
    },
    delete(key) {
      androidTouched.add(key);
      androidMemory.delete(key);
      void capacitorPreferences()
        .then(({ Preferences }) => Preferences.remove({ key }))
        .catch(() => {
          // native store unavailable, so the memory map still serves this session
        });
    },
  };
}

/** LocalCachePlugin.kt reads every Preferences entry in one bridge call on a
 *  background thread, so start-up never waits on one call per key. */
const localCache = androidPlugin<{
  readAll(): Promise<{ entries: Record<string, unknown> }>;
}>("LocalCache");

/** Loads the persisted offline KV into the session map. Awaited once from
 *  main.tsx before the first render on Android only, where the offline engine
 *  reads synchronously, so an unhydrated map would look like a fresh install
 *  (new device identity) until the next launch. */
export async function hydrateAndroidStorage(): Promise<void> {
  if (detectHost() !== "android") return;
  try {
    const { plugin } = await localCache();
    const { entries } = await plugin.readAll();
    for (const [key, value] of Object.entries(entries)) {
      if (
        typeof value === "string" &&
        !androidTouched.has(key) &&
        !androidMemory.has(key)
      ) {
        androidMemory.set(key, value);
      }
    }
  } catch {
    // native store unavailable, so the memory map stays authoritative
  }
}

// ── native listener helper ────────────────────────────────────────────────────

/** Minimal listener handle shared by the native plugins (both expose
 *  remove()). Declared locally so no native package is imported eagerly. */
type NativeListenerHandle = {
  remove: () => Promise<void>;
};

/** Subscribes through a lazily imported native plugin, falling back to the
 *  window listeners when the plugin is missing. The adapter contract is
 *  synchronous, so the native subscription resolves in the background while
 *  the caller already holds a working unsubscribe. */
export function nativeListener(
  subscribe: () => Promise<NativeListenerHandle>,
  fallback: () => () => void,
): () => void {
  let cleanup: (() => void) | null = null;
  let settled = false;
  subscribe()
    .then((handle) => {
      if (settled) {
        void handle.remove();
        return;
      }
      settled = true;
      cleanup = () => {
        void handle.remove();
      };
    })
    .catch(() => {
      if (settled) return;
      settled = true;
      cleanup = fallback();
    });
  return () => {
    settled = true;
    cleanup?.();
  };
}

/** Browser online/offline subscription: the fallback when the native
 *  Network plugin is unavailable, and the implementation on web/Electron. */
function windowNetworkListener(
  onChange: (online: boolean) => void,
): () => void {
  const online = () => onChange(true);
  const offline = () => onChange(false);
  window.addEventListener("online", online);
  window.addEventListener("offline", offline);
  return () => {
    window.removeEventListener("online", online);
    window.removeEventListener("offline", offline);
  };
}

/** Online and offline on this shell. */
function watchNetwork(onChange: (online: boolean) => void): () => void {
  if (detectHost() !== "android") return windowNetworkListener(onChange);
  return nativeListener(
    () =>
      capacitorNetwork().then(({ Network }) =>
        Network.addListener("networkStatusChange", ({ connected }) =>
          onChange(connected),
        ),
      ),
    () => windowNetworkListener(onChange),
  );
}

/** A refocus fires visibilitychange and focus back to back, so foreground
 *  triggers closer than this share one update check. */
const FOREGROUND_DEDUPE_MS = 1_000;

/** Checks only while the app is visible; returning and reconnecting check now. */
export function watchUpdateCheckTriggers(
  checkNow: (queueIfInFlight?: boolean) => void,
  intervalMs: number,
  onForeground?: () => void,
): () => void {
  let foreground = document.visibilityState === "visible";
  let online = navigator.onLine;
  let timer: number | null = null;
  let lastForegroundCheck = 0;

  const clearTimer = () => {
    if (timer === null) return;
    window.clearInterval(timer);
    timer = null;
  };
  const host = detectHost();
  const schedule = () => {
    clearTimer();
    // The desktop app spends its day in the tray, so it keeps checking there.
    if (foreground || host === "electron")
      timer = window.setInterval(() => checkNow(true), intervalMs);
  };
  const foregroundCheck = () => {
    const now = Date.now();
    if (now - lastForegroundCheck < FOREGROUND_DEDUPE_MS) return;
    lastForegroundCheck = now;
    onForeground?.();
    checkNow(true);
  };
  const setForeground = (next: boolean, forceCheck = false) => {
    const changed = foreground !== next;
    foreground = next;
    schedule();
    if (foreground && (changed || forceCheck)) foregroundCheck();
  };
  const onVisibilityChange = () =>
    setForeground(document.visibilityState === "visible");
  const onNetworkChange = (connected: boolean) => {
    const returned = !online && connected;
    online = connected;
    if (returned && foreground) checkNow(true);
  };

  document.addEventListener("visibilitychange", onVisibilityChange);
  // Browser tabs get no visibility event when the window is already visible,
  // so focus is the trigger that catches a deploy while the tab stays open.
  const onFocus = () => {
    if (document.visibilityState !== "visible") return;
    foregroundCheck();
  };
  if (host === "web") window.addEventListener("focus", onFocus);
  const removeNetworkListener = watchNetwork(onNetworkChange);
  const removeAppListener =
    host === "android"
      ? nativeListener(
          () =>
            capacitorApp().then(({ App }) =>
              App.addListener("appStateChange", ({ isActive }) =>
                setForeground(isActive, isActive),
              ),
            ),
          () => () => {},
        )
      : () => {};

  schedule();
  return () => {
    clearTimer();
    document.removeEventListener("visibilitychange", onVisibilityChange);
    if (host === "web") window.removeEventListener("focus", onFocus);
    removeNetworkListener();
    removeAppListener();
  };
}

/** Counts Android foreground returns. The install handoff compares two reads
 *  so a resume that lands before the plugin result finishes is still acted
 *  on instead of leaving the UI stuck on "installing". */
let androidResumeCount = 0;

export function androidResumeVersion(): number {
  return androidResumeCount;
}

/** Runs on every Android return to the foreground. The fallback covers a
 *  bundle previewed in a browser with no native bridge. */
export function watchAndroidResume(onResume: () => void): () => void {
  if (detectHost() !== "android") return () => {};
  const resumed = () => {
    androidResumeCount += 1;
    onResume();
  };
  return nativeListener(
    () =>
      capacitorApp().then(({ App }) =>
        App.addListener("appStateChange", ({ isActive }) => {
          if (isActive) resumed();
        }),
      ),
    () => {
      const onVisibility = () => {
        if (document.visibilityState === "visible") resumed();
      };
      document.addEventListener("visibilitychange", onVisibility);
      return () =>
        document.removeEventListener("visibilitychange", onVisibility);
    },
  );
}

// ── Android permissions ─────────────────────────────────────────────────────

export type DevicePermissionKey = "camera" | "install_packages";
export type DevicePermissionStatus =
  "granted" | "prompt" | "denied" | "unavailable";
export type DevicePermissionsMap = Record<
  DevicePermissionKey,
  DevicePermissionStatus
>;

export type DevicePermissionsBridge = {
  checkAll(): Promise<DevicePermissionsMap>;
  request(permission: DevicePermissionKey): Promise<DevicePermissionStatus>;
  openSettings(permission?: DevicePermissionKey): Promise<DevicePermissionsMap>;
  watchResume(listener: () => void): () => void;
};

const androidPermissionsPlugin = androidPlugin<{
  checkAll(): Promise<{ permissions: DevicePermissionsMap }>;
  request(options: {
    permission: DevicePermissionKey;
  }): Promise<{ status: DevicePermissionStatus }>;
  openSettings(options: {
    permission?: DevicePermissionKey;
  }): Promise<{ permissions: DevicePermissionsMap }>;
}>("Permissions");

const androidPermissions: DevicePermissionsBridge = {
  async checkAll() {
    const { plugin } = await androidPermissionsPlugin();
    return (await plugin.checkAll()).permissions;
  },
  async request(permission) {
    const { plugin } = await androidPermissionsPlugin();
    return (await plugin.request({ permission })).status;
  },
  async openSettings(permission) {
    const { plugin } = await androidPermissionsPlugin();
    return (await plugin.openSettings({ permission })).permissions;
  },
  watchResume: watchAndroidResume,
};

const PREVIEW_PERMISSIONS_FLAG = "threads-preview-android-permissions";
const PREVIEW_PERMISSIONS_STATUSES =
  "threads-preview-android-permissions-statuses";
const previewPermissionBridges = new WeakMap<Window, DevicePermissionsBridge>();

/** Dev-mode-only: local Dev mode serves this branch and a production bundle
 *  never enables it. Vite bakes `DEV` and `MODE` as literals, so the build
 *  folds this to `false` and drops the mock; Bun's test runner resolves `DEV`
 *  to undefined, so its side is explicit. Read per call, not at module load,
 *  because the test harness sets `MODE` after importing this module. */
function previewPermissionsEnabled(): boolean {
  if (import.meta.env.MODE !== "dev-mode") return false;
  return import.meta.env.DEV === true || typeof Bun !== "undefined";
}

function previewPermissionStatus(
  value: unknown,
): DevicePermissionStatus | undefined {
  if (
    value === "granted" ||
    value === "prompt" ||
    value === "denied" ||
    value === "unavailable"
  ) {
    return value;
  }
}

function previewDevicePermissions(): DevicePermissionsBridge | null {
  if (!previewPermissionsEnabled() || typeof window === "undefined")
    return null;
  const params = new URLSearchParams(window.location.search);
  const enabledByUrl = params.get("androidPermissions") === "1";
  let enabledInSession = false;
  try {
    if (enabledByUrl)
      window.sessionStorage.setItem(PREVIEW_PERMISSIONS_FLAG, "1");
    enabledInSession =
      window.sessionStorage.getItem(PREVIEW_PERMISSIONS_FLAG) === "1";
  } catch {
    // The URL still works when storage is blocked.
  }
  if (!enabledByUrl && !enabledInSession) return null;
  const existing = previewPermissionBridges.get(window);
  if (existing) return existing;

  let saved: unknown;
  try {
    saved = JSON.parse(
      window.sessionStorage.getItem(PREVIEW_PERMISSIONS_STATUSES) ?? "null",
    );
  } catch {
    // Keep the default statuses when storage is unavailable or corrupt.
  }
  const statuses: DevicePermissionsMap = {
    camera: "prompt",
    install_packages: "prompt",
  };
  if (saved && typeof saved === "object") {
    if ("camera" in saved)
      statuses.camera =
        previewPermissionStatus(saved.camera) ?? statuses.camera;
    if ("install_packages" in saved) {
      statuses.install_packages =
        previewPermissionStatus(saved.install_packages) ??
        statuses.install_packages;
    }
  }
  statuses.camera =
    previewPermissionStatus(params.get("permCamera")) ?? statuses.camera;
  statuses.install_packages =
    previewPermissionStatus(params.get("permInstallPackages")) ??
    statuses.install_packages;

  const persist = () => {
    try {
      window.sessionStorage.setItem(
        PREVIEW_PERMISSIONS_STATUSES,
        JSON.stringify(statuses),
      );
    } catch {
      // Keep the in-memory preview working.
    }
  };
  persist();

  const bridge: DevicePermissionsBridge = {
    checkAll: () => {
      // A UI test sets this flag to drive the failed-check path. `DEV` is a
      // build-time literal, so a production bundle folds this branch, and the
      // flag name with it, straight out.
      if (
        import.meta.env.DEV === true &&
        (globalThis as { __ksPermissionCheckFails?: boolean })
          .__ksPermissionCheckFails
      ) {
        return Promise.reject(new Error("check failed"));
      }
      return Promise.resolve({ ...statuses });
    },
    request: (permission) => {
      if (statuses[permission] !== "unavailable") {
        statuses[permission] = "granted";
        persist();
      }
      return Promise.resolve(statuses[permission]);
    },
    openSettings: (permission = "camera") => {
      if (
        statuses[permission] === "denied" ||
        (permission === "install_packages" && statuses[permission] === "prompt")
      ) {
        statuses[permission] = "granted";
        persist();
      }
      return Promise.resolve({ ...statuses });
    },
    watchResume: (listener) => {
      const onVisible = () => {
        if (document.visibilityState === "visible") listener();
      };
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("focus", onVisible);
      return () => {
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("focus", onVisible);
      };
    },
  };
  previewPermissionBridges.set(window, bridge);
  return bridge;
}

export function devicePermissions(): DevicePermissionsBridge | null {
  if (detectHost() === "android") return androidPermissions;
  return previewDevicePermissions();
}

// ── app-core adapter ────────────────────────────────────────────────────────

function localStorageStorage(): CoreStorage {
  return {
    get(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch {
        // quota/unavailable, so caches stay in memory for this session
      }
    },
    delete(key) {
      try {
        localStorage.removeItem(key);
      } catch {
        // ignore
      }
    },
  };
}

const platformPdf = loadOnce(() => import("./platform-pdf"));

/** True when this browser's share sheet takes a PDF file. */
function sharesPdfFiles(): boolean {
  if (typeof navigator.canShare !== "function") return false;
  const sample = new File(["%PDF-"], "challan.pdf", {
    type: "application/pdf",
  });
  return navigator.canShare({ files: [sample] });
}

/**
 * Where this device can send a PDF, best first. WhatsApp needs the desktop
 * app's wide layout, because only that layout has the WhatsApp tab.
 */
export function pdfShareTargets(): readonly PdfShareTarget[] {
  const host = detectHost();
  if (host === "android") return ["system"];
  if (host === "electron")
    return window.matchMedia("(min-width: 768px)").matches
      ? ["whatsapp", "save"]
      : ["save"];
  return sharesPdfFiles() ? ["system", "save"] : ["save"];
}

/** Configures app-core before the first render. Web uses an HttpOnly cookie,
 * Android uses SecureToken, and Electron attaches its token in main. */
export function configureWebCore(appVersion: string): void {
  const host = detectHost();
  // Set the host marker before rendering; shell styling uses this adapter's
  // resolved capabilities without detecting hosts inside pages.
  document.documentElement.dataset.host = host;
  const desktop = window.desktop;
  const apiOrigin = bakedApiOrigin();
  const adapter: PlatformAdapter = {
    host,
    apiBaseUrl: apiOrigin,
    appVersion,
    printPdf: async (file) => (await platformPdf()).printPdfInHost(file),
    sharePdf: async (file, target) =>
      (await platformPdf()).sharePdfInHost(file, target),
    storage: host === "android" ? androidStorage() : localStorageStorage(),
    fetchCredentials: host === "web" ? "include" : "omit",
    async requestHeaders(): Promise<Record<string, string>> {
      if (host === "electron")
        return {
          "X-Platform": "desktop",
          "X-Device-Label": DEVICE_LABELS.desktop,
        };
      if (host === "android") {
        const token = await this.readToken();
        return {
          "X-Platform": "android",
          "X-Device-Label": DEVICE_LABELS.android,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        };
      }
      return { "X-Platform": "web" };
    },
    async readToken() {
      // Main attaches the desktop token and a browser sends its cookie, so only
      // Android holds one here. Its store never degrades to a readable file:
      // an unreachable keystore means signing in again.
      return host === "android" ? readAndroidToken() : null;
    },
    async writeToken(token) {
      if (host === "electron") {
        try {
          await window.desktop?.setToken(token);
        } catch {
          // storage unavailable, so the session still works via bearer for this run
        }
        return;
      }
      if (host === "android") {
        try {
          // An empty string is the plugin's clear signal: the session token
          // is never the empty string.
          const { plugin } = await secureToken();
          await plugin.writeToken({ token: token ?? "" });
          // The store now holds this value, so the next request needs no
          // decrypt and a sign-out cannot be undone by a stale cached token.
          // The version bump also retires any read still in flight, and the
          // cleared flight means the next read asks the store, never an older
          // bridge call that began before this write.
          androidTokenVersion += 1;
          androidToken = token || null;
          androidTokenRead = null;
        } catch {
          // keystore unavailable, so the user signs in again next launch. The
          // store keeps whatever it held, so the cache is left alone too.
        }
      }
    },
    onNetworkChange: watchNetwork,
  };
  if (host === "electron" && desktop) {
    adapter.transport = (path, init) => desktop.api(path, init);
  }
  configureCore(adapter);
}

// ── Android deep links ────────────────────────────────────────────────────────

/** Opens the approval page of a sign-in QR link (parseQrScanId reads both the
 *  threads:// and the https form). Any other link is ignored, so a link can
 *  never send the app to a page of its choosing. */
function routeDeepLink(url: string): void {
  const id = parseQrScanId(url);
  if (!id) return;
  window.history.pushState(null, "", `/login/scan/${encodeURIComponent(id)}`);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

let deepLinksWired = false;

/** Routes links Android hands the app, at launch or while it runs. Called once
 *  by main.tsx; the subscription lives as long as the process. */
export async function initAndroidDeepLinks(): Promise<void> {
  if (detectHost() !== "android" || deepLinksWired) return;
  deepLinksWired = true;
  try {
    const { App } = await capacitorApp();
    await App.addListener("appUrlOpen", (event) => {
      if (typeof event?.url === "string") routeDeepLink(event.url);
    });
  } catch {
    // No plugin: links do not route, and the app opens on its last page.
  }
}

/** Native session-token store (SecureTokenPlugin.kt), AES-GCM under a
 *  non-exportable Android Keystore key. */
const secureToken = androidPlugin<{
  readToken(): Promise<{ token: string | null }>;
  writeToken(options: { token: string }): Promise<void>;
}>("SecureToken");

// ── Android session token, read once ────────────────────────────────────────

/** The token the native store answered with, kept for this run.
 *  `undefined` means the store has not answered yet: a request burst then
 *  shares one decrypt instead of paying for one per request. */
let androidToken: string | null | undefined;
/** The read in flight. Cleared when it settles so a later read can ask again. */
let androidTokenRead: Promise<string | null> | null = null;
/** Counts writes, so a read that began before one cannot restore an old value. */
let androidTokenVersion = 0;

/** Waits between tries of a store that did not answer. */
const TOKEN_RETRY_MS = [200, 500, 1_000];
/** It failed every try, so later requests do not wait for it again. */
let tokenStoreDown = false;

/** A request sent without its token comes back as a dead session, which signs
 *  the person out for good. So a short keystore failure is waited out first. */
async function askSecureToken(): Promise<{ token: string | null }> {
  const waits = tokenStoreDown ? [] : TOKEN_RETRY_MS;
  for (const wait of waits) {
    try {
      return await (await secureToken()).plugin.readToken();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  tokenStoreDown = true;
  const answer = await (await secureToken()).plugin.readToken();
  tokenStoreDown = false;
  return answer;
}

/**
 * The Android session token, from the in-memory copy when there is one.
 *
 * A bridge or keystore failure that lasts is not cached as "signed out": it
 * answers null for that one request and leaves the cache unset, so the next
 * request asks the store again.
 */
function readAndroidToken(): Promise<string | null> {
  if (androidToken !== undefined) return Promise.resolve(androidToken);
  if (androidTokenRead) return androidTokenRead;
  const version = androidTokenVersion;
  const flight = (async () => {
    try {
      const { token } = await askSecureToken();
      const value = token || null;
      // A write landed while the bridge was still decrypting, so its value is
      // newer than this answer and this one must not undo it.
      if (version !== androidTokenVersion) return androidToken ?? null;
      // A real answer, including "no token", is worth keeping.
      androidToken = value;
      return value;
    } catch {
      // A rejected read is never cached: `androidToken` stays unset, the
      // flight slot clears below, and the next call asks the store again.
      // A write that landed meanwhile still wins.
      if (version !== androidTokenVersion) return androidToken ?? null;
      return null;
    }
  })();
  androidTokenRead = flight;
  // Only this read clears the slot: a write, or a read it started afterwards,
  // owns the newer one.
  flight.finally(() => {
    if (androidTokenRead === flight) androidTokenRead = null;
  });
  return flight;
}

/**
 * Starts the keystore decrypt before the first API call needs it, so the
 * native round-trip overlaps the offline-storage hydration instead of
 * delaying the first request. Called once from main.tsx on Android; a no-op
 * in every other shell (which reads no token here at all).
 */
export function prewarmAndroidToken(): void {
  if (detectHost() !== "android") return;
  void readAndroidToken();
}

// ── Camera capability (used by QR sign-in and device approval) ──────────────

/** The viewport width at which web layouts switch from phone to wide. Camera
 *  scanning is a phone-only capability, so wide web viewports never scan. */
const CAMERA_SCAN_WIDE_QUERY = "(min-width: 768px)";

/**
 * True when this host and viewport support camera scanning. Electron never
 * scans at any width, Android always can, and web only on phone-width
 * viewports (below 768px), never on wide PC browser windows.
 */
export function isCameraScanSupported(): boolean {
  const host = detectHost();
  if (host === "electron") return false;
  if (host === "android") return true;
  return typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
    ? !window.matchMedia(CAMERA_SCAN_WIDE_QUERY).matches
    : false;
}

/**
 * Subscribes to camera scan support. Emits the current value immediately,
 * then updates on viewport width changes (web only; Android and Electron are
 * fixed for the life of the process).
 */
export function watchCameraScanSupported(
  onChange: (supported: boolean) => void,
): () => void {
  onChange(isCameraScanSupported());
  if (
    detectHost() !== "web" ||
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return () => {};
  }
  const query = window.matchMedia(CAMERA_SCAN_WIDE_QUERY);
  const listener = () => onChange(isCameraScanSupported());
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

// ── Clipboard (used by Copy link) ───────────────────────────────────────────

/**
 * Copies text on behalf of a staff click. The async clipboard API is the
 * normal path; the selection copy covers a window that refuses it, for
 * example a window without focus. Throws when nothing could copy, so the
 * caller says what failed instead of claiming success.
 */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to the selection copy below.
    }
  }
  const field = document.createElement("textarea");
  // The selection copy takes focus off whatever the person was using, so the
  // control they came from gets it back before this returns: a calculator that
  // dropped focus to the page would stop answering its own keys.
  const previousFocus =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  try {
    field.value = text;
    field.setAttribute("readonly", "");
    Object.assign(field.style, {
      position: "fixed",
      top: "-1000px",
      opacity: "0",
    });
    document.body.appendChild(field);
    field.select();
    if (!document.execCommand("copy")) throw new Error("copy_failed");
  } finally {
    field.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

// ── Electron window chrome (used by title-bar.tsx) ──────────────────────────

/** Window-control surface behind the custom title bar. Null on web, where
 * there is no window chrome. Everything touching window.desktop window IPC
 * lives here so no UI file branches on platform. */
type DesktopWindow = {
  hasCaptionControls: boolean;
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<boolean>;
  close: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  onMaximizedChange: (cb: (maximized: boolean) => void) => () => void;
};

export function desktopWindow(): DesktopWindow | null {
  if (detectHost() !== "electron") return null;
  const d = window.desktop;
  if (!d) return null;
  return {
    hasCaptionControls: d.platform !== "darwin",
    minimize: () => d.minimizeWindow(),
    toggleMaximize: () => d.toggleMaximizeWindow(),
    close: () => d.closeWindow(),
    isMaximized: () => d.isMaximizedWindow(),
    onMaximizedChange: (cb) => d.onMaximizedChange(cb),
  };
}

/** Reserve native chrome before first paint without host branches in the UI. */
export function initializeDesktopChrome(): void {
  const win = desktopWindow();
  if (!win) return;
  const root = document.documentElement;
  root.dataset.shell = "desktop";
  root.style.setProperty(
    "--chrome-top-inset",
    "max(var(--wc-btn-h), var(--touch-min))",
  );
  if (win.hasCaptionControls) {
    root.style.setProperty("--wc-w", "calc(var(--wc-btn-w) * 3)");
  } else {
    root.style.setProperty("--tl-inset", "2.25rem");
  }
}

export {
  hapticError,
  hapticImpact,
  hapticSuccess,
  hapticTap,
  hapticWarning,
  supportsHaptics,
} from "./platform-haptics";
