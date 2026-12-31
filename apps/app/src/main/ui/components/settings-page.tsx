import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { useShellBackAction } from "@/ui/components/shell-back";
import {
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  ChevronRight,
  CircleArrowUp,
  Bot,
  CircleUserRound,
  LogOut,
  MonitorSmartphone,
  Paintbrush,
  PencilLine,
  RotateCw,
  Search,
  ShieldCheck,
  ToggleRight,
  X,
  type LucideIcon,
} from "lucide-react";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import { desktopBridge, updateAction } from "@/lib/platform";
import type { DesktopStartupSettings } from "../../../../electron/startup";
import {
  DEVICE_PERMISSIONS,
  useDevicePermissions,
  useDevicePermissionsSupported,
} from "@/lib/device-permissions";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { USER_ROLE_LABELS } from "@kataria-syntex/shared/access";
import { formatPhone } from "@kataria-syntex/shared/phone";
import { toastError } from "@kataria-syntex/app-core/toast";
import {
  UPDATE_ACTION_COPY,
  UPDATE_FAILURE_COPY,
  useUpdates,
} from "@/store/updates";
import { LoadingButton } from "@/ui/components/loading-button";
import { useInstallUpdate } from "@/ui/hooks/use-install-update";
import { useIsManager } from "@/ui/hooks/use-access";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { ProgressBar } from "@/ui/components/progress-bar";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import {
  KeyboardShortcutsGroup,
  readRememberedStartup,
  SettingsPaneSkeleton,
  startupHint,
  writeRememberedStartup,
} from "@/ui/components/settings-rows-skeleton";
import {
  AppearanceSettings,
  HapticSettings,
} from "@/ui/components/appearance-settings";
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsRow,
  SettingsTile,
} from "@/ui/components/settings-group";
import { nearestScrollContainer } from "@/ui/lib/scroll-container";
import { anyTabHasUnsavedWork } from "@/ui/lib/tab-work-state";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Kbd } from "@/ui/components/ui/kbd";
import { noDragStyle } from "@/ui/components/title-bar";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { SettingsReturnContext } from "@/ui/hooks/use-settings-navigation";
import { hasPendingSave } from "@/ui/lib/save-guard";
import { Switch } from "@/ui/components/ui/switch";
import "./shell.css";

const PermissionsPane = lazyRoute(() =>
  import("@/ui/components/android-permissions").then((m) => ({
    default: m.PermissionsPane,
  })),
);
let permissionSheetLoaded = false;
const PermissionPromptSheet = lazyRoute(() =>
  import("@/ui/components/android-permissions").then((m) => {
    permissionSheetLoaded = true;
    return { default: m.PermissionPromptSheet };
  }),
);
warmLater(PermissionPromptSheet.preload);
// Warming the sheet's chunk on hover or focus of the install action keeps an
// Android permission ask from opening to a blank stall.
const prefetchPermissionPromptSheet = () => {
  void PermissionPromptSheet.preload().catch(() => {});
};

const DevicesPanel = lazyRoute(() =>
  import("@/ui/components/devices-panel").then((m) => ({
    default: m.DevicesPanel,
  })),
);
const ProfileDialog = lazyRoute(() =>
  import("@/ui/components/users/profile-dialog").then((m) => ({
    default: m.ProfileDialog,
  })),
);
warmLater(ProfileDialog.preload);
let qrApproveLoaded = false;
const QrApproveDialog = lazyRoute(() =>
  import("@/ui/components/qr-approve-dialog").then((m) => {
    qrApproveLoaded = true;
    return { default: m.QrApproveDialog };
  }),
);
warmLater(QrApproveDialog.preload);
const AiConnectionsPanel = lazyRoute(() =>
  import("@/ui/components/ai-connections-panel").then((m) => ({
    default: m.AiConnectionsPanel,
  })),
);
warmLater(AiConnectionsPanel.preload);
const prefetchQrApproveDialog = () => {
  void QrApproveDialog.preload().catch(() => {});
};
type SectionId =
  | "appearance"
  | "controls"
  | "updates"
  | "permissions"
  | "devices"
  | "ai"
  | "account";

const SECTION_ORDER: SectionId[] = [
  "appearance",
  "controls",
  "updates",
  "devices",
  "ai",
  "account",
];
const ANDROID_SECTION_ORDER: SectionId[] = [
  "appearance",
  "controls",
  "updates",
  "permissions",
  "devices",
  "ai",
  "account",
];

/** Permissions exists only where the shell reports Android permissions. */
function useSectionOrder(): SectionId[] {
  // One field only: the section list must not re-render on every permission
  // status, busy or error update the store publishes.
  const order = useDevicePermissionsSupported()
    ? ANDROID_SECTION_ORDER
    : SECTION_ORDER;
  // Letting an AI app in is a manager's decision.
  const manager = useIsManager();
  return useMemo(
    () => (manager ? order : order.filter((id) => id !== "ai")),
    [manager, order],
  );
}

const SECTION_META: Record<SectionId, { label: string; icon: LucideIcon }> = {
  appearance: {
    label: "Appearance",
    icon: Paintbrush,
  },
  controls: {
    label: "Controls",
    icon: ToggleRight,
  },
  updates: {
    label: "Updates",
    icon: CircleArrowUp,
  },
  permissions: {
    label: "Permissions",
    icon: ShieldCheck,
  },
  devices: {
    label: "Connected devices",
    icon: MonitorSmartphone,
  },
  ai: {
    label: "AI connections",
    icon: Bot,
  },
  account: {
    label: "Account",
    icon: CircleUserRound,
  },
};

function DesktopStartupSettings() {
  const bridge = desktopBridge();
  const labelId = useId();
  const [settings, setSettings] = useState<DesktopStartupSettings | null>(() =>
    bridge ? readRememberedStartup() : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    void bridge
      .getStartupSettings()
      .then((next) => {
        writeRememberedStartup(next);
        if (active) setSettings(next);
      })
      .catch(() => {
        if (active) setError("Could not read the startup setting");
      });
    return () => {
      active = false;
    };
  }, [bridge]);

  if (!bridge) return null;
  const supported = settings?.supported ?? false;
  const toggle = async () => {
    if (!settings || !supported || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await bridge.setStartupOpenAtLogin(!settings.openAtLogin);
      writeRememberedStartup(next);
      setSettings(next);
    } catch {
      setError("Could not change the startup setting");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsRow
      id="setting-startup"
      label="Start with system"
      labelId={labelId}
      tone={error ? "error" : undefined}
      hint={startupHint(settings, error)}
    >
      <Switch
        aria-labelledby={labelId}
        checked={settings?.openAtLogin ?? false}
        disabled={!supported || busy}
        onCheckedChange={() => void toggle()}
      />
    </SettingsRow>
  );
}

function ControlsPane() {
  return (
    <div className="settings-stack">
      <SettingsGroup title="This device">
        <DesktopStartupSettings />
        <HapticSettings />
      </SettingsGroup>
      <KeyboardShortcutsGroup />
    </div>
  );
}

function UpdatesPane() {
  return (
    <SettingsGroup>
      <SettingsRow id="setting-version" label="Installed version">
        <span className="settings-row-value tabular-nums">
          v{__APP_VERSION__}
        </span>
      </SettingsRow>
      <UpdateRow />
    </SettingsGroup>
  );
}

/** Manual check, Try again after failure, and each shell's update action. */
function UpdateRow() {
  const checkNow = useUpdates((s) => s.checkNow);
  const retryUpdate = useUpdates((s) => s.retryUpdate);
  const installUpdate = useUpdates((s) => s.installUpdate);
  const latestVersion = useUpdates((s) => s.latestVersion);
  const checking = useUpdates((s) => s.checking);
  const status = useUpdates((s) => s.status);
  const progress = useUpdates((s) => s.progress);
  const failure = useUpdates((s) => s.failure);
  const androidKind = useUpdates((s) => s.androidKind);
  const [result, setResult] = useState<string | null>(null);
  const [retryInFlight, setRetryInFlight] = useState(false);

  const action = androidKind === "web" ? "restart" : updateAction();
  const permissions = useDevicePermissions();
  const installAccess = permissions.supported
    ? (permissions.statuses?.install_packages ?? null)
    : null;
  const needsInstallAccess =
    androidKind === "apk" &&
    (installAccess === "prompt" || installAccess === "denied");
  // Once Android allows installs, the earlier blocked message is stale.
  const staleInstallBlock =
    failure === "install_blocked" && installAccess === "granted";
  const [askInstall, setAskInstall] = useState(false);
  const [askInstallPending, setAskInstallPending] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const installable = latestVersion !== null && status === "ready";
  const downloading = status === "downloading";
  const installing = status === "installing";
  const busy = downloading || installing;
  const retrying = failure !== null || retryInFlight;
  const showAction = !retryInFlight && (installable || busy);

  useEffect(() => {
    if (retryInFlight && !checking && !busy) setRetryInFlight(false);
  }, [busy, checking, retryInFlight]);

  const check = async () => {
    setResult(null);
    const outcome = await checkNow();
    setResult(
      outcome === "up-to-date" ? "You're on the latest version." : null,
    );
  };

  const retry = async () => {
    setRetryInFlight(true);
    try {
      await retryUpdate();
    } finally {
      const current = useUpdates.getState();
      if (
        !current.checking &&
        current.status !== "downloading" &&
        current.status !== "installing"
      ) {
        setRetryInFlight(false);
      }
    }
  };

  const { install: installSafely, dialog: unsavedDialog } = useInstallUpdate(
    action === "reload" ? "Reload" : "Restart",
  );
  const install = () => {
    if (needsInstallAccess && !busy) {
      if (permissionSheetLoaded) {
        setAskInstall(true);
        return;
      }
      if (askInstallPending) return;
      setAskInstallPending(true);
      void PermissionPromptSheet.preload()
        .then(() => {
          if (mountedRef.current) setAskInstall(true);
        })
        .catch(() => {
          if (mountedRef.current)
            toastError("Could not open the permission prompt. Try again.");
        })
        .finally(() => {
          if (mountedRef.current) setAskInstallPending(false);
        });
    } else void installSafely();
  };

  return (
    <>
      <SettingsRow
        id="setting-updates"
        label="Update status"
        tone={failure && !staleInstallBlock ? "error" : undefined}
        hint={
          failure && !staleInstallBlock
            ? UPDATE_FAILURE_COPY[failure]
            : (result ??
              (androidKind === "web" && installable
                ? "Updates when you leave or reopen the app."
                : undefined))
        }
      >
        <div className="settings-list-actions">
          {downloading && progress ? (
            <ProgressBar
              percent={progress.percent}
              totalBytes={progress.totalBytes}
              className="min-w-36"
            />
          ) : installable ? (
            <span className="settings-row-hint tabular-nums">
              v{latestVersion} {androidKind === "web" ? "ready" : "available"}
            </span>
          ) : null}
          {showAction ? (
            <LoadingButton
              size="sm"
              onClick={install}
              loading={busy || askInstallPending}
              onPointerEnter={prefetchPermissionPromptSheet}
              onFocus={prefetchPermissionPromptSheet}
            >
              {UPDATE_ACTION_COPY[action].cta}
            </LoadingButton>
          ) : (
            <LoadingButton
              size="sm"
              variant="outline"
              onClick={() => void (retrying ? retry() : check())}
              loading={checking || retryInFlight}
            >
              <RotateCw aria-hidden />
              {retrying ? "Try again" : "Check for updates"}
            </LoadingButton>
          )}
        </div>
      </SettingsRow>
      {needsInstallAccess && (installable || failure === "install_blocked") && (
        <InstallAccessRow status={installAccess} />
      )}
      {unsavedDialog}
      {askInstall && (
        <Suspense fallback={null}>
          <PermissionPromptSheet
            permission="install_packages"
            open={askInstall}
            onOpenChange={setAskInstall}
            onGranted={() => void installUpdate()}
          />
        </Suspense>
      )}
    </>
  );
}

/** Android: one tap to the screen that lets this app install its updates. */
function InstallAccessRow({ status }: { status: "prompt" | "denied" }) {
  const permissions = useDevicePermissions();
  const entry = DEVICE_PERMISSIONS.find(
    ({ key }) => key === "install_packages",
  );
  if (!entry) return null;
  const error = permissions.errors.install_packages;
  return (
    <SettingsRow
      label="Allow app updates"
      tone={error ? "error" : undefined}
      hint={error ? `${error} ${entry.settingsHint}` : entry.settingsHint}
    >
      <LoadingButton
        size="sm"
        variant="outline"
        loading={permissions.busy.install_packages === true}
        onClick={() =>
          void permissions.openPermissionSettings("install_packages")
        }
      >
        {status === "denied" ? "Open Android settings" : entry.allowLabel}
      </LoadingButton>
    </SettingsRow>
  );
}

function AccountPane() {
  const user = useAuth((state) => state.user);
  const logout = useAuth((state) => state.logout);
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const [editing, setEditing] = useState(false);
  const { confirm, dialog } = useConfirm();
  if (!user) return null;
  const details = [
    ["Name", user.name],
    ["Phone", user.phone ? formatPhone(user.phone) : null],
    ["Email", user.email],
    ["Role", USER_ROLE_LABELS[user.role]],
  ].filter((detail): detail is [string, string] => Boolean(detail[1]));
  async function signOut() {
    if (signingOut) return;
    if (anyTabHasUnsavedWork()) {
      const discard = await confirm({
        title: "Sign out with unsaved changes?",
        description: "They will be lost.",
        confirmLabel: "Sign out",
        destructive: true,
      });
      if (!discard) return;
    }
    setSigningOut(true);
    try {
      await logout();
      navigate("/auth", { replace: true });
    } catch (err) {
      toastError("Could not sign out", friendlyError(err));
    } finally {
      setSigningOut(false);
    }
  }
  return (
    <div className="settings-stack">
      <SettingsGroup id="setting-account">
        {details.map(([label, value]) => (
          <SettingsRow key={label} label={label}>
            <span className="settings-row-value">{value}</span>
          </SettingsRow>
        ))}
        {user.role === "developer" && (
          <SettingsActionRow
            id="setting-edit-profile"
            icon={<PencilLine />}
            label="Edit profile"
            onClick={() => setEditing(true)}
          />
        )}
      </SettingsGroup>
      <SettingsGroup>
        <SettingsActionRow
          id="setting-sign-out"
          icon={<LogOut />}
          label="Sign out"
          destructive
          busy={signingOut}
          onClick={() => void signOut()}
        />
      </SettingsGroup>
      {dialog}
      {editing && (
        <Suspense fallback={null}>
          <ProfileDialog user={user} onClose={() => setEditing(false)} />
        </Suspense>
      )}
    </div>
  );
}

/**
 * The Connected devices pane. The panel lists the sessions; the Sign in
 * device action opens the QR approval dialog here, over the Settings
 * window, so the dialog never replaces the pane underneath it. Every
 * signed-in user can approve their own new device.
 */
function DevicesPane() {
  const [qrApproveOpen, setQrApproveOpen] = useState(false);
  const [qrApprovePending, setQrApprovePending] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const openSignInDevice = () => {
    if (qrApproveLoaded) {
      setQrApproveOpen(true);
      return;
    }
    if (qrApprovePending) return;
    setQrApprovePending(true);
    void QrApproveDialog.preload()
      .then(() => {
        if (mountedRef.current) setQrApproveOpen(true);
      })
      .catch(() => {
        if (mountedRef.current)
          toastError("Could not open device approval. Try again.");
      })
      .finally(() => {
        if (mountedRef.current) setQrApprovePending(false);
      });
  };
  return (
    <>
      <Suspense fallback={<SettingsPaneSkeleton pane="devices" />}>
        <DevicesPanel
          onSignInDevice={openSignInDevice}
          onSignInDevicePreload={prefetchQrApproveDialog}
          signInDeviceBusy={qrApprovePending}
        />
      </Suspense>
      {(qrApproveOpen || qrApproveLoaded) && (
        <Suspense fallback={null}>
          <QrApproveDialog
            open={qrApproveOpen}
            onOpenChange={setQrApproveOpen}
          />
        </Suspense>
      )}
    </>
  );
}

function PaneBody({ id }: { id: SectionId }) {
  switch (id) {
    case "appearance":
      return <AppearanceSettings />;
    case "controls":
      return <ControlsPane />;
    case "updates":
      return <UpdatesPane />;
    case "permissions":
      return (
        <Suspense fallback={<SettingsPaneSkeleton pane="permissions" />}>
          <PermissionsPane />
        </Suspense>
      );
    case "account":
      return <AccountPane />;
    case "devices":
      return <DevicesPane />;
    case "ai":
      return (
        <Suspense fallback={<SettingsPaneSkeleton pane="ai" />}>
          <AiConnectionsPanel />
        </Suspense>
      );
  }
}

export function SettingsRoute() {
  const phone = useFormFactor();
  return phone ? <SettingsPage /> : <SettingsWindow />;
}

/** One real setting part the rail search can jump to. */
type SettingEntry = {
  /** Anchor id inside the section pane. */
  id: string;
  title: string;
  section: SectionId;
  /** Extra words a search still matches. */
  keywords?: string;
};

const SETTING_CATALOG: SettingEntry[] = [
  {
    id: "setting-color-mode",
    title: "Color mode",
    section: "appearance",
    keywords: "light dark system follow device",
  },
  {
    id: "setting-theme",
    title: "Theme",
    section: "appearance",
    keywords:
      "accent skin palette indigo blue teal green brown orange pink purple slate black",
  },
  {
    id: "setting-text-size",
    title: "Text size",
    section: "appearance",
    keywords: "font scale zoom larger smaller",
  },
  {
    id: "setting-contrast",
    title: "Contrast",
    section: "appearance",
    keywords: "text border edges display percent",
  },
  {
    id: "setting-haptics",
    title: "Haptic feedback",
    section: "controls",
    keywords: "vibration taps scans alerts",
  },
  {
    id: "setting-shortcuts",
    title: "Keyboard shortcuts",
    section: "controls",
    keywords: "keys ctrl cmd",
  },
  { id: "setting-version", title: "Installed version", section: "updates" },
  {
    id: "setting-updates",
    title: "Update status",
    section: "updates",
    keywords: "check download install retry",
  },
  {
    id: "setting-permissions",
    title: "Access on this device",
    section: "permissions",
    keywords: "camera install android allow",
  },
  {
    id: "setting-devices",
    title: "Signed-in devices",
    section: "devices",
    keywords: "connected devices sessions sign out revoke browser phone",
  },
  {
    id: "setting-sign-in-device",
    title: "Sign in device",
    section: "devices",
    keywords: "qr approve link pair new device code",
  },
  {
    id: "setting-ai-access",
    title: "Allow AI connections",
    section: "ai",
    keywords: "mcp claude agent connector chatgpt assistant code",
  },
  {
    id: "setting-account",
    title: "Name and contact",
    section: "account",
    keywords: "account profile name phone email role",
  },
  {
    id: "setting-sign-out",
    title: "Sign out",
    section: "account",
    keywords: "log out session",
  },
];

/** The quiet category headings the rail groups its section links under. */
const SECTION_CATEGORIES: { label: string; sections: SectionId[] }[] = [
  { label: "Account", sections: ["account", "devices", "ai"] },
  {
    label: "App",
    sections: ["appearance", "controls", "updates", "permissions"],
  },
];

/** True when a key press is meant as text, so a "/" shortcut must not steal it. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  const type = (target as HTMLInputElement).type;
  return ![
    "button",
    "checkbox",
    "color",
    "file",
    "radio",
    "range",
    "reset",
    "submit",
  ].includes(type);
}

function SettingsWindow() {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const returnTo = useContext(SettingsReturnContext);
  const sections = useSectionOrder();
  const selected =
    sections.find((id) => id === params.get("section")) ?? "appearance";
  const [closing, setClosing] = useState(false);
  const [query, setQuery] = useState("");
  const [pendingAnchor, setPendingAnchor] = useState<string | null>(null);
  const paneRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const flashCleanupRef = useRef<(() => void) | null>(null);
  const openerRef = useRef(
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );
  // The search index only lists parts that exist on this device: no
  // Permissions off Android.
  const hits = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    return SETTING_CATALOG.filter((entry) => {
      if (!sections.includes(entry.section)) return false;
      const haystack =
        `${entry.title} ${entry.keywords ?? ""} ${SECTION_META[entry.section].label}`.toLowerCase();
      return haystack.includes(needle);
    });
  }, [query, sections]);

  useEffect(() => {
    paneRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [selected]);

  useEffect(
    () => () => {
      flashCleanupRef.current?.();
    },
    [],
  );

  // A search hit scrolls its part into view once the section pane has
  // rendered it, then flashes the anchor so the eye finds it. Lazy panes
  // (Permissions, Devices) render their anchors a moment later, so the
  // lookup retries briefly instead of giving up on the first frame.
  useEffect(() => {
    if (!pendingAnchor) return;
    let cancelled = false;
    let timer = 0;
    const started = performance.now();
    const reveal = () => {
      if (cancelled) return;
      const anchor = document.getElementById(pendingAnchor);
      if (anchor) {
        const reduced = window.matchMedia(
          "(prefers-reduced-motion: reduce)",
        ).matches;
        anchor.scrollIntoView({
          behavior: reduced ? "instant" : "smooth",
          block: "start",
        });
        flashCleanupRef.current?.();
        const durationText = getComputedStyle(anchor)
          .getPropertyValue("--duration-settings-anchor-flash")
          .trim();
        const match = /^([0-9]+(?:\.[0-9]+)?)(ms|s)$/.exec(durationText);
        const parsedDuration = match
          ? Number(match[1]) * (match[2] === "s" ? 1000 : 1)
          : Number.NaN;
        const duration =
          Number.isFinite(parsedDuration) && parsedDuration >= 0
            ? parsedDuration
            : 1600;
        let flashTimer = 0;
        const onAnimationEnd = (event: AnimationEvent) => {
          if (
            event.target === anchor &&
            event.animationName === "settings-anchor-flash"
          )
            clearFlash();
        };
        const clearFlash = () => {
          anchor.classList.remove("settings-anchor-flash");
          anchor.removeEventListener("animationend", onAnimationEnd);
          window.clearTimeout(flashTimer);
          if (flashCleanupRef.current === clearFlash)
            flashCleanupRef.current = null;
        };
        anchor.classList.add("settings-anchor-flash");
        anchor.addEventListener("animationend", onAnimationEnd);
        flashTimer = window.setTimeout(clearFlash, duration + 100);
        flashCleanupRef.current = clearFlash;
        setPendingAnchor(null);
        return;
      }
      if (performance.now() - started < 2000) {
        timer = window.setTimeout(reveal, 50);
      } else {
        setPendingAnchor(null);
      }
    };
    timer = window.setTimeout(reveal, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pendingAnchor, selected]);

  const goToHit = (entry: SettingEntry) => {
    setPendingAnchor(entry.id);
    if (entry.section !== selected) {
      navigate(`/settings?section=${entry.section}`, {
        state: location.state,
      });
    }
  };

  function restoreFocus() {
    const opener = openerRef.current;
    if (opener?.isConnected && opener.getClientRects().length > 0)
      return opener;
    return (
      document.querySelector<HTMLElement>(
        '.shell-sidebar-footer a.shell-nav-link[href="/settings"]',
      ) ??
      document.getElementById("main-content") ??
      false
    );
  }

  return (
    <>
      <Dialog
        handoff="window"
        open={!closing}
        onOpenChange={(next) => {
          if (!next && !hasPendingSave()) setClosing(true);
        }}
        onOpenChangeComplete={(next) => {
          if (!next && closing) navigate(returnTo, { replace: true });
        }}
      >
        <DialogContent
          keepMounted
          data-settings-dialog
          showCloseButton={false}
          className="settings-dialog"
          style={noDragStyle}
          initialFocus={titleRef}
          finalFocus={restoreFocus}
          aria-describedby={undefined}
          onKeyDownCapture={(event) => {
            // Keys from a nested portaled dialog (a confirm sheet) belong to
            // that dialog, not to this one.
            const target = event.target;
            if (
              !(target instanceof Node) ||
              !event.currentTarget.contains(target)
            )
              return;
            if (event.key === "Escape" && query !== "") {
              // Escape clears a live search first; a second press closes.
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
              return;
            }
            if (event.key === "/" && !isTypingTarget(target)) {
              event.preventDefault();
              searchRef.current?.focus();
            }
          }}
        >
          <header className="settings-dialog-header">
            <DialogTitle className="settings-dialog-title">
              Settings
            </DialogTitle>
            <span className="settings-dialog-separator" aria-hidden="true">
              /
            </span>
            <h1
              id="settings-section-title"
              ref={titleRef}
              tabIndex={-1}
              className="settings-dialog-section-title"
            >
              {SECTION_META[selected].label}
            </h1>
            <DialogClose
              render={
                <CloseButton
                  label="Close settings"
                  className="settings-dialog-close"
                />
              }
            />
          </header>
          <div className="settings-dialog-body">
            <nav
              className="settings-dialog-navigation"
              aria-label="Settings sections"
            >
              <div className="settings-search">
                <Search
                  aria-hidden
                  className="settings-search-icon size-(--icon-size-sm) shrink-0"
                />
                <input
                  ref={searchRef}
                  type="search"
                  aria-label="Search settings"
                  placeholder="Search"
                  autoComplete="off"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className="settings-search-input"
                />
                {query === "" ? (
                  <Kbd aria-hidden="true">/</Kbd>
                ) : (
                  <button
                    type="button"
                    className="settings-search-clear"
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery("");
                      searchRef.current?.focus();
                    }}
                  >
                    <X aria-hidden className="size-(--icon-size-sm)" />
                  </button>
                )}
              </div>
              {query.trim() === "" ? (
                <div className="settings-nav-list">
                  {SECTION_CATEGORIES.map((category) => {
                    const ids = category.sections.filter((id) =>
                      sections.includes(id),
                    );
                    if (ids.length === 0) return null;
                    return (
                      <div key={category.label} className="settings-nav-group">
                        <p className="settings-nav-category">
                          {category.label}
                        </p>
                        {ids.map((id) => {
                          const Icon = SECTION_META[id].icon;
                          return (
                            <Link
                              key={id}
                              id={`settings-nav-${id}`}
                              to={`/settings?section=${id}`}
                              state={location.state}
                              aria-current={
                                selected === id ? "page" : undefined
                              }
                              className="settings-nav-item"
                            >
                              <Icon aria-hidden />
                              <span>{SECTION_META[id].label}</span>
                            </Link>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="settings-search-results">
                  {hits.map((entry) => {
                    const category = SECTION_META[entry.section].label;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        className="settings-search-hit"
                        onClick={() => goToHit(entry)}
                      >
                        <span className="settings-search-hit-title">
                          {entry.title}
                        </span>
                        {category !== entry.title && (
                          <span className="settings-search-hit-category">
                            {category}
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {hits.length === 0 && (
                    <p className="settings-search-empty">
                      No settings match your search.
                    </p>
                  )}
                </div>
              )}
            </nav>
            <div className="settings-dialog-main">
              <section
                ref={paneRef}
                className="settings-dialog-pane"
                aria-labelledby="settings-section-title"
              >
                <PaneBody key={selected} id={selected} />
              </section>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function SettingsPage() {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const sections = useSectionOrder();
  const active = sections.find((id) => id === params.get("section")) ?? null;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const previousSection = useRef<SectionId | null>(null);
  const state: unknown = location.state;
  const fromIndex =
    state !== null &&
    typeof state === "object" &&
    "settingsIndex" in state &&
    state.settingsIndex === true;
  const onBack = useCallback(() => {
    if (fromIndex) navigate(-1);
    else navigate("/settings", { replace: true });
  }, [fromIndex, navigate]);
  useShellBackAction(active ? { onBack, label: "Back to Settings" } : null);

  useEffect(() => {
    nearestScrollContainer(pageRef.current)?.scrollTo({
      top: 0,
      behavior: "instant",
    });
    const previous = previousSection.current;
    if (active === null && previous !== null) {
      document
        .getElementById(`settings-nav-${previous}`)
        ?.focus({ preventScroll: true });
    } else {
      titleRef.current?.focus({ preventScroll: true });
    }
    previousSection.current = active;
  }, [active]);

  // While a phone Settings sub-page is open, the floating bottom-left Search
  // circle would sit over the pane's text, so the shell hides it. The flag
  // lives on the document root because the circle is a sibling of the page
  // column, and an ancestor `:has()` scan is off the table per the performance
  // rules. The wide Settings dialog never sets it: the circle only exists on
  // phone, and the dialog already covers the page.
  useEffect(() => {
    if (active === null) return;
    document.documentElement.dataset.settingsDetail = "true";
    return () => {
      delete document.documentElement.dataset.settingsDetail;
    };
  }, [active]);

  return (
    <PageLayout
      ref={pageRef}
      width="compact"
      className="settings-page"
      data-settings-page
    >
      <div className="settings-page-heading">
        {active && (
          <nav
            className="work-page-topline settings-back-wide"
            aria-label="Settings location"
          >
            <BackButton
              label="Back to Settings"
              className="work-page-back"
              onClick={onBack}
            />
          </nav>
        )}
        <PageHeader
          titleRef={titleRef}
          title={active ? SECTION_META[active].label : "Settings"}
          path={active ? "Settings" : undefined}
        />
      </div>
      {active ? (
        // The phone page is its own settings pane, so the pane container it
        // names in appearance-settings.css drives the same choice-row query the
        // wide dialog's pane answers.
        <section
          className="settings-pane"
          aria-label={SECTION_META[active].label}
        >
          <PaneBody key={active} id={active} />
        </section>
      ) : (
        <nav
          aria-label="Settings sections"
          className="settings-page-navigation"
        >
          {SECTION_CATEGORIES.map((category, index) => {
            const ids = category.sections.filter((id) => sections.includes(id));
            if (ids.length === 0) return null;
            return (
              <section
                key={category.label}
                className="settings-nav-group"
                aria-labelledby={`settings-group-${index}`}
              >
                <h2
                  id={`settings-group-${index}`}
                  className="settings-nav-category"
                >
                  {category.label}
                </h2>
                <div className="settings-nav-list">
                  {ids.map((id) => {
                    const Icon = SECTION_META[id].icon;
                    return (
                      <Link
                        key={id}
                        id={`settings-nav-${id}`}
                        to={`/settings?section=${id}`}
                        state={{ settingsIndex: true }}
                        className="settings-nav-item"
                      >
                        <SettingsTile>
                          <Icon />
                        </SettingsTile>
                        <span>{SECTION_META[id].label}</span>
                        <ChevronRight
                          className="settings-row-chevron"
                          aria-hidden
                        />
                      </Link>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </nav>
      )}
    </PageLayout>
  );
}
