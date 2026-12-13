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
  type Host,
  type PlatformAdapter,
} from "@kataria-syntex/app-core/adapter";
import { DEVICE_LABELS } from "@kataria-syntex/shared/devices";
import { parseQrScanId } from "@kataria-syntex/shared/next-path";
import type { PrintPaper } from "@kataria-syntex/shared/print-paper";
import type { DesktopBridge } from "../../../electron/preload";

/** Minimal shape of the Capacitor native bridge (v8 exposes
 *  window.Capacitor with isNativePlatform/getPlatform). Declared locally so
 *  this bundle never imports @capacitor/core eagerly, because browsers have no
 *  bridge to read. */
type CapacitorBridge = {
  isNativePlatform: () => boolean;
  getPlatform: () => string;
};

function isCapacitorBridge(value: unknown): value is CapacitorBridge {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.isNativePlatform === "function" &&
    typeof record.getPlatform === "function"
  );
}

/** The Capacitor bridge inside the native shell. Null in every browser;
 *  feature-detected, never user-agent sniffed. */
function capacitorBridge(): CapacitorBridge | null {
  if (typeof window === "undefined") return null;
  const raw = (window as unknown as Record<string, unknown>).Capacitor;
  return isCapacitorBridge(raw) ? raw : null;
}

export function detectHost(): Host {
  if (typeof window === "undefined") return "web";
  if (window.desktop) return "electron";
  const bridge = capacitorBridge();
  if (
    bridge &&
    bridge.isNativePlatform() &&
    bridge.getPlatform() === "android"
  ) {
    return "android";
  }
  return "web";
}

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

export const capacitorCore = loadOnce(() => import("@capacitor/core"));
export const capacitorApp = loadOnce(() => import("@capacitor/app"));
const capacitorNetwork = loadOnce(() => import("@capacitor/network"));
const capacitorPreferences = loadOnce(() => import("@capacitor/preferences"));

/** The Electron IPC bridge (see electron/preload.ts). Null on web.
 * Everything that touches window.desktop outside this file goes through
 * here (or desktopWindow below) so the bridge surface stays in one module. */
export function desktopBridge(): DesktopBridge | null {
  if (detectHost() !== "electron") return null;
  return window.desktop ?? null;
}

/** Web and the desktop app float the calculator panel on wide layouts. The
 *  Android shell gives the calculator the full-screen page at every width,
 *  because a dragged panel inside the WebView is not wanted there. */
export function supportsFloatingCalculator(): boolean {
  const host = detectHost();
  return host === "web" || host === "electron";
}

type AppAppearancePlugin = {
  setTheme(options: { light: boolean; background: string }): Promise<void>;
};

const appAppearance = loadOnce(() =>
  capacitorCore().then(({ registerPlugin }): AppAppearancePlugin => {
    const plugin = registerPlugin<AppAppearancePlugin>("AppAppearance");
    // Bound methods: the Capacitor proxy itself must never be awaited (see
    // installer below).
    return { setTheme: (options) => plugin.setTheme(options) };
  }),
);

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
 *  reach the Capacitor bridge or the Electron IPC channel again. */
type NativeAppearance = { light: boolean; background: string; card?: string };
let lastNativeAppearance: NativeAppearance | null = null;

/** Save the desktop canvas (and the card color behind WhatsApp) and keep
 *  Android's system bars readable. */
export function syncNativeAppearance(
  theme: "light" | "dark",
  background: string,
  card?: string,
): void {
  const light = theme === "light";
  const host = detectHost();
  // Both shells take strict `#rrggbb` hex only (CSS serializes registered
  // colors as rgb(), which Android's Color.parseColor rejects and Electron
  // may throw on): an unreadable background syncs nothing, and an
  // unreadable card syncs as absent rather than reaching main unvalidated.
  const hexBackground = normalizeColorHex(background);
  if (!hexBackground) return;
  const hexCard = card === undefined ? undefined : normalizeColorHex(card);
  if (host === "electron") {
    const setThemeBackground = window.desktop?.setThemeBackground;
    if (!setThemeBackground) return;
    const next: NativeAppearance = {
      light,
      background: hexBackground,
      card: hexCard,
    };
    const sent = lastNativeAppearance;
    if (
      sent &&
      sent.light === next.light &&
      sent.background === next.background &&
      sent.card === next.card
    ) {
      return;
    }
    lastNativeAppearance = next;
    void setThemeBackground(hexBackground, hexCard).catch(() => {
      // Keep the renderer theme if the window is closing.
      if (lastNativeAppearance === next) lastNativeAppearance = null;
    });
  } else if (host === "android") {
    const next: NativeAppearance = {
      light,
      background: hexBackground,
      card: hexCard,
    };
    const sent = lastNativeAppearance;
    if (
      sent &&
      sent.light === next.light &&
      sent.background === next.background &&
      sent.card === next.card
    ) {
      return;
    }
    lastNativeAppearance = next;
    void appAppearance()
      .then((plugin) => plugin.setTheme({ light, background: hexBackground }))
      .catch(() => {
        // A failed native call keeps the current system bar appearance.
        if (lastNativeAppearance === next) lastNativeAppearance = null;
      });
  }
}

/** True outside plain browsers, which means the Electron and Android shells. */
export const isNative = () => detectHost() !== "web";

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

/** Loads the persisted offline KV into the session map. Awaited once from
 *  main.tsx before the first render on Android only, where the offline engine
 *  reads synchronously, so an unhydrated map would look like a fresh install
 *  (new device identity) until the next launch. */
export async function hydrateAndroidStorage(): Promise<void> {
  if (detectHost() !== "android") return;
  try {
    // LocalCachePlugin.kt reads every Preferences entry in one bridge call on
    // a background thread, so start-up never waits on one call per key.
    const { registerPlugin } = await capacitorCore();
    const plugin = registerPlugin<{
      readAll(): Promise<{ entries: Record<string, unknown> }>;
    }>("LocalCache");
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
function nativeListener(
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
  /** A refocus fires visibilitychange and focus back to back, so the shared
   *  foreground path runs once per window instead of fetching twice. 0 keeps
   *  the first genuine check. */
  let lastForegroundCheck = 0;

  const clearTimer = () => {
    if (timer === null) return;
    window.clearInterval(timer);
    timer = null;
  };
  const schedule = () => {
    clearTimer();
    if (foreground)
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
  const host = detectHost();
  // Browser tabs get no visibility event when the window is already visible,
  // so focus is the trigger that catches a deploy while the tab stays open.
  const onFocus = () => {
    if (document.visibilityState !== "visible") return;
    foregroundCheck();
  };
  if (host === "web") window.addEventListener("focus", onFocus);
  let removeNetworkListener: () => void;
  let removeAppListener = () => {};
  if (host === "android") {
    removeNetworkListener = nativeListener(
      () =>
        capacitorNetwork().then(({ Network }) =>
          Network.addListener("networkStatusChange", ({ connected }) =>
            onNetworkChange(connected),
          ),
        ),
      () => windowNetworkListener(onNetworkChange),
    );
    removeAppListener = nativeListener(
      () =>
        capacitorApp().then(({ App }) =>
          App.addListener("appStateChange", ({ isActive }) =>
            setForeground(isActive, isActive),
          ),
        ),
      () => () => {},
    );
  } else {
    removeNetworkListener = windowNetworkListener(onNetworkChange);
  }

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
  return nativeListener(
    () =>
      capacitorApp().then(({ App }) =>
        App.addListener("appStateChange", ({ isActive }) => {
          if (isActive) {
            androidResumeCount += 1;
            onResume();
          }
        }),
      ),
    () => {
      const onVisibility = () => {
        if (document.visibilityState === "visible") {
          androidResumeCount += 1;
          onResume();
        }
      };
      document.addEventListener("visibilitychange", onVisibility);
      return () =>
        document.removeEventListener("visibilitychange", onVisibility);
    },
  );
}

// ── Keyboard insets (soft keyboard occlusion) ─────────────────────────────────

/** One keyboard observation from the host: how much of the layout viewport
 *  the soft keyboard covers, whether the platform already animates that
 *  coverage frame by frame, and where the visible area ends in layout
 *  viewport CSS px. Android also reports the system bar safe areas. */
export type KeyboardInsetSample = {
  inset: number;
  animated: boolean;
  visibleBottom: number;
  safeInsets?: { top: number; right: number; bottom: number; left: number };
};

/** The state KeyboardInsetsPlugin (apps/android) reports: the IME occlusion
 *  plus the safe areas, in CSS px. */
type KeyboardInsetsState = {
  inset: number;
  animated: boolean;
  safeTop: number;
  safeRight: number;
  safeBottom: number;
  safeLeft: number;
};

type KeyboardInsetsPlugin = {
  get(): Promise<KeyboardInsetsState>;
  addListener(
    event: "inset",
    listener: (state: KeyboardInsetsState) => void,
  ): Promise<NativeListenerHandle>;
};

const keyboardInsets = loadOnce(() =>
  capacitorCore().then(({ registerPlugin }): KeyboardInsetsPlugin => {
    const plugin = registerPlugin<KeyboardInsetsPlugin>("KeyboardInsets");
    return {
      get: () => plugin.get(),
      addListener: (event, listener) => plugin.addListener(event, listener),
    };
  }),
);

/** Web and desktop source of truth: the visual viewport carries the keyboard,
 *  so it shrinks (and pans) while the layout viewport stays put. Pinch zoom
 *  shrinks it too, so a zoomed page reads as "no keyboard". */
function visualViewportKeyboardListener(
  onChange: (sample: KeyboardInsetSample) => void,
): () => void {
  const sample = (): KeyboardInsetSample => {
    const viewport = window.visualViewport;
    if (!viewport || viewport.scale > 1.01) {
      return { inset: 0, animated: false, visibleBottom: window.innerHeight };
    }
    return {
      inset: Math.max(
        0,
        Math.round(window.innerHeight - viewport.height - viewport.offsetTop),
      ),
      animated: false,
      visibleBottom: Math.round(viewport.offsetTop + viewport.height),
    };
  };
  // Resize and scroll often fire together; one publish per frame is enough.
  let frame = 0;
  const publish = () => {
    frame = 0;
    onChange(sample());
  };
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(publish);
  };
  window.addEventListener("resize", schedule);
  window.visualViewport?.addEventListener("resize", schedule);
  window.visualViewport?.addEventListener("scroll", schedule);
  publish();
  return () => {
    if (frame) cancelAnimationFrame(frame);
    window.removeEventListener("resize", schedule);
    window.visualViewport?.removeEventListener("resize", schedule);
    window.visualViewport?.removeEventListener("scroll", schedule);
  };
}

/** Subscribes to soft keyboard occlusion on this host. Android reads the
 *  native KeyboardInsets plugin; web and desktop read the visual viewport. */
export function subscribeKeyboardInset(
  onChange: (sample: KeyboardInsetSample) => void,
): () => void {
  if (detectHost() !== "android") {
    return visualViewportKeyboardListener(onChange);
  }
  const sample = (state: KeyboardInsetsState): KeyboardInsetSample => ({
    inset: state.inset,
    animated: state.animated,
    // The edge-to-edge window keeps its full size under adjustResize (the
    // plugin hands the WebView zeroed insets), so the visible bottom is the
    // layout viewport's bottom minus the reported occlusion.
    visibleBottom: Math.max(0, window.innerHeight - state.inset),
    safeInsets: {
      top: state.safeTop,
      right: state.safeRight,
      bottom: state.safeBottom,
      left: state.safeLeft,
    },
  });
  // Unsubscribing must also cancel the late writes the async plugin calls
  // below can still deliver.
  let active = true;
  const unsubscribe = nativeListener(
    () =>
      keyboardInsets().then(async (plugin) => {
        const handle = await plugin.addListener("inset", (state) => {
          if (active) onChange(sample(state));
        });
        // Sync the state the keyboard already had when the page (re)loaded;
        // listener events cover every change from the subscription onward.
        try {
          const state = await plugin.get();
          if (active) onChange(sample(state));
        } catch {
          // The listener above still reports every change.
        }
        return handle;
      }),
    () => visualViewportKeyboardListener(onChange),
  );
  return () => {
    active = false;
    unsubscribe();
  };
}

export type DevicePermissionKey = "camera" | "install_packages";
export type DevicePermissionStatus =
  "granted" | "prompt" | "denied" | "unavailable";
export type DevicePermissionsMap = Record<
  DevicePermissionKey,
  DevicePermissionStatus
>;

export type DevicePermissionsBridge = {
  checkAll(): Promise<DevicePermissionsMap>;
  check(permission: DevicePermissionKey): Promise<DevicePermissionStatus>;
  request(permission: DevicePermissionKey): Promise<DevicePermissionStatus>;
  openSettings(permission?: DevicePermissionKey): Promise<DevicePermissionsMap>;
  watchResume(listener: () => void): () => void;
};

type PermissionResult = {
  permission: DevicePermissionKey;
  status: DevicePermissionStatus;
};

type PermissionOptions = { permission: DevicePermissionKey };

type PermissionsPlugin = {
  checkAll(): Promise<{ permissions: DevicePermissionsMap }>;
  check(options: PermissionOptions): Promise<PermissionResult>;
  request(options: PermissionOptions): Promise<PermissionResult>;
  openSettings(options: {
    permission?: DevicePermissionKey;
  }): Promise<{ permissions: DevicePermissionsMap }>;
};

const androidPermissionsPlugin = loadOnce(() =>
  capacitorCore().then(({ registerPlugin }): PermissionsPlugin => {
    const plugin = registerPlugin<PermissionsPlugin>("Permissions");
    // An async return of the Capacitor proxy would be treated as a thenable.
    return {
      checkAll: () => plugin.checkAll(),
      check: (options) => plugin.check(options),
      request: (options) => plugin.request(options),
      openSettings: (options) => plugin.openSettings(options),
    };
  }),
);

const androidPermissions: DevicePermissionsBridge = {
  checkAll: async () =>
    (await (await androidPermissionsPlugin()).checkAll()).permissions,
  check: async (permission) =>
    (await (await androidPermissionsPlugin()).check({ permission })).status,
  request: async (permission) =>
    (await (await androidPermissionsPlugin()).request({ permission })).status,
  openSettings: async (permission) =>
    (
      await (
        await androidPermissionsPlugin()
      ).openSettings(permission ? { permission } : {})
    ).permissions,
  watchResume: watchAndroidResume,
};

const PREVIEW_PERMISSIONS_FLAG = "ks-preview-android-permissions";
const PREVIEW_PERMISSIONS_STATUSES = "ks-preview-android-permissions-statuses";
const previewPermissionBridges = new WeakMap<Window, DevicePermissionsBridge>();

/** Demo-only: the sample-data demo serves this branch and a production bundle
 *  never enables it. Vite bakes `DEV` and `MODE` as literals, so the build
 *  folds this to `false` and drops the mock; Bun's test runner resolves `DEV`
 *  to undefined, so its side is explicit. Read per call, not at module load,
 *  because the test harness sets `MODE` after importing this module. */
function previewPermissionsEnabled(): boolean {
  if (import.meta.env.MODE !== "demo") return false;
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
    check: (permission) => Promise.resolve(statuses[permission]),
    request: (permission) => {
      if (statuses[permission] === "prompt") {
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

/**
 * The baked API origin, normalized to an absolute https:// URL (or "" for
 * same-origin). VITE_API_URL comes from the APP_URL repo variable, which is
 * a bare FQDN: a scheme-less value would make every fetch URL RELATIVE
 * (requests land on <page>/app.example.com/api/… → SPA HTML → the app reads
 * "offline"), so a bare host is always upgraded to https. Native shells'
 * build steps do the same normalization (electron/build.ts,
 * apps/android/scripts/build-web.ts). Android has no same-origin to fall back
 * to: its page origin is the local bundle, so an empty value there is a
 * build misconfiguration.
 */
function bakedApiOrigin(): string {
  const raw = import.meta.env.VITE_API_URL?.trim();
  if (!raw) {
    // Web is same-origin, so an empty base is correct there. Android and
    // Electron serve a local bundle whose origin is NOT the API, so an empty
    // base makes every fetch resolve against the WebView/Electron origin:
    // /api/health returns the SPA shell (or nothing), the classifier reads it
    // as a network failure, and the app shows "offline / no internet" while
    // the device has a perfect connection. Fail at boot instead of shipping
    // a build that can never reach the server.
    // Electron in development sends every API call through main's bridge,
    // which reads its own origin at runtime, so the renderer base is unused.
    if (detectHost() !== "web" && !electronDev()) {
      throw new Error(
        `VITE_API_URL is not baked into this ${detectHost()} build, so the app cannot reach the API. Rebuild with VITE_API_URL set (the Android step is bun run build:web:apk with the env exported; see apps/app/spec.md Section 5.1).`,
      );
    }
    return "";
  }
  return httpsApiOrigin(raw);
}

/** One absolute https origin: a bare host gains the scheme, slashes drop. */
export function httpsApiOrigin(raw: string): string {
  // An explicit http:// origin is upgraded as well: the baked base is
  // documented as https, and every shell blocks cleartext to it anyway
  // (browsers as mixed content, Android at targetSdk 36, Electron by reading
  // its own).
  const target = raw.replace(/^http:\/\//i, "https://");
  if (/^https?:\/\//i.test(target)) return target.replace(/\/+$/, "");
  return `https://${target.replace(/\/+$/, "")}`;
}

/** A URL parser's canonical origin, or "" when the value is not one. */
function canonicalOrigin(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return "";
  }
}

/** The workerd API port the dev servers proxy to (vite.config.ts, electron/dev.ts). */
const DEV_API_PORT = 3000;

/** Electron in development: no baked origin, and its API calls go through main. */
function electronDev(): boolean {
  return Boolean(import.meta.env.DEV) && detectHost() === "electron";
}

/**
 * The origin a sign-in QR code must carry. The web shell prints its own page
 * origin; Android and Electron serve their page from a local bundle, so their
 * codes carry the baked API origin instead (the host the Android App Link
 * filter claims). Electron in development bakes no origin because its API
 * calls go through main, so it can only compare with the page origin.
 *
 * Both sides of that comparison are URL-parser output, so the value is
 * normalized here: a baked `https://App.Example.com:443` must match the
 * `https://app.example.com` the server prints, because the validators that
 * accept APP_URL allow capitals and an explicit default port.
 */
export function loginQrOrigin(): string {
  const api = bakedApiOrigin();
  if (api) return canonicalOrigin(api);
  return canonicalOrigin(
    typeof window === "undefined" ? "" : window.location.origin,
  );
}

/**
 * Every origin a sign-in code may carry. The page origin is the usual one; a
 * development build also accepts the API origin on the same loopback host,
 * because the Electron dev shell is served on Vite's port while the
 * development API prints its codes for its own port. A production build is
 * never widened: the origin is always baked there, so nothing is added.
 */
export function acceptedLoginQrOrigins(input: {
  readonly origin: string;
  readonly pageOrigin: string;
  readonly dev: boolean;
}): readonly string[] {
  const page = canonicalOrigin(input.pageOrigin);
  const own = canonicalOrigin(input.origin) || page;
  const origins = own ? [own] : [];
  if (!input.dev || !page) return origins;
  const url = new URL(page);
  const loopback =
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1" ||
    url.hostname === "[::1]" ||
    url.hostname === "::1";
  if (!loopback) return origins;
  const devApi = `${url.protocol}//${url.hostname}:${DEV_API_PORT}`;
  if (!origins.includes(devApi)) origins.push(devApi);
  return origins;
}

/** The origins `loginCode` accepts, read from this shell's own values. */
export function loginQrOrigins(): readonly string[] {
  return acceptedLoginQrOrigins({
    origin: loginQrOrigin(),
    pageOrigin: typeof window === "undefined" ? "" : window.location.origin,
    dev: Boolean(import.meta.env.DEV),
  });
}

type DocumentPrintPlugin = {
  printDocument(options: {
    html: string;
    title: string;
    paper: PrintPaper;
  }): Promise<void>;
};

const documentPrint = loadOnce(() =>
  capacitorCore().then(({ registerPlugin }): DocumentPrintPlugin => {
    const plugin = registerPlugin<DocumentPrintPlugin>("DocumentPrint");
    return { printDocument: (options) => plugin.printDocument(options) };
  }),
);

/** Each shell ships this bundle inside its own package, so the desktop
 *  bridge and the Android plugin are always present in their shell. */
async function printDocumentInHost(
  html: string,
  title: string,
  paper: PrintPaper = "a5-portrait",
): Promise<void> {
  const desktop = desktopBridge();
  if (desktop) {
    await desktop.printDocument(html, title, paper);
    return;
  }
  if (detectHost() === "android") {
    await (await documentPrint()).printDocument({ html, title, paper });
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.title = title;
    // allow-same-origin is load-bearing: without it the frame is an opaque
    // origin, and the parent cannot read `print()` or attach `afterprint` on
    // it (Chrome throws SecurityError for both). The sheet stays script-free
    // through its own `default-src 'none'` meta CSP, and every builder
    // escapes its values, so the granted origin reaches no attacker script.
    frame.setAttribute("sandbox", "allow-same-origin allow-modals");
    Object.assign(frame.style, {
      position: "fixed",
      width: "0",
      height: "0",
      border: "0",
    });
    let finished = false;
    const finish = (error?: Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      frame.remove();
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(
      () => finish(new Error("The print dialog did not open. Try again.")),
      120_000,
    );
    frame.onload = () => {
      const target = frame.contentWindow;
      if (!target) {
        finish(new Error("Could not prepare the challan."));
        return;
      }
      target.addEventListener("afterprint", () => finish(), { once: true });
      try {
        target.focus();
        target.print();
      } catch {
        finish(new Error("Could not open the print dialog."));
      }
    };
    // The web dialog takes its page from CSS, so honor `paper` there too,
    // unless the sheet already declares its own `@page`, which wins. Only
    // the size is injected (no margin): each sheet lays out its own insets.
    const pageSize =
      paper === "a5-landscape"
        ? "A5 landscape"
        : paper === "a4-portrait"
          ? "A4 portrait"
          : paper === "a4-landscape"
            ? "A4 landscape"
            : "A5 portrait";
    const sheet = /@page\b/i.test(html)
      ? html
      : (() => {
          const style = `<style>@page { size: ${pageSize}; }</style>`;
          // `\b` keeps <header> and other head-prefixed tags out of this.
          const head = /<head\b[^>]*>/i.exec(html);
          if (head) {
            const after = head.index + head[0].length;
            return html.slice(0, after) + style + html.slice(after);
          }
          // Without a head the style sits after a leading doctype, so the
          // sheet stays in standards mode instead of losing its doctype.
          const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
          const after = doctype ? doctype[0].length : 0;
          return html.slice(0, after) + style + html.slice(after);
        })();
    frame.srcdoc = sheet;
    document.body.append(frame);
  });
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
    printDocument: printDocumentInHost,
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
      // The host is resolved once per adapter (see configureWebCore) instead
      // of re-detecting it on every request.
      if (host === "electron") {
        // Main attaches the bearer in kc:api and keeps the token out of
        // renderer script, so the desktop adapter has no local copy to report.
        return null;
      }
      if (host === "android") {
        // Keystore-encrypted at rest, and read once per run: the decrypt is
        // slow enough to feel on every request, and writeToken below is the
        // only thing that changes the stored value. No plaintext fallback on
        // purpose: a secure store that quietly degrades to a readable file is
        // the bug this replaced, so an unreachable store means the user signs
        // in again instead of their token sitting in a file.
        return readAndroidToken();
      }
      return null;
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
          await (await secureToken()).writeToken({ token: token ?? "" });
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
    onNetworkChange(onChange) {
      if (host !== "android") return windowNetworkListener(onChange);
      return nativeListener(
        () =>
          capacitorNetwork().then(({ Network }) =>
            Network.addListener("networkStatusChange", (status) =>
              onChange(status.connected),
            ),
          ),
        () => windowNetworkListener(onChange),
      );
    },
  };
  if (host === "electron" && desktop) {
    adapter.transport = (path, init) => desktop.api(path, init);
  }
  configureCore(adapter);
}

// ── Android deep links ────────────────────────────────────────────────────────

/**
 * The QR-login payload is a URL whose last path segment is the request id
 * (see use-camera-scanner.ts: the scan side accepts the same shape). Both the
 * custom scheme and the release origin's https form carry it, so this parses
 * either. Returns null for anything that isn't a scan route: the link must
 * not route the app off somewhere unrelated.
 */
function parseScanUrl(url: string): string | null {
  // One shared parse (next-path.ts) for both shells: it matches the full
  // `/login/scan/<id>` path in either the custom-scheme or the https form,
  // decodes safely (a malformed `%` escape yields null instead of throwing
  // URIError into the deep-link listener), and accepts only id-shaped
  // values, case preserved.
  return parseQrScanId(url);
}

/**
 * Routes a URL Android handed the app. Only the QR-login scan route is
 * claimed; anything else is ignored so a link can't navigate the app to an
 * arbitrary page. Navigation mirrors the notification-tap path: push the path
 * and let the router's popstate listener pick it up.
 */
function routeDeepLink(url: string): void {
  const id = parseScanUrl(url);
  if (!id) return;
  try {
    window.history.pushState(null, "", `/login/scan/${encodeURIComponent(id)}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
  } catch {
    // Navigation failed, so leave the app where it is; the approve page can
    // also be opened by typing the link on any browser.
  }
}

let deepLinksWired = false;

/**
 * Subscribes to native URL-open events and routes them. Android delivers
 * appUrlOpen when the app was launched (or resumed) by an intent filter the
 * manifest claims: the kataria:// scheme and the release origin's
 * /login/scan/<id> path (see AndroidManifest.xml). Wired once at boot by
 * main.tsx; returns the unsubscribe, which the app never calls, because the
 * subscription lives as long as the process.
 */
export async function initAndroidDeepLinks(): Promise<void> {
  if (detectHost() !== "android" || deepLinksWired) return;
  deepLinksWired = true;
  try {
    const { App } = await capacitorApp();
    // A cold start hands the launch URL immediately; a warm resume fires it
    // when the user taps a link from another app. Both route the same way.
    await App.addListener("appUrlOpen", (event) => {
      if (typeof event?.url === "string") routeDeepLink(event.url);
    });
  } catch {
    // Plugin unavailable (bundle previewed in a browser), so deep links simply
    // don't route, the app still opens on its last route.
  }
}

/** Native session-token store (SecureTokenPlugin.kt), AES-GCM under a
 *  non-exportable Android Keystore key. */
type SecureTokenPlugin = {
  readToken(): Promise<{ token: string | null }>;
  writeToken(options: { token: string }): Promise<void>;
};

const secureToken = loadOnce(() =>
  capacitorCore().then(({ registerPlugin }): SecureTokenPlugin => {
    const plugin = registerPlugin<SecureTokenPlugin>("SecureToken");
    return {
      readToken: () => plugin.readToken(),
      writeToken: (options) => plugin.writeToken(options),
    };
  }),
);

// ── Android session token, read once ────────────────────────────────────────

/** The token the native store answered with, kept for this run.
 *  `undefined` means the store has not answered yet: a request burst then
 *  shares one decrypt instead of paying for one per request. */
let androidToken: string | null | undefined;
/** The read in flight. Cleared when it settles so a later read can ask again. */
let androidTokenRead: Promise<string | null> | null = null;
/** Counts writes, so a read that began before one cannot restore an old value. */
let androidTokenVersion = 0;

/**
 * The Android session token, from the in-memory copy when there is one.
 *
 * A transient bridge or keystore failure is not cached as "signed out": it
 * answers null for that one request and leaves the cache unset, so the next
 * request asks the store again and a recovered store signs the user back in.
 */
function readAndroidToken(): Promise<string | null> {
  if (androidToken !== undefined) return Promise.resolve(androidToken);
  if (androidTokenRead) return androidTokenRead;
  const version = androidTokenVersion;
  const flight = (async () => {
    try {
      const { token } = await (await secureToken()).readToken();
      const value = token || null;
      // A write landed while the bridge was still decrypting, so its value is
      // newer than this answer and this one must not undo it.
      if (version !== androidTokenVersion) return androidToken ?? null;
      // A real answer, including "no token", is worth keeping.
      androidToken = value;
      return value;
    } catch {
      // A rejected read is never cached: `androidToken` stays unset, the
      // flight slot clears below, and the next call asks the store again,
      // so a transient keystore failure at boot cannot read as signed out
      // for the whole run. A write that landed meanwhile still wins.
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

// ── Camera capability (used by the weight Scan action) ──────────────────────

/**
 * Reports camera availability for the Scan action. Android checks for camera
 * hardware. Web and desktop look for a video input and watch for device changes.
 * Without a secure context there is no camera API at all.
 */
export function watchCameraAvailability(
  onChange: (available: boolean) => void,
): () => void {
  const devices = navigator.mediaDevices;
  if (!devices?.getUserMedia) {
    onChange(false);
    return () => {};
  }
  let active = true;
  if (detectHost() === "android") {
    void androidPermissions.check("camera").then(
      (status) => {
        if (active) onChange(status !== "unavailable");
      },
      () => {
        // Offer Scan when the check fails; the camera request still asks.
        if (active) onChange(true);
      },
    );
    return () => {
      active = false;
    };
  }
  const check = () => {
    if (typeof devices.enumerateDevices !== "function") {
      onChange(false);
      return;
    }
    devices.enumerateDevices().then(
      (list) => {
        if (active) onChange(list.some((item) => item.kind === "videoinput"));
      },
      () => {
        if (active) onChange(false);
      },
    );
  };
  check();
  devices.addEventListener?.("devicechange", check);
  return () => {
    active = false;
    devices.removeEventListener?.("devicechange", check);
  };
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
  if (!d?.minimizeWindow || !d.platform) return null;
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
