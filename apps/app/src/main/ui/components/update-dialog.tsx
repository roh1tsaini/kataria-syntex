/**
 * Blocking update dialog — rendered once in App and shown whenever the
 * update store carries a requiredMinVersion from the live server's 426.
 * Undismissable by design: the API carries
 * no backward compatibility, so a client below the floor has nothing useful
 * to do.
 *
 * The action AND the copy come from the host's update action
 * (`updateAction()` in lib/platform.ts): web reloads (index.html
 * revalidates, so the reload runs the new build), Windows/Linux restart into
 * the silently staged build, macOS downloads the published dmg through the
 * OS browser, Android hands the staged APK to the system installer. Nothing
 * here branches on platform.
 *
 * A failed attempt explains itself: the store's `failure` names the step
 * that failed, so a release that is not published yet never reads as "no
 * network".
 */
import { UPDATE_FAILURE_COPY, useUpdates } from "@/store/updates";
import { updateAction, type UpdateAction } from "@/lib/platform";
import {
  DEVICE_PERMISSIONS,
  useDevicePermissions,
} from "@/lib/device-permissions";
import { LoadingButton } from "@/ui/components/loading-button";
import { LeadTile } from "@/ui/components/lead-tile";
import { ProgressBar } from "@/ui/components/progress-bar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { RefreshCw } from "lucide-react";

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

export function UpdateDialog() {
  const requiredMinVersion = useUpdates((s) => s.requiredMinVersion);
  const installUpdate = useUpdates((s) => s.installUpdate);
  const status = useUpdates((s) => s.status);
  const progress = useUpdates((s) => s.progress);
  const failure = useUpdates((s) => s.failure);
  const action = updateAction();
  const copy = UPDATE_ACTION_COPY[action];
  const busy = status === "downloading" || status === "installing";
  const permissions = useDevicePermissions();
  const installAccess = permissions.supported
    ? (permissions.statuses?.install_packages ?? null)
    : null;
  const installEntry = DEVICE_PERMISSIONS.find(
    ({ key }) => key === "install_packages",
  );
  const installAccessError = permissions.errors.install_packages;
  // Once Android allows installs, the earlier blocked message is stale.
  const staleInstallBlock =
    failure === "install_blocked" && installAccess === "granted";
  // Android installs only after this app may install updates; ask first.
  const needsInstallAccess =
    installEntry !== undefined &&
    (installAccess === "prompt" ||
      installAccess === "denied" ||
      (installAccess !== "granted" && failure === "install_blocked"));

  return (
    <Dialog
      open={!!requiredMinVersion}
      disablePointerDismissal
      onOpenChange={(next, details) => {
        if (!next && details.reason === "escape-key") details.cancel();
      }}
    >
      <DialogContent className="max-w-sm" showCloseButton={false}>
        <div className="flex items-start gap-3">
          <LeadTile>
            <RefreshCw aria-hidden />
          </LeadTile>
          <DialogHeader className="gap-1">
            <DialogTitle>Update required</DialogTitle>
            <DialogDescription>{copy.description}</DialogDescription>
          </DialogHeader>
        </div>
        {status === "downloading" && progress && (
          <ProgressBar
            percent={progress.percent}
            totalBytes={progress.totalBytes}
          />
        )}
        {status === "error" && !staleInstallBlock && (
          <p
            role="status"
            aria-live="polite"
            className="text-center text-(length:--text-meta) text-muted-foreground"
          >
            {failure ? UPDATE_FAILURE_COPY[failure] : "Try again."}
          </p>
        )}
        {needsInstallAccess && (
          <p className="text-center text-(length:--text-meta) text-muted-foreground">
            {installEntry.settingsHint}
          </p>
        )}
        {needsInstallAccess && installAccessError && (
          <p
            role="alert"
            className="text-center text-(length:--text-meta) font-medium text-destructive"
          >
            {installAccessError}
          </p>
        )}
        {needsInstallAccess ? (
          <LoadingButton
            className="w-full"
            loading={permissions.busy.install_packages === true}
            onClick={() =>
              void permissions.openPermissionSettings("install_packages")
            }
          >
            {installAccess === "denied"
              ? "Open Android settings"
              : installEntry.allowLabel}
          </LoadingButton>
        ) : (
          <LoadingButton
            className="w-full"
            onClick={() => void installUpdate()}
            loading={busy}
          >
            {copy.cta}
          </LoadingButton>
        )}
      </DialogContent>
    </Dialog>
  );
}
