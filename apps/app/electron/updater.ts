/**
 * Desktop auto-update: the main-process half of the update system.
 *
 * Windows/Linux: electron-updater (generic provider) against the Worker's
 *   /releases/app/desktop. This module checks on its own schedule for as long
 *   as the app runs, tray included, and coalesces the renderer's requests with
 *   it. It downloads silently and applies on quit. Status is pushed to the renderer over kc:update:status.
 * macOS: unsigned builds cannot self-install, so electron-updater never
 *   starts here. The renderer checks the shared release info and offers the
 *   manual DMG download (kc:open-external).
 */
import {
  app,
  ipcMain,
  net,
  powerMonitor,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from "electron";
import { compareSemver, releaseVersion } from "@kataria-syntex/shared/semver";
import { createUpdateSchedule, RETRY_MS } from "./update-schedule";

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

/** Whether anyone is at the app, and whether it is in the middle of a job. */
export type AppIdle = {
  /** Since the last key, click or movement in any app window. */
  seconds: number;
  /** In the tray, minimized, or behind the lock screen. */
  away: boolean;
  /** Printing, or holding files for WhatsApp. */
  busy: boolean;
};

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
  /** Settles once nothing stands in the way of the restart. */
  beforeQuit: (quiet: boolean) => Promise<void>,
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
  /** A download is running, so the schedule has nothing to ask. */
  let downloading = false;
  /** Guard for the one-time listener attachment (see getUpdater below). */
  let listenersAttached = false;
  const getUpdater = () => {
    updaterPromise ??= Promise.all([
      import("electron-updater"),
      import("./update-provider"),
    ])
      .then(([{ default: updaterModule }, { ReleaseFeedProvider }]) => {
        const { autoUpdater } = updaterModule;
        autoUpdater.autoDownload = true;
        autoUpdater.autoInstallOnAppQuit = true;
        // Channel files live per-OS in the bucket (latest.yml → win/); Linux
        // asks for latest-linux.yml (x64) or latest-linux-arm64.yml (arm64);
        // both are published next to the AppImages.
        autoUpdater.setFeedURL({
          provider: "custom",
          updateProvider: ReleaseFeedProvider,
          url:
            process.platform === "win32"
              ? `${__KC_UPDATE_FEED__}/releases/app/desktop/win`
              : `${__KC_UPDATE_FEED__}/releases/app/desktop/linux`,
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
            downloading = true;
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
            downloading = false;
            broadcast({ kind: "ready", version: stagedVersion });
          });
          autoUpdater.on("error", () => {
            // A download the network cut off starts again soon by itself.
            if (downloading) schedule.soon(RETRY_MS);
            downloading = false;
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
  const check = (): Promise<UpdateStatus> => {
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
  };
  const schedule = createUpdateSchedule({
    online: () => net.isOnline(),
    downloading: () => downloading,
    check: async () => (await check()).kind !== "error",
    setTimer: (run, delay) => setTimeout(run, delay),
    clearTimer: (timer) => clearTimeout(timer as NodeJS.Timeout),
  });
  schedule.start();
  powerMonitor.on("resume", () => schedule.soon());
  powerMonitor.on("unlock-screen", () => schedule.soon());
  ipcMain.handle("kc:update:check", (event): Promise<UpdateStatus> => {
    if (!isTrusted(event)) rejectUntrustedSender();
    return check();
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
      await beforeQuit(quiet === true);
      // Quiet: nobody is at the app, so no installer window appears either.
      // Both open the new version once it is in place.
      (await getUpdater()).quitAndInstall(quiet === true, true);
      return { ok: true };
    },
  );
}
