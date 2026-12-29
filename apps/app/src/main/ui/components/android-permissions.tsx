import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Camera,
  CameraOff,
  CircleCheck,
  Info,
  ListChecks,
  PackageCheck,
  RefreshCw,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import {
  DEVICE_PERMISSIONS,
  markPermissionsSetupCompleted,
  PERMISSIONS_SETUP_PATH,
  useDevicePermissions,
  type DevicePermissionsState,
} from "@/lib/device-permissions";
import type {
  DevicePermissionKey,
  DevicePermissionStatus,
} from "@/lib/platform";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/ui/components/ui/dialog";
import { DialogIconButton } from "@/ui/components/dialog-icon-button";
import { BackButton } from "@/ui/components/icon-button";
import { LoadingButton } from "@/ui/components/loading-button";
import { MoreMenu, type MoreMenuItem } from "@/ui/components/more-menu";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { SystemNoticeHeader } from "@/ui/components/system-notice-header";
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsTile,
} from "@/ui/components/settings-group";
import { Skeleton } from "@/ui/components/motion";
import "./android-permissions.css";

const SETTINGS_PERMISSIONS_PATH = "/settings?section=permissions";

type PermissionEntry = (typeof DEVICE_PERMISSIONS)[number];

const PERMISSION_ICON: Record<DevicePermissionKey, LucideIcon> = {
  camera: Camera,
  install_packages: PackageCheck,
};

const STATUS_BADGE: Record<
  DevicePermissionStatus,
  {
    label: string;
    setupLabel: string;
    variant: "success" | "secondary" | "destructive" | "outline";
  }
> = {
  granted: { label: "Allowed", setupLabel: "Allowed", variant: "success" },
  prompt: {
    label: "Not set",
    setupLabel: "Not allowed yet",
    variant: "outline",
  },
  denied: {
    label: "Blocked",
    setupLabel: "Blocked in Android settings",
    variant: "destructive",
  },
  unavailable: {
    label: "Unavailable",
    setupLabel: "Not available on this device",
    variant: "secondary",
  },
};

function permissionEntry(key: DevicePermissionKey): PermissionEntry {
  const entry = DEVICE_PERMISSIONS.find((item) => item.key === key);
  if (!entry) throw new Error(`Unknown device permission: ${key}`);
  return entry;
}

/** Every required permission is granted or does not exist on this device. */
function allRequiredAllowed(
  statuses: DevicePermissionsState["statuses"],
): boolean {
  return (
    statuses !== null &&
    DEVICE_PERMISSIONS.every(
      ({ key, requiredForSetup }) =>
        !requiredForSetup ||
        statuses[key] === "granted" ||
        statuses[key] === "unavailable",
    )
  );
}

/** Retry for a failed first status check, with its own spinner. */
function useRetryCheck(permissions: DevicePermissionsState) {
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    try {
      await permissions.refresh();
    } finally {
      setRetrying(false);
    }
  };
  return { retrying, retry };
}

/** After setup, focus lands on the page staff arrive at, once it mounts. */
function focusMainContentWhenReady(framesLeft = 30) {
  requestAnimationFrame(() => {
    const main = document.getElementById("main-content");
    if (main) main.focus({ preventScroll: true });
    else if (framesLeft > 0) focusMainContentWhenReady(framesLeft - 1);
  });
}

type PermissionAction = {
  label: string;
  run: () => Promise<DevicePermissionStatus | null>;
};

/**
 * The one action that moves a permission forward. Runtime permissions ask
 * Android directly; system-settings permissions and blocked ones can only be
 * changed in Android settings.
 */
function permissionAction(
  entry: PermissionEntry,
  status: DevicePermissionStatus | null,
  permissions: DevicePermissionsState,
): PermissionAction | null {
  if (status === "denied") {
    return {
      label: "Open Android settings",
      run: () => permissions.openPermissionSettings(entry.key),
    };
  }
  if (status === "prompt") {
    return {
      label: entry.allowLabel,
      run: () =>
        entry.kind === "system-settings"
          ? permissions.openPermissionSettings(entry.key)
          : permissions.requestPermission(entry.key),
    };
  }
  return null;
}

/** The setup page's lead mark: 64px tile, granted state included. */
function PermissionMedallion({
  permission,
  granted,
}: {
  permission: DevicePermissionKey;
  granted: boolean;
}) {
  const Icon = granted ? CircleCheck : PERMISSION_ICON[permission];
  return (
    <span
      className="perm-medallion"
      data-granted={granted || undefined}
      aria-hidden
    >
      <Icon
        key={granted ? "granted" : "waiting"}
        className="perm-medallion-icon"
      />
    </span>
  );
}

function PermissionBadge({
  status,
  wording = "short",
}: {
  status: DevicePermissionStatus;
  wording?: "short" | "setup";
}) {
  const badge = STATUS_BADGE[status];
  return (
    <Badge
      variant={badge.variant}
      className="status-badge"
      data-permission-status={status}
    >
      {status === "granted" && <CircleCheck aria-hidden />}
      {wording === "setup" ? badge.setupLabel : badge.label}
    </Badge>
  );
}

function PermissionReasons({ entry }: { entry: PermissionEntry }) {
  return (
    <ul className="perm-reasons" aria-label="Why threads. asks">
      {entry.reasons.map((reason) => (
        <li key={reason}>
          <span className="perm-reasons-dot" aria-hidden />
          <span>{reason}</span>
        </li>
      ))}
    </ul>
  );
}

/** What the setup summary says under a permission that is not allowed. */
const SUMMARY_NOTE: Record<DevicePermissionStatus, string | null> = {
  granted: null,
  prompt: "Skipped. You can allow it later in Settings.",
  denied: "Blocked in Android settings. Turn it on there when you need it.",
  unavailable: "Not available on this device.",
};

/** Blocked permissions and settings-only ones need the Android steps. */
function needsSettingsHint(
  entry: PermissionEntry,
  status: DevicePermissionStatus | null,
): boolean {
  return (
    status === "denied" ||
    (status === "prompt" && entry.kind === "system-settings")
  );
}

/** Blocked or settings-only guidance, then any failed native call. */
function PermissionGuidance({
  entry,
  status,
  error,
}: {
  entry: PermissionEntry;
  status: DevicePermissionStatus | null;
  error: string | undefined;
}) {
  return (
    <>
      {needsSettingsHint(entry, status) && (
        <ScreenNotice tone={status === "denied" ? "warning" : "info"}>
          {entry.settingsHint}
        </ScreenNotice>
      )}
      {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
    </>
  );
}

// ── Guided setup ────────────────────────────────────────────────────────────

/**
 * One permission per step, then a summary. First run shows only what is still
 * missing; opening it from Settings walks through every permission. Nothing
 * here blocks work: Not now and Skip setup both save completion on first run.
 */
export function PermissionsSetupPage({ manual }: { manual: boolean }) {
  const permissions = useDevicePermissions();
  const { statuses, busy, errors, refreshError } = permissions;
  const navigate = useNavigate();
  const location = useLocation();
  const { retrying, retry } = useRetryCheck(permissions);
  const [steps] = useState<readonly PermissionEntry[]>(() => {
    if (manual || !statuses) return DEVICE_PERMISSIONS;
    const missing = DEVICE_PERMISSIONS.filter(
      ({ key, requiredForSetup }) =>
        requiredForSetup &&
        statuses[key] !== "granted" &&
        statuses[key] !== "unavailable",
    );
    return missing.length > 0 ? missing : DEVICE_PERMISSIONS;
  });
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const done = index >= steps.length;
  const entry = done ? null : steps[index];
  const status = entry && statuses ? statuses[entry.key] : null;
  const checkFailed = refreshError !== null && statuses === null;

  const state: unknown = location.state;
  const fromSettings =
    state !== null &&
    typeof state === "object" &&
    "fromSettings" in state &&
    state.fromSettings === true;

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [index]);

  // The phone bar's scroll padding follows this page being on screen, written
  // as a document attribute instead of a `:root:has(...)` selector.
  useLayoutEffect(() => {
    document.documentElement.setAttribute("data-perm-setup", "");
    return () => {
      document.documentElement.removeAttribute("data-perm-setup");
    };
  }, []);

  const returnToSettings = () => {
    if (fromSettings) navigate(-1);
    else navigate(SETTINGS_PERMISSIONS_PATH, { replace: true });
  };

  const go = (next: number) => {
    setDirection(next > index ? "forward" : "back");
    setIndex(next);
  };

  const allowed = allRequiredAllowed(statuses);

  // First run always records completion so it never nags again; reopening
  // from Settings records it only once everything required is allowed.
  const finish = () => {
    if (!manual || allowed) markPermissionsSetupCompleted();
    if (manual) returnToSettings();
    else focusMainContentWhenReady();
  };

  const back =
    index > 0 ? () => go(index - 1) : manual ? returnToSettings : null;
  const backLabel = index > 0 ? "Previous step" : "Back to Settings";
  const action =
    entry && !checkFailed ? permissionAction(entry, status, permissions) : null;
  const last = index === steps.length - 1;

  return (
    <main className="perm-setup" aria-labelledby="perm-setup-heading">
      <div className="perm-setup-column">
        <header className="perm-setup-top">
          <div className="perm-setup-top-start">
            {back && <BackButton label={backLabel} onClick={back} />}
          </div>
          <div
            className="perm-progress"
            data-complete={(done && allowed) || undefined}
            aria-hidden
          >
            {steps.map(({ key }, position) => (
              <span
                key={key}
                className="perm-progress-segment"
                data-filled={position <= index || undefined}
              />
            ))}
          </div>
          <div className="perm-setup-top-end">
            {!manual && !done && (
              <Button
                variant="ghost"
                size="sm"
                className="perm-setup-skip"
                onClick={finish}
              >
                Skip setup
              </Button>
            )}
          </div>
        </header>

        <section
          key={index}
          className="perm-setup-step"
          data-direction={direction}
        >
          {entry ? (
            <>
              <PermissionMedallion
                permission={entry.key}
                granted={status === "granted"}
              />
              <p className="perm-setup-eyebrow">
                Step {index + 1} of {steps.length}
              </p>
              <h1
                id="perm-setup-heading"
                ref={headingRef}
                tabIndex={-1}
                className="perm-setup-title"
              >
                {entry.stepHeading}
              </h1>
              <p className="perm-setup-summary">{entry.summary}</p>
              {!checkFailed && (
                <div className="perm-setup-status">
                  {status ? (
                    <PermissionBadge status={status} wording="setup" />
                  ) : (
                    <Skeleton className="h-5 w-28 rounded-(--radius-full)" />
                  )}
                </div>
              )}
              <PermissionReasons entry={entry} />
              {checkFailed ? (
                <ScreenNotice tone="error">{refreshError}</ScreenNotice>
              ) : (
                <PermissionGuidance
                  entry={entry}
                  status={status}
                  error={errors[entry.key]}
                />
              )}
            </>
          ) : (
            <>
              <span className="perm-medallion" data-granted aria-hidden>
                <CircleCheck className="perm-medallion-icon" />
              </span>
              <p className="perm-setup-eyebrow">All steps done</p>
              <h1
                id="perm-setup-heading"
                ref={headingRef}
                tabIndex={-1}
                className="perm-setup-title"
              >
                {allowed ? "You’re all set" : "Setup complete"}
              </h1>
              {!allowed && (
                <p className="perm-setup-summary">
                  Allow anything you skipped later in Settings, or when a
                  feature needs it.
                </p>
              )}
              <ul className="perm-summary" aria-label="Permissions">
                {DEVICE_PERMISSIONS.map((item) => {
                  const itemStatus = statuses?.[item.key] ?? null;
                  const Icon = PERMISSION_ICON[item.key];
                  return (
                    <li key={item.key} className="perm-summary-row">
                      <SettingsTile>
                        <Icon />
                      </SettingsTile>
                      <span className="perm-summary-main">
                        <span className="perm-summary-title">{item.title}</span>
                        {itemStatus && SUMMARY_NOTE[itemStatus] && (
                          <span className="perm-summary-meta">
                            {SUMMARY_NOTE[itemStatus]}
                          </span>
                        )}
                      </span>
                      {itemStatus && <PermissionBadge status={itemStatus} />}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>

        <footer className="perm-setup-actions">
          {entry && checkFailed ? (
            <>
              <LoadingButton
                size="lg"
                loading={retrying}
                onClick={() => void retry()}
              >
                <RefreshCw aria-hidden />
                Try again
              </LoadingButton>
              <Button
                variant="ghost"
                size="lg"
                disabled={retrying}
                onClick={() => go(index + 1)}
              >
                Continue
              </Button>
            </>
          ) : entry ? (
            <>
              {action ? (
                <LoadingButton
                  size="lg"
                  loading={busy[entry.key] === true}
                  onClick={() => void action.run()}
                >
                  {action.label}
                </LoadingButton>
              ) : (
                <Button
                  size="lg"
                  disabled={status === null}
                  onClick={() => go(index + 1)}
                >
                  {last ? "Finish" : "Continue"}
                </Button>
              )}
              {action && (
                <Button
                  variant="ghost"
                  size="lg"
                  disabled={busy[entry.key] === true}
                  onClick={() => go(index + 1)}
                >
                  Not now
                </Button>
              )}
            </>
          ) : (
            <Button size="lg" onClick={finish}>
              {manual ? "Done" : "Continue to app"}
            </Button>
          )}
        </footer>
      </div>
    </main>
  );
}

// ── Settings > Permissions ──────────────────────────────────────────────────

export function PermissionsPane() {
  const permissions = useDevicePermissions();
  const { statuses, isLoading, busy, errors, refreshError } = permissions;
  const navigate = useNavigate();
  const { retrying, retry } = useRetryCheck(permissions);

  return (
    <div className="settings-stack">
      <SettingsGroup>
        <SettingsActionRow
          icon={<ListChecks />}
          label="Guided setup"
          hint="Go through each permission step by step."
          onClick={() =>
            navigate(PERMISSIONS_SETUP_PATH, { state: { fromSettings: true } })
          }
        />
      </SettingsGroup>
      <section
        id="setting-permissions"
        className="settings-group"
        aria-labelledby="permissions-access-heading"
      >
        <div className="settings-group-head">
          <h2 id="permissions-access-heading" className="settings-group-title">
            Access on this device
          </h2>
        </div>
        {refreshError && !statuses ? (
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
        ) : (
          <div className="settings-list" data-permissions-list>
            {DEVICE_PERMISSIONS.map((entry) => {
              const status = statuses?.[entry.key] ?? null;
              if (isLoading || !status)
                return <PermissionRowSkeleton key={entry.key} entry={entry} />;
              return (
                <PermissionRow
                  key={entry.key}
                  entry={entry}
                  status={status}
                  busy={busy[entry.key] === true}
                  error={errors[entry.key]}
                  permissions={permissions}
                />
              );
            })}
          </div>
        )}
        <p className="perm-later-note">
          <Info aria-hidden />
          <span>
            <strong>Later when needed.</strong> threads. asks right when you use
            a feature that needs it, such as scanning a scale or installing an
            update.
          </span>
        </p>
      </section>
    </div>
  );
}

function PermissionRow({
  entry,
  status,
  busy,
  error,
  permissions,
}: {
  entry: PermissionEntry;
  status: DevicePermissionStatus;
  busy: boolean;
  error: string | undefined;
  permissions: DevicePermissionsState;
}) {
  const Icon = PERMISSION_ICON[entry.key];
  const action = permissionAction(entry, status, permissions);
  // The row already names the permission, so a runtime ask needs one word.
  const actionLabel =
    status === "prompt" && entry.kind === "runtime" ? "Allow" : action?.label;
  const menuItems: MoreMenuItem[] = [];
  if (action && actionLabel) {
    menuItems.push({
      id: "action",
      label: actionLabel,
      disabled: busy,
      onSelect: () => {
        void action.run();
      },
    });
  } else if (status === "granted") {
    menuItems.push({
      id: "manage",
      label: "Manage",
      disabled: busy,
      onSelect: () => {
        void permissions.openPermissionSettings(entry.key);
      },
    });
  }
  return (
    <div
      className="settings-list-row perm-row"
      data-permission={entry.key}
      data-status={status}
    >
      <SettingsTile>
        <Icon />
      </SettingsTile>
      <div className="settings-list-main">
        <p className="perm-row-title">
          <span className="settings-list-title">{entry.title}</span>
          <PermissionBadge status={status} />
        </p>
        <p className="settings-list-meta">
          {status === "unavailable"
            ? "Not available on this device."
            : entry.summary}
        </p>
        {needsSettingsHint(entry, status) && (
          <p
            className="perm-row-hint"
            data-tone={status === "denied" ? "warning" : "info"}
          >
            {entry.settingsHint}
          </p>
        )}
        {error && (
          <p className="perm-row-hint" role="alert" data-tone="error">
            {error}
          </p>
        )}
      </div>
      {menuItems.length > 0 && (
        <div className="settings-list-actions">
          <MoreMenu
            items={menuItems}
            label={`Actions for ${entry.title}`}
            disabled={busy}
            quiet
          />
        </div>
      )}
    </div>
  );
}

/**
 * One row while the device bridge reports its status. The permission's own
 * tile, title and summary never change, so they render for real; only the
 * status badge waits, exactly as the guided setup's status line does.
 */
function PermissionRowSkeleton({ entry }: { entry: PermissionEntry }) {
  const Icon = PERMISSION_ICON[entry.key];
  return (
    <div className="settings-list-row perm-row" data-permission={entry.key}>
      <SettingsTile>
        <Icon />
      </SettingsTile>
      <div className="settings-list-main">
        <p className="perm-row-title">
          <span className="settings-list-title">{entry.title}</span>
          <Skeleton className="status-badge h-5 w-20" />
        </p>
        <p className="settings-list-meta">{entry.summary}</p>
      </div>
    </div>
  );
}

// ── In-app prompt ───────────────────────────────────────────────────────────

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
  fallbackLabel,
  onFallback,
  fallbackFocus,
}: {
  permission: DevicePermissionKey | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onGranted?: () => void;
  /** Another way to finish the task, such as "Type instead". */
  fallbackLabel?: string;
  onFallback?: () => void;
  /** Where focus lands once the sheet has closed through the fallback. */
  fallbackFocus?: RefObject<HTMLElement | null>;
}) {
  const permissions = useDevicePermissions();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const choseFallback = useRef(false);
  const hasFallback =
    fallbackLabel !== undefined &&
    (onFallback !== undefined || fallbackFocus !== undefined);
  const [shown, setShown] = useState(permission);
  if (permission !== null && permission !== shown) setShown(permission);
  const entry = shown ? permissionEntry(shown) : null;
  const status = shown ? (permissions.statuses?.[shown] ?? null) : null;
  const action = entry ? permissionAction(entry, status, permissions) : null;
  const HeaderIcon = entry ? PERMISSION_ICON[entry.key] : null;
  const busy = shown ? permissions.busy[shown] === true : false;

  const latest = useRef({ onGranted, onOpenChange });
  latest.current = { onGranted, onOpenChange };
  const handled = useRef(false);
  useEffect(() => {
    if (!open) {
      handled.current = false;
      return;
    }
    choseFallback.current = false;
    if (status !== "granted" || handled.current) return;
    handled.current = true;
    latest.current.onOpenChange(false);
    latest.current.onGranted?.();
  }, [open, status]);

  return (
    <Dialog
      open={open && permission !== null}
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
        finalFocus={() =>
          (choseFallback.current ? fallbackFocus?.current : null) ?? true
        }
        data-permission-sheet={shown ?? undefined}
      >
        {entry && (
          <>
            <SystemNoticeHeader
              className="perm-sheet-header"
              icon={HeaderIcon ? <HeaderIcon aria-hidden /> : null}
              title={entry.stepHeading}
              description={entry.summary}
              titleRef={titleRef}
              action={
                <DialogIconButton
                  className="perm-sheet-close"
                  disabled={busy}
                />
              }
            />
            <div className="perm-sheet-body" aria-live="polite">
              {status && status !== "prompt" && (
                <div className="perm-setup-status">
                  <PermissionBadge status={status} wording="setup" />
                </div>
              )}
              <PermissionReasons entry={entry} />
              <PermissionGuidance
                entry={entry}
                status={status}
                error={permissions.errors[entry.key]}
              />
            </div>
            <DialogFooter className="ui-responsive-footer perm-sheet-footer">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  choseFallback.current = hasFallback;
                  onOpenChange(false);
                  if (hasFallback) onFallback?.();
                }}
              >
                {hasFallback ? fallbackLabel : "Not now"}
              </Button>
              {action && (
                <LoadingButton loading={busy} onClick={() => void action.run()}>
                  {action.label}
                </LoadingButton>
              )}
            </DialogFooter>
          </>
        )}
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
        <h2>Couldn’t check camera access</h2>
        <p>{access.checkError}</p>
        <LoadingButton
          size="lg"
          loading={retrying}
          onClick={() => void retryCheck()}
        >
          <RefreshCw aria-hidden />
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
      <h2>{blocked ? "Camera access blocked" : "Allow camera access"}</h2>
      <p>
        {blocked
          ? permissionEntry("camera").settingsHint
          : `The camera is used to ${purpose}. Nothing is recorded or saved.`}
      </p>
      {access.error && <p role="alert">{access.error}</p>}
      <LoadingButton
        size="lg"
        loading={access.busy}
        onClick={() =>
          void (blocked ? access.openSettings() : access.request())
        }
      >
        {blocked ? "Open Android settings" : "Allow camera"}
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
