/**
 * Desktop auto-update: the main-process half of the update system.
 *
 * Windows/Linux: electron-updater (generic provider) against the Worker's
 *   /releases/app/desktop. The renderer owns one check schedule; this module
 *   coalesces overlapping IPC requests, downloads silently, and applies on
 *   quit. Status is pushed to the renderer over kc:update:status.
 * macOS: unsigned builds cannot self-install, so electron-updater never
 *   starts here. The renderer checks the shared release info and offers the
 *   manual DMG download (kc:open-external).
 */
import {
  app,
  ipcMain,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from "electron";
import { compareSemver, releaseVersion } from "@kataria-syntex/shared/semver";

// Baked at build time by electron/build.ts alongside KC_API_ORIGIN:
// the deployed Worker that serves /releases/*.
declare const __KC_UPDATE_FEED__: string;

export type UpdateStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "available"; version: string }
  | { kind: "not-available" }
  | {
      kind: "downloading";
      percent: number;
      transferred: number;
      total: number;
      bytesPerSecond: number;
    }
  | { kind: "ready"; version: string }
  | { kind: "error"; message: string };

export type UpdateRestartResult =
  { ok: true } | { ok: false; reason: "not_staged" };

/** Release version whose installer finished downloading, or null. Holding
 *  the version (not a boolean) keeps a repeat check for the same release from
 *  discarding a staged installer that is still on disk. */
let stagedVersion: string | null = null;

/** True when the packaged feed exists (KC_UPDATE_FEED baked). Dev builds
 *  stay idle; a packaged build without it reports update_feed_missing. */
function feedConfigured(): boolean {
  return typeof __KC_UPDATE_FEED__ === "string" && __KC_UPDATE_FEED__ !== "";
}

function nothingStaged(): UpdateRestartResult {
  return { ok: false, reason: "not_staged" };
}

/** A sender outside the shell window (the hidden print and PDF windows, a
 *  WhatsApp guest) gets a rejection, never an ordinary result: returning the
 *  same answer the shell window receives would make the sender check no
 *  boundary at all. */
function rejectUntrustedSender(): never {
  throw new Error("untrusted_sender");
}

export function initUpdater(
  isTrusted: (event: IpcMainInvokeEvent) => boolean,
  getWindow: () => BrowserWindow | null,
  beforeQuit: (quiet: boolean) => void,
): void {
  /** Only the shell window has a renderer listening for update status. The
   *  hidden print and PDF windows must never be messaged. */
  const broadcast = (status: UpdateStatus): void => {
    const win = getWindow();
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
    win.webContents.send("kc:update:status", status);
  };

  // macOS never self-installs (unsigned builds): the renderer's manifest
  // check owns updates and only the DMG download path is used.
  if (process.platform === "darwin") {
    ipcMain.handle("kc:update:check", (event): UpdateStatus => {
      if (!isTrusted(event)) rejectUntrustedSender();
      return { kind: "idle" };
    });
    ipcMain.handle("kc:update:restart", (event): UpdateRestartResult => {
      if (!isTrusted(event)) rejectUntrustedSender();
      return nothingStaged();
    });
    return;
  }

  // A packaged build without the baked feed cannot update at all. Report the
  // packaging bug instead of claiming the app is current; dev stays idle.
  if (!feedConfigured()) {
    const status: UpdateStatus = app.isPackaged
      ? { kind: "error", message: "update_feed_missing" }
      : { kind: "idle" };
    ipcMain.handle("kc:update:check", (event): UpdateStatus => {
      if (!isTrusted(event)) rejectUntrustedSender();
      return status;
    });
    ipcMain.handle("kc:update:restart", (event): UpdateRestartResult => {
      if (!isTrusted(event)) rejectUntrustedSender();
      return nothingStaged();
    });
    return;
  }

  let updaterPromise: Promise<
    typeof import("electron-updater").autoUpdater
  > | null = null;
  /** Guard for the one-time listener attachment (see getUpdater below). */
  let listenersAttached = false;
  const getUpdater = () => {
    updaterPromise ??= import("electron-updater")
      .then(({ default: updaterModule }) => {
        const { autoUpdater } = updaterModule;
        autoUpdater.autoDownload = true;
        autoUpdater.autoInstallOnAppQuit = true;
        // Channel files live per-OS in the bucket (latest.yml → win/); Linux
        // asks for latest-linux.yml (x64) or latest-linux-arm64.yml (arm64);
        // both are published next to the AppImages.
        autoUpdater.setFeedURL({
          provider: "generic",
          url:
            process.platform === "win32"
              ? `${__KC_UPDATE_FEED__}/releases/app/desktop/win`
              : `${__KC_UPDATE_FEED__}/releases/app/desktop/linux`,
          // The Worker serves single byte ranges (206 + Content-Range); multiple
          // ranges per request aren't supported, and one slice at a time is all the
          // blockmap diff needs.
          useMultipleRangeRequest: false,
        });

        // The listener set is attached once: a retried import after a failure
        // must never double-register and broadcast every status twice.
        if (!listenersAttached) {
          listenersAttached = true;
          autoUpdater.on("checking-for-update", () =>
            broadcast({ kind: "checking" }),
          );
          autoUpdater.on("update-available", (info) => {
            const version = releaseVersion(info.version ?? "");
            // The same release is already staged: keep its installer and report it
            // ready. Only a newer release supersedes it, so a restart never applies
            // the superseded download.
            if (
              stagedVersion !== null &&
              compareSemver(version, stagedVersion) <= 0
            ) {
              broadcast({ kind: "ready", version: stagedVersion });
              return;
            }
            stagedVersion = null;
            broadcast({ kind: "available", version });
          });
          autoUpdater.on("update-not-available", () =>
            broadcast({ kind: "not-available" }),
          );
          autoUpdater.on("download-progress", (progress) =>
            broadcast({
              kind: "downloading",
              percent: Math.round(progress.percent),
              transferred: progress.transferred,
              total: progress.total,
              bytesPerSecond: progress.bytesPerSecond,
            }),
          );
          autoUpdater.on("update-downloaded", (info) => {
            stagedVersion = releaseVersion(info.version ?? "");
            broadcast({ kind: "ready", version: stagedVersion });
          });
          autoUpdater.on("error", () => {
            broadcast({ kind: "error", message: "update_check_failed" });
          });
        }
        return autoUpdater;
      })
      .catch((error: unknown) => {
        updaterPromise = null;
        throw error;
      });
    return updaterPromise;
  };

  let checkInFlight: Promise<UpdateStatus> | null = null;
  ipcMain.handle("kc:update:check", (event): Promise<UpdateStatus> => {
    if (!isTrusted(event)) rejectUntrustedSender();
    if (checkInFlight) return checkInFlight;
    const flight = (async (): Promise<UpdateStatus> => {
      try {
        const autoUpdater = await getUpdater();
        const res = await autoUpdater.checkForUpdates();
        const version = releaseVersion(res?.updateInfo?.version ?? "");
        if (compareSemver(version, app.getVersion()) <= 0) {
          return { kind: "not-available" };
        }
        // The download finished for this exact release, so report it ready
        // instead of pretending a fresh download is starting.
        if (
          stagedVersion !== null &&
          compareSemver(version, stagedVersion) <= 0
        ) {
          return { kind: "ready", version: stagedVersion };
        }
        return { kind: "available", version };
      } catch {
        return { kind: "error", message: "update_check_failed" };
      }
    })();
    checkInFlight = flight;
    void flight.then(
      () => {
        if (checkInFlight === flight) checkInFlight = null;
      },
      () => {
        if (checkInFlight === flight) checkInFlight = null;
      },
    );
    return flight;
  });
  ipcMain.handle(
    "kc:update:restart",
    async (event, quiet: unknown): Promise<UpdateRestartResult> => {
      if (!isTrusted(event)) rejectUntrustedSender();
      // Restart only into a staged build. Without this a restart raced with a
      // failed or superseded download just quits into the same old build, which
      // on a force-update floor that reads as "the update button closed my
      // app and changed nothing". The renderer acts on the result instead of
      // assuming the app is about to quit.
      if (stagedVersion === null) return nothingStaged();
      beforeQuit(quiet === true);
      // Quiet: nobody is at the app, so no installer window appears either.
      // Both open the new version once it is in place.
      (await getUpdater()).quitAndInstall(quiet === true, true);
      return { ok: true };
    },
  );
}
