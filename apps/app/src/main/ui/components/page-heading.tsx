import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { getMotionTiming, useLiveReducedMotion } from "@/ui/lib/motion";

type PageHeading = { element: HTMLHeadingElement; title: string };
type ScrolledTitle = { heading: PageHeading; collapsed: boolean };
const HeadingContext = createContext<PageHeading | null>(null);
const RegisterHeadingContext = createContext<
  ((heading: PageHeading) => () => void) | null
>(null);

export function PageHeadingProvider({ children }: { children: ReactNode }) {
  // Work pages nest inside one shell page; the top of the stack owns the
  // floating phone title. Closing a nested page restores its parent's.
  const [stack, setStack] = useState<PageHeading[]>([]);
  const register = useCallback((next: PageHeading) => {
    setStack((current) => [...current.filter((h) => h !== next), next]);
    return () =>
      setStack((current) => current.filter((heading) => heading !== next));
  }, []);
  const heading = stack.at(-1) ?? null;

  return (
    <RegisterHeadingContext.Provider value={register}>
      <HeadingContext.Provider value={heading}>
        {children}
      </HeadingContext.Provider>
    </RegisterHeadingContext.Provider>
  );
}

export function usePageHeading(
  title: string,
  forwardedRef?: Ref<HTMLHeadingElement>,
) {
  const register = useContext(RegisterHeadingContext);
  return useCallback(
    (element: HTMLHeadingElement | null) => {
      if (!element) return;
      const cleanup =
        typeof forwardedRef === "function" ? forwardedRef(element) : undefined;
      if (forwardedRef && typeof forwardedRef !== "function") {
        forwardedRef.current = element;
      }
      const unregister = register?.({ element, title });
      return () => {
        unregister?.();
        if (cleanup) cleanup();
        else if (typeof forwardedRef === "function") forwardedRef(null);
        else if (forwardedRef) forwardedRef.current = null;
      };
    },
    [forwardedRef, register, title],
  );
}

/** A point the decorative heading copy flies between, in viewport pixels. */
type MorphSpot = { x: number; y: number; scale: number };

/** One flight of the copy, kept so it can be reversed mid-air or torn down. */
type MorphFlight = {
  ghost: HTMLSpanElement;
  motion: Animation;
  topic: HTMLElement;
  heading: HTMLHeadingElement;
  /** An undock hands the heading back the moment the copy lands on it. */
  undock: boolean;
  stopped: boolean;
};

/** All layout and computed-style readings needed to launch a heading flight. */
type MorphMeasurement = {
  fontSize: number;
  fontFamily: string;
  fontWeight: string;
  letterSpacing: string;
  lineHeight: string;
  maxWidth: number;
  scale: number;
  pill: { x: number; y: number };
  lineSpot: MorphSpot;
};

/**
 * Collects every geometry and style read for a heading morph in one pass,
 * before any DOM mutation or ghost insertion happens.
 */
function measureMorph(
  heading: PageHeading,
  topic: HTMLElement,
  bar: HTMLElement,
): MorphMeasurement | null {
  if (topic.offsetWidth === 0) return null;
  const headingStyles = getComputedStyle(heading.element);
  const pillStyles = getComputedStyle(topic);
  const barStyles = getComputedStyle(bar);
  const barRect = bar.getBoundingClientRect();

  const pillFont = Number.parseFloat(pillStyles.fontSize) || 16;
  const headingFont = Number.parseFloat(headingStyles.fontSize) || pillFont;
  const fontSize = Math.min(headingFont, pillFont * 2);
  const scale = pillFont / fontSize;
  const inner =
    topic.clientWidth -
    (Number.parseFloat(pillStyles.paddingLeft) || 0) -
    (Number.parseFloat(pillStyles.paddingRight) || 0);
  const maxWidth = Math.max(inner, 0) / scale;

  // The heading's own first line box: where a dock starts and an undock lands.
  // A fast fling leaves the heading far above the header, so a line that has
  // already passed the header launches from just under its bottom edge.
  const range = document.createRange();
  range.selectNodeContents(heading.element);
  const rects = Array.from(range.getClientRects()).filter(
    (rect) => rect.width > 0 && rect.height > 0,
  );
  const box = rects[0] ?? heading.element.getBoundingClientRect();
  const launch = barRect.bottom - Math.min(box.height / 2, 16);
  const centre = box.top + box.height / 2;
  const line = {
    x: box.left + box.width / 2,
    y: centre < launch ? launch : centre,
    left: box.left,
  };

  // Estimate the single-line ghost width strictly from the already-read range
  // rects so launching the flight needs no second layout pass after mount.
  const unwrappedWidth =
    rects.length > 0
      ? rects.reduce((sum, rect) => sum + rect.width, 0)
      : box.width;
  const estimatedWidth = Math.min(
    unwrappedWidth * (fontSize / headingFont),
    maxWidth,
  );

  // The pill's settled centre. The header never transforms, and `offsetLeft`
  // and friends are its own layout, so a pill still blooming at scale(0.92)
  // lands the copy on the label instead of on a mid-transition box.
  let pill: { x: number; y: number };
  if (topic.offsetParent === bar) {
    const borderLeft = Number.parseFloat(barStyles.borderLeftWidth) || 0;
    const borderTop = Number.parseFloat(barStyles.borderTopWidth) || 0;
    pill = {
      x: barRect.left + borderLeft + topic.offsetLeft + topic.offsetWidth / 2,
      y: barRect.top + borderTop + topic.offsetTop + topic.offsetHeight / 2,
    };
  } else {
    const rect = topic.getBoundingClientRect();
    pill = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  // A heading that wraps at 320px/150% starts at the gutter, and its own first
  // line is narrower than the copy: centring the copy on that line would push
  // its leading edge past the screen. Held behind the gutter, a wrapped heading
  // launches flush with it; a single-line one is already centred further in, so
  // `Math.max` leaves it untouched.
  const lineSpot: MorphSpot = {
    x: Math.max(line.x, line.left + estimatedWidth / 2),
    y: line.y,
    scale: 1,
  };

  return {
    fontSize,
    fontFamily: headingStyles.fontFamily,
    fontWeight: headingStyles.fontWeight,
    letterSpacing: headingStyles.letterSpacing,
    lineHeight: headingStyles.lineHeight,
    maxWidth,
    scale,
    pill,
    lineSpot,
  };
}

/**
 * Where a flight is drawn right now, so a rapid down-up-down starts the
 * reverse leg from its live mid-air position instead of snapping home.
 */
function liveSpot(flight: MorphFlight): MorphSpot | null {
  const width = flight.ghost.offsetWidth;
  const rect = flight.ghost.getBoundingClientRect();
  if (!width || !rect.width) return null;
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
    scale: rect.width / width,
  };
}

/** Hides the real heading while the pill stands in for it on phone. */
function setDocked(element: HTMLHeadingElement, docked: boolean) {
  if (docked) element.dataset.headingDocked = "true";
  else delete element.dataset.headingDocked;
}

/** Ends a flight at once, handing the pill and the heading back to the page. */
function stopMorph(flight: MorphFlight, releaseHeading: boolean) {
  if (flight.stopped) return;
  flight.stopped = true;
  flight.motion.cancel();
  flight.ghost.remove();
  flight.topic.removeAttribute("data-morphing");
  if (releaseHeading) setDocked(flight.heading, false);
}

/**
 * The live flight's own teardown, held at module scope so the shell can end a
 * stray copy. Opening the menu or starting an edge swipe cancels it here, off
 * the render path, and nothing re-renders.
 */
let cancelLiveMorph: (() => void) | null = null;

/** Ends a heading flight still in the air, with nothing re-rendered. */
export function cancelScrolledPageTitleMorph() {
  cancelLiveMorph?.();
}

/**
 * Mounts the heading copy inside the mobile shell header (never `document.body`)
 * and flies it with zero post-mount layout reads.
 */
function launchMorph({
  heading,
  topic,
  host,
  measurement,
  undock,
  from,
  timing,
}: {
  heading: PageHeading;
  topic: HTMLElement;
  host: HTMLElement;
  measurement: MorphMeasurement;
  undock: boolean;
  from: MorphSpot | null;
  timing: { duration: number; easing: string };
}): MorphFlight | null {
  const ghost = document.createElement("span");
  if (typeof ghost.animate !== "function") return null;
  ghost.className = "shell-page-topic-morph-ghost";
  ghost.setAttribute("aria-hidden", "true");
  ghost.textContent = heading.title;
  ghost.style.fontSize = `${measurement.fontSize}px`;
  ghost.style.fontFamily = measurement.fontFamily;
  ghost.style.fontWeight = measurement.fontWeight;
  ghost.style.letterSpacing = measurement.letterSpacing;
  ghost.style.lineHeight = measurement.lineHeight;
  ghost.style.maxWidth = `${measurement.maxWidth}px`;
  host.append(ghost);

  // `translate(-50%, -50%)` centres the ghost on each target point in CSS, so
  // the flight never forces a second layout read after mounting the ghost.
  const frame = (spot: MorphSpot) =>
    `translate3d(${spot.x}px, ${spot.y}px, 0) translate(-50%, -50%) scale(${spot.scale})`;
  const pillSpot: MorphSpot = {
    x: measurement.pill.x,
    y: measurement.pill.y,
    scale: measurement.scale,
  };
  const start: MorphSpot = from ?? (undock ? pillSpot : measurement.lineSpot);
  const end: MorphSpot = undock ? measurement.lineSpot : pillSpot;
  let motion: Animation;
  try {
    motion = ghost.animate(
      [
        { transform: frame(start), opacity: 1 },
        { transform: frame(end), opacity: 1 },
      ],
      { duration: timing.duration, easing: timing.easing, fill: "both" },
    );
  } catch {
    // The caller falls back to the settled state when no flight can run.
    ghost.remove();
    return null;
  }
  // The pill keeps its fill and bloom while pausing live backdrop blur until
  // the copy lands; meanwhile the real heading steps behind the pill.
  setDocked(heading.element, true);
  topic.dataset.morphing = "true";
  const flight: MorphFlight = {
    ghost,
    motion,
    topic,
    heading: heading.element,
    undock,
    stopped: false,
  };
  const land = () => stopMorph(flight, undock);
  void motion.finished.then(land, land);
  return flight;
}

export function ScrolledPageTitle({ active }: { active: boolean }) {
  const heading = useContext(HeadingContext);
  const topicRef = useRef<HTMLParagraphElement>(null);
  const flightRef = useRef<MorphFlight | null>(null);
  const previousRef = useRef<ScrolledTitle | null>(null);
  /** The heading this pill last stood in for, so unmount can release it. */
  const ownedRef = useRef<PageHeading | null>(null);
  const [state, setState] = useState<ScrolledTitle | null>(null);
  const reduced = useLiveReducedMotion();

  useEffect(() => {
    if (!active || !heading) return;
    const root = heading.element.closest(".shell-scroll");
    const bar = topicRef.current?.closest("header");
    if (!root || !bar) return;

    let observer: IntersectionObserver | undefined;
    let observedInset: number | undefined;
    const observeHeading = () => {
      const inset = bar.getBoundingClientRect().height;
      if (inset === observedInset) return;
      observedInset = inset;
      observer?.disconnect();
      observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry) return;
          const collapsed =
            !entry.isIntersecting &&
            entry.boundingClientRect.bottom <=
              (entry.rootBounds?.top ?? root.getBoundingClientRect().top);
          setState((current) =>
            current?.heading === heading && current.collapsed === collapsed
              ? current
              : { heading, collapsed },
          );
        },
        { root, rootMargin: `-${inset}px 0px 0px 0px` },
      );
      observer.observe(heading.element);
    };

    observeHeading();
    const resize = new ResizeObserver(observeHeading);
    resize.observe(bar);
    return () => {
      observer?.disconnect();
      resize.disconnect();
    };
  }, [active, heading]);

  const visible = Boolean(
    active && heading && state?.heading === heading && state.collapsed,
  );

  // The pill takes the title over where the heading left it and gives it back
  // where it returns: all geometry and style reads happen first, followed by
  // all DOM writes, so crossing the scroll threshold never thrashes layout.
  useLayoutEffect(() => {
    const previous = previousRef.current;
    previousRef.current =
      active && heading ? { heading, collapsed: visible } : null;
    if (heading) ownedRef.current = heading;

    const topic = topicRef.current;
    const bar = topic ? topic.closest(".mobile-shell-header") : null;
    const live = flightRef.current;
    const unchanged =
      previous === null ||
      previous.heading !== heading ||
      previous.collapsed === visible;
    const skipMorph =
      !active ||
      !heading ||
      !topic ||
      !(bar instanceof HTMLElement) ||
      unchanged ||
      reduced ||
      // Search owns the header: its own morph is the only one that runs.
      bar.dataset.searchOpen === "true";

    // Phase 1: READ ALL geometry and computed styles before any DOM mutation.
    const timing = skipMorph
      ? null
      : getMotionTiming(visible ? "enter" : "exit");
    const canMorph = !skipMorph && timing !== null && timing.duration > 0;
    const carried = canMorph && live ? liveSpot(live) : null;
    const measurement =
      canMorph && heading && topic && bar instanceof HTMLElement
        ? measureMorph(heading, topic, bar)
        : null;

    // Phase 2: WRITE ALL DOM updates with zero further layout reads.
    // A new page owns the heading now, so the outgoing one gets its text back.
    if (previous && previous.heading !== heading) {
      setDocked(previous.heading.element, false);
    }
    flightRef.current = null;
    if (live) stopMorph(live, !visible);

    // Without a flight the heading simply follows the pill: tucked away while
    // the pill stands in for it, and back the moment it scrolls in again.
    const rest = () => {
      topic?.removeAttribute("data-morphing");
      if (heading) setDocked(heading.element, visible);
    };

    if (
      !measurement ||
      !heading ||
      !topic ||
      !(bar instanceof HTMLElement) ||
      !timing
    ) {
      rest();
      return;
    }

    const flight = launchMorph({
      heading,
      topic,
      host: bar,
      measurement,
      undock: !visible,
      from: carried,
      timing,
    });
    if (flight) flightRef.current = flight;
    else rest();
  }, [active, heading, visible, reduced]);

  useEffect(
    () => () => {
      const live = flightRef.current;
      flightRef.current = null;
      if (live) stopMorph(live, true);
      // A flight that already landed still left the heading hidden behind a
      // pill that leaves with this component, so the release never depends on
      // a live flight: the two flags go back unconditionally, here.
      const owned = ownedRef.current;
      if (owned) setDocked(owned.element, false);
      topicRef.current?.removeAttribute("data-morphing");
    },
    [],
  );

  // The shell's drawer opens over the ghost's layer, so it cancels a live
  // flight through this one hook. It reads the ref, so a Menu tap or an edge
  // swipe never re-renders the shell or this heading. A cancelled undock was
  // already handing the heading back, so it releases `data-heading-docked` and
  // the real `<h1>` appears; a cancelled dock is still hiding it behind the
  // pill, so it keeps the heading docked and the pill's own words stay.
  useEffect(() => {
    const cancel = () => {
      const live = flightRef.current;
      if (!live) return;
      flightRef.current = null;
      stopMorph(live, live.undock);
    };
    cancelLiveMorph = cancel;
    return () => {
      if (cancelLiveMorph === cancel) cancelLiveMorph = null;
    };
  }, []);

  return (
    <p
      ref={topicRef}
      className="shell-page-topic"
      data-visible={visible ? "true" : "false"}
      aria-hidden="true"
      title={heading?.title}
    >
      <span className="shell-page-topic-label">{heading?.title}</span>
    </p>
  );
}
