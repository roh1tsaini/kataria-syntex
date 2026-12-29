/** Shared update state for the web, Electron and Android shells.
 *
 * - Web checks on focus, return to the tab, and every thirty minutes. A
 *   routine release stays in Settings; only a live server 426 blocks work.
 * - Electron and Android check on launch, return to the screen, network
 *   return, and every four hours. Windows and Linux also check every quarter
 *   hour from the main process (electron/update-schedule.ts), tray included.
 * - Android stages a compatible signed web bundle in the background and applies
 *   it on backgrounding or restart. A native floor switches the flow to the
 *   existing APK installer; Settings starts any APK installation.
 * - Windows/Linux Electron downloads in the background and installs on quit, on
 *   a tap, or by itself when nobody is at it and nothing is unsaved.
 * - macOS Electron keeps the manual DMG download in Settings.
 *
 * `failure` carries the step that failed so Settings and the blocking dialog
 *   can show the same plain retry guidance.
 */
import { create } from "zustand";
import type { UpdateProgress } from "@kataria-syntex/shared/format";
import type { ReleaseManifest } from "@kataria-syntex/shared/releases";
import { compareSemver, floorAppliesTo } from "@kataria-syntex/shared/semver";
import {
  apiOrigin,
  setUpdateRequiredHandler,
} from "@kataria-syntex/app-core/api";
import {
  androidResumeVersion,
  desktopBridge,
  isAndroid,
  isPlainBrowser,
  retryUpdateUsesAction,
  usesManifestUpdateFlow,
  watchAndroidResume,
  watchUpdateCheckTriggers,
  type UpdateAction,
} from "@/lib/platform";
import {
  androidApkVersion,
  clearStagedApkVersion,
  ensureAndroidStaging,
  fetchInstallerManifest,
  installStagedAndroidApk,
  pluginErrorCode,
  readNativeAndroidVersion,
  readStagedApkVersion,
  reloadOnStaleAndroidBundle,
} from "@/lib/platform-android";
import {
  fetchVerifiedAndroidWebUpdate,
  pendingAndroidWebBundle,
  reloadAndroidWebBundle,
  stageAndroidWebBundle,
  type VerifiedAndroidWebUpdate,
} from "@/lib/platform-android-web";
import { chooseAndroidUpdate } from "@/lib/android-update-choice";
import { mayRestartQuietly } from "@/lib/auto-restart";
import { getCalculatorState } from "@/lib/calculator";
import { rememberWorkspace } from "@/lib/restart-memory";
import { useWorkTabs } from "@/store/work-tabs";
import { hasDialogToLose } from "@/ui/lib/overlay-registry";
import { viewsOf } from "@/lib/restart-views";
import { workTabPath } from "@/lib/work-route";
import { hasUnsavedWork } from "@/ui/lib/update-hold";
import { useAuth } from "@kataria-syntex/app-core/store/auth";

/**
 * Which step of an update attempt failed. One vocabulary for every shell:
 * the blocking dialog maps it to copy and nothing else inspects it, so a
 * release that is not published yet can never read as "no network".
 */
type UpdateFailure =
  /** The release manifest itself could not be read. */
  | "manifest_unavailable"
  /** The server's floor is ahead of what is published, so nothing to install. */
  | "publish_pending"
  /** The download failed, or the feed has no such artifact. */
  | "download_failed"
  /** The staged file could not be written: the device is out of space. */
  | "storage_full"
  /** Bytes arrived but failed verification. */
  | "integrity_failed"
  /** This build was pinned to a different server than the release feed. */
  | "build_mismatch"
  /** Android needs permission to install this APK. */
  | "install_blocked"
  /** Android did not install the staged package. */
  | "install_failed"
  /** An update operation is still active or was interrupted. */
  | "stalled"
  /** The Electron updater feed errored. */
  | "check_failed"
  /** This packaged build was shipped without an update feed. */
  | "update_feed_missing";

export const UPDATE_FAILURE_COPY: Record<UpdateFailure, string> = {
  manifest_unavailable:
    "Could not check for updates. Check your connection, then try again.",
  check_failed:
    "Could not check for updates. Check your connection, then try again.",
  publish_pending:
    "The required update is still publishing. Try again shortly.",
  download_failed: "The update download failed. Try again.",
  integrity_failed: "The update file could not be verified. Try again.",
  build_mismatch:
    "This build points at the wrong server. Reinstall from the download page.",
  storage_full:
    "Not enough storage on the phone to install the update. Free some space, then try again.",
  install_blocked: "Allow app installs in Android Settings, then try again.",
  install_failed: "The update did not install. Try again.",
  stalled: "The update was interrupted. Try again.",
  update_feed_missing:
    "This build has no update feed. Reinstall from the download page.",
};

/** One line per host: what the tap does, and therefore what it must say. */
export const UPDATE_ACTION_COPY: Record<
  UpdateAction,
  { description: string; cta: string }
> = {
  reload: {
    description:
      "A required update is ready to install. Reload the page to continue.",
    cta: "Reload now",
  },
  restart: {
    description:
      "This version can no longer reach the server. The new version installs when the app restarts.",
    cta: "Restart and update",
  },
  download: {
    description:
      "This version can no longer reach the server. Download the new version to continue.",
    cta: "Download update",
  },
  install: {
    description:
      "This version can no longer reach the server. Install the latest version to continue.",
    cta: "Update app",
  },
};

type AndroidUpdateKind = "web" | "apk";

type UpdateState = {
  /** Latest version published to /releases, when known. */
  latestVersion: string | null;
  /** Which Android artifact the current version and action refer to. */
  androidKind: AndroidUpdateKind | null;
  /** Floor this client is below (live server 426 only). Non-null
   *  ⇒ blocking dialog must show. Never set for a floor the running build
   *  already satisfies (see markRequired). */
  requiredMinVersion: string | null;
  /** Coarse status for Settings. */
  status:
    "idle" | "checking" | "downloading" | "installing" | "ready" | "error";
  /** Live download/install progress; null when nothing is in flight. */
  progress: UpdateProgress | null;
  /** Why the last attempt failed; null when nothing failed. */
  failure: UpdateFailure | null;
  /** True while a check is in flight. */
  checking: boolean;
  /** Host-specific artifact URL from the manifest (macOS dmg). */
  downloadUrl: string | null;
  checkNow: (
    queueIfInFlight?: boolean,
  ) => Promise<"up-to-date" | "available" | "error">;
  retryUpdate: () => Promise<void>;
  /** `quiet`: the app restarts itself, so nothing may come to the front. */
  installUpdate: (options?: { quiet?: boolean }) => Promise<void>;
  markRequired: (minVersion: string) => void;
};

/** Where latest.json lives (same origin; native shells bake the absolute origin). */
function releasesManifestUrl(): string {
  return `${apiOrigin()}/releases/app/android/latest.json`;
}

async function fetchManifest(): Promise<ReleaseManifest | null> {
  try {
    const res = await fetch(releasesManifestUrl(), {
      // Manifests are served with max-age=60 for native updaters; the browser
      // HTTP cache would delay a new release by up to that window, so bypass it.
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (body === null || typeof body !== "object") return null;
    const rec = body as Record<string, unknown>;
    if (typeof rec.version !== "string") return null;
    return body as ReleaseManifest;
  } catch {
    return null;
  }
}

/** Written just before a restart, so the app opens where it closed. */
function rememberScreen(): void {
  const userId = useAuth.getState().user?.id;
  if (!userId) return;
  const { tabs, activeId } = useWorkTabs.getState();
  const active = tabs.findIndex((tab) => tab.id === activeId);
  const { pathname, search, hash } = window.location;
  rememberWorkspace({
    userId,
    href: `${pathname}${search}${hash}`,
    page: viewsOf(null, workTabPath(pathname)),
    tabs: tabs.map(({ id, path, href }) => ({
      path,
      href,
      views: viewsOf(id, path),
    })),
    active,
    calculatorOpen:
      document.querySelector("[data-calculator-scope]:not([inert])") !== null,
    calculator: getCalculatorState(),
  });
}

const QUIET_CHECK_MS = 30_000;
const TICKED_ROWS = ".order-rows-selection-bar, .jw-bulk-bar";
const TRIED_KEY = "threads-quiet-restart.v1";

/** Windows and Linux: nobody at the app and nothing to lose, then restart. */
function watchQuietRestart(): void {
  const desktop = desktopBridge();
  if (!desktop) return;
  let running = false;
  window.setInterval(() => {
    const { status, latestVersion } = useUpdates.getState();
    if (running || status !== "ready") return;
    running = true;
    void (async () => {
      const allowed = async () => {
        const idle = await desktop.appIdle();
        return mayRestartQuietly({
          ready: useUpdates.getState().status === "ready",
          version: latestVersion,
          idleSeconds: idle.seconds,
          away: idle.away,
          // Ticked rows are a job half done, and no address holds them.
          busy: idle.busy || document.querySelector(TICKED_ROWS) !== null,
          unsaved: hasUnsavedWork(),
          dialogOpen: hasDialogToLose(),
          online: navigator.onLine,
          triedVersion: localStorage.getItem(TRIED_KEY),
        });
      };
      if (!latestVersion || !(await allowed())) return;
      localStorage.setItem(TRIED_KEY, latestVersion);
      await useUpdates.getState().installUpdate({ quiet: true });
      // Nothing was installed after all, so this version gets its try back.
      if (useUpdates.getState().status !== "ready")
        localStorage.removeItem(TRIED_KEY);
    })()
      .catch(() => {
        // The card and Settings keep their own Restart button.
      })
      .finally(() => {
        running = false;
      });
  }, QUIET_CHECK_MS);
}

/** The manifest artifact this host installs. */
function artifactFor(manifest: ReleaseManifest): string | null {
  const mac = manifest.desktop?.mac;
  return typeof mac === "string" && mac.startsWith("/releases/")
    ? `${apiOrigin()}${mac}`
    : null;
}

/** Foreground check cadence: browser tabs poll often, native shells rarely. */
const WEB_CHECK_INTERVAL_MS = 30 * 60 * 1000;
const NATIVE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

/** The launch check waits for an idle frame, or this long where there is none. */
const BOOT_CHECK_IDLE_TIMEOUT_MS = 4000;
const BOOT_CHECK_DELAY_MS = 2500;

/**
 * Runs the first release check off the startup path. Nothing on screen waits
 * for its answer, and holding it back keeps the manifest request from racing
 * the auth and master reads that the first paint does need.
 *
 * Returns the cancel for that one wait, so a caller that runs again can drop
 * the pending check instead of queueing a second one.
 */
function scheduleBootCheck(run: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(() => run(), {
      timeout: BOOT_CHECK_IDLE_TIMEOUT_MS,
    });
    return () => cancelIdleCallback(id);
  }
  const timer = setTimeout(run, BOOT_CHECK_DELAY_MS);
  return () => clearTimeout(timer);
}

/** The launch check still waiting for its idle frame or timer, if any. */
let cancelBootCheck: (() => void) | null = null;

let checkInFlight: Promise<"up-to-date" | "available" | "error"> | null = null;
let deferredCheck = false;

function drainDeferredCheck(): void {
  if (!deferredCheck || checkInFlight) return;
  const status = useUpdates.getState().status;
  if (status === "downloading" || status === "installing") return;
  deferredCheck = false;
  queueMicrotask(() => void useUpdates.getState().checkNow());
}

/** Verified candidate retained for the explicit restart action. It is never
 * trusted from unsigned manifest fields or from localStorage. */
let androidWebCandidate: VerifiedAndroidWebUpdate | null = null;

/** Android stages APK bytes only when native code must change. Settings owns
 * the installer tap; an ordinary web release never reaches this path. */
async function stageAndroidInBackground(
  manifest: ReleaseManifest,
): Promise<void> {
  const s = useUpdates.getState();
  const version = androidApkVersion(manifest);
  if (s.status === "downloading" || s.status === "installing") return;
  if (s.status === "ready" && readStagedApkVersion() === version) return;
  useUpdates.setState({
    latestVersion: version,
    androidKind: "apk",
    status: "downloading",
    progress: { percent: 0, totalBytes: 0 },
  });
  try {
    await ensureAndroidStaging(apiOrigin(), manifest, ({ bytes, total }) => {
      useUpdates.setState({
        progress: {
          percent: total > 0 ? Math.min(100, (bytes / total) * 100) : 0,
          totalBytes: total,
        },
      });
    });
    useUpdates.setState({ status: "ready", progress: null, failure: null });
    drainDeferredCheck();
  } catch (error) {
    useUpdates.setState({
      status: "error",
      progress: null,
      failure: androidFailure(error),
    });
    drainDeferredCheck();
  }
}

/** Downloaded web bytes queue for backgrounding or restart, never an active
 * work-session reload. An explicit Settings or required-dialog tap may reload. */
async function stageAndroidWebInBackground(
  candidate: VerifiedAndroidWebUpdate,
): Promise<void> {
  const s = useUpdates.getState();
  const { release, url } = candidate;
  if (s.status === "downloading" || s.status === "installing") return;
  useUpdates.setState({
    latestVersion: release.version,
    androidKind: "web",
    status: "downloading",
    progress: { percent: 0, totalBytes: release.size },
    failure: null,
  });
  try {
    await stageAndroidWebBundle(release, url, (percent) => {
      useUpdates.setState({
        progress: { percent, totalBytes: release.size },
      });
    });
    useUpdates.setState({
      latestVersion: release.version,
      androidKind: "web",
      status: "ready",
      progress: null,
      failure: null,
    });
    drainDeferredCheck();
  } catch (error) {
    useUpdates.setState({
      status: "error",
      progress: null,
      failure: androidFailure(error),
    });
    drainDeferredCheck();
  }
}

/** Native reject codes → the failure vocabulary the dialog renders. The
 *  literal keys keep every code from InstallerPlugin.kt (plus the JS-side
 *  manifest_unavailable) explicit, so a rename on either side fails the
 *  build instead of silently becoming a generic download failure. Codes with
 *  no better name fall through to download_failed. */
const ANDROID_FAILURES = {
  manifest_unavailable: "manifest_unavailable",
  invalid_metadata: "integrity_failed",
  invalid_envelope: "integrity_failed",
  invalid_payload: "integrity_failed",
  invalid_signature: "integrity_failed",
  invalid_version: "integrity_failed",
  invalid_released_at: "integrity_failed",
  invalid_bundle_path: "integrity_failed",
  invalid_bundle_url: "integrity_failed",
  invalid_sha256: "integrity_failed",
  invalid_size: "integrity_failed",
  invalid_min_native_version: "integrity_failed",
  bundle_path_mismatch: "integrity_failed",
  signature_failed: "integrity_failed",
  rollback_blocked: "integrity_failed",
  version_rollback: "integrity_failed",
  update_security_failed: "integrity_failed",
  update_storage_unavailable: "stalled",
  updates_unavailable: "update_feed_missing",
  update_key_missing: "update_feed_missing",
  key_id_mismatch: "build_mismatch",
  host_mismatch: "build_mismatch",
  build_mismatch: "build_mismatch",
  artifact_missing: "download_failed",
  download_failed: "download_failed",
  checksum_fail: "integrity_failed",
  storage_full: "storage_full",
  integrity_failed: "integrity_failed",
  not_staged: "download_failed",
  already_in_progress: "stalled",
  install_blocked: "install_blocked",
  install_failed: "install_failed",
  stalled: "stalled",
} as const satisfies Record<string, UpdateFailure>;

type AndroidFailureCode = keyof typeof ANDROID_FAILURES;

function isAndroidFailureCode(code: string): code is AndroidFailureCode {
  // hasOwn, not `in`: a prototype key must never resolve to a function.
  return Object.hasOwn(ANDROID_FAILURES, code);
}

function androidFailure(error: unknown): UpdateFailure {
  const code = pluginErrorCode(error);
  if (code && isAndroidFailureCode(code)) return ANDROID_FAILURES[code];
  return "download_failed";
}

/** Restore an already verified next() bundle before any network check. This
 * keeps a required update installable offline after a restart. */
async function restorePendingAndroidWebUpdate(): Promise<void> {
  if (!isAndroid()) return;
  try {
    const pending = await pendingAndroidWebBundle();
    if (pending && compareSemver(pending.version, __APP_VERSION__) > 0) {
      useUpdates.setState({
        latestVersion: pending.version,
        androidKind: "web",
        status: "ready",
        progress: null,
        failure: null,
      });
    }
  } catch {
    // Keep the APK path available if the local bundle database cannot be read.
  }
}

/** Choose one Android update path from native-verified metadata. A compatible
 * web bundle always wins; APK bytes stage only when the web bundle's native
 * floor requires them, or when the release has no web pointer. */
async function checkAndroidManifest(
  manifest: ReleaseManifest,
): Promise<"up-to-date" | "available" | "error"> {
  let candidate: VerifiedAndroidWebUpdate | null = null;
  let webUnavailable = false;
  try {
    candidate = await fetchVerifiedAndroidWebUpdate(apiOrigin(), manifest);
  } catch (error) {
    const code = pluginErrorCode(error);
    if (code !== "update_key_missing" && code !== "updates_unavailable") {
      throw error;
    }
    // Local development APKs may intentionally have no pinned update key.
    // Keep their existing native APK update path available.
    webUnavailable = true;
  }
  androidWebCandidate = candidate;
  const nativeVersion =
    candidate?.nativeVersion ?? (await readNativeAndroidVersion());
  const apkVersion = androidApkVersion(manifest);
  const choice = chooseAndroidUpdate({
    currentVersion: __APP_VERSION__,
    manifestVersion: manifest.version,
    webVersion: candidate?.release.version ?? null,
    minNativeVersionCode: candidate?.release.minNativeVersionCode ?? null,
    nativeVersion,
    nativeVersionCode: candidate?.nativeVersionCode ?? null,
    apkVersion,
  });

  if (candidate && choice === "web") {
    useUpdates.setState({
      latestVersion: candidate.release.version,
      androidKind: "web",
      downloadUrl: null,
      failure: null,
    });
    const pending = await pendingAndroidWebBundle();
    if (
      pending?.version === candidate.release.version &&
      pending.checksum === candidate.release.sha256
    ) {
      useUpdates.setState({ status: "ready", progress: null, failure: null });
    } else {
      void stageAndroidWebInBackground(candidate);
    }
    return "available";
  }

  if (choice === "apk") {
    useUpdates.setState({
      latestVersion: apkVersion,
      androidKind: "apk",
      downloadUrl: null,
      failure: null,
    });
    const staged = readStagedApkVersion();
    if (staged === apkVersion) {
      useUpdates.setState({ status: "ready", progress: null, failure: null });
    } else {
      if (staged) clearStagedApkVersion();
      void stageAndroidInBackground(manifest);
    }
    return "available";
  }

  if (choice === "publish_pending") {
    useUpdates.setState({
      latestVersion: candidate?.release.version ?? manifest.version,
      androidKind: null,
      status: "error",
      progress: null,
      failure: webUnavailable ? "update_feed_missing" : "publish_pending",
    });
    return "error";
  }

  if (
    choice === "none" &&
    useUpdates.getState().status === "ready" &&
    useUpdates.getState().androidKind === "web"
  ) {
    return "available";
  }

  const staged = readStagedApkVersion();
  if (staged && nativeVersion && compareSemver(staged, nativeVersion) <= 0) {
    clearStagedApkVersion();
  }
  useUpdates.setState({
    latestVersion: manifest.version,
    androidKind: null,
    status: "idle",
    progress: null,
    downloadUrl: null,
  });
  const armed = useUpdates.getState().requiredMinVersion;
  if (armed && floorAppliesTo(armed, __APP_VERSION__)) {
    useUpdates.setState({
      status: "error",
      failure: webUnavailable ? "update_feed_missing" : "publish_pending",
    });
    return "error";
  }
  useUpdates.setState({ failure: null });
  return "up-to-date";
}

/** Version of a staged Android APK that is ahead of the installed native app. */
async function stagedAndroidVersion(): Promise<string | null> {
  if (!isAndroid()) return null;
  const staged = readStagedApkVersion();
  if (!staged) return null;
  const native = await readNativeAndroidVersion();
  return native && compareSemver(staged, native) > 0 ? staged : null;
}

/** Version handed to the Android package installer, awaiting a resume check. */
let pendingInstallVersion: string | null = null;
let pendingInstallPreviousNativeVersion: string | null = null;

/** Main's updater error message → the failure vocabulary. */
function desktopFailure(message: string): UpdateFailure {
  return message === "update_feed_missing"
    ? "update_feed_missing"
    : "check_failed";
}

// Wire the api client's 426 classifier to the blocking-dialog state. Module
// scope: the handler exists before the first bootstrap request can 426.
setUpdateRequiredHandler((minVersion) =>
  useUpdates.getState().markRequired(minVersion),
);

export const useUpdates = create<UpdateState>()((set, get) => ({
  latestVersion: null,
  androidKind: null,
  requiredMinVersion: null,
  status: "idle",
  progress: null,
  failure: null,
  checking: false,
  downloadUrl: null,
  checkNow: (queueIfInFlight = false) => {
    if (checkInFlight) {
      if (queueIfInFlight) deferredCheck = true;
      return checkInFlight;
    }
    if (get().status === "downloading" || get().status === "installing") {
      deferredCheck = true;
      return Promise.resolve("available");
    }
    const run = async (): Promise<"up-to-date" | "available" | "error"> => {
      set({ checking: true, failure: null });
      try {
        await restorePendingAndroidWebUpdate();
        const desktop = desktopBridge();
        if (desktop && !usesManifestUpdateFlow()) {
          const res = await desktop.checkForUpdate();
          if (res.kind === "available") {
            set({
              latestVersion: res.version,
              status: "downloading",
              progress: { percent: 0, totalBytes: 0 },
              failure: null,
            });
            return "available";
          }
          if (res.kind === "ready") {
            set({
              latestVersion: res.version,
              status: "ready",
              progress: null,
              failure: null,
            });
            return "available";
          }
          if (res.kind === "error") {
            if (get().status === "ready") {
              set({ progress: null, failure: null });
            } else {
              set({
                status: "error",
                progress: null,
                failure: desktopFailure(res.message),
              });
            }
            return "error";
          }
          set({ status: "idle", failure: null });
          return "up-to-date";
        }

        const manifest = await fetchManifest();
        if (!manifest) {
          if (!(await preserveReadyUpdate())) {
            set({
              status: "error",
              progress: null,
              failure: "manifest_unavailable",
            });
          }
          return "error";
        }
        if (isAndroid()) return await checkAndroidManifest(manifest);
        androidWebCandidate = null;
        set({ androidKind: null });
        const downloadUrl = artifactFor(manifest);
        set({ latestVersion: manifest.version, downloadUrl, failure: null });
        if (compareSemver(manifest.version, __APP_VERSION__) > 0) {
          if (usesManifestUpdateFlow()) {
            if (!downloadUrl) {
              if (!(await preserveReadyUpdate())) {
                set({
                  status: "error",
                  progress: null,
                  failure: "download_failed",
                });
              }
              return "error";
            }
            set({ status: "ready" });
          }
          if (isPlainBrowser()) {
            // A browser cannot install into itself. "ready" means the reload
            // action is available, not that bytes were staged.
            set({ status: "ready", progress: null, failure: null });
          }
          return "available";
        }

        set({ status: "idle", progress: null });
        const armed = get().requiredMinVersion;
        if (armed && floorAppliesTo(armed, __APP_VERSION__)) {
          set({ status: "error", failure: "publish_pending" });
          return "error";
        }
        set({ failure: null });
        return "up-to-date";
      } catch (error) {
        if (!(await preserveReadyUpdate())) {
          set({
            status: "error",
            progress: null,
            failure: isAndroid()
              ? androidFailure(error)
              : desktopBridge() && !usesManifestUpdateFlow()
                ? "check_failed"
                : "manifest_unavailable",
          });
        }
        return "error";
      } finally {
        set({ checking: false });
      }
    };
    const flight = run();
    checkInFlight = flight;
    void flight.then(
      () => {
        if (checkInFlight === flight) {
          checkInFlight = null;
          drainDeferredCheck();
        }
      },
      () => {
        if (checkInFlight === flight) {
          checkInFlight = null;
          drainDeferredCheck();
        }
      },
    );
    return flight;
  },

  retryUpdate: async () => {
    if (retryUpdateUsesAction(get().failure)) {
      await get().installUpdate();
      return;
    }
    await get().checkNow();
  },

  installUpdate: async ({ quiet = false } = {}) => {
    if (isPlainBrowser()) {
      // The reload is the update. index.html revalidates, so the fresh shell
      // runs. A 426 floor only blocked work until this tap.
      rememberScreen();
      window.location.reload();
      return;
    }
    if (checkInFlight) await checkInFlight;
    if (isAndroid()) {
      if (!get().androidKind) {
        const outcome = await get().checkNow();
        if (outcome === "error") return;
      }
      if (get().androidKind === "web") {
        if (get().status === "downloading" || get().status === "installing") {
          return;
        }
        if (get().status === "ready" && !androidWebCandidate) {
          try {
            const pending = await pendingAndroidWebBundle();
            if (pending?.version === get().latestVersion) {
              rememberScreen();
              await reloadAndroidWebBundle();
              return;
            }
          } catch (error) {
            set({
              status: "error",
              progress: null,
              failure: androidFailure(error),
            });
            return;
          }
        }
        let candidate = androidWebCandidate;
        if (!candidate || candidate.release.version !== get().latestVersion) {
          const outcome = await get().checkNow();
          if (outcome === "error") return;
          candidate = androidWebCandidate;
        }
        if (!candidate) {
          set({ status: "error", progress: null, failure: "stalled" });
          return;
        }
        try {
          const pending = await pendingAndroidWebBundle();
          if (
            pending?.version !== candidate.release.version ||
            pending.checksum !== candidate.release.sha256
          ) {
            set({
              status: "downloading",
              progress: {
                percent: 0,
                totalBytes: candidate.release.size,
              },
              failure: null,
            });
            await stageAndroidWebBundle(
              candidate.release,
              candidate.url,
              (percent) => {
                set({
                  progress: {
                    percent,
                    totalBytes: candidate.release.size,
                  },
                });
              },
            );
            set({ status: "ready", progress: null, failure: null });
          }
          // This is the only immediate web-bundle apply path: an explicit tap.
          // Background staging uses next() and leaves the active session alone.
          rememberScreen();
          await reloadAndroidWebBundle();
        } catch (error) {
          set({
            status: "error",
            progress: null,
            failure: androidFailure(error),
          });
          deferredCheck = false;
        }
        return;
      }
      // Tap-driven: installs the staged APK, staging first when nothing is
      // staged for the known release. A second tap while bytes stream is a
      // no-op, and the native side single-flights too. Only this path can
      // open the install-permission settings, never the background poll.
      if (get().status === "downloading" || get().status === "installing") {
        return;
      }
      const currentLatest = get().latestVersion;
      const needsStage =
        !currentLatest || readStagedApkVersion() !== currentLatest;
      set({
        status: needsStage ? "downloading" : "installing",
        progress: needsStage ? { percent: 0, totalBytes: 0 } : null,
        failure: null,
      });
      const onProgress = ({
        bytes,
        total,
      }: {
        bytes: number;
        total: number;
      }) => {
        set({
          progress: {
            percent: total > 0 ? Math.min(100, (bytes / total) * 100) : 0,
            totalBytes: total,
          },
        });
      };
      try {
        const latest = get().latestVersion;
        if (!latest || readStagedApkVersion() !== latest) {
          const manifest = await fetchInstallerManifest(apiOrigin());
          if (!manifest) throw new Error("manifest_unavailable");
          const apkVersion = androidApkVersion(manifest);
          const nativeVersion = await readNativeAndroidVersion();
          if (!nativeVersion || compareSemver(apkVersion, nativeVersion) <= 0) {
            const armed = get().requiredMinVersion;
            const satisfied = !armed || !floorAppliesTo(armed, __APP_VERSION__);
            set({
              latestVersion: apkVersion,
              progress: null,
              ...(satisfied
                ? {
                    status: "idle" as const,
                    androidKind: null,
                    requiredMinVersion: null,
                    failure: null,
                  }
                : {
                    status: "error" as const,
                    failure: "publish_pending" as const,
                  }),
            });
            drainDeferredCheck();
            return;
          }
          set({ latestVersion: apkVersion, androidKind: "apk" });
          await ensureAndroidStaging(apiOrigin(), manifest, onProgress);
        }
        const expected = get().latestVersion ?? readStagedApkVersion();
        if (!expected) {
          // Staging should have recorded the version; without it the resume
          // check has nothing to compare, so show a retry instead of an
          // "installing" state nobody can resolve.
          set({ status: "error", progress: null, failure: "stalled" });
          drainDeferredCheck();
          return;
        }
        set({ status: "installing", progress: null });
        try {
          await handOffAndroidInstall(expected);
        } catch (error) {
          // App-private cache evicted or the staged bytes no longer match the
          // verified release: drop the stale marker, stage once more from the
          // manifest, then install. Any other failure (permission, unavailable)
          // stands.
          const code = pluginErrorCode(error);
          if (code !== "not_staged" && code !== "integrity_failed") throw error;
          clearStagedApkVersion();
          const manifest = await fetchInstallerManifest(apiOrigin());
          if (!manifest) throw new Error("manifest_unavailable");
          const apkVersion = androidApkVersion(manifest);
          const nativeVersion = await readNativeAndroidVersion();
          if (!nativeVersion || compareSemver(apkVersion, nativeVersion) <= 0) {
            set({
              status: "error",
              progress: null,
              failure: "publish_pending",
            });
            drainDeferredCheck();
            return;
          }
          set({ latestVersion: apkVersion, androidKind: "apk" });
          set({
            status: "downloading",
            progress: { percent: 0, totalBytes: 0 },
          });
          await ensureAndroidStaging(apiOrigin(), manifest, onProgress);
          set({ status: "installing", progress: null });
          await handOffAndroidInstall(apkVersion);
        }
      } catch (error) {
        set({
          status: "error",
          progress: null,
          failure: androidFailure(error),
        });
        deferredCheck = false;
      }
      return;
    }
    const desktop = desktopBridge();
    if (desktop) {
      if (usesManifestUpdateFlow()) {
        // macOS keeps its explicit DMG download path.
        let url = get().downloadUrl;
        if (!url) {
          const result = await get().checkNow();
          url = get().downloadUrl;
          if (!url) {
            if (result !== "error") {
              set({ status: "error", failure: "manifest_unavailable" });
            }
            return;
          }
        }
        try {
          await desktop.openReleaseUrl(url);
          set({ status: "ready", failure: null });
        } catch {
          set({ status: "error", failure: "download_failed" });
        }
        return;
      }
      // Windows/Linux: restart only when the new build is staged. Quitting
      // with nothing downloaded just relands on the same floored build, so
      // a tap with nothing staged (or a failed staging) starts the silent
      // background download instead: its progress events drive the dialog
      // to "ready", and the next tap restarts into the new build.
      if (get().status === "ready") {
        try {
          rememberScreen();
          const result = await desktop.restartToUpdate(quiet);
          if (!result.ok) {
            // Main refused because nothing is staged after all. Start a
            // fresh check so the download can begin instead of leaving a
            // button that visibly does nothing.
            set({ status: "error", progress: null, failure: "stalled" });
            await get().checkNow(true);
          }
        } catch {
          set({ status: "error", progress: null, failure: "check_failed" });
        }
        return;
      }
      if (get().status === "downloading") return;
      set({
        status: "downloading",
        progress: { percent: 0, totalBytes: 0 },
        failure: null,
      });
      try {
        const res = await desktop.checkForUpdate();
        if (res.kind === "ready") {
          set({
            latestVersion: res.version,
            status: "ready",
            progress: null,
            failure: null,
          });
        } else if (res.kind === "available") {
          // autoDownload is on in the shell, so progress events follow and
          // flip the state to ready; staying "downloading" keeps the dialog
          // honest until they do.
          if (res.version) set({ latestVersion: res.version });
        } else if (res.kind === "not-available") {
          // Feed says current: nothing to stage. Back to idle so the next
          // tap retries instead of spinning on a download that never comes.
          set({ status: "idle", progress: null, failure: null });
        } else if (res.kind === "error") {
          set({
            status: "error",
            progress: null,
            failure: desktopFailure(res.message),
          });
        } else {
          set({ status: "error", progress: null, failure: "check_failed" });
        }
      } catch {
        set({ status: "error", progress: null, failure: "check_failed" });
      }
    }
  },

  markRequired: (minVersion) => {
    // An armed floor the running build already satisfies must not survive:
    // it can outlive its own release (someone installed the update while the
    // dialog was up, or the server's floor moved back). Checked BEFORE the
    // new value, so a delayed server response cannot keep a solved dialog up.
    const armed = get().requiredMinVersion;
    if (armed && !floorAppliesTo(armed, __APP_VERSION__)) {
      set({ requiredMinVersion: null });
    }
    // The server's live 426 response is the only setter of this floor.
    if (!floorAppliesTo(minVersion, __APP_VERSION__)) return;
    const current = get().requiredMinVersion;
    // Keep the highest floor ever seen this session.
    if (!current || compareSemver(minVersion, current) > 0) {
      set({ requiredMinVersion: minVersion });
    }
  },
}));

/** A routine check that fails must never hide an update already downloaded.
 *  Android gets the same guarantee from its staged marker, because the native
 *  version only changes after the package installer runs. */
async function preserveReadyUpdate(): Promise<boolean> {
  if (useUpdates.getState().status === "ready") {
    useUpdates.setState({ progress: null, failure: null });
    return true;
  }
  const staged = await stagedAndroidVersion();
  if (staged) {
    useUpdates.setState({
      status: "ready",
      androidKind: "apk",
      progress: null,
      failure: null,
      latestVersion: staged,
    });
    return true;
  }
  return false;
}

/** Hands the staged APK to the installer and arms the resume check. Resolves
 *  when the installer screen opened, never on a completed install, because
 *  the OS owns that. A resume that lands before this result is delivered is
 *  caught by the resume counter so the UI cannot stay on "installing". */
async function handOffAndroidInstall(expected: string): Promise<void> {
  const resumesBefore = androidResumeVersion();
  const previousNative = await readNativeAndroidVersion();
  await installStagedAndroidApk();
  pendingInstallVersion = expected;
  pendingInstallPreviousNativeVersion = previousNative;
  useUpdates.setState({ status: "installing", progress: null, failure: null });
  if (androidResumeVersion() !== resumesBefore) {
    // The app already came back while this result was in flight, so no
    // further resume will fire for this handoff. Verify now.
    void verifyAndroidInstall();
    return;
  }
  drainDeferredCheck();
}

/** Runs on the first Android resume after the installer was opened. The
 *  native version moving forward is the only success signal available; an
 *  unchanged version means the user cancelled or Android rejected the APK,
 *  which must surface as a retry instead of a stuck "installing" state. */
async function verifyAndroidInstall(): Promise<void> {
  const expected = pendingInstallVersion;
  if (!expected) return;
  const previousNative = pendingInstallPreviousNativeVersion;
  pendingInstallVersion = null;
  pendingInstallPreviousNativeVersion = null;
  const nativeVersion = await readNativeAndroidVersion();
  if (
    nativeVersion &&
    nativeVersion !== previousNative &&
    compareSemver(nativeVersion, expected) >= 0
  ) {
    clearStagedApkVersion();
    useUpdates.setState({
      status: "idle",
      androidKind: null,
      progress: null,
      failure: null,
    });
    // Only a stale builtin bundle may heal. A live web bundle has an
    // intentionally different version from native versionName.
    void reloadOnStaleAndroidBundle();
    return;
  }
  // Cancel or failed install: the staged APK and its marker stay, so Retry
  // hands the same file to the installer again. Drop the routine check queued
  // for this resume: it would flip the state straight back to "ready" and
  // hide the retry guidance behind a fresh-looking Update button.
  deferredCheck = false;
  useUpdates.setState({
    status: "error",
    progress: null,
    failure: "install_failed",
  });
}

/** StrictMode mounts App twice in dev, so wire update checks exactly once. */
let updateChecksWired = false;

export function initUpdateChecks(): void {
  if (updateChecksWired) return;
  updateChecksWired = true;
  if (isAndroid()) {
    // The WebView can still be running the bundle from the APK that was
    // replaced (its cached copy is not invalidated by an install), so self-heal
    // before the 426 handshake.
    void reloadOnStaleAndroidBundle();
    watchAndroidResume(() => void verifyAndroidInstall());
  }
  const desktop = desktopBridge();
  if (desktop) {
    desktop.onUpdateStatus((s) => {
      if (s.kind === "available") {
        useUpdates.setState({
          latestVersion: s.version,
          status: "downloading",
          progress: { percent: 0, totalBytes: 0 },
          failure: null,
        });
      } else if (s.kind === "ready") {
        useUpdates.setState({
          latestVersion: s.version,
          status: "ready",
          progress: null,
          failure: null,
        });
        drainDeferredCheck();
      } else if (s.kind === "downloading") {
        useUpdates.setState({
          status: "downloading",
          progress: { percent: s.percent, totalBytes: s.total },
          failure: null,
        });
      } else if (s.kind === "not-available") {
        useUpdates.setState({ status: "idle", progress: null, failure: null });
        drainDeferredCheck();
      } else if (s.kind === "error") {
        if (useUpdates.getState().status === "ready") {
          useUpdates.setState({ progress: null, failure: null });
        } else {
          useUpdates.setState({
            status: "error",
            progress: null,
            failure: desktopFailure(s.message),
          });
        }
        drainDeferredCheck();
      }
    });
  }
  watchUpdateCheckTriggers(
    (queueIfInFlight) => void useUpdates.getState().checkNow(queueIfInFlight),
    isPlainBrowser() ? WEB_CHECK_INTERVAL_MS : NATIVE_CHECK_INTERVAL_MS,
  );
  if (desktop && !usesManifestUpdateFlow()) watchQuietRestart();
  if (isAndroid()) {
    // Android applies queued screens while the app is away, with no tap to
    // remember the place at.
    document.addEventListener("visibilitychange", () => {
      const { status, androidKind } = useUpdates.getState();
      if (
        document.visibilityState === "hidden" &&
        status === "ready" &&
        androidKind === "web"
      )
        rememberScreen();
    });
  }
  if (document.visibilityState === "visible" || desktop) {
    // One launch check: a second pass over a remounted app drops the pending
    // wait instead of stacking another manifest read behind it.
    cancelBootCheck?.();
    cancelBootCheck = scheduleBootCheck(() => {
      cancelBootCheck = null;
      void useUpdates.getState().checkNow(true);
    });
  }
}
