import { useShellBackAction } from "@/ui/components/shell-back";
import {
  Suspense,
  lazy,
  useCallback,
  useContext,
  useEffect,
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
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Minus,
  Palette,
  Plus,
  RefreshCw,
  X,
  type LucideIcon,
} from "lucide-react";
import { updateAction } from "@/lib/platform";
import { useAuth } from "@kataria-syntex/app-core";
import { parseSecurityTasks, TASK_PARAM } from "@/ui/lib/task-stack";
import { UPDATE_FAILURE_COPY, useUpdates } from "@/store/updates";
import { UPDATE_ACTION_COPY } from "@/ui/components/update-dialog";
import { Skeleton } from "@/ui/components/motion";
import { LoadingButton } from "@/ui/components/loading-button";
import { ProgressBar } from "@/ui/components/progress-bar";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { nearestScrollContainer } from "@/ui/components/work-page";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { noDragStyle } from "@/ui/components/title-bar";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { SettingsReturnContext } from "@/ui/hooks/use-settings-navigation";
import { hasPendingSave } from "@/ui/lib/save-guard";
import { THEME_OPTIONS } from "@/ui/components/ui/theme-select";
import {
  MAX_TEXT_SIZE,
  MIN_TEXT_SIZE,
  SKINS,
  TEXT_SIZE_STEP,
  useTheme,
  type Skin,
  type ThemePreference,
} from "@/ui/hooks/use-theme";
import { cn } from "@/ui/lib/cn";
import "./shell.css";

const SecurityPanel = lazy(() =>
  import("@/ui/components/security-panel").then((m) => ({
    default: m.SecurityPanel,
  })),
);

type SectionId = "appearance" | "updates" | "security";

const SECTION_ORDER: SectionId[] = ["appearance", "updates", "security"];

const SECTION_META: Record<
  SectionId,
  { label: string; icon: LucideIcon; description: string }
> = {
  appearance: {
    label: "Appearance",
    icon: Palette,
    description: "Color mode, themes and text size.",
  },
  updates: {
    label: "Updates",
    icon: RefreshCw,
    description: "Installed version and available updates.",
  },
  security: {
    label: "Security",
    icon: KeyRound,
    description: "Staff access, sign-in approval and account security.",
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
            <span className="mode-preview-phone-nav">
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
  const { preference, setTheme, skin, setSkin, textSize, setTextSize } =
    useTheme();
  return (
    <div>
      <fieldset className="appearance-section">
        <legend className="appearance-legend">Color scheme</legend>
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
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="appearance-section">
        <legend className="appearance-legend">Text size</legend>
        <div className="text-size-control">
          <div className="text-size-control-heading">
            <output htmlFor="appearance-text-size" className="text-size-value">
              {textSize}%
            </output>
          </div>
          <div className="text-size-stepper">
            <Button
              type="button"
              variant="outline"
              shape="circle"
              className="text-size-step-button"
              aria-label="Decrease text size"
              disabled={textSize <= MIN_TEXT_SIZE}
              onClick={() => setTextSize(textSize - TEXT_SIZE_STEP)}
            >
              <Minus aria-hidden="true" />
            </Button>
            <input
              id="appearance-text-size"
              className="text-size-range"
              type="range"
              min={MIN_TEXT_SIZE}
              max={MAX_TEXT_SIZE}
              step={TEXT_SIZE_STEP}
              value={textSize}
              aria-label="Text size"
              aria-valuetext={`${textSize} percent`}
              onChange={(event) => setTextSize(Number(event.target.value))}
              style={
                {
                  "--text-progress": `${((textSize - MIN_TEXT_SIZE) / (MAX_TEXT_SIZE - MIN_TEXT_SIZE)) * 100}%`,
                } as React.CSSProperties
              }
            />
            <Button
              type="button"
              variant="outline"
              shape="circle"
              className="text-size-step-button"
              aria-label="Increase text size"
              disabled={textSize >= MAX_TEXT_SIZE}
              onClick={() => setTextSize(textSize + TEXT_SIZE_STEP)}
            >
              <Plus aria-hidden="true" />
            </Button>
          </div>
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
              </span>
              <span className="skin-option-copy">
                <span>{option.label}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

function UpdatesPane() {
  return (
    <div className="settings-list">
      <Row label="Installed version">
        <span className="font-mono text-xs font-semibold tabular-nums text-primary">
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

  return (
    <Row
      wide
      label="Update status"
      tone={failure ? "error" : undefined}
      hint={failure ? UPDATE_FAILURE_COPY[failure] : (result ?? undefined)}
    >
      <div className="flex w-full flex-col gap-2 md:w-auto md:flex-row md:items-center md:gap-3">
        {downloading && progress ? (
          <ProgressBar
            percent={progress.percent}
            totalBytes={progress.totalBytes}
            className="w-full min-w-36 md:w-40"
          />
        ) : installable ? (
          <span className="text-xs tabular-nums text-muted-foreground">
            v{latestVersion} available
          </span>
        ) : null}
        {showAction ? (
          <LoadingButton
            size="sm"
            className="w-full shrink-0 md:w-auto"
            onClick={() => void installUpdate()}
            loading={busy}
          >
            {UPDATE_ACTION_COPY[action].cta}
          </LoadingButton>
        ) : (
          <LoadingButton
            size="sm"
            variant="outline"
            className="w-full shrink-0 md:w-auto"
            onClick={() => void (retrying ? retry() : check())}
            loading={checking || retryInFlight}
          >
            <RefreshCw className="size-3.5" aria-hidden />
            {retrying ? "Try again" : "Check for updates"}
          </LoadingButton>
        )}
      </div>
    </Row>
  );
}

function SecurityPane({
  renderIndex,
}: {
  renderIndex?: (index: ReactNode) => ReactNode;
}) {
  return (
    <Suspense fallback={<FormSkeleton />}>
      <SecurityPanel renderIndex={renderIndex} />
    </Suspense>
  );
}

/** Form-shaped placeholder while the security panel chunk arrives. */
function FormSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-3 pt-3">
      <Skeleton className="h-8 w-full rounded-(--radius-inner)" />
      <Skeleton className="h-8 w-full rounded-(--radius-inner)" />
      <Skeleton className="h-8 w-32 rounded-(--radius-inner)" />
    </div>
  );
}

function PaneBody({ id }: { id: SectionId }) {
  switch (id) {
    case "appearance":
      return <AppearancePane />;
    case "updates":
      return <UpdatesPane />;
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
  const selected =
    SECTION_ORDER.find((id) => id === params.get("section")) ?? "appearance";
  const childTaskOpen =
    selected === "security" &&
    isOwner &&
    parseSecurityTasks(params.get(TASK_PARAM)).length > 0;
  const [closing, setClosing] = useState(false);
  const [securityHost, setSecurityHost] = useState<HTMLDivElement | null>(null);
  const paneRef = useRef<HTMLElement>(null);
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
        ".shell-sidebar-footer .shell-nav-link",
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
            <DialogClose
              render={
                <Button
                  variant="outline"
                  size="icon-sm"
                  shape="circle"
                  aria-label="Close settings"
                />
              }
            >
              <X aria-hidden />
            </DialogClose>
          </header>
          <div className="settings-dialog-body">
            <nav
              className="settings-dialog-navigation"
              aria-label="Settings sections"
            >
              <div className="settings-nav-list">
                {SECTION_ORDER.map((id) => {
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
              className="settings-dialog-pane"
              aria-labelledby="settings-section-title"
            >
              <div className="settings-dialog-pane-heading">
                <h1 id="settings-section-title" ref={titleRef} tabIndex={-1}>
                  {SECTION_META[selected].label}
                </h1>
                <p>{SECTION_META[selected].description}</p>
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
  const isOwner = useAuth((state) => state.user?.role === "super_admin");
  const location = useLocation();
  const navigate = useNavigate();
  const active =
    SECTION_ORDER.find((id) => id === params.get("section")) ?? null;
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
  const matches = SECTION_ORDER;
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
            <Button
              variant="outline"
              size="icon"
              shape="circle"
              className="work-page-back"
              aria-label="Back to Settings"
              title="Back to Settings"
              onClick={onBack}
            >
              <ChevronLeft className="size-6 -translate-x-px" aria-hidden />
            </Button>
          </nav>
        )}
        <PageHeader
          titleRef={titleRef}
          title={active ? SECTION_META[active].label : "Settings"}
        />
      </div>
      {active ? (
        <section aria-label={SECTION_META[active].label}>
          <PaneBody key={active} id={active} />
        </section>
      ) : (
        <nav
          aria-label="Settings sections"
          className="settings-page-navigation"
        >
          <div className="settings-nav-list">
            {matches.map((id) => {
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
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground"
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
