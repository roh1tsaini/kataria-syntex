import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  CircleAlert,
  CircleCheck,
  Info,
  LoaderCircle,
  PencilLine,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { getMotionTiming, useLiveReducedMotion } from "@/ui/lib/motion";
import {
  dismissNewestToast,
  finishToastExit,
  MAX_VISIBLE_TOASTS,
  setToastPaused,
  toast,
  toastTimeLeft,
  useToastState,
  type ToastAction,
  type ToastId,
  type ToastKind,
  type ToastNotice,
} from "@/ui/components/toast-store";
import "./toast.css";

export { toast };

const ICONS: Record<ToastKind, LucideIcon> = {
  success: CircleCheck,
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
  update: PencilLine,
  loading: LoaderCircle,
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
/** Moving this far, or flicking this fast, to the right dismisses a notice. */
const SWIPE_DISTANCE = 72;
const SWIPE_VELOCITY = 0.5;
/** A mouse leaving the stack collapses it only after this pause. */
const LEAVE_DELAY = 150;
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

/** Remaining time is read once on mount: a bar that restarts on every render
 * would lie about how long a notice has left. */
function Countdown({ notice }: { notice: ToastNotice }) {
  const [elapsed] = useState(
    () => notice.duration - toastTimeLeft(notice.id, notice.duration),
  );
  return (
    <span className="toast-progress-track" aria-hidden="true">
      <span
        className="toast-progress"
        style={
          {
            "--toast-duration": `${notice.duration}ms`,
            animationDelay: `-${elapsed}ms`,
          } as CSSProperties
        }
      />
    </span>
  );
}

type CardProps = {
  notice: ToastNotice;
  tier: Tier;
  level: number;
  zIndex: number;
  register: (id: ToastId, element: HTMLLIElement | null) => void;
};

const ToastCard = memo(function ToastCard({
  notice,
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
  const countdown =
    tier === "front" &&
    !notice.closing &&
    Number.isFinite(notice.duration) &&
    notice.duration > 0;

  const onPointerDown = (event: ReactPointerEvent) => {
    // A mouse never swipes; touch and pen do. Vertical scrolling stays native.
    if (event.pointerType === "mouse" || tier !== "front") return;
    swipe.current = {
      x: event.clientX,
      y: event.clientY,
      at: event.timeStamp,
      active: false,
      moved: false,
    };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = swipe.current;
    const card = cardRef.current;
    if (!gesture || !card) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.active) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      gesture.active = true;
      try {
        card.setPointerCapture(event.pointerId);
      } catch {
        // The pointer already ended; the gesture simply stops tracking.
      }
      setToastPaused("drag", true);
    }
    // Pulling left meets resistance; only the dismiss direction moves freely.
    const x = dx > 0 ? dx : dx * 0.15;
    gesture.moved = true;
    card.style.translate = `${x}px 0`;
    card.style.opacity = String(1 - Math.min(Math.max(x, 0) / 240, 0.6));
  };
  const endSwipe = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = swipe.current;
    const card = cardRef.current;
    swipe.current = null;
    if (!gesture?.active || !card) return;
    setToastPaused("drag", false);
    const dx = event.clientX - gesture.x;
    const speed = dx / Math.max(event.timeStamp - gesture.at, 1);
    if (
      event.type !== "pointercancel" &&
      (dx > SWIPE_DISTANCE || speed > SWIPE_VELOCITY)
    ) {
      toast.dismiss(notice.id);
      return;
    }
    const timing = getMotionTiming("enter");
    card
      .animate(
        [
          { translate: card.style.translate, opacity: card.style.opacity },
          { translate: "0 0", opacity: "1" },
        ],
        { duration: timing.duration, easing: timing.easing },
      )
      .finished.catch(() => {});
    card.style.translate = "";
    card.style.opacity = "";
  };

  return (
    <li
      ref={(element) => register(notice.id, element)}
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
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endSwipe}
        onPointerCancel={endSwipe}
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
          {(notice.action || notice.secondaryAction) && (
            <div className="toast-actions">
              {notice.action && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => runAction(notice, notice.action!)}
                >
                  {notice.action.label}
                </Button>
              )}
              {notice.secondaryAction && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => runAction(notice, notice.secondaryAction!)}
                >
                  {notice.secondaryAction.label}
                </Button>
              )}
            </div>
          )}
        </div>
        <Button
          size="icon-xs"
          variant="ghost"
          shape="circle"
          className="toast-close"
          aria-label="Dismiss notification"
          onClick={() => toast.dismiss(notice.id)}
        >
          <X className="size-3.5" aria-hidden="true" />
        </Button>
        {countdown && (
          <Countdown key={`${notice.stamp}-${tier}`} notice={notice} />
        )}
      </div>
    </li>
  );
});

export function Toaster() {
  const { items, paused, polite, assertive } = useToastState();
  const reduced = useLiveReducedMotion();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  // "Show less" wins over hover and focus until the pointer and focus leave.
  const [foldedByUser, setFoldedByUser] = useState(false);
  const [touched, setTouched] = useState(0);
  const regionRef = useRef<HTMLElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const slots = useRef(new Map<ToastId, HTMLLIElement>());
  const tops = useRef(new Map<ToastId, number>());
  const tiers = useRef(new Map<ToastId, Tier>());
  const exiting = useRef(new Set<ToastId>());
  const returnFocus = useRef<Element | null>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const live = items.filter((notice) => !notice.closing);
  const hasDeck = live.length > MAX_VISIBLE_TOASTS;
  const expanded = hasDeck && !foldedByUser && (hover || focus || pinned);
  const placed = place(items, expanded);
  const hiddenCount = Math.max(live.length - MAX_VISIBLE_TOASTS, 0);
  const hiddenErrors = [...live]
    .reverse()
    .slice(MAX_VISIBLE_TOASTS)
    .filter((notice) => notice.kind === "error").length;

  useEffect(() => setToastPaused("pointer", hover), [hover]);
  useEffect(() => setToastPaused("focus", focus), [focus]);
  useEffect(() => setToastPaused("pinned", pinned), [pinned]);
  // Never leave a hold behind if the stack unmounts mid-hover.
  useEffect(
    () => () => {
      clearTimeout(leaveTimer.current);
      (["pointer", "focus", "pinned", "drag"] as const).forEach((reason) =>
        setToastPaused(reason, false),
      );
    },
    [],
  );
  // Removing the element under the pointer or focus sends no leave or blur
  // event, so a hold would stay on forever. Check the real state after changes.
  useEffect(() => {
    const region = regionRef.current;
    if (items.length === 0) {
      setHover(false);
      setFocus(false);
      setPinned(false);
      return;
    }
    if (focus && !region?.contains(document.activeElement)) setFocus(false);
    if (hover && !region?.matches(":hover")) setHover(false);
  }, [items, focus, hover]);
  useEffect(() => {
    if (!hasDeck) {
      setPinned(false);
      setFoldedByUser(false);
    }
  }, [hasDeck]);
  useEffect(() => {
    if (!hover && !focus) setFoldedByUser(false);
  }, [hover, focus]);
  useEffect(() => {
    if (!pinned) return;
    const timer = setTimeout(() => setPinned(false), PINNED_IDLE);
    return () => clearTimeout(timer);
  }, [pinned, touched]);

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
      tops.current.clear();
      tiers.current.clear();
      return;
    }
    const enter = getMotionTiming("enter");
    const slide = getMotionTiming("navigation");
    const leave = getMotionTiming("exit");
    const stackTop = stack.getBoundingClientRect().top;
    const scrolled = stack.scrollTop;

    // Leaving notices first: they stop taking space before anything is measured.
    slots.current.forEach((element, id) => {
      if (element.dataset.closing !== "true" || exiting.current.has(id)) return;
      exiting.current.add(id);
      const previous = tops.current.get(id);
      if (previous !== undefined) element.style.top = `${previous}px`;
      element.getAnimations().forEach((animation) => animation.cancel());
      const animation = element.animate(
        reduced
          ? [{ opacity: 1 }, { opacity: 0 }]
          : [
              { opacity: 1, transform: "none" },
              { opacity: 0, transform: OFFSCREEN },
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
      const element = slots.current.get(notice.id);
      if (!element || notice.closing) return;
      const current = translateY(element);
      const top =
        element.getBoundingClientRect().top - stackTop + scrolled - current;
      const before = tops.current.get(notice.id);
      nextTops.set(notice.id, top);
      nextTiers.set(notice.id, tier);

      if (before === undefined) {
        element.animate(
          reduced
            ? [{ opacity: 0 }, { opacity: 1 }]
            : [
                { opacity: 0, transform: `${OFFSCREEN} scale(0.96)` },
                { opacity: 1, transform: "none" },
              ],
          { duration: slide.duration, easing: slide.easing },
        );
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
        element.getAnimations().forEach((animation) => animation.cancel());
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
    clearTimeout(leaveTimer.current);
    setPinned(true);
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
      if (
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
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Hover, focus and Escape are tracked for the whole stack, not performed by the landmark.
        <section
          ref={regionRef}
          aria-label="Notifications"
          aria-keyshortcuts="F6"
          className="toast-region"
          onKeyDown={onKeyDown}
          onPointerEnter={(event) => {
            if (event.pointerType !== "mouse") return;
            clearTimeout(leaveTimer.current);
            setHover(true);
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== "mouse") return;
            clearTimeout(leaveTimer.current);
            leaveTimer.current = setTimeout(() => setHover(false), LEAVE_DELAY);
          }}
          onPointerDownCapture={() => setTouched((count) => count + 1)}
          onFocus={(event) => {
            // Only keyboard focus opens the deck; a tap on Close must not.
            if (!event.target.matches(":focus-visible")) return;
            if (
              !regionRef.current?.contains(event.relatedTarget as Node | null)
            ) {
              returnFocus.current = event.relatedTarget;
            }
            setFocus(true);
          }}
          onBlur={(event) => {
            if (
              !regionRef.current?.contains(event.relatedTarget as Node | null)
            ) {
              setFocus(false);
            }
          }}
        >
          <div
            ref={stackRef}
            className="toast-stack"
            data-expanded={expanded}
            data-paused={paused}
          >
            <ol className="toast-list" aria-label="Notifications">
              {placed.map(({ notice, tier, level }, index) => (
                <ToastCard
                  key={notice.id}
                  notice={notice}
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
                    <Button
                      size="xs"
                      variant="outline"
                      aria-expanded="true"
                      onClick={() => {
                        setPinned(false);
                        setFoldedByUser(true);
                      }}
                    >
                      Show less
                    </Button>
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
}
