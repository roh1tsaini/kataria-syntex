import {
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { motion, useReducedMotion } from "motion/react";
import {
  KeyRound,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Sun,
  X,
  type LucideIcon,
} from "lucide-react";
import { updateAction } from "@/lib/platform";
import { UPDATE_FAILURE_COPY, useUpdates } from "@/store/updates";
import { UPDATE_ACTION_COPY } from "@/ui/components/update-dialog";
import { useTheme, type ThemePreference } from "@/ui/hooks/use-theme";
import { Skeleton } from "@/ui/components/motion";
import { ProgressBar } from "@/ui/components/progress-bar";
import { Button } from "@/ui/components/ui/button";
import { MorphPanel } from "@/ui/components/ui/disclosure";
import { DIALOG_SCRIM_CLASS, useMobileSheet } from "@/ui/components/ui/dialog";
import { SearchField } from "@/ui/components/ui/search-field";
import { SegmentedControl } from "@/ui/components/ui/segmented-control";
import { cn } from "@/ui/lib/cn";
import { EASE_OUT, MORPH, MORPH_EXIT } from "@/ui/lib/motion";
import { useCloseSettings } from "@/ui/lib/modal-route";

const SecurityPanel = lazy(() =>
  import("@/ui/components/security-panel").then((m) => ({
    default: m.SecurityPanel,
  })),
);

type SectionId = "appearance" | "updates" | "security";

/** The rail reads this order at ≥sm; ≤sm renders the same order stacked. */
const SECTION_ORDER: SectionId[] = ["appearance", "updates", "security"];

const SECTION_META: Record<SectionId, { label: string; icon: LucideIcon }> = {
  appearance: { label: "Appearance", icon: Palette },
  updates: { label: "Updates", icon: RefreshCw },
  security: { label: "Security", icon: KeyRound },
};

const THEME_OPTIONS: {
  value: ThemePreference;
  label: string;
  hint: string;
  icon: LucideIcon;
}[] = [
  {
    value: "system",
    label: "System",
    hint: "Follows your device",
    icon: Monitor,
  },
  { value: "light", label: "Light", hint: "Bright surfaces", icon: Sun },
  { value: "dark", label: "Dark", hint: "Dim surfaces", icon: Moon },
];

function PaneTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="text-xs font-medium text-muted-foreground">{children}</h2>
  );
}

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
          ? "flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4"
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
  const { preference, setTheme } = useTheme();
  return (
    <Row label="Theme">
      <SegmentedControl
        label="Theme"
        value={preference}
        onChange={setTheme}
        options={THEME_OPTIONS.map((opt) => ({
          value: opt.value,
          label: opt.label,
          ariaLabel: opt.label,
          title: `${opt.label} — ${opt.hint}`,
          icon: opt.icon,
        }))}
      />
    </Row>
  );
}

function UpdatesPane() {
  return (
    <>
      <Row label="Version">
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
      label="Updates"
      hint={failure ? UPDATE_FAILURE_COPY[failure] : (result ?? undefined)}
    >
      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center sm:gap-3">
        {downloading && progress ? (
          <ProgressBar
            percent={progress.percent}
            totalBytes={progress.totalBytes}
            className="w-full min-w-36 sm:w-40"
          />
        ) : installable ? (
          <span className="text-xs tabular-nums text-muted-foreground">
            v{latestVersion} available
          </span>
        ) : null}
        {showAction ? (
          <Button
            size="sm"
            className="shrink-0"
            onClick={() => void installUpdate()}
            disabled={busy}
            loading={busy}
          >
            {UPDATE_ACTION_COPY[action].cta}
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="shrink-0"
            onClick={() => void (retrying ? retry() : check())}
            disabled={checking || retryInFlight}
            loading={checking || retryInFlight}
          >
            <RefreshCw className="size-3.5" aria-hidden />
            {retrying ? "Try again" : "Check for updates"}
          </Button>
        )}
      </div>
    </Row>
  );
}

function SecurityPane() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div className="flex min-h-10 touch-44 items-center gap-4 border-b border-border py-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium leading-snug">Password</p>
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
      <Skeleton className="h-9 w-full rounded-3xl" />
      <Skeleton className="h-9 w-full rounded-3xl" />
      <Skeleton className="h-9 w-36 rounded-full" />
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

/**
 * The settings surface (design.md Section 3): one component, breakpoint
 * decided — a floating window over the app at ≥sm, a floating island sheet at
 * ≤sm. Base UI supplies the modal contract; motion runs the shared enter and
 * exit paths. Mount it through `SettingsRoute` (below) — that is what
 * App.tsx mints.
 */
function SettingsWindow({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(true);
  const [active, setActive] = useState<SectionId>("appearance");
  const [query, setQuery] = useState("");
  const sheet = useMobileSheet();
  const reduce = useReducedMotion();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const q = query.trim().toLowerCase();
  const railSections = SECTION_ORDER.filter((id) =>
    SECTION_META[id].label.toLowerCase().includes(q),
  );

  const initial = reduce
    ? { opacity: 0 }
    : sheet
      ? { y: "100%" }
      : { opacity: 0, scale: 0.96, y: 8 };
  const animate = reduce
    ? { opacity: 1 }
    : sheet
      ? { y: 0 }
      : { opacity: 1, scale: 1, y: 0 };
  const exit = reduce
    ? { opacity: 0, transition: { duration: 0 } }
    : sheet
      ? { y: "100%", transition: MORPH_EXIT }
      : { opacity: 0, scale: 0.96, y: 8, transition: MORPH_EXIT };

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next, details) => {
        if (
          !next &&
          details.reason === "escape-key" &&
          query &&
          document.activeElement === searchRef.current
        ) {
          details.cancel();
          setQuery("");
          return;
        }
        if (!next) setOpen(false);
      }}
      onOpenChangeComplete={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPrimitive.Portal keepMounted>
        <DialogPrimitive.Backdrop
          className={DIALOG_SCRIM_CLASS}
          render={
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: open ? 1 : 0 }}
              transition={{ duration: reduce ? 0 : 0.2, ease: EASE_OUT }}
            />
          }
        />
        <DialogPrimitive.Popup
          aria-describedby={undefined}
          initialFocus={sheet ? surfaceRef : searchRef}
          className={cn(
            "fixed z-50 flex flex-col",
            "bottom-10 left-11 right-11 top-10 mx-auto max-w-5xl",
            "max-sm:inset-x-3 max-sm:bottom-0 max-sm:top-auto max-sm:mx-0 max-sm:max-h-[calc(100dvh-5rem)] max-sm:max-w-none max-sm:pb-[calc(0.75rem+var(--safe-area-inset-bottom))]",
          )}
          render={
            <motion.div
              initial={initial}
              animate={open ? animate : exit}
              transition={reduce ? { duration: 0 } : MORPH}
            />
          }
        >
          <div
            ref={surfaceRef}
            tabIndex={-1}
            className="relative flex min-h-0 flex-col overflow-hidden rounded-4xl bg-popover shadow-xl ring-1 ring-foreground/5 dark:ring-foreground/10 outline-none sm:flex-1"
          >
            <DialogPrimitive.Title className="sr-only">
              Settings
            </DialogPrimitive.Title>

            {/* Phone nav row — the window has no title bar; its name
                      reaches screen readers through the sr-only title. */}
            <div className="flex shrink-0 flex-col sm:hidden">
              <div className="flex justify-center pb-1 pt-3">
                <span
                  aria-hidden
                  className="h-1 w-9 rounded-full bg-muted-foreground/30"
                />
              </div>
              <div className="grid grid-cols-[4.5rem_1fr_4.5rem] items-center gap-2 px-4 pb-2 pt-1">
                <span aria-hidden />
                <h2
                  aria-hidden
                  className="text-center text-base font-semibold tracking-tight"
                >
                  Settings
                </h2>
                <div className="flex justify-end">
                  <DialogPrimitive.Close render={<Button variant="outline" />}>
                    Done
                  </DialogPrimitive.Close>
                </div>
              </div>
            </div>

            <div className="flex min-h-0 sm:flex-1">
              <aside className="hidden w-56 shrink-0 flex-col border-r border-border p-3 sm:flex">
                <SearchField
                  className="shrink-0"
                  value={query}
                  onChange={setQuery}
                  label="Search settings"
                  inputRef={searchRef}
                />
                <nav
                  aria-label="Settings sections"
                  className="mt-2 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto [scrollbar-width:thin]"
                >
                  {railSections.map((id) => {
                    const current = id === active;
                    const Icon = SECTION_META[id].icon;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setActive(id)}
                        aria-current={current ? "true" : undefined}
                        className={cn(
                          "flex min-h-9 items-center gap-2 rounded-2xl px-3 text-sm outline-none max-sm:min-h-11 focus-visible:ring-[3px] focus-visible:ring-ring/50",
                          current
                            ? "bg-accent font-medium text-accent-foreground"
                            : "text-muted-foreground [@media(hover:hover)]:hover:bg-muted [@media(hover:hover)]:hover:text-foreground active:bg-muted active:text-foreground",
                        )}
                      >
                        <Icon className="size-4 shrink-0" aria-hidden />
                        <span className="min-w-0 flex-1 truncate">
                          {SECTION_META[id].label}
                        </span>
                      </button>
                    );
                  })}
                  {railSections.length === 0 && (
                    <p className="px-2.5 py-2 text-sm text-muted-foreground">
                      No matches.
                    </p>
                  )}
                </nav>
              </aside>

              <div className="flex min-w-0 flex-1 flex-col">
                <div className="min-h-0 overflow-y-auto p-4 sm:flex-1 sm:p-6">
                  {sheet ? (
                    <div className="flex flex-col gap-4">
                      {SECTION_ORDER.map((id) => (
                        <section key={id} aria-label={SECTION_META[id].label}>
                          <PaneTitle>{SECTION_META[id].label}</PaneTitle>
                          <div className="mt-4">
                            <PaneBody id={id} />
                          </div>
                        </section>
                      ))}
                    </div>
                  ) : (
                    <>
                      <PaneTitle>{SECTION_META[active].label}</PaneTitle>
                      <div className="mt-4">
                        <PaneBody id={active} />
                      </div>
                    </>
                  )}
                </div>
              </div>

              <DialogPrimitive.Close
                aria-label="Close settings"
                title="Close settings"
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="absolute right-4 top-4 z-10 max-sm:hidden"
                  />
                }
              >
                <X aria-hidden />
              </DialogPrimitive.Close>
            </div>
          </div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** The chunk's entry (App.tsx): propless, so it loads through the shared
 *  stale-deploy guard, and it owns the close contract (modal-route.tsx). */
export function SettingsRoute() {
  const close = useCloseSettings();
  return <SettingsWindow onClose={close} />;
}
