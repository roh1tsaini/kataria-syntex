import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { getMotionTiming, useLiveReducedMotion } from "@/ui/lib/motion";

type PageHeading = { element: HTMLHeadingElement; title: string };
type ScrolledTitle = { heading: PageHeading; collapsed: boolean };
/** Element registration and title updates stay separate: a title change must
 *  never unregister and re-push an already-mounted heading to the top. */
type HeadingRegistry = {
  register: (element: HTMLHeadingElement) => () => void;
  update: (element: HTMLHeadingElement, title: string) => void;
};
const HeadingContext = createContext<PageHeading | null>(null);
const RegisterHeadingContext = createContext<HeadingRegistry | null>(null);

export function PageHeadingProvider({ children }: { children: ReactNode }) {
  // Work pages nest inside one shell page; the top of the stack owns the
  // floating phone title. Closing a nested page restores its parent's.
  const [stack, setStack] = useState<PageHeading[]>([]);
  const register = useCallback((element: HTMLHeadingElement) => {
    setStack((current) => [
      ...current.filter((heading) => heading.element !== element),
      { element, title: "" },
    ]);
    return () =>
      setStack((current) =>
        current.filter((heading) => heading.element !== element),
      );
  }, []);
  const update = useCallback((element: HTMLHeadingElement, title: string) => {
    setStack((current) => {
      const index = current.findIndex((heading) => heading.element === element);
      if (index < 0 || current[index].title === title) return current;
      const next = current.slice();
      next[index] = { element, title };
      return next;
    });
  }, []);
  const registry = useMemo(() => ({ register, update }), [register, update]);
  const heading = stack.at(-1) ?? null;

  return (
    <RegisterHeadingContext.Provider value={registry}>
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
  const registry = useContext(RegisterHeadingContext);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const titleRef = useRef(title);
  // The header answers its own layout from attributes, never from a `:has()`
  // on the frame, which would re-check the header on every DOM change.
  // `PageHeader` renders the action cell and the description beside this
  // heading, so the heading states what its header holds on every commit.
  useLayoutEffect(() => {
    const header = headingRef.current?.closest<HTMLElement>(".page-header");
    if (!header) return;
    const action = header.querySelector(".page-header-action");
    setHeaderFlag(
      header,
      "data-has-action",
      (action?.childElementCount ?? 0) > 0,
    );
    setHeaderFlag(
      header,
      "data-has-description",
      header.querySelector(".page-description") !== null,
    );
  });
  // The ref callback answers mounting only: `title` is read through a ref and
  // pushed into the existing stack entry by the layout effect below, so a
  // background header renaming itself never steals the pill from an open child.
  useLayoutEffect(() => {
    titleRef.current = title;
    const element = headingRef.current;
    if (element) registry?.update(element, title);
  }, [title, registry]);
  return useCallback(
    (element: HTMLHeadingElement | null) => {
      if (!element) return;
      headingRef.current = element;
      const cleanup =
        typeof forwardedRef === "function" ? forwardedRef(element) : undefined;
      if (forwardedRef && typeof forwardedRef !== "function") {
        forwardedRef.current = element;
      }
      const unregister = registry?.register(element);
      registry?.update(element, titleRef.current);
      return () => {
        headingRef.current = null;
        unregister?.();
        if (cleanup) cleanup();
        else if (typeof forwardedRef === "function") forwardedRef(null);
        else if (forwardedRef) forwardedRef.current = null;
      };
    },
    [forwardedRef, registry],
  );
}

/** Writes one header flag only when it changed, so a repeated commit never
 *  rewrites an attribute the browser already holds. */
function setHeaderFlag(header: HTMLElement, name: string, on: boolean) {
  if (on) {
    if (header.getAttribute(name) !== "true") header.setAttribute(name, "true");
    return;
  }
  if (header.hasAttribute(name)) header.removeAttribute(name);
}

/** A point the decorative heading copy flies between, in viewport pixels.
 *  A reversal also carries the live text metrics it was caught at, so the
 *  reverse leg continues from them instead of snapping to a keyframe. */
type MorphSpot = {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  letterSpacing?: string;
  maxWidth?: string;
};

/** One flight of the copy, kept so it can be reversed mid-air or torn down. */
type MorphFlight = {
  ghost: HTMLSpanElement;
  motion: Animation;
  /** Compositor scroll tracker keeping an undocking copy locked to `<h1>`. */
  track: Animation | null;
  topic: HTMLElement;
  heading: HTMLHeadingElement;
  /** An undock hands the heading back the moment the copy lands on it. */
  undock: boolean;
  stopped: boolean;
};

type ScrollTimelineOptions = {
  source: Element;
  axis?: "block" | "inline" | "x" | "y";
};

type ScrollTimelineConstructor = new (
  options: ScrollTimelineOptions,
) => AnimationTimeline;

type ScrollKeyframeOptions = KeyframeAnimationOptions & {
  timeline: AnimationTimeline;
  rangeStart?: string;
  rangeEnd?: string;
};

/**
 * Creates a block-axis `ScrollTimeline` when the engine supports CSS/WAAPI
 * scroll-driven animations, so an undocking copy rides the compositor scroll
 * layer with zero scroll listeners.
 */
function createScrollTimeline(source: Element): AnimationTimeline | null {
  const candidate = Reflect.get(globalThis, "ScrollTimeline");
  if (typeof candidate !== "function") return null;
  try {
    const Ctor = candidate as ScrollTimelineConstructor;
    return new Ctor({ source, axis: "block" });
  } catch {
    return null;
  }
}

/** The text styles a heading keeps until the window or the text size changes. */
type HeadingText = {
  fontFamily: string;
  fontWeight: string;
  fontSize: number;
  letterSpacing: string;
  lineHeight: string;
  stamp: string;
};

/** One cache per heading element, so crossing the scroll threshold twice on the
 *  same page reads no computed style at all. */
const headingText = new WeakMap<HTMLElement, HeadingText>();

/** A key that changes whenever the heading's text size can change. */
function textStamp(): string {
  const scale =
    document.documentElement.style.getPropertyValue("--text-scale") || "";
  return `${window.innerWidth}x${window.innerHeight}:${scale}`;
}

/** The heading's immutable text styles, read once per window size. */
function readHeadingText(element: HTMLElement): HeadingText {
  const stamp = textStamp();
  const cached = headingText.get(element);
  if (cached && cached.stamp === stamp) return cached;
  const styles = getComputedStyle(element);
  const next: HeadingText = {
    fontFamily: styles.fontFamily,
    fontWeight: styles.fontWeight,
    fontSize: Number.parseFloat(styles.fontSize) || 16,
    letterSpacing: styles.letterSpacing,
    lineHeight: styles.lineHeight,
    stamp,
  };
  headingText.set(element, next);
  return next;
}

/** All layout and computed-style readings needed to launch a heading flight. */
type MorphMeasurement = {
  fontSize: number;
  fontFamily: string;
  fontWeight: string;
  letterSpacing: string;
  lineHeight: string;
  maxWidth: number;
  /** The ghost's width at the heading end: the heading's own box, never cut. */
  headingMaxWidth: number;
  scaleX: number;
  scaleY: number;
  /** Tracking, in pixels, that lands the copy on the pill label's width. */
  trackingAdjust: number;
  wrapped: boolean;
  pill: { x: number; y: number };
  lineSpot: MorphSpot;
  scroll: { root: HTMLElement; top: number; max: number } | null;
  scrollHost: { element: HTMLElement; left: number; top: number } | null;
};

/**
 * Collects every geometry and style read for a heading morph in one pass,
 * before any DOM mutation or ghost insertion happens.
 */
function measureMorph(
  heading: PageHeading,
  topic: HTMLElement,
  bar: HTMLElement,
  undock: boolean,
): MorphMeasurement | null {
  if (topic.offsetWidth === 0) return null;
  const text = readHeadingText(heading.element);
  const pillStyles = getComputedStyle(topic);
  const barStyles = getComputedStyle(bar);
  const barRect = bar.getBoundingClientRect();

  const pillFont = Number.parseFloat(pillStyles.fontSize) || 16;
  const headingFont = text.fontSize || pillFont;
  const fontSize = Math.min(headingFont, pillFont * 2);
  const scaleY = pillFont / fontSize;
  const inner =
    topic.clientWidth -
    (Number.parseFloat(pillStyles.paddingLeft) || 0) -
    (Number.parseFloat(pillStyles.paddingRight) || 0);
  const maxWidth = Math.max(inner, 0) / scaleY;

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

  // The heading's own line boxes: single-line headings morph cleanly in both
  // directions; a multi-line wrapped heading cannot expand back from a
  // single-line truncated pill without snapping, so its undock lets the pill
  // fade out while the wrapped heading scrolls smoothly back in.
  const range = document.createRange();
  range.selectNodeContents(heading.element);
  const rects = Array.from(range.getClientRects()).filter(
    (rect) => rect.width > 0 && rect.height > 0,
  );
  const wrapped = rects.length > 1;
  if (undock && wrapped) return null;

  const box = rects[0] ?? heading.element.getBoundingClientRect();
  const centre = box.top + box.height / 2;
  // Launch from the heading's live centre whenever it is still below the
  // pill's axis so slow scrolling never jumps backwards down. Only a fast
  // fling (or a wrapped heading whose first line is already above the pill)
  // launches from the band just below the header edge.
  const flingLaunch = Math.max(
    pill.y + 8,
    barRect.bottom - Math.min(box.height / 2, 16),
  );
  const lineY = undock
    ? centre
    : !wrapped && centre >= pill.y
      ? centre
      : flingLaunch;
  const line = {
    x: box.left + box.width / 2,
    y: lineY,
    left: box.left,
  };

  // Variable fonts (Inter Variable) widen glyphs slightly at smaller optical
  // sizes, so scaling the 28px heading uniformly to 15px lands narrower than
  // the real 15px pill label and snaps wider on handoff. The copy is scaled
  // uniformly, because a per-axis `scaleX` distorts every glyph; the few pixels
  // of width are recovered from tracking instead, which never reshapes a glyph.
  const label = topic.querySelector<HTMLElement>(".shell-page-topic-label");
  const labelWidth = label ? label.offsetWidth : 0;
  const truncated = label ? label.scrollWidth > label.clientWidth + 1 : false;
  const scaleX = scaleY;
  let trackingAdjust = 0;
  if (!wrapped && !truncated && labelWidth > 0 && box.width > 0) {
    const expectedWidth = box.width * (fontSize / headingFont);
    const gaps = Math.max(heading.title.length - 1, 1);
    if (expectedWidth > 0)
      trackingAdjust = (labelWidth / scaleY - expectedWidth) / gaps;
  }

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

  // The ghost matches <h1> pixel-for-pixel at the heading end: a single-line
  // heading keeps its whole scaled width instead of the pill's narrower inner
  // width, which clipped its last glyphs. A wrapped heading keeps the pill
  // width, so the copy fading in over its first line never leaves the screen.
  const headingMaxWidth = wrapped
    ? maxWidth
    : Math.max(Math.ceil(box.width * (fontSize / headingFont)) + 1, maxWidth);

  // A heading that wraps at 320px/150% starts at the gutter, and its own first
  // line is narrower than the copy: centring the copy on that line would push
  // its leading edge past the screen. Held behind the gutter, a wrapped heading
  // launches flush with it; a single-line heading is centred on its exact box.
  const lineSpot: MorphSpot = {
    x: wrapped ? Math.max(line.x, line.left + estimatedWidth / 2) : line.x,
    y: line.y,
    scaleX: 1,
    scaleY: 1,
  };

  const scrollRoot = heading.element.closest<HTMLElement>(".shell-scroll");
  const scroll = scrollRoot
    ? {
        root: scrollRoot,
        top: scrollRoot.scrollTop,
        max: Math.max(scrollRoot.scrollHeight - scrollRoot.clientHeight, 0),
      }
    : null;
  const scrollHostEl = undock
    ? heading.element.closest<HTMLElement>(".shell-page-transition")
    : null;
  const scrollHostRect = scrollHostEl?.getBoundingClientRect() ?? null;
  const scrollHost =
    scrollHostEl && scrollHostRect
      ? {
          element: scrollHostEl,
          left: scrollHostRect.left,
          top: scrollHostRect.top,
        }
      : null;

  return {
    fontSize,
    fontFamily: text.fontFamily,
    fontWeight: text.fontWeight,
    letterSpacing: text.letterSpacing,
    lineHeight: text.lineHeight,
    maxWidth,
    headingMaxWidth,
    scaleX,
    scaleY,
    trackingAdjust,
    wrapped,
    pill,
    lineSpot,
    scroll,
    scrollHost,
  };
}

/**
 * Where a flight is drawn right now, so a rapid down-up-down starts the
 * reverse leg from its live mid-air position instead of snapping home.
 */
function liveSpot(flight: MorphFlight): MorphSpot | null {
  if (flight.stopped) return null;
  const width = flight.ghost.offsetWidth;
  const height = flight.ghost.offsetHeight;
  const rect = flight.ghost.getBoundingClientRect();
  if (!width || !height || !rect.width || !rect.height) return null;
  // The live text metrics join the live position: a reversal keeps the ghost's
  // tracking and clip width where they were, instead of snapping to a keyframe.
  const style = getComputedStyle(flight.ghost);
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
    scaleX: rect.width / width,
    scaleY: rect.height / height,
    letterSpacing: style.letterSpacing,
    maxWidth: style.maxWidth,
  };
}

/**
 * Hides the real heading while the pill stands in for it on phone, and states
 * the same dock on the header the heading belongs to, so its description fades
 * with it instead of hanging under the frosted pill.
 */
function setDocked(element: HTMLHeadingElement, docked: boolean) {
  const header = element.closest<HTMLElement>(".page-header");
  if (docked) {
    element.dataset.headingDocked = "true";
    if (header) header.dataset.headingDocked = "true";
    return;
  }
  delete element.dataset.headingDocked;
  if (header) delete header.dataset.headingDocked;
}

/** Ends a flight at once, handing the pill and the heading back to the page. */
function stopMorph(flight: MorphFlight, releaseHeading: boolean) {
  if (flight.stopped) return;
  flight.stopped = true;
  flight.motion.cancel();
  flight.track?.cancel();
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
 * and flies it with zero post-mount layout reads. On undock, composes a
 * `ScrollTimeline` translation so the copy tracks the scrolling heading 1:1 on
 * the GPU compositor and lands on the live `<h1>` with zero lag or teleport.
 */
function launchMorph({
  heading,
  topic,
  host,
  measurement,
  undock,
  from,
  timing,
  onLand,
}: {
  heading: PageHeading;
  topic: HTMLElement;
  host: HTMLElement;
  measurement: MorphMeasurement;
  undock: boolean;
  from: MorphSpot | null;
  timing: { duration: number; easing: string };
  onLand: (flight: MorphFlight) => void;
}): MorphFlight | null {
  const ghost = document.createElement("span");
  if (typeof ghost.animate !== "function") return null;
  ghost.className = "shell-page-topic-morph-ghost";
  ghost.setAttribute("aria-hidden", "true");
  ghost.textContent = heading.title;
  ghost.style.fontSize = `${measurement.fontSize}px`;
  ghost.style.fontFamily = measurement.fontFamily;
  ghost.style.fontWeight = measurement.fontWeight;
  // Tracking, not a per-axis scale, lands the copy on the label's width: a
  // `scaleX` would reshape every glyph on its way into the pill.
  const trackingBase = Number.parseFloat(measurement.letterSpacing);
  const baseIsPx = /^-?[\d.]+px$/.test(measurement.letterSpacing.trim());
  const baseTracking =
    baseIsPx && Number.isFinite(trackingBase) ? trackingBase : 0;
  const baseLetterSpacing = `${baseTracking}px`;
  const pillLetterSpacing = `${baseTracking + measurement.trackingAdjust}px`;
  // Only a real difference is interpolated: a heading whose tracking and width
  // already match the pill stays one 100% compositor-only transform flight.
  const animateTracking = Math.abs(measurement.trackingAdjust) >= 0.05;
  const animateWidth = measurement.headingMaxWidth > measurement.maxWidth + 0.5;
  const startLetterSpacing =
    from?.letterSpacing ?? (undock ? pillLetterSpacing : baseLetterSpacing);
  const endLetterSpacing = undock ? baseLetterSpacing : pillLetterSpacing;
  const startMaxWidth =
    from?.maxWidth ??
    (undock ? `${measurement.maxWidth}px` : `${measurement.headingMaxWidth}px`);
  const endMaxWidth = undock
    ? `${measurement.headingMaxWidth}px`
    : `${measurement.maxWidth}px`;
  if (!animateTracking) ghost.style.letterSpacing = endLetterSpacing;
  ghost.style.lineHeight = measurement.lineHeight;
  if (!animateWidth) ghost.style.maxWidth = endMaxWidth;

  const timeline =
    undock &&
    measurement.scroll &&
    measurement.scroll.max > 0 &&
    measurement.scroll.top > 0
      ? createScrollTimeline(measurement.scroll.root)
      : null;
  // Engines without `ScrollTimeline` mount an undocking copy inside the
  // scrolling page stage so it still moves 1:1 with the scrolling heading.
  const fallbackHost = undock && !timeline ? measurement.scrollHost : null;
  const mountHost = fallbackHost ? fallbackHost.element : host;
  if (fallbackHost) ghost.dataset.space = "scroll";
  mountHost.append(ghost);

  const offsetX = fallbackHost ? fallbackHost.left : 0;
  const offsetY = fallbackHost ? fallbackHost.top : 0;
  // `translate(-50%, -50%)` centres the ghost on each target point in CSS, so
  // the flight never forces a second layout read after mounting the ghost.
  const frame = (spot: MorphSpot) =>
    `translate3d(${spot.x - offsetX}px, ${spot.y - offsetY}px, 0) translate(-50%, -50%) scale(${spot.scaleX}, ${spot.scaleY})`;
  const pillSpot: MorphSpot = {
    x: measurement.pill.x,
    y: measurement.pill.y,
    scaleX: measurement.scaleX,
    scaleY: measurement.scaleY,
  };
  const start: MorphSpot = from ?? (undock ? pillSpot : measurement.lineSpot);
  const end: MorphSpot = undock ? measurement.lineSpot : pillSpot;

  let duration = timing.duration;
  if (from) {
    const full = Math.hypot(
      pillSpot.x - measurement.lineSpot.x,
      pillSpot.y - measurement.lineSpot.y,
    );
    const travel = Math.hypot(end.x - start.x, end.y - start.y);
    if (full > 1) {
      const ratio = Math.min(1, Math.max(0.35, travel / full));
      duration = Math.round(timing.duration * ratio);
    }
  }

  let track: Animation | null = null;
  if (timeline && measurement.scroll) {
    // Pixel range keeps `translateY(scrollTop) = s0 - scrollTop` exact even if
    // virtualized rows below change `scrollHeight` mid-flight.
    const s0 = measurement.scroll.top;
    const range = Math.min(measurement.scroll.max, Math.max(s0 + 32, 1));
    try {
      const scrollOptions: ScrollKeyframeOptions = {
        timeline,
        rangeStart: "0px",
        rangeEnd: `${range}px`,
        fill: "both",
      };
      track = ghost.animate(
        [{ translate: `0px ${s0}px` }, { translate: `0px ${s0 - range}px` }],
        scrollOptions,
      );
    } catch {
      track = null;
    }
  }

  const startOpacity = !undock && !from && measurement.wrapped ? 0 : 1;
  const first: Keyframe = { transform: frame(start), opacity: startOpacity };
  const last: Keyframe = { transform: frame(end), opacity: 1 };
  if (animateTracking) {
    first.letterSpacing = startLetterSpacing;
    last.letterSpacing = endLetterSpacing;
  }
  if (animateWidth) {
    first.maxWidth = startMaxWidth;
    last.maxWidth = endMaxWidth;
  }
  let motion: Animation;
  try {
    motion = ghost.animate([first, last], {
      duration,
      easing: timing.easing,
      fill: "both",
    });
  } catch {
    // The caller falls back to the settled state when no flight can run.
    track?.cancel();
    ghost.remove();
    return null;
  }
  // The pill keeps its fill, bloom and live backdrop blur for the whole
  // flight; meanwhile the real heading steps behind the pill so the title
  // never paints twice.
  setDocked(heading.element, true);
  topic.dataset.morphing = "true";
  const flight: MorphFlight = {
    ghost,
    motion,
    track,
    topic,
    heading: heading.element,
    undock,
    stopped: false,
  };
  const land = () => onLand(flight);
  void motion.finished.then(land, land);
  return flight;
}

/**
 * The phone's floating title pill. It tracks the page heading until the heading
 * scrolls away; a page that owns the screen outright names its own title here
 * instead, through `pinnedTitle`, and the pill follows that title from the
 * first frame with no heading flight to compete with it.
 */
export function ScrolledPageTitle({
  active,
  pinnedTitle = null,
}: {
  active: boolean;
  /** A title this page pins on the pill while it holds the screen. */
  pinnedTitle?: string | null;
}) {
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

  const pinned = pinnedTitle !== null;
  const collapsed = Boolean(
    active && heading && state?.heading === heading && state.collapsed,
  );
  const visible = pinned || collapsed;
  const title = pinned ? (pinnedTitle ?? "") : (heading?.title ?? "");

  // The pill's own words. They are held across the exit that follows a pinned
  // page, and crossfaded in place when the pill stays up over a scrolled page.
  const [displayText, setDisplayText] = useState(title);
  const [crossfade, setCrossfade] = useState<{
    leaving: string;
    gen: number;
  } | null>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const leavingRef = useRef<HTMLSpanElement>(null);
  const titleRef = useRef(title);
  const previousLabelRef = useRef({ pinned, collapsed, text: title });
  const crossfadeGenRef = useRef(0);
  const holdRef = useRef<{
    timer: number;
    topic: HTMLElement;
    handler: (event: TransitionEvent) => void;
  } | null>(null);
  const clearHold = useCallback(() => {
    const hold = holdRef.current;
    if (!hold) return;
    holdRef.current = null;
    window.clearTimeout(hold.timer);
    hold.topic.removeEventListener("transitionend", hold.handler);
  }, []);
  /** Keeps the pill's last words up while its opacity fades to zero. */
  const beginExitHold = useCallback(
    (text: string, topic: HTMLElement) => {
      clearHold();
      setDisplayText(text);
      const finish = () => {
        if (!holdRef.current) return;
        clearHold();
        setDisplayText(titleRef.current);
      };
      const handler = (event: TransitionEvent) => {
        if (event.target !== topic || event.propertyName !== "opacity") return;
        finish();
      };
      topic.addEventListener("transitionend", handler);
      const timer = window.setTimeout(
        finish,
        getMotionTiming("exit").duration + 50,
      );
      holdRef.current = { timer, topic, handler };
    },
    [clearHold],
  );

  // The pill takes the title over where the heading left it and gives it back
  // where it returns: all geometry and style reads happen first, followed by
  // all DOM writes, so crossing the scroll threshold never thrashes layout.
  useLayoutEffect(() => {
    const previous = previousRef.current;
    // A pinned pill is a state of its own: clearing it returns to scroll
    // tracking from rest, so the underlying page's title never replays a
    // flight it never made.
    previousRef.current =
      active && heading && !pinned ? { heading, collapsed: visible } : null;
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
      // A pinned title replaces scroll tracking outright, so no copy flies
      // between a hidden heading and a pill that was never the same words.
      pinned ||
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
        ? measureMorph(heading, topic, bar, !visible)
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
    // A pinned page never docks the heading below it: the pill names the
    // pinned page, not the one it covers.
    const rest = () => {
      topic?.removeAttribute("data-morphing");
      if (heading) setDocked(heading.element, collapsed);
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
      onLand: (landed) => {
        if (flightRef.current === landed) flightRef.current = null;
        stopMorph(landed, landed.undock);
      },
    });
    if (flight) flightRef.current = flight;
    else rest();
  }, [active, heading, visible, reduced, pinned, collapsed]);

  // The pill's label follows the pinned title, but its two transitions are
  // asymmetric. Leaving a pinned page over an unscrolled one fades the pill
  // out: its words are held until the fade ends, so the page title never
  // flashes inside a still-visible pill. Over a scrolled page the pill stays,
  // so the old and new words crossfade inside it instead.
  useLayoutEffect(() => {
    const previous = previousLabelRef.current;
    previousLabelRef.current = { pinned, collapsed, text: title };
    titleRef.current = title;
    if (reduced) {
      clearHold();
      setCrossfade(null);
      setDisplayText(title);
      return;
    }
    if (previous.pinned === pinned) {
      // No pinned change: a held exit label keeps its words until its fade
      // ends, and every other state simply follows the heading.
      if (collapsed && holdRef.current) {
        clearHold();
        setDisplayText(title);
      } else if (!pinned && !holdRef.current) {
        setDisplayText(title);
      }
      return;
    }
    if (collapsed) {
      clearHold();
      if (previous.text !== title) {
        crossfadeGenRef.current += 1;
        setDisplayText(title);
        setCrossfade({ leaving: previous.text, gen: crossfadeGenRef.current });
      } else {
        setCrossfade(null);
        setDisplayText(title);
      }
      return;
    }
    if (previous.pinned && !pinned) {
      const topic = topicRef.current;
      if (topic) {
        setCrossfade(null);
        beginExitHold(previous.text, topic);
        return;
      }
    }
    clearHold();
    setCrossfade(null);
    setDisplayText(title);
  }, [pinned, collapsed, title, reduced, clearHold, beginExitHold]);

  // One crossfade at a time: a new pinned toggle cancels the previous pair and
  // its timer, so the pill never sticks on a half-faded label.
  useLayoutEffect(() => {
    if (!crossfade) return;
    const incoming = labelRef.current;
    const leaving = leavingRef.current;
    const open = getMotionTiming("enter");
    const exit = getMotionTiming("exit");
    const animations: Animation[] = [];
    if (leaving && exit.duration > 0) {
      animations.push(
        leaving.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: exit.duration,
          easing: exit.easing,
          fill: "forwards",
        }),
      );
    }
    if (incoming && open.duration > 0) {
      animations.push(
        incoming.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: open.duration,
          easing: open.easing,
          fill: "backwards",
        }),
      );
    }
    const timer = window.setTimeout(
      () =>
        setCrossfade((current) =>
          current?.gen === crossfade.gen ? null : current,
        ),
      Math.max(open.duration, exit.duration) + 16,
    );
    return () => {
      window.clearTimeout(timer);
      for (const animation of animations) animation.cancel();
    };
  }, [crossfade]);

  useEffect(
    () => () => {
      clearHold();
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
    [clearHold],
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
      data-pinned={pinned ? "true" : undefined}
      aria-hidden="true"
      title={displayText || undefined}
    >
      {crossfade && (
        <span
          key={crossfade.gen}
          ref={leavingRef}
          className="shell-page-topic-label shell-page-topic-label-leaving"
          aria-hidden="true"
        >
          {crossfade.leaving}
        </span>
      )}
      <span ref={labelRef} className="shell-page-topic-label">
        {displayText}
      </span>
    </p>
  );
}
