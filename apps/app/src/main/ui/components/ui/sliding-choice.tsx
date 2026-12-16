import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { cn } from "@/ui/lib/cn";
import { getMotionTiming, useLiveReducedMotion } from "@/ui/lib/motion";

/** A box measured inside the group, so page scroll cannot shift it. */
export type LocalRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

type Measurable = {
  getBoundingClientRect(): {
    left: number;
    top: number;
    width: number;
    height: number;
  };
};

/** Below this, two boxes are the same box and there is no motion to draw. */
const SAME_BOX_PX = 0.5;

/** The pill's resting transform, kept explicit so the end state composites. */
export const SLIDING_CHOICE_REST_TRANSFORM = "translate3d(0, 0, 0) scale(1, 1)";

/**
 * `element`'s box in `container`'s coordinates. Subtracting the group's own
 * viewport origin keeps the slide immune to a page scroll, a scrollbar
 * appearing or any layout shift above the group: those move both boxes by the
 * same amount. A node React has already detached measures 0 by 0 and yields
 * null instead of a bogus rect.
 */
export function relativeLocalRect(
  element: Measurable,
  container: Measurable,
): LocalRect | null {
  const box = element.getBoundingClientRect();
  const origin = container.getBoundingClientRect();
  if (
    box.width <= 0 ||
    box.height <= 0 ||
    origin.width <= 0 ||
    origin.height <= 0
  ) {
    return null;
  }
  return {
    left: box.left - origin.left,
    top: box.top - origin.top,
    width: box.width,
    height: box.height,
  };
}

/**
 * The transform that puts the new pill exactly over the old one, or null when
 * the two boxes already match and there is nothing to slide.
 */
export function slidingTransform(
  previous: LocalRect | null,
  next: LocalRect | null,
): string | null {
  if (!previous || !next) return null;
  const dx = previous.left - next.left;
  const dy = previous.top - next.top;
  if (
    Math.abs(dx) < SAME_BOX_PX &&
    Math.abs(dy) < SAME_BOX_PX &&
    Math.abs(previous.width - next.width) < SAME_BOX_PX &&
    Math.abs(previous.height - next.height) < SAME_BOX_PX
  ) {
    return null;
  }
  const scaleX = previous.width / next.width;
  const scaleY = previous.height / next.height;
  return `translate3d(${dx}px, ${dy}px, 0) scale(${scaleX}, ${scaleY})`;
}

/**
 * Keeps the last known box when a fresh measurement is missing. React detaches
 * the outgoing pill before the incoming one is measured, and a detached node
 * reports 0 by 0, so an unmeasurable read must never replace a valid box.
 */
export function retainLocalRect(
  current: LocalRect | null,
  measured: LocalRect | null,
): LocalRect | null {
  return measured ?? current;
}

type IndicatorState = {
  /** The group root, the origin every measurement is taken against. */
  container: HTMLDivElement | null;
  /** The choice that currently owns the pill. */
  element: HTMLSpanElement | null;
  /** Last known local box of that pill. */
  rect: LocalRect | null;
  animation: Animation | null;
  playFrame: number;
};

const IndicatorContext = createContext<RefObject<IndicatorState> | null>(null);

/** Stops a pending play frame and any running slide in one step. */
function stopSlide(group: IndicatorState) {
  if (group.playFrame) {
    cancelAnimationFrame(group.playFrame);
    group.playFrame = 0;
  }
  group.animation?.cancel();
  group.animation = null;
}

/**
 * Undoes one effect run's own scheduling, and only that run's: the group may
 * already be playing another choice's slide, whose frame and animation must
 * keep running. Scoping by identity makes a cleanup safe whatever order React
 * runs it in.
 *
 * Exported for its unit test, which drives it with fake frames.
 */
export function releaseSlide(
  group: { playFrame: number; animation: Animation | null },
  frame: number,
  animation: Animation,
) {
  if (group.playFrame === frame) {
    cancelAnimationFrame(frame);
    group.playFrame = 0;
  }
  if (group.animation === animation) {
    group.animation = null;
    animation.cancel();
  }
}

/** Re-reads the pill's local box while it is attached and laid out. */
function refreshRect(group: IndicatorState) {
  const { container, element } = group;
  if (!container || !element) return;
  group.rect = retainLocalRect(
    group.rect,
    relativeLocalRect(element, container),
  );
}

export function SlidingChoiceGroup({
  children,
  className,
  onPointerDownCapture,
  ...props
}: ComponentProps<"div">) {
  const state = useRef<IndicatorState>({
    container: null,
    element: null,
    rect: null,
    animation: null,
    playFrame: 0,
  });
  const setContainer = useCallback((node: HTMLDivElement | null) => {
    state.current.container = node;
    if (!node) stopSlide(state.current);
  }, []);
  // A tap is the exact moment a baseline is needed, and the pill is attached
  // and laid out then, even mid-slide or after the page moved around it.
  const handlePointerDownCapture = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      refreshRect(state.current);
      onPointerDownCapture?.(event);
    },
    [onPointerDownCapture],
  );
  // A resized window changes the settled pill's local box without another
  // activation to measure it, so the baseline is re-read there too.
  useEffect(() => {
    const onResize = () => refreshRect(state.current);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return (
    <IndicatorContext.Provider value={state}>
      <div
        ref={setContainer}
        data-slot="sliding-choice-group"
        className={cn("relative", className)}
        {...props}
        onPointerDownCapture={handlePointerDownCapture}
      >
        {children}
      </div>
    </IndicatorContext.Provider>
  );
}

export function SlidingChoiceIndicator({
  active,
  className,
}: {
  active: boolean;
  className?: string;
}) {
  const state = useContext(IndicatorContext);
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useLiveReducedMotion();
  const setElement = useCallback(
    (element: HTMLSpanElement | null) => {
      const group = state?.current;
      const leaving = ref.current;
      // The pill leaves the tree before its replacement is measured, so keep
      // the box it was last seen at, mid-slide coordinates included.
      if (!element && group && leaving && group.element === leaving) {
        group.rect = retainLocalRect(
          group.rect,
          group.container ? relativeLocalRect(leaving, group.container) : null,
        );
      }
      ref.current = element;
    },
    [state],
  );
  useLayoutEffect(() => {
    const element = ref.current;
    const group = state?.current;
    if (!group || !active || !element) return;
    // React may replay this effect for the same node; only a different choice
    // starts a slide.
    if (group.element === element) {
      if (reduced) stopSlide(group);
      return;
    }
    const next = group.container
      ? relativeLocalRect(element, group.container)
      : null;
    const previous = group.rect;
    group.element = element;
    stopSlide(group);
    // The settled box is saved before any animation exists, so an interrupted
    // slide still leaves a usable baseline behind.
    if (next) group.rect = next;
    const from = slidingTransform(previous, next);
    // The tactile step: the pill lands on its resting box with one small
    // overshoot instead of sliding flat, and reduced motion removes the whole
    // slide through the same check below.
    const timing = getMotionTiming("spring");
    if (reduced || !from || timing.duration <= 0) return;
    const animation = element.animate(
      [
        { transformOrigin: "top left", transform: from },
        {
          transformOrigin: "top left",
          transform: SLIDING_CHOICE_REST_TRANSFORM,
        },
      ],
      { duration: timing.duration, easing: timing.easing, fill: "backwards" },
    );
    // Switching List to Board commits a whole board in the same frame, which
    // can outlast part of the slide. Holding the first keyframe keeps the pill
    // at the old choice's box until the play frame after layout.
    animation.pause();
    animation.currentTime = 0;
    group.animation = animation;
    animation.onfinish = () => {
      if (group.animation === animation) group.animation = null;
      if (next) group.rect = next;
      animation.cancel();
    };
    animation.oncancel = () => {
      if (group.animation === animation) group.animation = null;
    };
    const frame = requestAnimationFrame(() => {
      group.playFrame = 0;
      if (group.animation === animation) animation.play();
    });
    group.playFrame = frame;
    // Unmounting (or leaving this choice) drops this run's pending play frame
    // and animation instead of leaving them to fire on a detached pill.
    return () => releaseSlide(group, frame, animation);
  }, [active, reduced, state]);
  if (!active) return null;
  return (
    <span
      ref={setElement}
      data-slot="sliding-choice-indicator"
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 rounded-[inherit] border border-(--control-border) bg-clip-padding bg-(--sliding-thumb)",
        className,
      )}
    />
  );
}
