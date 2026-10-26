import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { motion, useReducedMotion } from "motion/react";
import { KeyRound, Palette, RefreshCw, X, type LucideIcon } from "lucide-react";
import { updateAction } from "@/lib/platform";
import { UPDATE_FAILURE_COPY, useUpdates } from "@/store/updates";
import { UPDATE_ACTION_COPY } from "@/ui/components/update-dialog";
import { Skeleton } from "@/ui/components/motion";
import { IconButton } from "@/ui/components/icon-button";
import { LoadingButton } from "@/ui/components/loading-button";
import { ProgressBar } from "@/ui/components/progress-bar";
import { Button } from "@/ui/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/ui/components/ui/card";
import { DialogOverlay } from "@/ui/components/ui/dialog";
import { MorphPanel } from "@/ui/components/ui/disclosure";
import { SearchField } from "@/ui/components/ui/search-field";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import { cn } from "@/ui/lib/cn";
import { MORPH, MORPH_EXIT } from "@/ui/lib/motion";
import { useCloseSettings } from "@/ui/lib/modal-route";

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

/** One layout at a time, so the hidden breakpoint never mounts a second
 *  password form (duplicate ids and duplicate form state). */
function usePhoneLayout() {
  const subscribe = useCallback((onChange: () => void) => {
    const mq = window.matchMedia("(max-width: 39.999rem)");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia("(max-width: 39.999rem)").matches,
    () => false,
  );
}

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
          <LoadingButton
            size="sm"
            className="w-full shrink-0 sm:w-auto"
            onClick={() => void installUpdate()}
            loading={busy}
          >
            {UPDATE_ACTION_COPY[action].cta}
          </LoadingButton>
        ) : (
          <LoadingButton
            size="sm"
            variant="outline"
            className="w-full shrink-0 sm:w-auto"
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

/** The ≤sm page groups the same panes into one card per section. */
function SectionCard({ id }: { id: SectionId }) {
  const { label, icon: Icon } = SECTION_META[id];
  const titleId = `settings-${id}-card`;
  return (
    <section aria-labelledby={titleId}>
      <Card size="sm">
        <CardHeader className="flex flex-row items-center gap-2.5">
          <span
            aria-hidden
            className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted text-foreground"
          >
            <Icon className="size-4" />
          </span>
          <CardTitle
            id={titleId}
            className="text-base font-medium tracking-tight"
          >
            {label}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <PaneBody id={id} />
        </CardContent>
      </Card>
    </section>
  );
}

/**
 * The settings surface (design.md Section 4): one component, breakpoint
 * decided — a floating window over the app at ≥sm, a full-screen page at ≤sm.
 * Base UI supplies the modal contract; motion runs the shared enter and exit
 * paths. Mount it through `SettingsRoute` (below) — that is what App.tsx mints.
 */
function SettingsWindow({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(true);
  const [active, setActive] = useState<SectionId>("appearance");
  const [query, setQuery] = useState("");
  const phone = usePhoneLayout();
  const reduce = useReducedMotion();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const q = query.trim().toLowerCase();
  const railSections = SECTION_ORDER.filter((id) =>
    SECTION_META[id].label.toLowerCase().includes(q),
  );

  const initial = reduce
    ? { opacity: 0 }
    : phone
      ? { opacity: 0, y: 6 }
      : { opacity: 0, scale: 0.96, y: 8 };
  const animate = reduce
    ? { opacity: 1 }
    : phone
      ? { opacity: 1, y: 0 }
      : { opacity: 1, scale: 1, y: 0 };
  const exit = reduce
    ? { opacity: 0, transition: { duration: 0 } }
    : phone
      ? { opacity: 0, y: 6, transition: MORPH_EXIT }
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
        <DialogOverlay className="max-sm:hidden" />
        <DialogPrimitive.Popup
          aria-describedby={undefined}
          initialFocus={() =>
            searchRef.current?.offsetParent
              ? searchRef.current
              : surfaceRef.current
          }
          className={cn(
            "fixed z-50 flex flex-col",
            "bottom-10 left-11 right-11 top-10 mx-auto max-w-5xl",
            "max-sm:inset-y-0 max-sm:left-0 max-sm:right-0 max-sm:mx-0 max-sm:max-w-none",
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
            className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-4xl bg-popover shadow-2xl ring-1 ring-foreground/5 outline-none max-sm:rounded-none max-sm:bg-background max-sm:shadow-none max-sm:ring-0"
          >
            {phone && (
              <DialogPrimitive.Title className="sr-only">
                Settings
              </DialogPrimitive.Title>
            )}

            {phone ? (
              <>
                {/* Phone page header — the surface fills the screen, so the
                    title row replaces the window chrome. */}
                <div className="flex shrink-0 flex-col">
                  <div className="flex items-center justify-between gap-3 pb-1 pl-[max(1rem,var(--safe-area-inset-left))] pr-[max(1rem,var(--safe-area-inset-right))] pt-[calc(0.5rem+var(--safe-area-inset-top))]">
                    <h2
                      aria-hidden
                      className="text-xl font-semibold tracking-tight"
                    >
                      Settings
                    </h2>
                    <DialogPrimitive.Close
                      render={
                        <Button variant="ghost" className="touch-44 px-3" />
                      }
                    >
                      Done
                    </DialogPrimitive.Close>
                  </div>
                  <p className="pb-4 pl-[max(1rem,var(--safe-area-inset-left))] pr-[max(1rem,var(--safe-area-inset-right))] text-sm text-muted-foreground">
                    Account and app preferences
                  </p>
                </div>

                {/* Phone page — every section visible in one scroll. */}
                <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain pb-[calc(1.5rem+var(--safe-area-inset-bottom))] pl-[max(1rem,var(--safe-area-inset-left))] pr-[max(1rem,var(--safe-area-inset-right))] pt-4">
                  {SECTION_ORDER.map((id) => (
                    <SectionCard key={id} id={id} />
                  ))}
                </div>
              </>
            ) : (
              <>
                {/* Window header — title, one description line, close at the
                    right; the rail and pane sit below it. */}
                <div className="flex shrink-0 items-center justify-between gap-5 border-b border-border px-5 py-3">
                  <div className="min-w-0">
                    <DialogPrimitive.Title className="text-base font-semibold leading-tight tracking-tight">
                      Settings
                    </DialogPrimitive.Title>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Account and app preferences
                    </p>
                  </div>
                  <DialogPrimitive.Close
                    aria-label="Close settings"
                    title="Close settings"
                    render={<IconButton />}
                  >
                    <X aria-hidden />
                  </DialogPrimitive.Close>
                </div>

                <div className="flex min-h-0 flex-1">
                  <aside className="flex w-60 shrink-0 flex-col border-r border-border p-3 pr-0">
                    <div className="shrink-0 pr-3">
                      <SearchField
                        className="shrink-0"
                        value={query}
                        onChange={setQuery}
                        label="Search settings"
                        placeholder="Search settings"
                        inputRef={searchRef}
                      />
                    </div>
                    <nav
                      aria-label="Settings sections"
                      className="mt-2 -mb-1 -ml-1 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain py-1 pl-1 [scrollbar-width:thin]"
                    >
                      {railSections.map((id) => {
                        const current = id === active;
                        const Icon = SECTION_META[id].icon;
                        return (
                          <div key={id} className="pr-3">
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() => setActive(id)}
                              aria-current={current ? "true" : undefined}
                              className={cn(
                                "h-auto min-h-11 w-full justify-start gap-2.5 rounded-2xl px-3 py-2 text-left text-sm font-normal transition-colors",
                                current
                                  ? "bg-accent font-medium text-accent-foreground hover:bg-accent hover:text-accent-foreground"
                                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
                              )}
                            >
                              <Icon className="size-4 shrink-0" aria-hidden />
                              <span className="min-w-0 flex-1 truncate">
                                {SECTION_META[id].label}
                              </span>
                            </Button>
                          </div>
                        );
                      })}
                      {railSections.length === 0 && (
                        <div className="pr-3">
                          <p className="px-2.5 py-2 text-sm text-muted-foreground">
                            No matches.
                          </p>
                        </div>
                      )}
                    </nav>
                  </aside>

                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
                      <PaneTitle>{SECTION_META[active].label}</PaneTitle>
                      <div className="mt-4">
                        <PaneBody id={active} />
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}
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
