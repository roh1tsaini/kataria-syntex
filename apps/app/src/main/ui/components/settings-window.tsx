import {
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  KeyRound,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Search,
  Sun,
  X,
  type LucideIcon,
} from "lucide-react";
import { isPlainBrowser, updateAction } from "@/lib/platform";
import { UPDATE_FAILURE_COPY, useUpdates } from "@/store/updates";
import { useTheme, type ThemePreference } from "@/ui/hooks/use-theme";
import { Skeleton } from "@/ui/components/motion";
import { ProgressBar } from "@/ui/components/progress-bar";
import { Button } from "@/ui/components/ui/button";
import { CircleButton } from "@/ui/components/ui/circle-button";
import { MorphPanel } from "@/ui/components/ui/disclosure";
import { useMobileSheet } from "@/ui/components/ui/dialog";
import { Label } from "@/ui/components/ui/label";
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
    <h2 className="text-[17px] font-semibold leading-[1.3] tracking-[-0.01em]">
      {children}
    </h2>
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
        "border-b border-border py-3.5 last:border-b-0",
        wide
          ? "flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4"
          : "flex min-h-11 items-center gap-4",
      )}
    >
      <div className="min-w-0 flex-1">
        <Label>{label}</Label>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function AppearancePane() {
  const { preference, setTheme } = useTheme();
  return (
    <Row label="Theme" hint="Theme for this device.">
      <div
        role="radiogroup"
        aria-label="Theme"
        className="flex shrink-0 items-center gap-1 rounded-full bg-muted/60 p-1 shadow-[var(--specular)]"
      >
        {THEME_OPTIONS.map((opt) => {
          const active = preference === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={opt.label}
              title={`${opt.label} — ${opt.hint}`}
              onClick={() => setTheme(opt.value)}
              className={cn(
                "btn-motion grid size-11 place-items-center rounded-full",
                active
                  ? "bg-card text-foreground shadow-[var(--shadow-soft)]"
                  : "text-muted-foreground [@media(hover:hover)]:hover:text-foreground active:bg-muted active:text-foreground",
              )}
            >
              <opt.icon className="size-5" aria-hidden />
            </button>
          );
        })}
      </div>
    </Row>
  );
}

function UpdatesPane() {
  return (
    <>
      <Row label="Version">
        <span className="font-mono text-[13px] font-semibold tabular-nums text-primary">
          v{__APP_VERSION__}
        </span>
      </Row>
      <UpdateRow />
    </>
  );
}

/** Manual check, Retry after failure, and each shell's update action. */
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

  const web = isPlainBrowser();
  const action = updateAction();
  const installable = !web && latestVersion !== null && status === "ready";
  const downloading = status === "downloading";
  const installing = status === "installing";
  const busy = downloading || installing;
  const retrying = failure !== null || retryInFlight;
  // A deploy streaming on web is a readout, not an action — there is nothing
  // to install.
  const showAction = !retryInFlight && (installable || (busy && !web));

  useEffect(() => {
    if (retryInFlight && !checking && !busy) setRetryInFlight(false);
  }, [busy, checking, retryInFlight]);

  const check = async () => {
    setResult(null);
    const outcome = await checkNow();
    setResult(
      outcome === "up-to-date"
        ? "You're on the latest version."
        : outcome === "available" && web
          ? "A new version is ready — it applies the next time you open the app."
          : null,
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
            className="shrink-0"
            onClick={() => void installUpdate()}
            disabled={busy}
            loading={busy}
          >
            {action === "restart"
              ? "Restart to update"
              : action === "download"
                ? "Download update"
                : "Update"}
          </Button>
        ) : (
          <Button
            variant="outline"
            className="shrink-0"
            onClick={() => void (retrying ? retry() : check())}
            disabled={checking || retryInFlight}
            loading={checking || retryInFlight}
          >
            <RefreshCw className="size-3.5" aria-hidden />
            {retrying ? "Retry" : "Check"}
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
      <div className="flex min-h-11 items-center gap-4 border-b border-border py-3.5">
        <div className="min-w-0 flex-1">
          <Label>Password</Label>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Change the password for this account.
          </p>
        </div>
        <Button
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
      <Skeleton className="h-11 w-full rounded-md sm:h-10" />
      <Skeleton className="h-11 w-full rounded-md sm:h-10" />
      <Skeleton className="h-11 w-36 rounded-[10px] sm:h-10" />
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
 * ≤sm. Radix supplies the modal contract (focus trap, Escape, outside
 * press), AnimatePresence runs the dialog's exit, and `onClose` fires after
 * it. Mount it through `SettingsRoute` (below) — that is what App.tsx mints.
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
      onOpenChange={(next) => {
        if (!next) setOpen(false);
      }}
    >
      <AnimatePresence onExitComplete={onClose}>
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay asChild forceMount>
              <motion.div
                className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[4px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reduce ? 0 : 0.2, ease: EASE_OUT }}
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content
              asChild
              forceMount
              aria-describedby={undefined}
              onOpenAutoFocus={(event) => {
                // Desktop: the rail search takes focus (first tabbable).
                // Phone: focus the surface itself — not the Done button.
                if (!sheet) return;
                event.preventDefault();
                surfaceRef.current?.focus({ preventScroll: true });
              }}
              onEscapeKeyDown={(event) => {
                // Escape clears the rail search first (NavSearch contract),
                // and only while the field itself holds focus. Radix listens
                // at document capture, so preventing here is the one way to
                // hold the dialog open.
                if (!query || document.activeElement !== searchRef.current) {
                  return;
                }
                event.preventDefault();
                setQuery("");
              }}
            >
              {/* Outer wrapper owns only geometry, and on the phone it is the
                  island's 12px detach as padding — so the sheet's exit slides
                  the surface fully off-screen. */}
              <motion.div
                className={cn(
                  "fixed z-50 flex flex-col",
                  "bottom-10 left-11 right-11 top-10 mx-auto max-w-[1040px]",
                  "max-sm:inset-x-3 max-sm:bottom-0 max-sm:top-auto max-sm:mx-0 max-sm:max-h-[calc(100dvh-5rem)] max-sm:max-w-none max-sm:pb-[calc(0.75rem+var(--safe-area-inset-bottom))]",
                )}
                initial={initial}
                animate={animate}
                exit={exit}
                transition={MORPH}
              >
                <div
                  ref={surfaceRef}
                  tabIndex={-1}
                  className={cn(
                    "relative flex min-h-0 flex-col overflow-hidden border border-border outline-none sm:flex-1",
                    sheet
                      ? "island-surface rounded-[28px]"
                      : "rounded-xl bg-card shadow-overlay",
                  )}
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
                        className="text-center text-[15px] font-semibold tracking-[-0.01em]"
                      >
                        Settings
                      </h2>
                      <div className="flex justify-end">
                        <DialogPrimitive.Close asChild>
                          <Button variant="outline">Done</Button>
                        </DialogPrimitive.Close>
                      </div>
                    </div>
                  </div>

                  <div className="flex min-h-0 sm:flex-1">
                    <aside className="hidden w-[260px] shrink-0 flex-col border-r border-border p-3 sm:flex">
                      <div className="relative shrink-0">
                        <Search
                          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                          aria-hidden
                        />
                        <input
                          ref={searchRef}
                          type="search"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          placeholder="Search"
                          aria-label="Search settings"
                          className="h-8 w-full rounded-md border border-border bg-background pl-9 pr-3 text-[13px] text-foreground placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:appearance-none"
                        />
                      </div>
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
                                "app-nav-row btn-motion flex items-center gap-2.5",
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
                          <p className="px-2.5 py-2 text-[13px] text-muted-foreground">
                            No matches.
                          </p>
                        )}
                      </nav>
                    </aside>

                    <div className="flex min-w-0 flex-1 flex-col">
                      <div className="min-h-0 overflow-y-auto p-4 sm:flex-1 sm:p-6">
                        {sheet ? (
                          <div className="flex flex-col gap-7">
                            {SECTION_ORDER.map((id) => (
                              <section
                                key={id}
                                aria-label={SECTION_META[id].label}
                              >
                                <PaneTitle>{SECTION_META[id].label}</PaneTitle>
                                <div className="mt-3">
                                  <PaneBody id={id} />
                                </div>
                              </section>
                            ))}
                          </div>
                        ) : (
                          <>
                            <PaneTitle>{SECTION_META[active].label}</PaneTitle>
                            <div className="mt-3">
                              <PaneBody id={active} />
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    <DialogPrimitive.Close asChild>
                      <CircleButton
                        className="absolute right-4 top-4 z-10 max-sm:hidden"
                        aria-label="Close settings"
                        title="Close settings"
                      >
                        <X aria-hidden />
                      </CircleButton>
                    </DialogPrimitive.Close>
                  </div>
                </div>
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}

/** The chunk's entry (App.tsx): propless, so it loads through the shared
 *  stale-deploy guard, and it owns the close contract (modal-route.tsx). */
export function SettingsRoute() {
  const close = useCloseSettings();
  return <SettingsWindow onClose={close} />;
}
