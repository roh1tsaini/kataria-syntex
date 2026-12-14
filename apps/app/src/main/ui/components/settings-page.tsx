import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { useShellBackAction } from "@/ui/components/shell-back";
import {
  Suspense,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  Check,
  ChevronRight,
  KeyRound,
  SunMoon,
  RefreshCw,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { updateAction } from "@/lib/platform";
import {
  DEVICE_PERMISSIONS,
  useDevicePermissions,
  useDevicePermissionsSupported,
} from "@/lib/device-permissions";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { parseSecurityTasks, TASK_PARAM } from "@/ui/lib/task-stack";
import {
  UPDATE_ACTION_COPY,
  UPDATE_FAILURE_COPY,
  useUpdates,
} from "@/store/updates";
import { LoadingButton } from "@/ui/components/loading-button";
import { ProgressBar } from "@/ui/components/progress-bar";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { SettingsRowsSkeleton } from "@/ui/components/settings-rows-skeleton";
import { nearestScrollContainer } from "@/ui/components/work-page";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { noDragStyle } from "@/ui/components/title-bar";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { SettingsReturnContext } from "@/ui/hooks/use-settings-navigation";
import { hasPendingSave } from "@/ui/lib/save-guard";
import { useScrollEdgeFade } from "@/ui/lib/scroll-edge-fades";
import { THEME_OPTIONS } from "@/ui/components/ui/theme-select";
import {
  SKINS,
  useTheme,
  type Skin,
  type ThemePreference,
} from "@/ui/hooks/use-theme";
import {
  AppearancePreview,
  ContrastSettings,
  TextSizeControl,
} from "@/ui/components/appearance-settings";
import { cn } from "@/ui/lib/cn";
import "./shell.css";

const PermissionsPane = lazy(() =>
  import("@/ui/components/android-permissions").then((m) => ({
    default: m.PermissionsPane,
  })),
);
const loadPermissionPromptSheet = () =>
  import("@/ui/components/android-permissions").then((m) => ({
    default: m.PermissionPromptSheet,
  }));
const PermissionPromptSheet = lazy(loadPermissionPromptSheet);
// Warming the sheet's chunk on hover or focus of the install action keeps an
// Android permission ask from opening to a blank stall.
const prefetchPermissionPromptSheet = () => {
  void loadPermissionPromptSheet().catch(() => {});
};

const SecurityPanel = lazy(() =>
  import("@/ui/components/security-panel").then((m) => ({
    default: m.SecurityPanel,
  })),
);

type SectionId = "appearance" | "updates" | "permissions" | "security";

const SECTION_ORDER: SectionId[] = ["appearance", "updates", "security"];
const ANDROID_SECTION_ORDER: SectionId[] = [
  "appearance",
  "updates",
  "permissions",
  "security",
];

/** Permissions exists only where the shell reports Android permissions. */
function useSectionOrder(): SectionId[] {
  // One field only: the section list must not re-render on every permission
  // status, busy or error update the store publishes.
  return useDevicePermissionsSupported()
    ? ANDROID_SECTION_ORDER
    : SECTION_ORDER;
}

const SECTION_META: Record<
  SectionId,
  { label: string; icon: LucideIcon; description: string }
> = {
  appearance: {
    label: "Appearance",
    icon: SunMoon,
    description: "Color mode, themes, text size and contrast",
  },
  updates: {
    label: "Updates",
    icon: RefreshCw,
    description: "Installed version and available updates",
  },
  permissions: {
    label: "Permissions",
    icon: ShieldCheck,
    description: "Camera and app update access on this phone",
  },
  security: {
    label: "Security",
    icon: KeyRound,
    description: "Staff access, sign-in approval and account security",
  },
};

function Row({
  label,
  hint,
  tone,
  wide = false,
  children,
}: {
  label: string;
  hint?: string;
  tone?: "default" | "error";
  wide?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={cn("settings-row", wide && "settings-row-wide")}>
      <div className="min-w-0 flex-1">
        <p className="settings-row-title">{label}</p>
        {hint && (
          <p
            className={cn(
              "settings-row-hint",
              tone === "error" && "text-destructive font-medium",
            )}
            role={tone === "error" ? "alert" : undefined}
          >
            {hint}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

function ModePreview({ mode, skin }: { mode: ThemePreference; skin: Skin }) {
  return (
    <span className="mode-preview" data-mode={mode} aria-hidden="true">
      {(["light", "dark"] as const).map((previewMode) => (
        <span
          key={previewMode}
          className="mode-preview-scene"
          data-skin={skin}
          data-mode-preview={previewMode}
        >
          <span className="mode-preview-sidebar">
            <span className="mode-preview-nav-logo" />
            <span className="mode-preview-nav-line" />
            <span className="mode-preview-nav-line" />
            <span className="mode-preview-nav-line" />
          </span>
          <span className="mode-preview-main">
            <span className="mode-preview-topbar">
              <span className="mode-preview-page-title" />
              <span className="mode-preview-topbar-action" />
            </span>
            <span className="mode-preview-lines">
              <span />
              <span />
            </span>
            <span className="mode-preview-data-row">
              <span />
              <span />
            </span>
            <span className="mode-preview-popup">
              <span />
              <span />
              <span />
            </span>
          </span>
        </span>
      ))}
    </span>
  );
}

function AppearancePane() {
  const { preference, setTheme, skin, setSkin } = useTheme();
  return (
    <div>
      <fieldset className="appearance-section">
        <legend className="appearance-legend">Color mode</legend>
        <p className="appearance-hint">
          Follows this device, or stays light or dark.
        </p>
        <div className="mode-options">
          {THEME_OPTIONS.map((option) => (
            <label key={option.value} className="mode-option">
              <input
                type="radio"
                name="appearance-mode"
                value={option.value}
                checked={preference === option.value}
                onChange={() => setTheme(option.value)}
                className="sr-only"
              />
              <ModePreview mode={option.value} skin={skin} />
              <span className="mode-option-caption">
                <span>{option.label}</span>
              </span>
              {/* A tick beside the fill, so the chosen tile also reads as
                  chosen in High contrast, in forced colors and to anyone who
                  cannot separate the two fills. */}
              {preference === option.value && (
                <span className="appearance-check" aria-hidden="true">
                  <Check />
                </span>
              )}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="appearance-section">
        <legend className="appearance-legend">Theme</legend>
        <p className="appearance-hint">
          Every theme includes light and dark colors.
        </p>
        <div className="skin-options">
          {SKINS.map((option) => (
            <label
              key={option.value}
              className="skin-option"
              title={option.description}
            >
              <input
                type="radio"
                name="appearance-skin"
                value={option.value}
                checked={skin === option.value}
                onChange={() => setSkin(option.value)}
                className="sr-only"
                aria-label={`${option.label}: ${option.description}`}
              />
              <span
                className="skin-preview"
                data-skin={option.value}
                aria-hidden
              >
                <span className="skin-preview-sidebar">
                  <span className="skin-preview-logo" />
                  <span className="skin-preview-nav skin-preview-nav-active" />
                  <span className="skin-preview-nav" />
                  <span className="skin-preview-nav" />
                </span>
                <span className="skin-preview-content">
                  <span className="skin-preview-title" />
                  <span className="skin-preview-metrics">
                    <span />
                    <span />
                  </span>
                  <span className="skin-preview-table">
                    <span />
                    <span />
                    <span />
                  </span>
                </span>
                <span className="skin-preview-action" />
              </span>
              <span className="skin-option-copy">
                <span>{option.label}</span>
              </span>
              {skin === option.value && (
                <span className="appearance-check" aria-hidden="true">
                  <Check />
                </span>
              )}
            </label>
          ))}
        </div>
      </fieldset>
      <TextSizeControl />
      <AppearancePreview />
      <ContrastSettings />
      <KeyboardShortcuts />
    </div>
  );
}

/** The four shortcuts the shell really answers (see `lib/work-shortcuts.ts`
 *  and the page action's own N handler). A phone has no keyboard, so the card
 *  appears only where one is likely. */
const KEYBOARD_SHORTCUTS = [
  { label: "Search", keys: "Ctrl K" },
  { label: "Sidebar", keys: "Ctrl B" },
  { label: "Settings", keys: "Ctrl ," },
  { label: "New record", keys: "N" },
] as const;

function KeyboardShortcuts() {
  const titleId = useId();
  return (
    <section
      className="appearance-section appearance-shortcuts"
      aria-labelledby={titleId}
    >
      <h2 id={titleId} className="appearance-legend">
        Keyboard shortcuts
      </h2>
      <p className="appearance-hint">
        Ctrl is Cmd on an Apple keyboard. N opens the New action of the page you
        are on.
      </p>
      <ul className="appearance-shortcut-list">
        {KEYBOARD_SHORTCUTS.map((shortcut) => (
          <li key={shortcut.label}>
            <span className="appearance-shortcut-label">{shortcut.label}</span>
            <kbd className="appearance-shortcut-keys">{shortcut.keys}</kbd>
          </li>
        ))}
      </ul>
    </section>
  );
}

function UpdatesPane() {
  return (
    <div className="settings-list">
      <Row label="Installed version">
        <span className="text-(length:--text-body) tabular-nums text-muted-foreground">
          v{__APP_VERSION__}
        </span>
      </Row>
      <UpdateRow />
    </div>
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
  const [result, setResult] = useState<string | null>(null);
  const [retryInFlight, setRetryInFlight] = useState(false);

  const action = updateAction();
  const permissions = useDevicePermissions();
  const installAccess = permissions.supported
    ? (permissions.statuses?.install_packages ?? null)
    : null;
  const needsInstallAccess =
    installAccess === "prompt" || installAccess === "denied";
  // Once Android allows installs, the earlier blocked message is stale.
  const staleInstallBlock =
    failure === "install_blocked" && installAccess === "granted";
  const [askInstall, setAskInstall] = useState(false);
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

  const install = () => {
    if (needsInstallAccess && !busy) setAskInstall(true);
    else void installUpdate();
  };

  return (
    <>
      <Row
        wide
        label="Update status"
        tone={failure && !staleInstallBlock ? "error" : undefined}
        hint={
          failure && !staleInstallBlock
            ? UPDATE_FAILURE_COPY[failure]
            : (result ?? undefined)
        }
      >
        <div className="flex w-full flex-col items-start gap-2 md:w-auto md:flex-row md:items-center md:gap-3">
          {downloading && progress ? (
            <ProgressBar
              percent={progress.percent}
              totalBytes={progress.totalBytes}
              className="w-full min-w-36 md:w-40"
            />
          ) : installable ? (
            <span className="text-(length:--text-meta) tabular-nums text-muted-foreground">
              v{latestVersion} available
            </span>
          ) : null}
          {showAction ? (
            <LoadingButton
              size="sm"
              onClick={install}
              loading={busy}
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
              <RefreshCw aria-hidden />
              {retrying ? "Try again" : "Check for updates"}
            </LoadingButton>
          )}
        </div>
      </Row>
      {needsInstallAccess && (installable || failure === "install_blocked") && (
        <InstallAccessRow status={installAccess} />
      )}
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
    <Row
      wide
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
    </Row>
  );
}

function SecurityPane({
  renderIndex,
}: {
  renderIndex?: (index: ReactNode) => ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <DelayedSkeleton>
          <SettingsRowsSkeleton rows={5} twoLine label="Loading security…" />
        </DelayedSkeleton>
      }
    >
      <SecurityPanel renderIndex={renderIndex} />
    </Suspense>
  );
}

function PaneBody({ id }: { id: SectionId }) {
  switch (id) {
    case "appearance":
      return <AppearancePane />;
    case "updates":
      return <UpdatesPane />;
    case "permissions":
      return (
        <Suspense
          fallback={
            <DelayedSkeleton>
              <SettingsRowsSkeleton
                rows={4}
                twoLine
                label="Loading permissions…"
              />
            </DelayedSkeleton>
          }
        >
          <PermissionsPane />
        </Suspense>
      );
    case "security":
      return <SecurityPane />;
  }
}

export function SettingsRoute() {
  const phone = useFormFactor();
  return phone ? <SettingsPage /> : <SettingsWindow />;
}

function SettingsWindow() {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const returnTo = useContext(SettingsReturnContext);
  const isOwner = useAuth((state) => state.user?.role === "super_admin");
  const sections = useSectionOrder();
  const selected =
    sections.find((id) => id === params.get("section")) ?? "appearance";
  const childTaskOpen =
    selected === "security" &&
    isOwner &&
    parseSecurityTasks(params.get(TASK_PARAM)).length > 0;
  const [closing, setClosing] = useState(false);
  const [securityHost, setSecurityHost] = useState<HTMLDivElement | null>(null);
  const paneRef = useRef<HTMLElement>(null);
  // The open section is the window's one scroller, so it states its own
  // edge fade through the ref the scroll reset already holds.
  useScrollEdgeFade(paneRef);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef(
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );
  const renderSecurityIndex = useCallback(
    (index: ReactNode) =>
      securityHost ? createPortal(index, securityHost) : null,
    [securityHost],
  );

  useEffect(() => {
    paneRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [selected]);

  function restoreFocus() {
    if (childTaskOpen) return false;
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
        open={!closing && !childTaskOpen}
        modal={!childTaskOpen}
        onOpenChange={(next) => {
          if (!next && !childTaskOpen && !hasPendingSave()) setClosing(true);
        }}
        onOpenChangeComplete={(next) => {
          if (!next && closing) navigate(returnTo, { replace: true });
        }}
      >
        <DialogContent
          keepMounted
          data-settings-dialog
          data-task-open={childTaskOpen || undefined}
          showCloseButton={false}
          className="settings-dialog"
          overlayClassName={
            childTaskOpen ? "settings-dialog-suspended" : undefined
          }
          style={noDragStyle}
          initialFocus={titleRef}
          finalFocus={restoreFocus}
          aria-describedby={undefined}
        >
          <header className="settings-dialog-header">
            <DialogTitle>Settings</DialogTitle>
            <DialogClose render={<CloseButton label="Close settings" />} />
          </header>
          <div className="settings-dialog-body">
            <nav
              className="settings-dialog-navigation"
              aria-label="Settings sections"
            >
              <div className="settings-nav-list">
                {sections.map((id) => {
                  const Icon = SECTION_META[id].icon;
                  return (
                    <Link
                      key={id}
                      id={`settings-nav-${id}`}
                      to={`/settings?section=${id}`}
                      state={location.state}
                      aria-current={selected === id ? "page" : undefined}
                      className="settings-nav-item"
                    >
                      <Icon aria-hidden />
                      <span>{SECTION_META[id].label}</span>
                    </Link>
                  );
                })}
              </div>
            </nav>
            <section
              ref={paneRef}
              className="settings-dialog-pane scroll-edge-fade-y"
              aria-labelledby="settings-section-title"
            >
              <div className="settings-dialog-pane-heading">
                <h1 id="settings-section-title" ref={titleRef} tabIndex={-1}>
                  {SECTION_META[selected].label}
                </h1>
              </div>
              {selected === "security" ? (
                <div ref={setSecurityHost} />
              ) : (
                <PaneBody key={selected} id={selected} />
              )}
            </section>
          </div>
        </DialogContent>
      </Dialog>
      {selected === "security" && (
        <SecurityPane renderIndex={renderSecurityIndex} />
      )}
    </>
  );
}

function SettingsPage() {
  const [params] = useSearchParams();
  const { skin, textSize } = useTheme();
  const updateStatus = useUpdates((state) => state.status);
  const updateVersion = useUpdates((state) => state.latestVersion);
  const isOwner = useAuth((state) => state.user?.role === "super_admin");
  const location = useLocation();
  const navigate = useNavigate();
  const sections = useSectionOrder();
  const active = sections.find((id) => id === params.get("section")) ?? null;
  const skinLabel =
    SKINS.find((option) => option.value === skin)?.label ?? skin;
  // Current values already held in client state, so an index row says where it
  // stands before it is opened.
  const sectionValue: Partial<Record<SectionId, string>> = {
    appearance: `${skinLabel} · ${textSize}%`,
    updates:
      updateVersion !== null && updateStatus === "ready"
        ? "Update ready"
        : `v${__APP_VERSION__}`,
  };
  const childTaskOpen =
    active === "security" &&
    isOwner &&
    parseSecurityTasks(params.get(TASK_PARAM)).length > 0;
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
  useShellBackAction(
    active && !childTaskOpen ? { onBack, label: "Back to Settings" } : null,
  );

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

  return (
    <PageLayout
      ref={pageRef}
      width="compact"
      className="settings-page"
      data-settings-page
    >
      <div
        className="settings-page-heading"
        hidden={childTaskOpen}
        inert={childTaskOpen}
      >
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
          <div className="settings-nav-list">
            {sections.map((id) => {
              const Icon = SECTION_META[id].icon;
              return (
                <Link
                  key={id}
                  id={`settings-nav-${id}`}
                  to={`/settings?section=${id}`}
                  state={{ settingsIndex: true }}
                  className="settings-nav-item"
                >
                  <Icon aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block">{SECTION_META[id].label}</span>
                    <span
                      data-setting-description
                      className="block text-muted-foreground"
                    >
                      {SECTION_META[id].description}
                    </span>
                  </span>
                  {sectionValue[id] && (
                    <span data-setting-value className="settings-nav-value">
                      {sectionValue[id]}
                    </span>
                  )}
                  <ChevronRight
                    className="size-(--icon-size-sm) shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </PageLayout>
  );
}
