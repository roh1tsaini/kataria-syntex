/**
 * Android self-update and bundle self-heal for the shell adapter
 * (`platform.ts`). Split out so boot never parses the installer, staging
 * and heal paths: the lazily loaded updates store is their only reader.
 * Host detection stays in `platform.ts`; this module imports it.
 */
import type { ReleaseManifest } from "@kataria-syntex/shared/releases";
import { capacitorApp, capacitorCore, detectHost, loadOnce } from "./platform";

// ── Android bundle self-heal ─────────────────────────────────────────────────

/** One reload attempt per WebView session: the swapped bundle must match the
 *  installed APK after that, so a second attempt only means something else is
 *  wrong (rolled-back APK, patched build) and must never become a loop. */
const ANDROID_HEAL_KEY = "android.bundleHealVersion";

function healAlreadyAttempted(nativeVersion: string): boolean {
  try {
    return sessionStorage.getItem(ANDROID_HEAL_KEY) === nativeVersion;
  } catch {
    // Storage unavailable, so the loop that a session flag exists to stop
    // cannot be ruled out; bail out of the heal entirely. A stale bundle
    // then surfaces as an app error instead of reloading unguarded.
    return true;
  }
}

function markHealAttempted(nativeVersion: string): void {
  try {
    sessionStorage.setItem(ANDROID_HEAL_KEY, nativeVersion);
  } catch {
    // Best effort (see healAlreadyAttempted).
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
    // Capacitor core itself is missing, so no plugin can answer and the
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
 * Only the APK's builtin bundle may need the post-install cache heal. A Capgo
 * bundle intentionally has a different version from native versionName, so the
 * old unconditional comparison would reload every web-first update forever.
 */
export async function reloadOnStaleAndroidBundle(): Promise<void> {
  try {
    const { CapacitorUpdater } = await import("@capgo/capacitor-updater");
    const current = await CapacitorUpdater.current();
    if (current.bundle.id !== "builtin") return;
  } catch {
    // The updater-enabled native shell owns this path. Without it there is no
    // safe way to distinguish a stale builtin bundle from a live web update.
    return;
  }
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

/** Staged APK filename: one slot in app-private cache, shared by the native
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
 *  Settings action. The marker alone never proves the file is there (the
 *  cache can be evicted), so the install step still handles "not_staged" by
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
    // Storage unavailable; staging still works, it just re-downloads next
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

/** Capacitor reject codes surface as the Error message: the store switches
 *  on "not_staged" to stage again after a cache eviction. */
export function pluginErrorCode(error: unknown): string | null {
  return error instanceof Error ? error.message : null;
}

/** Every custom plugin is reached through the Capacitor proxy object. The
 *  proxy answers every property (including `then`) with a plugin-method
 *  wrapper, so awaiting or returning the proxy itself makes the runtime treat
 *  it as a thenable whose `then` never settles: the call hangs and whatever
 *  awaited it never completes (on Android, the auth boot splash never
 *  resolved). Hand back bound methods, because calling one returns the real
 *  native promise. Each plugin registers once: Capacitor warns on every
 *  repeat. */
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

function apkUrl(apiBase: string, manifest: ReleaseManifest): string {
  const apk = manifest.android?.apk;
  if (typeof apk !== "string" || !apk.startsWith("/releases/")) {
    throw new Error("artifact_missing");
  }
  return `${apiBase}${apk}`;
}

/** Native APK identity is independent from the top-level web-bundle version. */
export function androidApkVersion(manifest: ReleaseManifest): string {
  return manifest.android?.version ?? manifest.version;
}

/**
 * Background staging: downloads the manifest's APK into app-private cache
 * and verifies its SHA-256 when the manifest carries one. Never opens
 * settings, never launches the installer, so it is safe from the background
 * poller with no user gesture. Skips the download when this exact version is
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
  const version = androidApkVersion(manifest);
  if (readStagedApkVersion() === version) return;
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
      // listener already gone, so the download result stands on its own
    });
  }
  writeStagedApkVersion(version);
}

/**
 * Tap-driven install: hands the staged APK to the system package installer.
 * The unknown-sources settings page opens exclusively from here, never from
 * a background poll. Throws "not_staged" (cache evicted since staging: stage
 * again, then retry) / "install_blocked" (user must allow installs from this
 * app, then retry) / "install_failed" / "already_in_progress" / "stalled".
 */
export async function installStagedAndroidApk(): Promise<void> {
  if (detectHost() !== "android") throw new Error("android_only");
  const plugin = await installer();
  await plugin.installApk({ filename: STAGED_APK_FILENAME });
}
