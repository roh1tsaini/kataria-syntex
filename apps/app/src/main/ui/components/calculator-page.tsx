import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { X } from "lucide-react";
import { supportsFloatingCalculator } from "@/lib/platform";
import { wideLayoutNow } from "@/ui/hooks/use-form-factor";
import { hasOpenDialog } from "@/ui/lib/overlay-registry";
import { hasPendingSave } from "@/ui/lib/save-guard";
import { createLayoutFrame } from "@/ui/lib/layout-frame";
import {
  EXIT_SETTLE_SLACK_MS,
  getMotionTiming,
  reducedMotionList,
} from "@/ui/lib/motion";
import { Button } from "./ui/button";
import {
  CalculatorHistoryPanel,
  CalculatorSurface,
} from "./calculator-surface";
import "./calculator-page.css";

/** The location-state marker this page writes on the entry Back returns from. */
const CALCULATOR_MARK = "katariaCalculator";

/**
 * The `usr` record React Router keeps inside a history entry, or null. Both the
 * router state and this page's marker live there, never on the outer entry,
 * which is the shape `navigate(..., { state })` writes.
 */
function entryStateRecord(state: unknown): Record<string, unknown> | null {
  if (state === null || typeof state !== "object" || !("idx" in state)) {
    return null;
  }
  const usr: unknown = Reflect.get(state, "usr");
  return usr !== null && typeof usr === "object"
    ? (usr as Record<string, unknown>)
    : null;
}

/** The router state React Router keeps in the current history entry. */
function routerStateRecord(): Record<string, unknown> {
  const usr = entryStateRecord(window.history.state);
  return usr ? { ...usr } : {};
}

/** True when a history entry's own router state carries this page's mark. */
function markedState(state: unknown): boolean {
  return entryStateRecord(state)?.[CALCULATOR_MARK] === true;
}

/**
 * Takes this page's mark off the current entry without going anywhere. The save
 * guard owns Back while a save is unresolved, so this page cannot take its entry
 * back then: the URL stays exactly where it is and only the mark leaves, so no
 * entry outlives the page it belonged to and no later Back lands on a dead one.
 */
function clearMark() {
  const state: unknown = window.history.state;
  const usr = entryStateRecord(state);
  if (!usr || usr[CALCULATOR_MARK] !== true) return;
  if (state === null || typeof state !== "object") return;
  const next: Record<string, unknown> = { ...usr };
  delete next[CALCULATOR_MARK];
  window.history.replaceState(
    { ...state, usr: next },
    "",
    window.location.href,
  );
}

/**
 * Calculator, as a page of its own.
 *
 * It mounts inside `.app-shell-col` instead of a portal, so the workspace below
 * it keeps its mount, its drafts and its scroll position while this one owns
 * the screen, exactly like the phone Search page. Phone slides it in from the
 * end over `--duration-navigation` with `--ease-drawer`, the same push and pop
 * the app's own page layers use; wide lifts and fades it over the morph
 * timings. Both directions are attributes here and motion in CSS, so an
 * interrupted open or close reverses from where it really is instead of
 * restarting.
 */
export function CalculatorPage({
  open,
  phone,
  onClose,
  onExited,
  isBlocked,
  drawerBlocked,
  onBlockedBack,
}: {
  /** The shell's intent: true while the page is opening or at rest open. */
  open: boolean;
  /** The form factor the shell is painting, which picks the page's motion. */
  phone: boolean;
  onClose: (options?: { restoreFocus?: boolean }) => void;
  /** The exit is over: the shell can let go of this page. */
  onExited: () => void;
  /** True while another shell layer (the phone drawer) owns Escape and Back. */
  isBlocked?: () => boolean;
  /** True while the phone drawer, which owns no entry of its own, owns Back. */
  drawerBlocked?: () => boolean;
  /** Closes the phone drawer and reports whether it did. */
  onBlockedBack?: () => boolean;
}): ReactNode {
  const location = useLocation();
  const navigate = useNavigate();
  const href = `${location.pathname}${location.search}${location.hash}`;
  const rootRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const historyToggleRef = useRef<HTMLButtonElement>(null);
  const [phase, setPhase] = useState<"closed" | "open">("closed");
  const [historyOpen, setHistoryOpen] = useState(false);
  const pushedHrefRef = useRef("");
  const ignorePopRef = useRef(false);
  // Read through a ref so a shell render never re-attaches the key listener.
  const blockedRef = useRef(isBlocked);
  blockedRef.current = isBlocked;
  const drawerBlockedRef = useRef(drawerBlocked);
  drawerBlockedRef.current = drawerBlocked;
  const blockedBackRef = useRef(onBlockedBack);
  blockedBackRef.current = onBlockedBack;
  // The last intent the shell handed over, read when this page unmounts.
  const openRef = useRef(open);
  openRef.current = open;

  // The first painted frame is always the closed one, so the page enters from
  // its own edge instead of appearing at rest and jumping to it. Reduced motion
  // opens at once, and so does a mount that is not animating anything.
  useLayoutEffect(() => {
    if (!open) {
      setPhase("closed");
      return;
    }
    if (reducedMotionList()?.matches) {
      setPhase("open");
      return;
    }
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setPhase("open"));
    });
    return () => {
      cancelAnimationFrame(outer);
      if (inner) cancelAnimationFrame(inner);
    };
  }, [open]);

  // The exit ends on the transition that finishes it, with the shared settle
  // slack as the fallback for a transition event a backgrounded window never
  // delivers.
  useEffect(() => {
    if (open) return;
    const element = rootRef.current;
    const timing = getMotionTiming(phone ? "navigation" : "exit");
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      onExited();
    };
    if (timing.duration === 0) {
      finish();
      return;
    }
    const onTransitionEnd = (event: TransitionEvent) => {
      if (!element || event.target !== element) return;
      if (event.propertyName !== (phone ? "transform" : "opacity")) return;
      finish();
    };
    element?.addEventListener("transitionend", onTransitionEnd);
    const timer = window.setTimeout(
      finish,
      timing.duration + EXIT_SETTLE_SLACK_MS,
    );
    return () => {
      element?.removeEventListener("transitionend", onTransitionEnd);
      window.clearTimeout(timer);
    };
  }, [open, phone, onExited]);

  // One history entry carries the open page, so browser and Android Back close
  // it exactly like Escape or the X. The entry repeats the current href, so the
  // route, the active work tab and every draft under this page stay untouched.
  const pushEntry = useCallback(() => {
    navigate(href, {
      replace: false,
      state: { ...routerStateRecord(), [CALCULATOR_MARK]: true },
      preventScrollReset: true,
    });
  }, [href, navigate]);

  useLayoutEffect(() => {
    if (!open) return;
    // The save guard owns Back while a save is unresolved: it holds the URL and
    // corrects the entry itself, so a second entry here would be one the page
    // could never take back.
    if (hasPendingSave()) return;
    // This page follows one place. A route change is already closing it, and
    // pushing another entry from there would strand one on a page nobody asked
    // for.
    if (pushedHrefRef.current !== "" && pushedHrefRef.current !== href) return;
    pushedHrefRef.current = href;
    // A reopen during the exit keeps this mount, so the entry is pushed again
    // only when the one this page owned is really gone.
    if (markedState(window.history.state)) return;
    pushEntry();
  }, [open, href, pushEntry]);

  // A window that crosses 768px replaces this page with the floating panel,
  // which pushes no entry of its own. The entry this page owns would then leave
  // a duplicate of the same URL behind the panel, so it leaves with the page
  // that pushed it. A wide Android window keeps the page presentation, and the
  // page mounting in its place adopts the entry instead of stranding it.
  useEffect(
    () => () => {
      if (!openRef.current) return;
      if (!wideLayoutNow() || !supportsFloatingCalculator()) return;
      // A pending save owns the entry, so the page takes the mark off it and
      // leaves the URL alone: nothing that carries this page's name outlives it.
      if (hasPendingSave()) {
        clearMark();
        return;
      }
      if (!markedState(window.history.state)) return;
      navigate(-1);
    },
    [navigate],
  );

  useEffect(() => {
    if (!open) return;
    // Whatever a close asked for is history: this page is open again.
    ignorePopRef.current = false;
    const onPopState = () => {
      // The pop this page asked for when it closed is not a Back.
      if (ignorePopRef.current) {
        ignorePopRef.current = false;
        return;
      }
      // The phone drawer stands over this page and pushes no entry of its own,
      // so this Back took the page's entry: the drawer closes and that entry is
      // pushed again, which keeps Calculator open and makes the next Back the
      // one that leaves it.
      if (drawerBlockedRef.current?.()) {
        blockedBackRef.current?.();
        pushEntry();
        return;
      }
      // Any other layer above this page, the phone Search page included, pushes
      // its own entry and closes itself on the same Back: this page stays
      // exactly where it is instead of closing under it.
      if (blockedRef.current?.()) return;
      // Back leaves the page this one was opened from, so the circle that
      // opened it takes focus back exactly as the X and Escape do.
      onClose();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [open, onClose, pushEntry]);

  /**
   * Closes from the page's own controls. Its entry leaves through the effect
   * below, which every close path shares, so the next Back reaches the page
   * this one was opened from instead of a dead entry that looks like the same
   * screen.
   */
  const close = useCallback(
    (options?: { restoreFocus?: boolean }) => onClose(options),
    [onClose],
  );

  // Whatever closed the page, its entry leaves with it: the shell's header
  // circle, Escape, the wide close button or the phone Back circle. Back
  // already took the entry itself, so there is nothing left for this to take,
  // and a route that moved on owns the history from there.
  useLayoutEffect(() => {
    if (open) return;
    if (pushedHrefRef.current === "" || pushedHrefRef.current !== href) return;
    // The save guard holds Back while a save is unresolved, so the entry cannot
    // be taken back now. The mark leaves it instead, and the guard keeps the URL
    // it is already correcting.
    if (hasPendingSave()) {
      clearMark();
      return;
    }
    if (!markedState(window.history.state)) return;
    ignorePopRef.current = true;
    navigate(-1);
  }, [open, href, navigate]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
        return;
      // A dialog above the page, or the phone drawer that has slid over it,
      // answers this Escape itself.
      if (hasOpenDialog() || blockedRef.current?.()) return;
      event.preventDefault();
      // The integrated History view is the nearer surface, so it leaves first.
      if (historyOpen) {
        setHistoryOpen(false);
        return;
      }
      close();
    };
    // Captured, so the page is what Escape closes even when focus is on one of
    // its own capsules.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, historyOpen, close]);

  // Opening the page moves reading and typing into it: the heading takes focus
  // once, so a screen reader announces the page and the keypad answers at once.
  useLayoutEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  // Wide layouts sit below the content top bar, whose height depends on the
  // work tabs, the window chrome and the pointer. Measuring that bar once when
  // the page opens, then following it, keeps the page edge pixel-exact in every
  // mode instead of duplicating a height the bar itself owns.
  useLayoutEffect(() => {
    if (phone) return;
    const element = rootRef.current;
    const bar = element?.parentElement?.querySelector<HTMLElement>(
      ":scope > .shell-topbar",
    );
    if (!element || !bar) return;
    const write = () => {
      element.style.setProperty(
        "--calculator-page-top",
        `${bar.offsetHeight}px`,
      );
    };
    // Written before the first paint, so no frame ever shows the page under
    // the bar; later tab, chrome and resize changes follow through the frame.
    write();
    const frame = createLayoutFrame(write);
    const resize = new ResizeObserver(frame.schedule);
    resize.observe(bar);
    return () => {
      resize.disconnect();
      frame.cancel();
      element.style.removeProperty("--calculator-page-top");
    };
  }, [phone]);

  // The page reads as a calculator everywhere on it, so a click that lands on
  // the display or between keys keeps keystrokes on the keypad.
  function keepFocus(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("button, a, input, select, textarea")) return;
    event.currentTarget.focus({ preventScroll: true });
  }

  return (
    <>
      {/* The dimmed workspace behind the travelling page, the same depth cue a
          pushed page layer carries. It is one box the size of `.app-shell-col`,
          so it can only ever dim the strip the page has not covered: the phone
          drawer beside the column keeps its own fill untouched. It follows the
          page's own state, fading in with the open and out with the close, and
          the opaque page covers it completely at rest. */}
      <div
        aria-hidden="true"
        className="calculator-page-scrim"
        data-state={open ? "open" : "closing"}
      />
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- The handler only moves focus to this page; every action inside keeps its own keyboard support. */}
      <div
        ref={rootRef}
        className="calculator-page"
        data-calculator-scope
        data-state={open ? "open" : "closing"}
        data-phase={phase}
        // A page on its way out takes no focus and no taps, so the pointer and
        // the keyboard belong to the surface it is uncovering.
        inert={!open || undefined}
        tabIndex={-1}
        onClick={keepFocus}
      >
        <h1 ref={headingRef} className="sr-only" tabIndex={-1}>
          Calculator
        </h1>
        {!phone && (
          <header className="calculator-page-header">
            {/* The sidebar toggle already owns the page's start, so the title
              stays on the page's own centre line against one blank cell. */}
            <span aria-hidden="true" />
            <p className="calculator-page-title-pill" aria-hidden="true">
              <span className="calculator-page-title-label">Calculator</span>
            </p>
            <Button
              variant="outline"
              size="icon"
              shape="circle"
              className="calculator-page-close"
              aria-label="Close calculator"
              title="Close calculator"
              onClick={() => close()}
            >
              <X aria-hidden />
            </Button>
          </header>
        )}
        <div className="calculator-page-stage">
          <CalculatorSurface
            variant="page"
            historyOpen={historyOpen}
            historyToggleRef={historyToggleRef}
            onToggleHistory={() => setHistoryOpen((previous) => !previous)}
          />
          {!phone && <CalculatorHistoryPanel variant="column" />}
        </div>
      </div>
    </>
  );
}
