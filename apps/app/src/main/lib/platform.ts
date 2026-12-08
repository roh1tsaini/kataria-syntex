/**
 * Web/Electron/Android shell adapter — apps/app's implementation of app-core's
 * PlatformAdapter seam (see packages/app-core/src/adapter.ts), plus the
 * shell-specific bits that never leave this app: host detection and the custom
 * title-bar window controls.
 *
 * Electron exposes a tiny `window.desktop` API via contextBridge (see
 * electron/preload.ts); web is everything else. The Android app is a
 * Capacitor shell (apps/android) wrapping this same bundle — its native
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
import type { ReleaseManifest } from "@kataria-syntex/shared/releases";
import type { PrintPaper } from "@kataria-syntex/shared/print-paper";
import type { DesktopBridge } from "../../../electron/preload";
import type {
  WhatsAppAccountResult,
  WhatsAppAccountSummary,
  WhatsAppCommand,
  WhatsAppFocusTarget,
  WhatsAppPaneState,
  WhatsAppShareResult,
  WhatsAppState,
  WhatsAppTabBounds,
  WhatsAppTabPresentation,
} from "../../../electron/whatsapp/types";

/** Minimal shape of the Capacitor native bridge (v8 exposes
 *  window.Capacitor with isNativePlatform/getPlatform). Declared locally so
 *  this bundle never imports @capacitor/core eagerly — browsers have no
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

/** The Capacitor bridge inside the native shell. Null in every browser —
 *  feature-detected, never user-agent sniffed. */
function capacitorBridge(): CapacitorBridge | null {
  if (typeof window === "undefined") return null;
  const raw = (window as unknown as Record<string, unknown>).Capacitor;
  return isCapacitorBridge(raw) ? raw : null;
}

function detectHost(): Host {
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
function loadOnce<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return () =>
    (pending ??= load().catch((error: unknown) => {
      pending = undefined;
      throw error;
    }));
}

const capacitorCore = loadOnce(() => import("@capacitor/core"));
const capacitorApp = loadOnce(() => import("@capacitor/app"));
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
 *  Android shell keeps the in-app dialog at every width, because a dragged
 *  panel inside the WebView is not wanted there. */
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

/** A CSS color as `#rrggbb` — the one form both native shells accept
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
  // Anything else — fractional rgb(), hsl(), color(), named colors — goes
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

/** True outside plain browsers — the Electron and Android shells. */
export const isNative = () => detectHost() !== "web";

/** True only in a plain browser tab — not Electron, not Android. Gates the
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

/** What a forced update offers on this host — the dialog's copy and its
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

type DownloadPlatformKey = "win" | "mac" | "linux" | "android";
type DownloadArch = "x64" | "arm64";

/** A downloadable build for this device: OS + CPU target where the platform
 *  ships more than one (Android carries both ARM ABIs in one APK). */
export type DownloadTarget = {
  platform: DownloadPlatformKey;
  arch: DownloadArch | null;
};

type OperatingSystem = DownloadPlatformKey | "ios";
type ArchitectureHints = { architecture: string; bitness: string };

type UserAgentDataLike = {
  getHighEntropyValues?: (hints: string[]) => Promise<unknown>;
};

function detectOperatingSystem(): OperatingSystem | null {
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return "android";
  if (
    /iphone|ipad|ipod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  ) {
    return null;
  }
  if (/win/i.test(ua)) return "win";
  if (/macintosh|mac os x/i.test(ua)) return "mac";
  if (/linux/i.test(ua)) return "linux";
  return null;
}

async function readArchitectureHints(): Promise<ArchitectureHints | null> {
  const userAgentData = (
    navigator as Navigator & { userAgentData?: UserAgentDataLike }
  ).userAgentData;
  if (!userAgentData?.getHighEntropyValues) return null;

  try {
    const value: unknown = await userAgentData.getHighEntropyValues([
      "architecture",
      "bitness",
    ]);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return null;
    }
    const record = value as Record<string, unknown>;
    if (
      typeof record.architecture !== "string" ||
      typeof record.bitness !== "string"
    ) {
      return null;
    }
    return {
      architecture: record.architecture.toLowerCase(),
      bitness: record.bitness,
    };
  } catch {
    return null;
  }
}

/** Recommends only builds whose published CPU target can be identified.
 *  Windows/Linux ship x64 + arm64; macOS is Apple Silicon only. */
export async function detectDownloadTarget(): Promise<DownloadTarget | null> {
  const system = detectOperatingSystem();
  if (!system || system === "ios") return null;
  if (system === "android") return { platform: "android", arch: null };

  const architecture = await readArchitectureHints();
  if (architecture) {
    if (architecture.bitness !== "64") return null;
    const arm = ["arm", "arm64"].includes(architecture.architecture);
    const x64 = architecture.architecture === "x86";
    if (system === "mac") {
      return arm ? { platform: "mac", arch: "arm64" } : null;
    }
    if (arm) return { platform: system, arch: "arm64" };
    if (x64) return { platform: system, arch: "x64" };
    return null;
  }

  // UA fallback — only the unambiguous arch tokens. Windows-on-ARM browsers
  // usually report x64 and get the emulated x64 build as the recommendation
  // (the rows still list the arm64 file).
  const ua = navigator.userAgent;
  if (system === "win") {
    if (/\b(?:arm64|aarch64)\b/i.test(ua)) {
      return { platform: "win", arch: "arm64" };
    }
    if (/\b(?:win64|x64|wow64)\b/i.test(ua)) {
      return { platform: "win", arch: "x64" };
    }
    return null;
  }
  if (system === "linux") {
    if (/\b(?:aarch64|arm64)\b/i.test(ua)) {
      return { platform: "linux", arch: "arm64" };
    }
    if (/\b(?:x86_64|amd64)\b/i.test(ua)) {
      return { platform: "linux", arch: "x64" };
    }
  }
  return null;
}

// ── Android storage (Capacitor Preferences behind a sync map) ───────────────

/** Session-authoritative mirror of the offline KV. Preferences is async but
 *  the offline engine reads synchronously, so every read serves this map:
 *  hydrated once at boot (see hydrateAndroidStorage) with each set/delete
 *  written through to Preferences in the background. A write that lands
 *  before hydration finishes wins — hydration only fills keys the session
 *  has not touched yet.
 *
 *  Preferences holds offline caches only — never a credential. The session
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
          // native store unavailable — the memory map still serves this session
        });
    },
    delete(key) {
      androidTouched.add(key);
      androidMemory.delete(key);
      void capacitorPreferences()
        .then(({ Preferences }) => Preferences.remove({ key }))
        .catch(() => {
          // native store unavailable — the memory map still serves this session
        });
    },
  };
}

/** Loads the persisted offline KV into the session map. Awaited once from
 *  main.tsx before the first render on Android only — the offline engine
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
    // native store unavailable — the memory map stays authoritative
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

/** Browser online/offline subscription — the fallback when the native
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

/** Web and desktop source of truth: the visual viewport carries the keyboard
 *  — it shrinks (and pans) while the layout viewport stays put. Pinch zoom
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
 *  to undefined, so its side is explicit. Read per call, not at module load —
 *  the test harness sets `MODE` after importing this module. */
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
        // quota/unavailable — caches stay in memory for this session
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
 * a bare FQDN — a scheme-less value would make every fetch URL RELATIVE
 * (requests land on <page>/app.example.com/api/… → SPA HTML → the app reads
 * "offline"), so a bare host is always upgraded to https. Native shells'
 * build steps do the same normalization (electron/build.ts,
 * apps/android/scripts/build-web.ts). Android has no same-origin to fall back
 * to — its page origin is the local bundle — so an empty value there is a
 * build misconfiguration.
 */
function bakedApiOrigin(): string {
  const raw = import.meta.env.VITE_API_URL?.trim();
  if (!raw) {
    // Web is same-origin — an empty base is correct there. Android and
    // Electron serve a local bundle whose origin is NOT the API, so an empty
    // base makes every fetch resolve against the WebView/Electron origin:
    // /api/health returns the SPA shell (or nothing), the classifier reads it
    // as a network failure, and the app shows "offline / no internet" while
    // the device has a perfect connection. Fail at boot instead of shipping
    // a build that can never reach the server.
    // Electron in development sends every API call through main's bridge,
    // which reads its own origin at runtime, so the renderer base is unused.
    const electronDev = import.meta.env.DEV && detectHost() === "electron";
    if (detectHost() !== "web" && !electronDev) {
      throw new Error(
        `VITE_API_URL is not baked into this ${detectHost()} build — the app cannot reach the API. Rebuild with VITE_API_URL set (the Android step is bun run build:web:apk with the env exported; see apps/app/spec.md Section 5.1).`,
      );
    }
    return "";
  }
  if (/^https?:\/\//i.test(raw)) return raw.replace(/\/+$/, "");
  return `https://${raw.replace(/^https?:\/\//i, "").replace(/\/+$/, "")}`;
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
    // The web dialog takes its page from CSS, so honor `paper` there too —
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
        try {
          return (await window.desktop?.getToken()) ?? null;
        } catch {
          return null;
        }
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
          // storage unavailable — session still works via bearer for this run
        }
        return;
      }
      if (host === "android") {
        try {
          // An empty string is the plugin's clear signal — the session token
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
          // keystore unavailable — the user signs in again next launch. The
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
 * either. Returns null for anything that isn't a scan route — the link must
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
    // Navigation failed — leave the app where it is; the approve page can
    // also be opened by typing the link on any browser.
  }
}

let deepLinksWired = false;

/**
 * Subscribes to native URL-open events and routes them. Android delivers
 * appUrlOpen when the app was launched (or resumed) by an intent filter the
 * manifest claims: the kataria:// scheme and the release origin's
 * /login/scan/<id> path (see AndroidManifest.xml). Wired once at boot by
 * main.tsx; returns the unsubscribe, which the app never calls — the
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
    // Plugin unavailable (bundle previewed in a browser) — deep links simply
    // don't route, the app still opens on its last route.
  }
}

// ── Android bundle self-heal ─────────────────────────────────────────────────

/** One reload attempt per WebView session — the swapped bundle must match the
 *  installed APK after that, so a second attempt only means something else is
 *  wrong (rolled-back APK, patched build) and must never become a loop. */
const ANDROID_HEAL_KEY = "android.bundleHealVersion";

function healAlreadyAttempted(nativeVersion: string): boolean {
  try {
    return sessionStorage.getItem(ANDROID_HEAL_KEY) === nativeVersion;
  } catch {
    // Storage unavailable — the loop that a session flag exists to stop
    // cannot be ruled out, so bail out of the heal entirely. A stale bundle
    // then surfaces as an app error instead of reloading unguarded.
    return true;
  }
}

function markHealAttempted(nativeVersion: string): void {
  try {
    sessionStorage.setItem(ANDROID_HEAL_KEY, nativeVersion);
  } catch {
    // Best effort — see healAlreadyAttempted.
  }
}

/** Capacitor rejects an unregistered plugin or method with ExceptionCode
 *  UNIMPLEMENTED; every other rejection is a native read failure. */
function isPluginUnavailable(error: unknown): boolean {
  return (
    error instanceof Error && "code" in error && error.code === "UNIMPLEMENTED"
  );
}

/** Installed APK version name. The Installer plugin owns this read because it
 *  is the same package manager lookup the update flow compares against;
 *  App.getInfo() answers only when that plugin is unavailable. A native read
 *  failure stays null: a stale fallback value could otherwise make a
 *  cancelled install look successful. */
export async function readNativeAndroidVersion(): Promise<string | null> {
  if (detectHost() !== "android") return null;
  let plugin: InstallerPlugin | null = null;
  try {
    plugin = await installer();
  } catch {
    // Capacitor core itself is missing — no plugin can answer, so the
    // App.getInfo() fallback below is the only read available.
  }
  if (plugin) {
    try {
      const { version } = await plugin.getInstalledVersion();
      if (version) return version;
    } catch (error) {
      if (!isPluginUnavailable(error)) return null;
    }
  }
  try {
    const { App } = await capacitorApp();
    const info = await App.getInfo();
    return info.version || null;
  } catch {
    return null;
  }
}

/**
 * Android serves the bundle from the APK's assets through synthetic
 * https://localhost responses, and the WebView keeps a cached copy that an APK
 * install does not invalidate — so the app can start up running the build that
 * was just replaced, which also breaks the X-App-Version handshake. Compare
 * the native versionName with the version baked into the bundle that is
 * actually executing; on a mismatch reload once with a version query so the
 * WebView re-reads the new APK's assets.
 */
export async function reloadOnStaleAndroidBundle(): Promise<void> {
  const nativeVersion = await readNativeAndroidVersion();
  if (!nativeVersion || nativeVersion === __APP_VERSION__) return;
  if (healAlreadyAttempted(nativeVersion)) return;
  markHealAttempted(nativeVersion);
  const url = new URL(window.location.href);
  url.searchParams.set("v", nativeVersion);
  window.location.replace(url.toString());
}

// ── Android APK self-update (InstallerPlugin) ─────────────────────────────────

type ApkProgress = { bytes: number; total: number };

/** Minimal shape of the app's Installer plugin (registered in MainActivity,
 *  not an npm package). Declared locally so browsers never import
 *  @capacitor/core eagerly. */
type InstallerPlugin = {
  downloadApk(options: {
    url: string;
    filename?: string;
    sha256?: string;
    size?: number;
  }): Promise<void>;
  installApk(options: { filename?: string }): Promise<void>;
  getInstalledVersion(): Promise<{ version: string; versionCode: number }>;
  addListener(
    event: "progress",
    listener: (progress: ApkProgress) => void,
  ): Promise<{ remove: () => Promise<void> }>;
};

/** Staged APK filename — one slot in app-private cache, shared by the native
 *  side (InstallerPlugin.DEFAULT_FILENAME) and every caller below. */
const STAGED_APK_FILENAME = "ks-biz-app.apk";

export async function fetchInstallerManifest(
  apiBase: string,
): Promise<ReleaseManifest | null> {
  try {
    const res = await fetch(`${apiBase}/releases/app/android/latest.json`, {
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (body === null || typeof body !== "object") return null;
    if (typeof (body as Record<string, unknown>).version !== "string") {
      return null;
    }
    return body as ReleaseManifest;
  } catch {
    return null;
  }
}

/** Version whose APK sits verified in app-private cache (survives restarts).
 *  Cleared when superseded by a newer manifest or after a cache eviction;
 *  retained after launching the installer so backing out of it keeps the
 *  Settings action. The marker alone never proves the file is there — the
 *  cache can be evicted — so the install step still handles "not_staged" by
 *  staging again. */
const STAGED_KEY = "android.stagedApkVersion";

export function readStagedApkVersion(): string | null {
  try {
    return localStorage.getItem(STAGED_KEY);
  } catch {
    return null;
  }
}

function writeStagedApkVersion(version: string): void {
  try {
    localStorage.setItem(STAGED_KEY, version);
  } catch {
    // Storage unavailable — staging still works, it just re-downloads next
    // launch instead of being reused.
  }
}

export function clearStagedApkVersion(): void {
  try {
    localStorage.removeItem(STAGED_KEY);
  } catch {
    // ignore
  }
}

/** Capacitor reject codes surface as the Error message — the store switches
 *  on "not_staged" to stage again after a cache eviction. */
export function pluginErrorCode(error: unknown): string | null {
  return error instanceof Error ? error.message : null;
}

/** Every custom plugin is reached through the Capacitor proxy object. The
 *  proxy answers every property — `then` included — with a plugin-method
 *  wrapper, so awaiting or returning the proxy itself makes the runtime treat
 *  it as a thenable whose `then` never settles: the call hangs and whatever
 *  awaited it never completes (on Android, the auth boot splash never
 *  resolved). Hand back bound methods — calling one returns the real native
 *  promise. Each plugin registers once: Capacitor warns on every repeat. */
const installer = loadOnce(() =>
  capacitorCore().then(({ registerPlugin }): InstallerPlugin => {
    const plugin = registerPlugin<InstallerPlugin>("Installer");
    return {
      downloadApk: (options) => plugin.downloadApk(options),
      installApk: (options) => plugin.installApk(options),
      getInstalledVersion: () => plugin.getInstalledVersion(),
      addListener: (event, listener) => plugin.addListener(event, listener),
    };
  }),
);

/** Native session-token store (SecureTokenPlugin.kt) — AES-GCM under a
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

function apkUrl(apiBase: string, manifest: ReleaseManifest): string {
  const apk = manifest.android?.apk;
  if (typeof apk !== "string" || !apk.startsWith("/releases/")) {
    throw new Error("artifact_missing");
  }
  return `${apiBase}${apk}`;
}

/**
 * Background staging: downloads the manifest's APK into app-private cache
 * and verifies its SHA-256 when the manifest carries one. Never opens
 * settings, never launches the installer — safe from the background poller
 * with no user gesture. Skips the download when this exact version is
 * already staged. onProgress fires as chunks land. Throws
 * "manifest_unavailable" / "host_mismatch" / "artifact_missing" /
 * "download_failed" / "storage_full" / "integrity_failed" /
 * "already_in_progress" / "stalled".
 */
export async function ensureAndroidStaging(
  apiBase: string,
  manifest: ReleaseManifest,
  onProgress: (progress: ApkProgress) => void,
): Promise<void> {
  if (detectHost() !== "android") throw new Error("android_only");
  if (!apiBase) throw new Error("manifest_unavailable");
  if (readStagedApkVersion() === manifest.version) return;
  const url = apkUrl(apiBase, manifest);
  const sha256 = manifest.android?.sha256;
  const size = manifest.android?.size;
  const plugin = await installer();
  const handle = await plugin.addListener("progress", onProgress);
  try {
    await plugin.downloadApk({
      url,
      filename: STAGED_APK_FILENAME,
      ...(typeof sha256 === "string" && sha256 ? { sha256 } : {}),
      ...(typeof size === "number" && size > 0 ? { size } : {}),
    });
  } finally {
    await handle.remove().catch(() => {
      // listener already gone — the download result stands on its own
    });
  }
  writeStagedApkVersion(manifest.version);
}

/**
 * Tap-driven install: hands the staged APK to the system package installer.
 * The unknown-sources settings page opens exclusively from here — never from
 * a background poll. Throws "not_staged" (cache evicted since staging — stage
 * again, then retry) / "install_blocked" (user must allow installs from this
 * app, then retry) / "install_failed" / "already_in_progress" / "stalled".
 */
export async function installStagedAndroidApk(): Promise<void> {
  if (detectHost() !== "android") throw new Error("android_only");
  const plugin = await installer();
  await plugin.installApk({ filename: STAGED_APK_FILENAME });
}

// ── Desktop WhatsApp sharing (spec.md "Desktop: WhatsApp sharing") ──────────

/** The WhatsApp tab's geometry contract lives with the Electron host; pages
 *  import it from here so no shell detail leaks past this module. */
export type {
  WhatsAppAccountResult,
  WhatsAppAccountSummary,
  WhatsAppCommand,
  WhatsAppFocusTarget,
  WhatsAppPaneState,
  WhatsAppShareResult,
  WhatsAppState,
  WhatsAppTabBounds,
  WhatsAppTabPresentation,
};

/** An app-generated document to share. The host makes the file itself; pages
 *  never hand over file paths. */
export type ShareableDocument = { kind: "pdf"; title: string; html: string };

/** Sends documents to the app's WhatsApp tab and resolves once they wait
 *  there for the staff member to attach them. */
export type WhatsAppShare = (
  documents: ShareableDocument[],
) => Promise<WhatsAppShareResult>;

/** The WhatsApp share capability. Desktop only, by the owner's decision; null
 *  on web, Android and desktop builds without the bridge, so pages hide the
 *  action instead of detecting the shell. */
export function whatsAppShare(): WhatsAppShare | null {
  const share = desktopBridge()?.shareOnWhatsApp;
  if (!share) return null;
  return (documents) => share({ documents });
}

/** True when this shell can host the dedicated WhatsApp tab in its work pane.
 *  False on web and Android, so the tab never appears there. */
export function supportsWhatsAppTab(): boolean {
  return Boolean(
    desktopBridge()?.shareOnWhatsApp && desktopBridge()?.setWhatsAppTab,
  );
}

/** Places the tab over the measured work pane. Null closes a mounted tab.
 *  Null bounds hide its views while keeping the tab open. */
export async function setWhatsAppTab(
  presentation: WhatsAppTabPresentation,
): Promise<void> {
  await desktopBridge()?.setWhatsAppTab(presentation);
}

/** Moves keyboard focus into WhatsApp, or its attach card when it shows.
 *  Resolves false while WhatsApp is not on screen (still opening, hidden or
 *  on another tab). */
export async function focusWhatsAppTab(
  id: string,
  target: "whatsapp" | "card" = "whatsapp",
): Promise<boolean> {
  return (await desktopBridge()?.focusWhatsAppTab(id, target)) === true;
}

/** Discards the tab and all shares from the workspace being left. */
export async function resetWhatsAppWorkspace(): Promise<void> {
  await desktopBridge()?.resetWhatsAppWorkspace?.();
}

/** Notifies the tab strip where focus goes when it leaves WhatsApp's views. */
export function onWhatsAppFocusReturn(
  cb: (target: WhatsAppFocusTarget) => void,
): () => void {
  return desktopBridge()?.onWhatsAppFocusReturn?.(cb) ?? (() => {});
}

const WHATSAPP_LOGO_SOURCE =
  /^data:image\/(?:svg\+xml|png|x-icon|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** WhatsApp's own logo arrives from the host as an image data URL; anything
 *  else falls back to the generic WhatsApp icon. */
function withCheckedLogo(state: WhatsAppState): WhatsAppState {
  const logo: unknown = state.logo;
  return {
    ...state,
    logo:
      typeof logo === "string" && WHATSAPP_LOGO_SOURCE.test(logo) ? logo : null,
  };
}

/** The WhatsApp tab's accounts and status, or null where there is none. */
export async function getWhatsAppState(): Promise<WhatsAppState | null> {
  const state = await desktopBridge()?.getWhatsAppState?.();
  return state ? withCheckedLogo(state) : null;
}

export function onWhatsAppState(
  cb: (state: WhatsAppState) => void,
): () => void {
  return (
    desktopBridge()?.onWhatsAppState?.((state) => cb(withCheckedLogo(state))) ??
    (() => {})
  );
}

/** App shortcuts pressed while WhatsApp had keyboard focus. */
export function onWhatsAppCommand(
  cb: (command: WhatsAppCommand) => void,
): () => void {
  return desktopBridge()?.onWhatsAppCommand?.(cb) ?? (() => {});
}

const NO_WHATSAPP: WhatsAppAccountResult = { ok: false, error: "invalid" };

/** Account actions for the open WhatsApp tab. Each resolves with the
 *  host's answer; `busy` means an attach or sign-in clear is running. */
export const whatsAppAccounts = {
  reload: async (tabId: string): Promise<WhatsAppAccountResult> =>
    (await desktopBridge()?.reloadWhatsApp?.(tabId)) ?? NO_WHATSAPP,
  select: async (
    tabId: string,
    accountId: string,
  ): Promise<WhatsAppAccountResult> =>
    (await desktopBridge()?.selectWhatsAppAccount?.(tabId, accountId)) ??
    NO_WHATSAPP,
  add: async (tabId: string): Promise<WhatsAppAccountResult> =>
    (await desktopBridge()?.addWhatsAppAccount?.(tabId)) ?? NO_WHATSAPP,
  rename: async (
    tabId: string,
    accountId: string,
    label: string,
  ): Promise<WhatsAppAccountResult> =>
    (await desktopBridge()?.renameWhatsAppAccount?.(tabId, accountId, label)) ??
    NO_WHATSAPP,
  remove: async (
    tabId: string,
    accountId: string,
  ): Promise<WhatsAppAccountResult> =>
    (await desktopBridge()?.removeWhatsAppAccount?.(tabId, accountId)) ??
    NO_WHATSAPP,
  forget: async (
    tabId: string,
    accountId: string,
  ): Promise<WhatsAppAccountResult> =>
    (await desktopBridge()?.forgetWhatsAppAccount?.(tabId, accountId)) ??
    NO_WHATSAPP,
};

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
  }
}

// ── Electron window chrome (used by title-bar.tsx) ──────────────────────────

/** Window-control surface behind the custom title bar. Null on web —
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
