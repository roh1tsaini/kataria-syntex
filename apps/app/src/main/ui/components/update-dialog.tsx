/**
 * Blocking update dialog, rendered once in App and shown whenever the
 * update store carries a requiredMinVersion from the live server's 426.
 * Undismissable by design: the API carries
 * no backward compatibility, so a client below the floor has nothing useful
 * to do.
 *
 * The action AND the copy come from the host's update action
 * (`updateAction()` in lib/platform.ts): web reloads (index.html
 * revalidates, so the reload runs the new build), Windows/Linux restart into
 * the silently staged build, macOS downloads the published dmg through the
 * OS browser, and Android either restarts into a queued web bundle or hands
 * a staged APK to the system installer when native code must change.
 *
 * A failed attempt explains itself: the store's `failure` names the step
 * that failed, so a release that is not published yet never reads as "no
 * network".
 */
import {
  UPDATE_ACTION_COPY,
  UPDATE_FAILURE_COPY,
  useUpdates,
} from "@/store/updates";
import { updateAction } from "@/lib/platform";
import {
  DEVICE_PERMISSIONS,
  useDevicePermissions,
} from "@/lib/device-permissions";
import { LoadingButton } from "@/ui/components/loading-button";
import { ProgressBar } from "@/ui/components/progress-bar";
import { SystemNoticeHeader } from "@/ui/components/system-notice-header";
import { Dialog, DialogContent, DialogFooter } from "@/ui/components/ui/dialog";
import { Spinner } from "@/ui/components/ui/spinner";
import { RotateCw } from "lucide-react";

/** What the in-flight status line says, one line per step it can be in. */
const STATUS_COPY = {
  checking: "Checking for the update…",
  downloading: "Downloading the update…",
  installing: "Installing the update…",
} as const;

export function UpdateDialog() {
  const requiredMinVersion = useUpdates((s) => s.requiredMinVersion);
  const installUpdate = useUpdates((s) => s.installUpdate);
  const status = useUpdates((s) => s.status);
  const checking = useUpdates((s) => s.checking);
  const progress = useUpdates((s) => s.progress);
  const failure = useUpdates((s) => s.failure);
  const androidKind = useUpdates((s) => s.androidKind);
  const action = androidKind === "web" ? "restart" : updateAction();
  const copy = UPDATE_ACTION_COPY[action];
  const busy = status === "downloading" || status === "installing";
  // The dialog states what it is doing instead of leaving a silent button.
  const statusLine =
    status === "downloading"
      ? STATUS_COPY.downloading
      : status === "installing"
        ? STATUS_COPY.installing
        : checking
          ? STATUS_COPY.checking
          : null;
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
    androidKind === "apk" &&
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
      <DialogContent
        presentation="form"
        className="ui-compact-dialog ui-compact-dialog-sm"
        showCloseButton={false}
      >
        <SystemNoticeHeader
          icon={<RotateCw aria-hidden />}
          title="Update required"
          description={copy.description}
        />
        {/* Reserved status region keeps the dialog at one height while
            checking, downloading, reporting an error or asking for install access. */}
        <div
          className="flex min-h-[calc(var(--leading-body)*var(--text-meta)*2+var(--space-4))] flex-col justify-center gap-(--space-2)"
          aria-live="polite"
        >
          {statusLine && (
            <p
              role="status"
              className="flex items-center justify-center gap-(--space-2) text-(length:--text-meta) text-muted-foreground"
            >
              <Spinner aria-hidden />
              <span className="min-w-0">{statusLine}</span>
            </p>
          )}
          {status === "downloading" && progress && (
            <ProgressBar
              percent={progress.percent}
              totalBytes={progress.totalBytes}
            />
          )}
          {/* One line at a time: what is running now, or what failed last. */}
          {status === "error" && !staleInstallBlock && !statusLine && (
            <p
              role="status"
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
        </div>
        <DialogFooter>
          {needsInstallAccess ? (
            <LoadingButton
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
            <LoadingButton onClick={() => void installUpdate()} loading={busy}>
              {copy.cta}
            </LoadingButton>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
