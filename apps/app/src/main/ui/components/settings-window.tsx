import { Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ChevronRight,
  KeyRound,
  Palette,
  RefreshCw,
  type LucideIcon,
} from "lucide-react";
import { updateAction } from "@/lib/platform";
import { UPDATE_FAILURE_COPY, useUpdates } from "@/store/updates";
import { UPDATE_ACTION_COPY } from "@/ui/components/update-dialog";
import { Skeleton } from "@/ui/components/motion";
import { LoadingButton } from "@/ui/components/loading-button";
import { ProgressBar } from "@/ui/components/progress-bar";
import { Button } from "@/ui/components/ui/button";
import { MorphPanel } from "@/ui/components/ui/disclosure";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import { cn } from "@/ui/lib/cn";
import { useFormFactor } from "@/ui/hooks/use-form-factor";

const SecurityPanel = lazy(() =>
  import("@/ui/components/security-panel").then((m) => ({
    default: m.SecurityPanel,
  })),
);

type SectionId = "appearance" | "updates" | "security";

/** The rail reads this order at ≥sm; ≤sm stacks the same sections as cards. */
const SECTION_ORDER: SectionId[] = ["appearance", "updates", "security"];

const SECTION_META: Record<SectionId, { label: string; icon: LucideIcon }> = {
  appearance: { label: "Appearance", icon: Palette },
  updates: { label: "Updates", icon: RefreshCw },
  security: { label: "Security", icon: KeyRound },
};

/** One grouped row — label (+ optional hint) left, control right. `wide`
 *  stacks the control under the label at ≤sm for controls that need the
 *  full width (the updates action cluster). */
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
    <div
      className={cn(
        "touch-44 border-b border-border py-3 last:border-b-0",
        wide
          ? "flex flex-col gap-3 md:flex-row md:items-center md:gap-4"
          : "flex min-h-10 items-center gap-4",
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-snug">{label}</p>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function AppearancePane() {
  return (
    <Row label="Theme" hint="Follow your device or choose a theme.">
      <ThemeSelect />
    </Row>
  );
}

function UpdatesPane() {
  return (
    <>
      <Row label="Installed version" hint="Current app version.">
        <span className="font-mono text-sm font-semibold tabular-nums text-primary">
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
      <div
        className={cn(
          "flex min-h-10 touch-44 items-center gap-4 py-3",
          open && "border-b border-border",
        )}
      >
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium leading-snug">Password</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Change your account password.
          </p>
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
    <div aria-hidden className="flex flex-col gap-3 pt-4">
      <Skeleton className="h-8 w-full rounded-2xl touch-44" />
      <Skeleton className="h-8 w-full rounded-2xl touch-44" />
      <Skeleton className="h-8 w-36 rounded-2xl touch-44" />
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
  const [active, setActive] = useState<SectionId | null>(null);
  const selected = active ?? "appearance";
  return (
    <div className="mx-auto w-full max-w-[var(--content-max)]">
      <h1 className="text-[length:var(--text-page)] font-semibold">Settings</h1>
      <div className="mt-[var(--space-section)] md:flex md:gap-[var(--space-section)]">
        {(!phone || active === null) && (
          <nav
            aria-label="Settings sections"
            className="md:w-[var(--sidebar-w)] md:shrink-0"
          >
            {SECTION_ORDER.map((id) => {
              const Icon = SECTION_META[id].icon;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActive(id)}
                  aria-current={!phone && selected === id ? "page" : undefined}
                  className={cn(
                    "flex min-h-[var(--row-h-menu)] w-full items-center gap-[var(--space-inline)] rounded-[var(--radius-control)] px-3 text-left focus-visible:ring-2 focus-visible:ring-ring",
                    !phone && selected === id
                      ? "bg-accent font-medium text-accent-foreground"
                      : "hover:bg-muted",
                  )}
                >
                  <Icon className="size-[var(--icon-size)]" aria-hidden />
                  <span className="flex-1">{SECTION_META[id].label}</span>
                  {phone && (
                    <ChevronRight
                      className="size-[var(--icon-size)]"
                      aria-hidden
                    />
                  )}
                </button>
              );
            })}
          </nav>
        )}
        {(!phone || active !== null) && (
          <section
            aria-labelledby="settings-section-title"
            className="min-w-0 flex-1"
          >
            {phone && (
              <button
                type="button"
                onClick={() => setActive(null)}
                className="mb-3 flex min-h-[var(--touch-min)] items-center gap-2 rounded-[var(--radius-control)] focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ArrowLeft className="size-[var(--icon-size)]" aria-hidden />
                Settings
              </button>
            )}
            <h2
              id="settings-section-title"
              className="text-[length:var(--text-section)] font-semibold"
            >
              {SECTION_META[selected].label}
            </h2>
            <div className="mt-3">
              <PaneBody id={selected} />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
