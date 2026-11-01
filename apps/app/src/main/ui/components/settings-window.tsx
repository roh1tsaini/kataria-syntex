import {
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowLeft,
  ChevronRight,
  KeyRound,
  Minus,
  Palette,
  Plus,
  RefreshCw,
  Search,
  X,
  type LucideIcon,
} from "lucide-react";
import { updateAction } from "@/lib/platform";
import { UPDATE_FAILURE_COPY, useUpdates } from "@/store/updates";
import { UPDATE_ACTION_COPY } from "@/ui/components/update-dialog";
import { Skeleton } from "@/ui/components/motion";
import { LoadingButton } from "@/ui/components/loading-button";
import { ProgressBar } from "@/ui/components/progress-bar";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import { noDragStyle } from "@/ui/components/title-bar";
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
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { settingsBackground } from "@/ui/hooks/use-settings-navigation";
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
  { label: string; icon: LucideIcon; description: string; keywords: string }
> = {
  appearance: {
    label: "Appearance",
    icon: Palette,
    description: "Color mode, themes and text size.",
    keywords:
      "theme skin light dark system tokyo solar blue matcha nord graphite text font size larger smaller",
  },
  updates: {
    label: "Updates",
    icon: RefreshCw,
    description: "Installed version and available updates.",
    keywords: "version check install restart reload download",
  },
  security: {
    label: "Security",
    icon: KeyRound,
    description: "Staff access, sign-in approval and account security.",
    keywords:
      "staff admin packer access sign in login authenticator verification devices",
  },
};

function Row({
  label,
  hint,
  wide = false,
  children,
}: {
  label: string;
  hint?: string;
  wide?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={cn("settings-row", wide && "settings-row-wide")}>
      <div className="min-w-0 flex-1">
        <p className="settings-row-title">{label}</p>
        {hint && <p className="settings-row-hint">{hint}</p>}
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
        <p className="appearance-hint">
          Use a light or dark workspace, or follow your device.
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
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="appearance-section">
        <legend className="appearance-legend">Text size</legend>
        <p className="appearance-hint">
          Adjust the size of text throughout the app.
        </p>
        <div className="text-size-control">
          <div className="text-size-control-heading">
            <span className="text-size-control-label">Current size</span>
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
    <>
      <Row label="Installed version" hint="Current app version.">
        <span className="font-mono text-xs font-semibold tabular-nums text-primary">
          v{__APP_VERSION__}
        </span>
      </Row>
      <UpdateRow />
    </>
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
      label="Check for updates"
      hint={
        failure
          ? UPDATE_FAILURE_COPY[failure]
          : (result ?? "Look for a newer app version.")
      }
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

function SecurityPane() {
  return (
    <Suspense fallback={<FormSkeleton />}>
      <SecurityPanel />
    </Suspense>
  );
}

/** Form-shaped placeholder while the security panel chunk arrives. */
function FormSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-3 pt-3">
      <Skeleton className="h-8 w-full rounded-md" />
      <Skeleton className="h-8 w-full rounded-md" />
      <Skeleton className="h-8 w-32 rounded-md" />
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
  return phone ? <PhoneSettingsPage /> : <SettingsWindow />;
}

function PhoneSettingsPage() {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const active =
    SECTION_ORDER.find((id) => id === params.get("section")) ?? null;
  const [query, setQuery] = useState("");
  const titleRef = useRef<HTMLHeadingElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const previousSection = useRef<SectionId | null>(null);
  const state: unknown = location.state;
  const fromIndex =
    state !== null &&
    typeof state === "object" &&
    "settingsIndex" in state &&
    state.settingsIndex === true;
  const matches = SECTION_ORDER.filter((id) => {
    const section = SECTION_META[id];
    return `${section.label} ${section.description} ${section.keywords}`
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });

  useEffect(() => {
    pageRef.current
      ?.closest(".shell-scroll")
      ?.scrollTo({ top: 0, behavior: "instant" });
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
      <div className="settings-page-heading">
        {active && (
          <nav className="settings-path" aria-label="Settings location">
            <button
              type="button"
              className="settings-page-back"
              aria-label="Back to Settings"
              onClick={() => {
                if (fromIndex) navigate(-1);
                else navigate("/settings", { replace: true });
              }}
            >
              <ArrowLeft aria-hidden />
              Settings
            </button>
            <span className="settings-path-divider" aria-hidden="true">
              /
            </span>
            <span className="settings-path-current" aria-current="page">
              {SECTION_META[active].label}
            </span>
          </nav>
        )}
        <PageHeader
          titleRef={titleRef}
          title={active ? SECTION_META[active].label : "Settings"}
          description={
            active
              ? SECTION_META[active].description
              : "Appearance, updates and account security."
          }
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
          <InputGroup>
            <InputGroupAddon align="inline-start">
              <Search className="size-4" aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              placeholder="Search settings"
              aria-label="Search settings"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </InputGroup>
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
                  <Icon className="size-4 shrink-0" aria-hidden />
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
                    className="size-4 text-muted-foreground"
                    aria-hidden
                  />
                </Link>
              );
            })}
          </div>
          {matches.length === 0 && (
            <p role="status" className="text-sm text-muted-foreground">
              No matching settings.
            </p>
          )}
        </nav>
      )}
    </PageLayout>
  );
}

function SettingsWindow() {
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const background = settingsBackground(location.state);
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState("");
  const selected =
    SECTION_ORDER.find((id) => id === params.get("section")) ?? "appearance";
  const searchRef = useRef<HTMLInputElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef(
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );
  const matches = SECTION_ORDER.filter((id) => {
    const section = SECTION_META[id];
    return `${section.label} ${section.description} ${section.keywords}`
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });

  useEffect(() => {
    paneRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [selected]);

  function restoreFocus() {
    const opener = openerRef.current;
    if (
      opener?.isConnected &&
      opener.matches("button, a[href], input, select, textarea, [tabindex]") &&
      opener.getClientRects().length > 0
    )
      return opener;
    return (
      Array.from(
        document.querySelectorAll<HTMLElement>(
          ".shell-sidebar-footer .shell-nav-link",
        ),
      ).find((element) => element.getClientRects().length > 0) ??
      document.getElementById("main-content")
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(next) => {
        if (!next) {
          if (background) navigate(-1);
          else navigate("/", { replace: true });
        }
      }}
    >
      <DialogContent
        data-settings-dialog
        showCloseButton={false}
        className="settings-dialog"
        style={noDragStyle}
        initialFocus={searchRef}
        finalFocus={restoreFocus}
        aria-describedby={undefined}
      >
        <header className="settings-header">
          <DialogTitle tabIndex={-1} className="settings-dialog-path">
            <span className="settings-path-parent">Settings</span>
            <span className="settings-path-divider">/</span>
            <span className="settings-path-current">
              {SECTION_META[selected].label}
            </span>
          </DialogTitle>
          <DialogClose
            render={
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close settings"
                shape="circle"
              />
            }
          >
            <X className="size-4" aria-hidden />
          </DialogClose>
        </header>
        <div className="settings-body">
          <nav aria-label="Settings sections" className="settings-navigation">
            <InputGroup className="h-auto shrink-0 min-h-(--touch-min)">
              <InputGroupAddon align="inline-start">
                <Search className="size-4" aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                ref={searchRef}
                placeholder="Search settings"
                aria-label="Search settings"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </InputGroup>
            <div>
              <p className="shell-section-label">Preferences</p>
              <div className="settings-nav-list">
                {matches.map((id) => {
                  const Icon = SECTION_META[id].icon;
                  const isSelected = selected === id;
                  return (
                    <button
                      id={`settings-nav-${id}`}
                      key={id}
                      type="button"
                      onClick={() =>
                        setParams(
                          (current) => {
                            const next = new URLSearchParams(current);
                            next.set("section", id);
                            return next;
                          },
                          { replace: true, state: location.state },
                        )
                      }
                      aria-current={isSelected ? "page" : undefined}
                      className="settings-nav-item"
                    >
                      <Icon className="size-4 shrink-0" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block">{SECTION_META[id].label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {matches.length === 0 && (
                <p
                  role="status"
                  className="px-2 py-3 text-sm text-muted-foreground"
                >
                  No matching settings.
                </p>
              )}
            </div>
          </nav>
          <section
            ref={paneRef}
            aria-labelledby="settings-section-title"
            className="settings-pane"
          >
            <div
              className={cn(
                "settings-pane-heading",
                selected === "appearance" && "sr-only",
              )}
            >
              <h2 id="settings-section-title">
                {SECTION_META[selected].label}
              </h2>
              <p>{SECTION_META[selected].description}</p>
            </div>
            <PaneBody key={selected} id={selected} />
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
