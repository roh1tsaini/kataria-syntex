import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Camera,
  CameraOff,
  Check,
  RotateCw,
  TriangleAlert,
} from "lucide-react";
import {
  DEVICE_PERMISSIONS,
  markPermissionsSetupCompleted,
  useDevicePermissions,
  type DevicePermissionsState,
} from "@/lib/device-permissions";
import type {
  DevicePermissionKey,
  DevicePermissionStatus,
} from "@/lib/platform";
import { BrandLockup } from "@/ui/components/brand";
import { Button } from "@/ui/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/ui/components/ui/dialog";
import { LoadingButton } from "@/ui/components/loading-button";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { SystemNoticeHeader } from "@/ui/components/system-notice-header";
import { SettingsGroup, SettingsTile } from "@/ui/components/settings-group";
import { Skeleton } from "@/ui/components/motion";
import {
  PERMISSION_ICON,
  PermissionRowSkeleton,
} from "@/ui/components/settings-rows-skeleton";
import "@/ui/styles/auth.css";
import "./android-permissions.css";

type PermissionEntry = (typeof DEVICE_PERMISSIONS)[number];

/** After setup, focus lands on the page staff arrive at, once it mounts. */
function focusMainContentWhenReady(framesLeft = 30) {
  requestAnimationFrame(() => {
    const main = document.getElementById("main-content");
    if (main) main.focus({ preventScroll: true });
    else if (framesLeft > 0) focusMainContentWhenReady(framesLeft - 1);
  });
}

/** One permission: what it is for, and Allow until Android has allowed it. */
function PermissionRow({
  entry,
  status,
  permissions,
}: {
  entry: PermissionEntry;
  status: DevicePermissionStatus;
  permissions: DevicePermissionsState;
}) {
  const Icon = PERMISSION_ICON[entry.key];
  const error = permissions.errors[entry.key];
  return (
    <div
      className="settings-row perm-row"
      data-permission={entry.key}
      data-status={status}
    >
      <SettingsTile>
        <Icon />
      </SettingsTile>
      <div className="settings-row-main">
        <p className="settings-row-title">{entry.title}</p>
        <p className="settings-row-hint" role={error ? "alert" : undefined}>
          {error ?? (status === "denied" ? entry.settingsHint : entry.summary)}
        </p>
      </div>
      {status === "granted" ? (
        <span className="perm-state">
          <Check aria-hidden />
          Allowed
        </span>
      ) : status === "unavailable" ? (
        <span className="perm-state">Not on this phone</span>
      ) : (
        <LoadingButton
          size="sm"
          aria-label={entry.askLabel}
          loading={permissions.busy[entry.key] === true}
          onClick={() => void permissions.requestPermission(entry.key)}
        >
          Allow
        </LoadingButton>
      )}
    </div>
  );
}

// ── First-run setup ─────────────────────────────────────────────────────────

/**
 * Every permission on one screen, shown once after the first sign-in. Android
 * closes the app when "Allow from this source" is switched on, so the screen
 * keeps no step of its own: whatever is still missing is simply still there
 * when the app comes back. Continue always works, so nothing here blocks work.
 */
export function PermissionsSetupPage() {
  const permissions = useDevicePermissions();
  const { statuses } = permissions;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const allowed =
    statuses !== null &&
    DEVICE_PERMISSIONS.every(
      ({ key }) =>
        statuses[key] === "granted" || statuses[key] === "unavailable",
    );

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);

  const finish = () => {
    markPermissionsSetupCompleted();
    focusMainContentWhenReady();
  };

  return (
    <main className="auth-page" aria-labelledby="perm-setup-heading">
      <header className="public-page-header">
        <BrandLockup />
      </header>
      <div className="auth-body">
        <section className="auth-single perm-setup">
          <header className="auth-pane-head">
            <h1
              id="perm-setup-heading"
              ref={headingRef}
              tabIndex={-1}
              className="auth-title"
            >
              Set up this phone
            </h1>
            <p className="auth-subtitle">
              You can change this later in Settings.
            </p>
          </header>
          <SettingsGroup>
            {DEVICE_PERMISSIONS.map((entry) => {
              const status = statuses?.[entry.key];
              if (!status)
                return <PermissionRowSkeleton key={entry.key} entry={entry} />;
              if (status === "unavailable") return null;
              return (
                <PermissionRow
                  key={entry.key}
                  entry={entry}
                  status={status}
                  permissions={permissions}
                />
              );
            })}
          </SettingsGroup>
          {/* Quiet while an Allow is left, so only one kind of button leads. */}
          <div className="auth-actions">
            <Button
              size="lg"
              variant={allowed ? "default" : "outline"}
              onClick={finish}
            >
              Continue
            </Button>
          </div>
        </section>
      </div>
    </main>
  );
}

// ── Settings > Permissions ──────────────────────────────────────────────────

export function PermissionsPane() {
  const permissions = useDevicePermissions();
  const { statuses, refreshError } = permissions;
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    try {
      await permissions.refresh();
    } finally {
      setRetrying(false);
    }
  };

  if (refreshError && !statuses) {
    return (
      <ScreenNotice
        tone="error"
        action={
          <LoadingButton
            size="sm"
            variant="outline"
            loading={retrying}
            onClick={() => void retry()}
          >
            Try again
          </LoadingButton>
        }
      >
        {refreshError}
      </ScreenNotice>
    );
  }
  return (
    <SettingsGroup id="setting-permissions">
      {DEVICE_PERMISSIONS.map((entry) => {
        const status = statuses?.[entry.key];
        return status ? (
          <PermissionRow
            key={entry.key}
            entry={entry}
            status={status}
            permissions={permissions}
          />
        ) : (
          <PermissionRowSkeleton key={entry.key} entry={entry} />
        );
      })}
    </SettingsGroup>
  );
}

/**
 * Asks for one permission at the moment a feature needs it. Closes itself and
 * calls `onGranted` once access arrives, including after staff come back
 * from Android settings.
 */
export function PermissionPromptSheet({
  permission,
  open,
  onOpenChange,
  onGranted,
}: {
  permission: DevicePermissionKey;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onGranted?: () => void;
}) {
  const permissions = useDevicePermissions();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const entry = DEVICE_PERMISSIONS.find(({ key }) => key === permission);
  const status = permissions.statuses?.[permission] ?? null;
  const busy = permissions.busy[permission] === true;
  const error = permissions.errors[permission];
  const HeaderIcon = PERMISSION_ICON[permission];

  const latest = useRef({ onGranted, onOpenChange });
  latest.current = { onGranted, onOpenChange };
  const handled = useRef(false);
  useEffect(() => {
    if (!open) {
      handled.current = false;
      return;
    }
    if (status !== "granted" || handled.current) return;
    handled.current = true;
    latest.current.onOpenChange(false);
    latest.current.onGranted?.();
  }, [open, status]);

  if (!entry) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && busy) return;
        onOpenChange(next);
      }}
    >
      <DialogContent
        presentation="form"
        showCloseButton={false}
        className="perm-sheet"
        initialFocus={titleRef}
        data-permission-sheet={permission}
      >
        <SystemNoticeHeader
          icon={<HeaderIcon aria-hidden />}
          title={entry.askLabel}
          description={entry.settingsHint}
          titleRef={titleRef}
        />
        {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
        <DialogFooter className="ui-responsive-footer">
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Not now
          </Button>
          <LoadingButton
            loading={busy}
            onClick={() => void permissions.requestPermission(permission)}
          >
            Allow
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Camera scanners ─────────────────────────────────────────────────────────

type CameraAccess = {
  /** False on web and desktop, where the browser asks for the camera. */
  supported: boolean;
  status: DevicePermissionStatus | null;
  /** The scanner may start its camera. */
  ready: boolean;
  busy: boolean;
  error: string | undefined;
  /** The first status check failed, so the status is still unknown. */
  checkError: string | null;
  retryCheck(): Promise<void>;
  request(): Promise<DevicePermissionStatus | null>;
  openSettings(): Promise<DevicePermissionStatus | null>;
};

/**
 * On Android the scanner starts its camera only after access is granted, so
 * staff read a plain explanation before the system prompt instead of meeting
 * a WebView error. Web and desktop are unchanged.
 */
export function useCameraAccess(): CameraAccess {
  const permissions = useDevicePermissions();
  const status = permissions.supported
    ? (permissions.statuses?.camera ?? null)
    : null;
  return {
    supported: permissions.supported,
    status,
    ready:
      !permissions.supported ||
      status === "granted" ||
      status === "unavailable",
    busy: permissions.busy.camera === true,
    error: permissions.errors.camera,
    checkError:
      permissions.supported && permissions.statuses === null
        ? permissions.refreshError
        : null,
    retryCheck: () => permissions.refresh(),
    request: () => permissions.requestPermission("camera"),
    openSettings: () => permissions.openPermissionSettings("camera"),
  };
}

/**
 * Retries the camera when access arrives while the stream sits blocked, for
 * example after staff turn the camera on in Android settings. Returning to
 * the app with access already granted retries too, unless Open Android
 * settings is still waiting and will retry itself.
 */
export function useRetryWhenCameraAllowed(
  access: CameraAccess,
  blocked: boolean,
  retry: () => void,
) {
  const previous = useRef(access.status);
  const latest = useRef({ retry, access, blocked });
  latest.current = { retry, access, blocked };
  useEffect(() => {
    const before = previous.current;
    previous.current = access.status;
    if (blocked && before !== "granted" && access.status === "granted")
      latest.current.retry();
  }, [access.status, blocked]);

  useEffect(() => {
    if (!access.supported) return;
    const onVisible = () => {
      const current = latest.current;
      if (
        document.visibilityState === "visible" &&
        current.blocked &&
        !current.access.busy &&
        current.access.status === "granted"
      )
        current.retry();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [access.supported]);
}

/** Fills the scanner stage until Android grants the camera. */
export function CameraAccessPanel({
  access,
  purpose,
}: {
  access: CameraAccess;
  /** What the camera is for, finishing "The camera is used to …". */
  purpose: string;
}) {
  const [retrying, setRetrying] = useState(false);
  const blocked = access.status === "denied";
  if (access.status === null && access.checkError) {
    const retryCheck = async () => {
      setRetrying(true);
      try {
        await access.retryCheck();
      } finally {
        setRetrying(false);
      }
    };
    return (
      <div className="camera-scanner-state" role="alert" data-camera-access>
        <TriangleAlert className="size-7" aria-hidden />
        <h2>Could not check camera access</h2>
        <p>{access.checkError}</p>
        <LoadingButton
          size="lg"
          loading={retrying}
          onClick={() => void retryCheck()}
        >
          <RotateCw aria-hidden />
          Try again
        </LoadingButton>
      </div>
    );
  }
  if (access.status === null) {
    return (
      <div className="camera-scanner-state" role="status">
        <Skeleton className="size-7 rounded-(--radius-full)" />
        <h2>Checking camera access…</h2>
      </div>
    );
  }
  return (
    <div
      className="camera-scanner-state"
      role={blocked ? "alert" : undefined}
      data-camera-access
    >
      {blocked ? (
        <CameraOff className="size-7" aria-hidden />
      ) : (
        <Camera className="size-7" aria-hidden />
      )}
      <h2>{blocked ? "Camera blocked" : "Allow camera"}</h2>
      <p>
        {blocked
          ? "Turn it on in Android settings."
          : `The camera is used to ${purpose}. Nothing is recorded or saved.`}
      </p>
      {access.error && <p role="alert">{access.error}</p>}
      <LoadingButton
        size="lg"
        loading={access.busy}
        onClick={() => void access.request()}
      >
        {blocked ? "Open Android settings" : "Allow"}
      </LoadingButton>
    </div>
  );
}

/** Android-only recovery beside Try camera again when the stream is blocked. */
export function CameraSettingsButton({
  access,
  onGranted,
}: {
  access: CameraAccess;
  onGranted: () => void;
}): ReactNode {
  if (!access.supported) return null;
  // A change to granted retries through useRetryWhenCameraAllowed; this
  // covers a stream blocked while Android already reported access.
  const wasGranted = access.status === "granted";
  return (
    <LoadingButton
      size="lg"
      loading={access.busy}
      onClick={() =>
        void access.openSettings().then((next) => {
          if (wasGranted && next === "granted") onGranted();
        })
      }
    >
      Open Android settings
    </LoadingButton>
  );
}
