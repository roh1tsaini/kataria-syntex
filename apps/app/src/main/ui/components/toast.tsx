import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  CircleAlert,
  CircleCheck,
  Info,
  PencilLine,
  TriangleAlert,
  X,
} from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { SpinnerIcon } from "@/ui/components/ui/spinner";
import {
  getCrossfadeTiming,
  getMotionTiming,
  useLiveReducedMotion,
} from "@/ui/lib/motion";
import {
  dismissNewestToast,
  finishToastExit,
  MAX_VISIBLE_TOASTS,
  setToastPaused,
  toast,
  useToastState,
  type ToastAction,
  type ToastId,
  type ToastKind,
  type ToastNotice,
} from "@/ui/components/toast-store";
import "./toast.css";

export { toast };

/** A notice icon takes at most a className, so the loading spoke sits beside
 *  the lucide glyphs without pretending to be one of them. */
type ToastIconComponent = ComponentType<{ className?: string }>;

const ICONS: Record<ToastKind, ToastIconComponent> = {
  success: CircleCheck,
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
  update: PencilLine,
  loading: SpinnerIcon,
};
// Read before the title so a screen reader says what kind of notice it is.
const KIND_LABELS: Record<ToastKind, string> = {
  success: "Success",
  error: "Error",
  warning: "Warning",
  info: "Information",
  update: "Updated",
  loading: "In progress",
};

/** Beyond the viewport edge: far enough that the whole card starts off screen. */
const OFFSCREEN = "translateX(calc(100% + var(--gutter)))";
/** Docked in a toolbar row, a notice only drifts in, so it never sweeps
 *  across the toolbar's own buttons. */
const DOCKED_OFFSET = "translateX(16px)";
/** With other notices already there, a card settles in from just above, so the
 *  one it covers is never bare while it crosses the screen. */
const STACKED_OFFSET = "translateY(calc(-1 * var(--space-3)))";
/** Moving this far, or flicking this fast, to the right dismisses a notice. */
const SWIPE_DISTANCE = 72;
const SWIPE_VELOCITY = 0.5;
/** A mouse leaving the stack collapses it only after this pause. */
const LEAVE_DELAY = 150;
/** Hover opens the deck after this pause, so a click that lands first pins
 *  the stack instead of chasing the footer button the hover just swapped. */
const ENTER_DELAY = 120;
/** A tapped-open stack folds back by itself after this long untouched. */
const PINNED_IDLE = 10000;
/** Deck layers drawn beneath the visible notices. */
const DECK_LAYERS = 2;

type Tier = "front" | "deck" | "hidden";
type Placed = { notice: ToastNotice; tier: Tier; level: number };

/** Newest first. Leaving notices keep their place but stop counting. */
function place(items: readonly ToastNotice[], expanded: boolean): Placed[] {
  let rank = 0;
  return [...items].reverse().map((notice) => {
    if (notice.closing) return { notice, tier: "front", level: 0 };
    const current = rank++;
    if (expanded || current < MAX_VISIBLE_TOASTS) {
      return { notice, tier: "front", level: 0 };
    }
    const level = current - MAX_VISIBLE_TOASTS + 1;
    return { notice, tier: level <= DECK_LAYERS ? "deck" : "hidden", level };
  });
}

function translateY(element: HTMLElement) {
  const value = getComputedStyle(element).translate;
  if (!value || value === "none") return 0;
  return Number.parseFloat(value.split(" ")[1] ?? "0") || 0;
}

function runAction(notice: ToastNotice, action: ToastAction) {
  try {
    action.onClick();
  } finally {
    if (!action.keepOpen) toast.dismiss(notice.id);
  }
}

type CardProps = {
  notice: ToastNotice;
  docked: boolean;
  reduced: boolean;
  tier: Tier;
  level: number;
  zIndex: number;
  register: (id: ToastId, element: HTMLLIElement | null) => void;
};

const ToastCard = memo(function ToastCard({
  notice,
  docked,
  reduced,
  tier,
  level,
  zIndex,
  register,
}: CardProps) {
  const titleId = useId();
  const Icon = ICONS[notice.kind];
  const swipe = useRef<{
    x: number;
    y: number;
    at: number;
    active: boolean;
    moved: boolean;
  } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  // Stable, so a re-render never looks like the slot left and came back.
  const slotRef = useCallback(
    (element: HTMLLIElement | null) => register(notice.id, element),
    [notice.id, register],
  );
  const action = notice.action;
  const secondaryAction = notice.secondaryAction;

  // A notice wiped mid-swipe (Clear all, Escape, a programmatic dismiss) never
  // sees its pointerup, so the hold is released here: a leaked "drag" reason
  // would freeze every countdown for the rest of the session. Only the card
  // that raised the hold may release it, so a card closing next to one that is
  // mid-swipe cannot resume the timers under the swipe.
  useEffect(() => {
    if (!notice.closing) return;
    if (swipe.current?.active) setToastPaused("drag", false);
    swipe.current = null;
  }, [notice.closing]);

  useEffect(
    () => () => {
      if (!swipe.current?.active) return;
      setToastPaused("drag", false);
      swipe.current = null;
    },
    [],
  );

  // The notice paints over the page without taking the pointer, so the press
  // that starts a swipe lands on whatever control the notice covers, and the
  // browser cancels that pointer sequence the moment it treats the drag as a
  // scroll. The touch sequence itself survives, so the swipe is read from its
  // own events: a tap still reaches the covered control and a right swipe still
  // moves the newest notice away.
  useEffect(() => {
    if (tier !== "front" || notice.closing) return;
    const slotCard = cardRef.current;
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      const card = cardRef.current;
      const touch = event.touches[0];
      if (!card || !touch) return;
      // A press on the notice's own button belongs to that button.
      if (event.target instanceof Node && card.contains(event.target)) return;
      const rect = card.getBoundingClientRect();
      if (
        touch.clientX < rect.left ||
        touch.clientX > rect.right ||
        touch.clientY < rect.top ||
        touch.clientY > rect.bottom
      ) {
        return;
      }
      // A gesture that never saw its touchend would otherwise hold every
      // countdown for the rest of the session.
      if (swipe.current?.active) setToastPaused("drag", false);
      swipe.current = {
        x: touch.clientX,
        y: touch.clientY,
        at: event.timeStamp,
        active: false,
        moved: false,
      };
    };
    const onTouchMove = (event: TouchEvent) => {
      const gesture = swipe.current;
      const card = cardRef.current;
      const touch = event.touches[0];
      if (!gesture || !card || !touch) return;
      const dx = touch.clientX - gesture.x;
      const dy = touch.clientY - gesture.y;
      if (!gesture.active) {
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
        gesture.active = true;
        setToastPaused("drag", true);
      }
      // Pulling left meets resistance; only the dismiss direction moves freely.
      const x = dx > 0 ? dx : dx * 0.15;
      gesture.moved = true;
      card.style.translate = `${x}px 0`;
      card.style.opacity = String(1 - Math.min(Math.max(x, 0) / 240, 0.6));
    };
    const endSwipe = (event: TouchEvent) => {
      const gesture = swipe.current;
      const card = cardRef.current;
      swipe.current = null;
      if (!gesture?.active || !card) return;
      setToastPaused("drag", false);
      const touch = event.changedTouches[0];
      if (!touch) return;
      const dx = touch.clientX - gesture.x;
      const speed = dx / Math.max(event.timeStamp - gesture.at, 1);
      if (
        event.type !== "touchcancel" &&
        (dx > SWIPE_DISTANCE || speed > SWIPE_VELOCITY)
      ) {
        toast.dismiss(notice.id);
        return;
      }
      if (gesture.moved && !reduced) {
        const timing = getMotionTiming("enter");
        if (timing.duration > 0) {
          card
            .animate(
              [
                {
                  translate: card.style.translate,
                  opacity: card.style.opacity,
                },
                { translate: "0 0", opacity: "1" },
              ],
              { duration: timing.duration, easing: timing.easing },
            )
            .finished.catch(() => {});
        }
      }
      card.style.translate = "";
      card.style.opacity = "";
    };
    // Capture phase, so a page control under the notice cannot swallow the
    // start of a swipe with its own touch handling.
    window.addEventListener("touchstart", onTouchStart, true);
    window.addEventListener("touchmove", onTouchMove, true);
    window.addEventListener("touchend", endSwipe, true);
    window.addEventListener("touchcancel", endSwipe, true);
    return () => {
      window.removeEventListener("touchstart", onTouchStart, true);
      window.removeEventListener("touchmove", onTouchMove, true);
      window.removeEventListener("touchend", endSwipe, true);
      window.removeEventListener("touchcancel", endSwipe, true);
      // A newer notice can fold this one mid-swipe, and then no touchend is
      // heard: end the hold and put the card back where it belongs.
      if (swipe.current?.active) {
        setToastPaused("drag", false);
        slotCard?.style.removeProperty("translate");
        slotCard?.style.removeProperty("opacity");
      }
      swipe.current = null;
    };
  }, [tier, notice.closing, notice.id, reduced]);

  // A docked notice cuts every line to one, so its full words ride the app's
  // own tooltip on hover, never the browser's native bubble. The card passes
  // the pointer through, so the label answers from the notice's own buttons,
  // exactly where the native title could answer before.
  const fullTextTooltip = useTooltip(
    docked
      ? [notice.title, notice.description].filter(Boolean).join("\n")
      : null,
  );

  return (
    <li
      ref={slotRef}
      className="toast-slot"
      data-tier={tier}
      data-closing={notice.closing ? "true" : undefined}
      aria-hidden={notice.closing || tier !== "front" ? true : undefined}
      style={{ zIndex, "--toast-level": level } as CSSProperties}
    >
      <div
        ref={cardRef}
        role="group"
        aria-labelledby={titleId}
        className="toast-card"
        data-kind={notice.kind}
        {...fullTextTooltip}
      >
        <span className="toast-badge" aria-hidden="true">
          <Icon
            key={notice.kind}
            className={notice.kind === "loading" ? "animate-spin" : undefined}
          />
        </span>
        <div className="toast-body">
          <div id={titleId} className="toast-title">
            <span className="sr-only">{KIND_LABELS[notice.kind]}: </span>
            {notice.title}
            {notice.count > 1 && (
              <span className="toast-count" data-toast-count>
                <span aria-hidden="true">×{notice.count}</span>
                <span className="sr-only"> ({notice.count} times)</span>
              </span>
            )}
          </div>
          {notice.description && (
            <div className="toast-description">{notice.description}</div>
          )}
        </div>
        {(action || secondaryAction) && (
          <div className="toast-actions">
            {action && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => runAction(notice, action)}
              >
                {action.label}
              </Button>
            )}
            {secondaryAction && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => runAction(notice, secondaryAction)}
              >
                {secondaryAction.label}
              </Button>
            )}
          </div>
        )}
        <Button
          size="icon-xs"
          variant="ghost"
          shape="circle"
          className="toast-close"
          aria-label="Dismiss notification"
          onClick={() => toast.dismiss(notice.id)}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
    </li>
  );
});

export const Toaster = memo(function Toaster() {
  const { items, paused, polite, assertive, docked } = useToastState();
  const reduced = useLiveReducedMotion();
  const wide = useWideLayout();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  // "Show less" wins over hover and focus until the pointer and focus leave.
  const [foldedByUser, setFoldedByUser] = useState(false);
  const [touched, setTouched] = useState(0);
  const regionRef = useRef<HTMLElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const lastMotionKey = useRef<string | null>(null);
  const slots = useRef(new Map<ToastId, HTMLLIElement>());
  const tops = useRef(new Map<ToastId, number>());
  const tiers = useRef(new Map<ToastId, Tier>());
  const exiting = useRef(new Set<ToastId>());
  const returnFocus = useRef<Element | null>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  // A tap's compatibility mouse events arrive right after its touchend. An
  // emulated mouseenter there would expand the deck on hover and swap the
  // footer button under the tap, so the tap folds instead of opening. No touch
  // yet is never "recent": the page clock itself starts near zero.
  const lastTouchEndRef = useRef(Number.NEGATIVE_INFINITY);
  // Whether the pointer is over the stack right now. The notices take no
  // pointer events, so this is read from the window instead of from `:hover`.
  const hoverInside = useRef(false);
  const lastMouse = useRef<{ x: number; y: number } | null>(null);
  const enterTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const live = items.filter((notice) => !notice.closing);
  const hasDeck = live.length > MAX_VISIBLE_TOASTS;
  // Docked, the open stack reaches past its row, so only a deliberate
  // "+N more" opens it; hovering or tabbing through never does. A phone-sized
  // window is the same for a mouse: the notice lies over the page's own
  // controls there, and opening it would take the click meant for them.
  const expanded =
    hasDeck &&
    !foldedByUser &&
    (pinned || (!docked && (focus || (hover && wide))));
  const placed = place(items, expanded);
  const motionKey = JSON.stringify([
    expanded,
    docked,
    reduced,
    placed.map(({ notice, tier, level }) => [
      notice.id,
      tier,
      level,
      notice.closing,
      notice.kind,
      notice.count,
      notice.title,
      notice.description ?? "",
      notice.action?.label ?? "",
      notice.secondaryAction?.label ?? "",
    ]),
  ]);
  const hiddenCount = Math.max(live.length - MAX_VISIBLE_TOASTS, 0);
  const hiddenErrors = [...live]
    .reverse()
    .slice(MAX_VISIBLE_TOASTS)
    .filter((notice) => notice.kind === "error").length;

  // The hold is two stores (this component's own flag and the toast store's
  // timer), so both are written where the state changes. Through an effect the
  // stack re-rendered once before the pause even reached the store.
  const holdPointer = useCallback((next: boolean) => {
    setHover(next);
    setToastPaused("pointer", next);
  }, []);
  const holdFocus = useCallback((next: boolean) => {
    setFocus(next);
    setToastPaused("focus", next);
  }, []);
  const holdPinned = useCallback((next: boolean) => {
    setPinned(next);
    setToastPaused("pinned", next);
  }, []);
  // The resting stack answers only from its cards: the bleed around them can
  // reach the page's own Save button. The open list takes the pointer itself,
  // so there the whole surface counts, gaps and footer included.
  const pointerOverStack = useCallback(() => {
    const stack = stackRef.current;
    const mouse = lastMouse.current;
    const surface =
      stack?.dataset.expanded === "true" ? stack : listRef.current;
    if (!surface || !mouse) return false;
    const rect = surface.getBoundingClientRect();
    return (
      mouse.x >= rect.left &&
      mouse.x <= rect.right &&
      mouse.y >= rect.top &&
      mouse.y <= rect.bottom
    );
  }, []);
  // Never leave a hold behind if the stack unmounts mid-hover.
  useEffect(
    () => () => {
      clearTimeout(leaveTimer.current);
      clearTimeout(enterTimer.current);
      (["pointer", "focus", "pinned", "drag"] as const).forEach((reason) =>
        setToastPaused(reason, false),
      );
    },
    [],
  );
  // The stack's cards pass the pointer through to the page, so a mouse never
  // enters them and `pointerenter` never arrives. The same hold is read from
  // the window against the stack's live box, which is the one thing a
  // pass-through notice still knows about the pointer. Attached in layout so
  // a pointer move right after a notice mounts is never missed.
  useLayoutEffect(() => {
    if (items.length === 0) return;
    const over = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return false;
      if (performance.now() - lastTouchEndRef.current < 600) return false;
      lastMouse.current = { x: event.clientX, y: event.clientY };
      return pointerOverStack();
    };
    const release = () => {
      hoverInside.current = false;
      clearTimeout(enterTimer.current);
      clearTimeout(leaveTimer.current);
      leaveTimer.current = setTimeout(() => holdPointer(false), LEAVE_DELAY);
    };
    const onPointerMove = (event: PointerEvent) => {
      const next = over(event);
      if (next === hoverInside.current) return;
      hoverInside.current = next;
      clearTimeout(enterTimer.current);
      clearTimeout(leaveTimer.current);
      if (next) {
        enterTimer.current = setTimeout(() => holdPointer(true), ENTER_DELAY);
        return;
      }
      leaveTimer.current = setTimeout(() => holdPointer(false), LEAVE_DELAY);
    };
    // A pointer that leaves the window sends no further move, so the one event
    // with no related target ends the hold instead of leaving it stuck on.
    const onPointerOut = (event: PointerEvent) => {
      if (event.relatedTarget === null && hoverInside.current) release();
    };
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerout", onPointerOut);
    return () => {
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("pointerout", onPointerOut);
    };
  }, [items.length, holdPointer, pointerOverStack]);

  // Removing the element under the pointer or focus sends no leave or blur
  // event, so a hold would stay on forever. Check the real state after changes.
  useEffect(() => {
    const region = regionRef.current;
    // A keyboard press can remove the very button that holds focus. Move on to
    // the notice in front, else back to where the person came from.
    if (focus && document.activeElement === document.body) {
      const next =
        region?.querySelector<HTMLElement>(
          '.toast-slot[data-tier="front"]:not([data-closing="true"]) .toast-close',
        ) ?? returnFocus.current;
      if (next instanceof HTMLElement) next.focus();
    }
    if (items.length === 0) {
      hoverInside.current = false;
      clearTimeout(enterTimer.current);
      holdPointer(false);
      holdFocus(false);
      holdPinned(false);
      return;
    }
    if (focus && !region?.contains(document.activeElement)) holdFocus(false);
    // Dismissing notices one by one shrinks the open list away from a mouse
    // that has not moved, so no move event ends the hold.
    if (hoverInside.current && !pointerOverStack()) {
      hoverInside.current = false;
      clearTimeout(enterTimer.current);
      clearTimeout(leaveTimer.current);
      leaveTimer.current = setTimeout(() => holdPointer(false), LEAVE_DELAY);
    }
  }, [
    items,
    expanded,
    focus,
    hover,
    holdPointer,
    holdFocus,
    holdPinned,
    pointerOverStack,
  ]);
  // A modal dialog marks everything outside its portal aria-hidden, including
  // this fixed stack. The notices sit above the overlay and stay usable, so
  // keep the region in the accessibility tree while it holds notices.
  useEffect(() => {
    const region = regionRef.current;
    if (!region || items.length === 0) return;
    const keepAccessible = () => {
      if (region.getAttribute("aria-hidden") === "true")
        region.removeAttribute("aria-hidden");
    };
    keepAccessible();
    const observer = new MutationObserver(keepAccessible);
    observer.observe(region, {
      attributes: true,
      attributeFilter: ["aria-hidden"],
    });
    return () => observer.disconnect();
  }, [items.length]);
  useEffect(() => {
    if (!hasDeck) {
      holdPinned(false);
      setFoldedByUser(false);
    }
  }, [hasDeck, holdPinned]);
  useEffect(() => {
    if (!hover && !focus) setFoldedByUser(false);
  }, [hover, focus]);
  useEffect(() => {
    if (!pinned) return;
    const timer = setTimeout(() => holdPinned(false), PINNED_IDLE);
    return () => clearTimeout(timer);
  }, [pinned, touched, holdPinned]);

  const register = useCallback((id: ToastId, element: HTMLLIElement | null) => {
    if (element) slots.current.set(id, element);
    else {
      slots.current.delete(id);
      exiting.current.delete(id);
    }
  }, []);

  // Motion. Reflow, entry and exit are measured after every commit so any state
  // change (new notice, dedupe, deck fold) moves the others smoothly.
  useLayoutEffect(() => {
    const stack = stackRef.current;
    if (!stack) {
      lastMotionKey.current = null;
      tops.current.clear();
      tiers.current.clear();
      return;
    }
    // Pausing, hovering without opening the deck, or tapping the footer can
    // re-render the stack without moving any slot. Skip the layout reads and
    // animations unless the placed slots or stack shape actually changed.
    if (lastMotionKey.current === motionKey) return;
    lastMotionKey.current = motionKey;
    // A notice's in-place crossfade survives reduced motion, one of the few
    // survivors design.md names, so these read the crossfade timing; every
    // slide and flip beside it stays behind the `reduced` checks below.
    const enter = getCrossfadeTiming("enter");
    const slide = getCrossfadeTiming("navigation");
    const leave = getCrossfadeTiming("exit");
    const offscreen = docked ? DOCKED_OFFSET : OFFSCREEN;
    // Leaving notices first: they stop taking space before anything is measured.
    slots.current.forEach((element, id) => {
      if (element.dataset.closing !== "true" || exiting.current.has(id)) return;
      exiting.current.add(id);
      // A folded notice shows at most a thin edge, so it leaves at once instead
      // of growing into a full card to slide away.
      if (tiers.current.get(id) !== "front") {
        finishToastExit(id);
        return;
      }
      const previous = tops.current.get(id);
      if (previous !== undefined) element.style.top = `${previous}px`;
      element.getAnimations().forEach((animation) => animation.cancel());
      const animation = element.animate(
        reduced
          ? [{ opacity: 1 }, { opacity: 0 }]
          : [
              { opacity: 1, transform: "none" },
              { opacity: 0, transform: offscreen },
            ],
        { duration: leave.duration, easing: leave.easing, fill: "forwards" },
      );
      animation.finished.then(
        () => finishToastExit(id),
        () => {},
      );
    });

    const nextTops = new Map<ToastId, number>();
    const nextTiers = new Map<ToastId, Tier>();
    placed.forEach(({ notice, tier }) => {
      if (!notice.closing) nextTiers.set(notice.id, tier);
    });
    const stackTop = stack.getBoundingClientRect().top;
    const scrolled = stack.scrollTop;
    // Measure every live slot before starting or changing any live animation.
    const positions = placed.flatMap(({ notice, tier }) => {
      const element = slots.current.get(notice.id);
      // Hidden slots have no box, so their measurements would be wrong.
      if (!element || notice.closing || tier === "hidden") return [];
      const current = translateY(element);
      const top =
        element.getBoundingClientRect().top - stackTop + scrolled - current;
      return [{ notice, tier, element, current, top }];
    });
    positions.forEach(({ notice, tier, element, current, top }) => {
      const before = tops.current.get(notice.id);
      nextTops.set(notice.id, top);

      if (before === undefined) {
        // A notice revived by id while it was still leaving reuses its slot:
        // the filled exit animation and the top pinned for it would keep the
        // returning notice invisible and frozen, so they are cleared first.
        if (exiting.current.delete(notice.id)) {
          element.getAnimations().forEach((animation) => animation.cancel());
          element.style.removeProperty("top");
          element.style.removeProperty("position");
          // A swipe that was cut short left its offset on the card itself.
          const card = element.firstElementChild;
          if (card instanceof HTMLElement) {
            card.style.removeProperty("translate");
            card.style.removeProperty("opacity");
          }
        }
        // An edge coming out from under the deck is simply there.
        if (tier === "deck") return;
        const from =
          live.length > 1 && !docked
            ? STACKED_OFFSET
            : `${offscreen} scale(0.96)`;
        element.animate(
          reduced
            ? [{ opacity: 0 }, { opacity: 1 }]
            : [
                { opacity: 0, transform: from },
                { opacity: 1, transform: "none" },
              ],
          { duration: slide.duration, easing: slide.easing },
        );
        return;
      }
      // A folded card is a bare edge. Moving it would show it as an empty box,
      // so it takes its place at once under the card in front.
      if (tier === "deck") {
        element.getAnimations().forEach((animation) => {
          if (animation.id === "toast-flip") animation.cancel();
        });
        return;
      }
      const delta = before + current - top;
      if (!reduced && Math.abs(delta) > 0.5) {
        element.getAnimations().forEach((animation) => {
          if (animation.id === "toast-flip") animation.cancel();
        });
        const flip = element.animate(
          [{ translate: `0 ${delta}px` }, { translate: "0 0" }],
          { duration: enter.duration, easing: enter.easing },
        );
        flip.id = "toast-flip";
      } else if (reduced) {
        element.getAnimations().forEach((animation) => {
          if (animation.id === "toast-flip") animation.cancel();
        });
      }
      const card = element.firstElementChild;
      if (card && !reduced && tiers.current.get(notice.id) !== tier) {
        card.animate([{ opacity: 0.4 }, { opacity: 1 }], {
          duration: enter.duration,
          easing: enter.easing,
        });
      }
    });
    tops.current = nextTops;
    tiers.current = nextTiers;
  });

  const showMore = () => {
    setFoldedByUser(false);
    holdPinned(true);
    setTouched((count) => count + 1);
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    const [, next] = [...live].reverse();
    dismissNewestToast();
    // Keep keyboard focus useful: the next notice, else back where it came from.
    const target = next
      ? slots.current.get(next.id)?.querySelector<HTMLElement>(".toast-close")
      : null;
    if (target) target.focus();
    else if (returnFocus.current instanceof HTMLElement) {
      returnFocus.current.focus();
    }
  };

  // F6 hops between the page and the stack without stealing focus on arrival.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      // A surface with its own F6 loop (the Desktop WhatsApp tab) handled it.
      if (
        event.defaultPrevented ||
        event.key !== "F6" ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }
      const region = regionRef.current;
      if (!region) return;
      if (region.contains(document.activeElement)) {
        event.preventDefault();
        if (returnFocus.current instanceof HTMLElement) {
          returnFocus.current.focus();
        } else if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        return;
      }
      const first = region.querySelector<HTMLElement>(
        '.toast-slot[data-tier="front"]:not([data-closing="true"]) button',
      );
      if (!first) return;
      event.preventDefault();
      returnFocus.current = document.activeElement;
      first.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      {/* Plain live regions, no status or alert role: an always-present alert
          would be a second empty alert on every page and confuse pages and tests
          that look for their own. */}
      <div
        className="sr-only"
        data-toast-live="polite"
        aria-live="polite"
        aria-atomic="true"
      >
        <span key={polite.seq}>{polite.text}</span>
      </div>
      <div
        className="sr-only"
        data-toast-live="assertive"
        aria-live="assertive"
        aria-atomic="true"
      >
        <span key={assertive.seq}>{assertive.text}</span>
      </div>
      {items.length > 0 && (
        // The region only observes events from the buttons inside it.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Focus and Escape are tracked for the whole stack, not performed by the landmark.
        <section
          ref={regionRef}
          aria-label="Notifications"
          aria-keyshortcuts="F6"
          className="toast-region"
          data-docked={docked || undefined}
          onKeyDown={onKeyDown}
          onTouchEndCapture={() => {
            lastTouchEndRef.current = performance.now();
          }}
          onPointerDownCapture={() => setTouched((count) => count + 1)}
          onFocus={(event) => {
            // Only keyboard focus opens the deck; a tap on Close must not.
            if (!event.target.matches(":focus-visible")) return;
            // No related target means focus was moved here after its button
            // left, so the place to return to still stands.
            if (
              event.relatedTarget &&
              !regionRef.current?.contains(event.relatedTarget as Node)
            ) {
              returnFocus.current = event.relatedTarget;
            }
            holdFocus(true);
          }}
          onBlur={(event) => {
            if (
              !regionRef.current?.contains(event.relatedTarget as Node | null)
            ) {
              holdFocus(false);
            }
          }}
        >
          <div
            ref={stackRef}
            className="toast-stack"
            data-expanded={expanded}
            data-paused={paused}
          >
            <ol ref={listRef} className="toast-list" aria-label="Notifications">
              {placed.map(({ notice, tier, level }, index) => (
                <ToastCard
                  key={notice.id}
                  notice={notice}
                  docked={docked}
                  reduced={reduced}
                  tier={tier}
                  level={level}
                  zIndex={placed.length - index}
                  register={register}
                />
              ))}
            </ol>
            {hasDeck && (
              <div className="toast-footer">
                {expanded ? (
                  <>
                    {/* A list opened by hover or focus closes by leaving it. */}
                    {pinned && (
                      <Button
                        size="xs"
                        variant="outline"
                        aria-expanded="true"
                        onClick={() => {
                          holdPinned(false);
                          setFoldedByUser(true);
                        }}
                      >
                        Show less
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => toast.dismiss()}
                    >
                      Clear all
                    </Button>
                  </>
                ) : (
                  <Button
                    size="xs"
                    variant="outline"
                    aria-expanded="false"
                    aria-label={`Show ${hiddenCount} more notifications${
                      hiddenErrors > 0
                        ? `, including ${hiddenErrors} ${hiddenErrors === 1 ? "error" : "errors"}`
                        : ""
                    }`}
                    onClick={showMore}
                  >
                    +{hiddenCount} more
                    {hiddenErrors > 0 && (
                      <span className="toast-more-dot" aria-hidden="true" />
                    )}
                  </Button>
                )}
              </div>
            )}
          </div>
        </section>
      )}
    </>
  );
});
