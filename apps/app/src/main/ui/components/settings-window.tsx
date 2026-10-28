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
  Check,
  ChevronRight,
  KeyRound,
  Palette,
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
import { MorphPanel } from "@/ui/components/ui/disclosure";
import { THEME_OPTIONS } from "@/ui/components/ui/theme-select";
import { SKINS, useTheme } from "@/ui/hooks/use-theme";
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
    description: "Color themes and light or dark mode.",
    keywords:
      "theme skin light dark system tokyo solar blue matcha nord graphite",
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
    description: "Manage your account password.",
    keywords: "password sign in login verification code",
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

function AppearancePane() {
  const { preference, setTheme, skin, setSkin } = useTheme();
  return (
    <div>
      <fieldset className="appearance-section">
        <legend className="appearance-legend">Color mode</legend>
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
              <option.icon className="size-4" aria-hidden />
              <span>{option.label}</span>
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
              </span>
              <span className="skin-option-copy">
                <span>{option.label}</span>
                <span className="skin-option-check" aria-hidden>
                  <Check className="size-2.5" />
                </span>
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
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div className="settings-row">
        <div className="min-w-0 flex-1">
          <p className="settings-row-title">Password</p>
          <p className="settings-row-hint">Change your account password.</p>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="shrink-0"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="settings-password-form"
        >
          {open ? "Hide" : "Change"}
        </Button>
      </div>
      <MorphPanel open={open} id="settings-password-form">
        {open && (
          <Suspense fallback={<FormSkeleton />}>
            <SecurityPanel />
          </Suspense>
        )}
      </MorphPanel>
    </div>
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
          <Button
            variant="ghost"
            size="sm"
            className="settings-page-back"
            onClick={() => {
              if (fromIndex) navigate(-1);
              else navigate("/settings", { replace: true });
            }}
          >
            <ArrowLeft aria-hidden />
            Back to Settings
          </Button>
        )}
        <PageHeader
          titleRef={titleRef}
          showPhoneTitle={active !== null}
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
  const background = settingsBackground(location.state);
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<SectionId | null>(null);
  const selected = active ?? "appearance";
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
        document.querySelectorAll<HTMLElement>("[data-account-menu-trigger]"),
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
          <DialogTitle
            tabIndex={-1}
            className="min-w-0 flex-1 text-sm font-semibold"
          >
            Settings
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
                      onClick={() => setActive(id)}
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
            <div className="settings-pane-heading">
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
