import {
  Component,
  createRef,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "@/ui/lib/cn";
import { getMotionTiming, useLiveReducedMotion } from "@/ui/lib/motion";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Pages and views above this many elements are not copied for a transition.
 * The snapshot is a synchronous deep clone of the outgoing subtree, so a big
 * page skips it and the incoming page's own opacity enter carries the change.
 * Phones get the tighter cap because the clone lands in the frame where the
 * new page should paint; desktops keep the full sequenced fade far longer.
 */
const SMALL_VIEW_NODES_PHONE = 400;
const SMALL_VIEW_NODES_WIDE = 1500;

function isSmallTransitionTarget(element: HTMLElement): boolean {
  const limit = isPhonePresentation()
    ? SMALL_VIEW_NODES_PHONE
    : SMALL_VIEW_NODES_WIDE;
  return element.getElementsByTagName("*").length < limit;
}

/** Strips interactive identity from a decorative transition snapshot. */
function prepareGhostClone(source: HTMLElement): HTMLElement {
  const clone = source.cloneNode(true) as HTMLElement;
  clone.removeAttribute("id");
  clone.removeAttribute("data-work-page");
  clone.setAttribute("aria-hidden", "true");
  clone.inert = true;
  for (const el of clone.querySelectorAll<HTMLElement>("[id]")) {
    el.removeAttribute("id");
  }
  for (const el of clone.querySelectorAll<HTMLElement>("[data-work-page]")) {
    el.removeAttribute("data-work-page");
  }
  for (const el of clone.querySelectorAll<HTMLElement>("input[name]")) {
    el.removeAttribute("name");
  }
  for (const action of clone.querySelectorAll<HTMLElement>(
    ".page-primary-action, .page-primary-action-anchor",
  )) {
    action.remove();
  }
  return clone;
}

type TransitionLocation = {
  pathname: string;
  layerKey: string;
  depth: number;
};

function parseTransitionLocation(href: string): TransitionLocation {
  const url = new URL(href, "http://localhost");
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const task = url.searchParams.get("task")?.trim() ?? "";
  const entry = url.searchParams.get("entry")?.trim() ?? "";
  const section =
    pathname === "/settings"
      ? (url.searchParams.get("section")?.trim() ?? "")
      : "";
  const taskDepth = task
    ? task.split(",").filter(Boolean).length
    : entry
      ? 1
      : 0;
  const depth = taskDepth + (section ? 1 : 0);
  return {
    pathname,
    layerKey: `${pathname}|s=${section}|t=${task || entry}`,
    depth,
  };
}

type PageTransitionKind = "instant" | "fade" | "fade-rise" | "push" | "pop";

type PageTransitionSnapshot =
  | { kind: "instant"; resetScroll: boolean }
  | { kind: "fade-rise"; resetScroll: boolean }
  | {
      kind: "fade" | "push" | "pop";
      resetScroll: boolean;
      /** Null for a large outgoing page, which is not copied. */
      clone: HTMLElement | null;
      prevTopOffset: number;
      prevLeftOffset: number;
      prevFrameWidth: number;
      viewportWidth: number;
      viewportHeight: number;
    };

type PageTransitionStageProps = {
  href: string;
  phone: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
};

/**
 * Coordinates page transitions without unmounting retained route state:
 * - Drawer/sidebar pathname change: sequenced fade (old out, new in with rise), never overlapping text.
 * - Phone `?task=` or Settings `?section=` depth change: iOS push/pop slide with underlay shift and dim.
 * - Wide `?task=` change: short fade-and-rise.
 * - A page at or above the element cap (`SMALL_VIEW_NODES_PHONE` or
 *   `SMALL_VIEW_NODES_WIDE`) is not copied: only the
 *   incoming page fades in.
 * - Reduced motion: instant swap.
 */
export class PageTransitionStage extends Component<PageTransitionStageProps> {
  private readonly stageRef = createRef<HTMLDivElement>();
  private readonly frameRef = createRef<HTMLDivElement>();
  private readonly ghostRef = createRef<HTMLDivElement>();
  private animations: Animation[] = [];
  private activeGhost: HTMLElement | null = null;
  private reducedQuery: MediaQueryList | null = null;

  private readonly handleReducedChange = () => {
    if (this.reducedQuery?.matches) this.clearTransition();
  };

  override componentDidMount() {
    if (typeof window !== "undefined" && window.matchMedia) {
      this.reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      this.reducedQuery.addEventListener("change", this.handleReducedChange);
    }
  }

  override componentWillUnmount() {
    this.reducedQuery?.removeEventListener("change", this.handleReducedChange);
    this.clearTransition();
  }

  private clearTransition() {
    for (const animation of this.animations) {
      animation.cancel();
    }
    this.animations = [];
    this.activeGhost?.remove();
    this.activeGhost = null;
    const frame = this.frameRef.current;
    if (frame) {
      frame.classList.remove("shell-page-push-in");
      frame.style.removeProperty("z-index");
    }
  }

  override getSnapshotBeforeUpdate(
    prevProps: PageTransitionStageProps,
  ): PageTransitionSnapshot | null {
    const prev = parseTransitionLocation(prevProps.href);
    const next = parseTransitionLocation(this.props.href);
    if (prev.layerKey === next.layerKey) return null;

    const resetScroll = prev.pathname !== next.pathname;
    if (prefersReducedMotion()) {
      return { kind: "instant", resetScroll };
    }

    let kind: PageTransitionKind;
    if (prev.pathname !== next.pathname) {
      kind = "fade";
    } else if (this.props.phone) {
      if (next.depth > prev.depth) kind = "push";
      else if (next.depth < prev.depth) kind = "pop";
      else kind = "fade-rise";
    } else {
      kind = "fade-rise";
    }

    if (kind === "fade-rise") {
      return { kind, resetScroll };
    }

    const frame = this.frameRef.current;
    if (!frame || !frame.getClientRects().length) {
      return { kind: "instant", resetScroll };
    }
    const scroll = this.props.scrollRef.current;
    const scrollRect = scroll?.getBoundingClientRect();
    const frameRect = frame.getBoundingClientRect();

    return {
      kind,
      resetScroll,
      clone: isSmallTransitionTarget(frame) ? prepareGhostClone(frame) : null,
      prevTopOffset: scrollRect ? frameRect.top - scrollRect.top : 0,
      prevLeftOffset: scrollRect ? frameRect.left - scrollRect.left : 0,
      prevFrameWidth: frameRect.width,
      viewportWidth: scrollRect?.width ?? frameRect.width,
      viewportHeight: scrollRect?.height ?? frameRect.height,
    };
  }

  override componentDidUpdate(
    _prevProps: PageTransitionStageProps,
    _prevState: Record<string, never>,
    snapshot: PageTransitionSnapshot | null,
  ) {
    if (!snapshot) return;
    this.clearTransition();

    const scroll = this.props.scrollRef.current;
    if (snapshot.resetScroll) {
      scroll?.scrollTo({ top: 0, behavior: "instant" });
    }
    if (snapshot.kind === "instant") return;

    const frame = this.frameRef.current;
    const stage = this.stageRef.current;
    const ghostHost = this.ghostRef.current;
    if (!frame || !stage || typeof frame.animate !== "function") return;

    if (snapshot.kind === "fade-rise") {
      const enter = getMotionTiming("enter");
      if (enter.duration <= 0) return;
      const anim = frame.animate(
        [
          { opacity: 0, transform: "translateY(8px)" },
          { opacity: 1, transform: "none" },
        ],
        enter,
      );
      this.animations.push(anim);
      return;
    }

    // A large outgoing page was not copied: the incoming page fades in on its
    // own, with no ghost to slide or dim.
    if (!snapshot.clone) {
      const enter = getMotionTiming("enter");
      if (enter.duration <= 0) return;
      this.animations.push(
        frame.animate([{ opacity: 0 }, { opacity: 1 }], enter),
      );
      return;
    }

    if (!ghostHost) return;

    const scrollRect = scroll?.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const ghost = document.createElement("div");
    ghost.className = "shell-page-frame shell-page-exit shell-transition-ghost";
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    ghost.style.top = `${scrollRect ? scrollRect.top - stageRect.top : 0}px`;
    ghost.style.left = `${scrollRect ? scrollRect.left - stageRect.left : 0}px`;
    ghost.style.width = `${scrollRect?.width ?? snapshot.viewportWidth}px`;
    ghost.style.height = `${scrollRect?.height ?? snapshot.viewportHeight}px`;

    snapshot.clone.style.position = "absolute";
    snapshot.clone.style.top = `${snapshot.prevTopOffset}px`;
    snapshot.clone.style.left = `${snapshot.prevLeftOffset}px`;
    snapshot.clone.style.width = `${snapshot.prevFrameWidth}px`;
    ghost.appendChild(snapshot.clone);

    this.activeGhost = ghost;
    ghostHost.appendChild(ghost);

    if (snapshot.kind === "fade") {
      const outTiming = getMotionTiming("feedback");
      const inTiming = getMotionTiming("enter");
      if (outTiming.duration <= 0 && inTiming.duration <= 0) {
        this.clearTransition();
        return;
      }
      ghost.style.zIndex = "2";
      frame.style.zIndex = "1";

      const ghostAnim = ghost.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: outTiming.duration,
        easing: inTiming.easing,
        fill: "forwards",
      });
      const frameAnim = frame.animate(
        [
          { opacity: 0, transform: "translateY(8px)" },
          { opacity: 1, transform: "none" },
        ],
        {
          duration: inTiming.duration,
          delay: outTiming.duration,
          easing: inTiming.easing,
          fill: "backwards",
        },
      );
      this.animations.push(ghostAnim, frameAnim);
      ghostAnim.onfinish = () => {
        if (this.activeGhost === ghost) {
          ghost.remove();
          this.activeGhost = null;
        }
      };
      frameAnim.onfinish = () => {
        if (this.animations.includes(frameAnim)) {
          this.clearTransition();
        }
      };
      return;
    }

    const navTiming = getMotionTiming("navigation");
    if (navTiming.duration <= 0) {
      this.clearTransition();
      return;
    }

    if (snapshot.kind === "push") {
      ghost.style.zIndex = "1";
      frame.style.zIndex = "2";
      frame.classList.add("shell-page-push-in");

      const dim = document.createElement("div");
      dim.className = "shell-transition-dim";
      ghost.appendChild(dim);

      const ghostAnim = ghost.animate(
        [
          { transform: "translate3d(0, 0, 0)" },
          { transform: "translate3d(-24%, 0, 0)" },
        ],
        // Hold the outgoing page until the transition clears it.
        { ...navTiming, fill: "forwards" },
      );
      const dimAnim = dim.animate([{ opacity: 0 }, { opacity: 1 }], {
        ...navTiming,
        fill: "forwards",
      });
      const frameAnim = frame.animate(
        [
          { transform: "translate3d(100%, 0, 0)" },
          { transform: "translate3d(0, 0, 0)" },
        ],
        navTiming,
      );
      this.animations.push(ghostAnim, dimAnim, frameAnim);
      frameAnim.onfinish = () => {
        if (this.animations.includes(frameAnim)) {
          this.clearTransition();
        }
      };
      return;
    }

    // Pop: outgoing top layer slides out right over the restored parent layer.
    ghost.classList.add("shell-transition-ghost-top");
    ghost.style.zIndex = "2";
    frame.style.zIndex = "1";

    const ghostAnim = ghost.animate(
      [
        { transform: "translate3d(0, 0, 0)" },
        { transform: "translate3d(100%, 0, 0)" },
      ],
      { ...navTiming, fill: "forwards" },
    );
    const frameAnim = frame.animate(
      [
        { transform: "translate3d(-24%, 0, 0)", opacity: 0.78 },
        { transform: "translate3d(0, 0, 0)", opacity: 1 },
      ],
      navTiming,
    );
    this.animations.push(ghostAnim, frameAnim);
    ghostAnim.onfinish = () => {
      if (this.animations.includes(ghostAnim)) {
        this.clearTransition();
      }
    };
  }

  override render() {
    return (
      <div ref={this.stageRef} className="shell-page-transition">
        <div ref={this.frameRef} className="shell-page-frame">
          {this.props.children}
        </div>
        <div
          ref={this.ghostRef}
          className="shell-transition-ghost-host"
          aria-hidden="true"
          inert
        />
      </div>
    );
  }
}

type ViewSwitchProps = {
  /** Key identifying the active presentation (for example `"list"` or `"board"`). */
  viewKey: string;
  children: ReactNode;
  className?: string;
};

type ViewSwitchSnapshot = {
  clone: HTMLElement | null;
  height: number;
  scrollTop: number | null;
  animateHeight: boolean;
};

/** The phone presentation applies below 768px, as CSS and `useFormFactor` do. */
function isPhonePresentation(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return false;
  return !window.matchMedia("(min-width: 768px)").matches;
}

/**
 * Crossfades with a subtle scale when switching between sibling views such as
 * List and Board or phone board columns, animating host height from the
 * outgoing view to the incoming view on wide layouts while preserving scroll
 * position. Phone sets the incoming height at once, and a large outgoing view
 * only fades the new content in. Reduced motion swaps immediately.
 */
export class ViewSwitchTransition extends Component<ViewSwitchProps> {
  private readonly hostRef = createRef<HTMLDivElement>();
  private readonly contentRef = createRef<HTMLDivElement>();
  private animations: Animation[] = [];
  private activeGhost: HTMLElement | null = null;
  private transitionId = 0;
  private reducedQuery: MediaQueryList | null = null;

  private readonly handleReducedChange = () => {
    if (this.reducedQuery?.matches) this.clearTransition();
  };

  override componentDidMount() {
    if (typeof window !== "undefined" && window.matchMedia) {
      this.reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      this.reducedQuery.addEventListener("change", this.handleReducedChange);
    }
  }

  private clearTransition() {
    this.transitionId += 1;
    for (const animation of this.animations) animation.cancel();
    this.animations = [];
    this.activeGhost?.remove();
    this.activeGhost = null;
    const host = this.hostRef.current;
    if (host) {
      host.style.removeProperty("height");
      delete host.dataset.switchingHeight;
    }
    const content = this.contentRef.current;
    if (content) {
      content.style.removeProperty("opacity");
    }
  }

  override componentWillUnmount() {
    this.reducedQuery?.removeEventListener("change", this.handleReducedChange);
    this.clearTransition();
  }

  override getSnapshotBeforeUpdate(
    prevProps: ViewSwitchProps,
  ): ViewSwitchSnapshot | null {
    if (prevProps.viewKey === this.props.viewKey) return null;
    if (prefersReducedMotion()) return null;
    const host = this.hostRef.current;
    const content = this.contentRef.current;
    if (!host || !content || !content.getClientRects().length) return null;
    const scroll = host.closest<HTMLElement>(".shell-tab-pane, .shell-scroll");
    // Phone sets the incoming height at once, so only a small view keeps the
    // crossfade clone, and only a small wide view also holds its outgoing
    // height for the morph.
    const phone = isPhonePresentation();
    const small = isSmallTransitionTarget(content);
    return {
      clone: small ? prepareGhostClone(content) : null,
      height: host.getBoundingClientRect().height,
      scrollTop: scroll ? scroll.scrollTop : null,
      animateHeight: !phone && small,
    };
  }

  override componentDidUpdate(
    _prevProps: ViewSwitchProps,
    _prevState: Record<string, never>,
    snapshot: ViewSwitchSnapshot | null,
  ) {
    if (!snapshot) return;
    this.clearTransition();
    const id = this.transitionId;
    const host = this.hostRef.current;
    const content = this.contentRef.current;
    if (!host || !content || typeof content.animate !== "function") return;

    const exitTiming = getMotionTiming("exit");
    const enterTiming = getMotionTiming("enter");
    if (exitTiming.duration <= 0 && enterTiming.duration <= 0) return;

    // A large outgoing view has no ghost: the new content fades in by itself
    // and the host takes the incoming height at once.
    const clone = snapshot.clone;
    if (!clone) {
      const enterAnim = content.animate(
        [
          { opacity: 0, transform: "scale(0.985)" },
          { opacity: 1, transform: "scale(1)" },
        ],
        enterTiming,
      );
      this.animations.push(enterAnim);
      return;
    }

    if (snapshot.animateHeight) {
      // Hold the outgoing height and scroll offset until sibling layout
      // effects (such as virtualized lists) settle before the first paint.
      host.style.height = `${snapshot.height}px`;
      host.dataset.switchingHeight = "true";
    }
    content.style.opacity = "0";

    const ghost = document.createElement("div");
    ghost.className = "ui-view-switch-ghost";
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    ghost.style.maxHeight = `${snapshot.height}px`;
    ghost.appendChild(clone);
    this.activeGhost = ghost;
    host.appendChild(ghost);

    const scroll = host.closest<HTMLElement>(".shell-tab-pane, .shell-scroll");
    if (scroll && snapshot.scrollTop !== null) {
      scroll.scrollTop = snapshot.scrollTop;
    }

    queueMicrotask(() => {
      if (this.transitionId !== id) return;
      if (prefersReducedMotion()) {
        this.clearTransition();
        return;
      }
      const currentHost = this.hostRef.current;
      const currentContent = this.contentRef.current;
      if (!currentHost || !currentContent) return;

      currentContent.style.removeProperty("opacity");
      // Measure before starting scale so the natural height is untransformed.
      const nextHeight = currentContent.getBoundingClientRect().height;
      const heightChanged =
        snapshot.animateHeight &&
        Math.abs(nextHeight - snapshot.height) > 0.5 &&
        enterTiming.duration > 0 &&
        typeof currentHost.animate === "function";
      // The incoming height is already in place, so clip the outgoing view to
      // it rather than letting it spill over what follows the host.
      if (!snapshot.animateHeight && nextHeight < snapshot.height) {
        ghost.style.maxHeight = `${nextHeight}px`;
      }

      const ghostAnim = ghost.animate(
        [
          { opacity: 1, transform: "scale(1)" },
          { opacity: 0, transform: "scale(0.985)" },
        ],
        { ...exitTiming, fill: "forwards" },
      );
      const enterAnim = currentContent.animate(
        [
          { opacity: 0, transform: "scale(0.985)" },
          { opacity: 1, transform: "scale(1)" },
        ],
        enterTiming,
      );
      this.animations.push(ghostAnim, enterAnim);

      if (heightChanged) {
        const heightAnim = currentHost.animate(
          [{ height: `${snapshot.height}px` }, { height: `${nextHeight}px` }],
          enterTiming,
        );
        this.animations.push(heightAnim);
        currentHost.style.removeProperty("height");
        heightAnim.onfinish = () => {
          if (this.transitionId === id) {
            delete currentHost.dataset.switchingHeight;
          }
        };
      } else {
        currentHost.style.removeProperty("height");
        delete currentHost.dataset.switchingHeight;
      }

      if (scroll && snapshot.scrollTop !== null) {
        scroll.scrollTop = snapshot.scrollTop;
      }

      ghostAnim.onfinish = () => {
        if (this.activeGhost === ghost) {
          ghost.remove();
          this.activeGhost = null;
        }
      };
      enterAnim.onfinish = () => {
        if (this.transitionId === id) {
          this.clearTransition();
        }
      };
    });
  }

  override render() {
    return (
      <div
        ref={this.hostRef}
        data-slot="view-switch"
        className={cn("ui-view-switch", this.props.className)}
      >
        <div ref={this.contentRef} className="ui-view-switch-content">
          {this.props.children}
        </div>
      </div>
    );
  }
}

/**
 * Smoothly expands and collapses a section by animating height (CSS grid row
 * track) and opacity using the shared enter and exit tokens. Sets `inert` and
 * `aria-hidden` while collapsed so focus and screen readers skip hidden items,
 * and releases overflow once open so keyboard focus outlines stay unclipped.
 */
export function ExpandCollapse({
  open,
  children,
  className,
  id,
  unmountWhenClosed = false,
}: {
  open: boolean;
  children: ReactNode;
  className?: string;
  id?: string;
  unmountWhenClosed?: boolean;
}) {
  const reduced = useLiveReducedMotion();
  const [mounted, setMounted] = useState(open);
  const [renderedOpen, setRenderedOpen] = useState(open);
  const [settled, setSettled] = useState(open);
  const rootRef = useRef<HTMLDivElement>(null);

  if (open && !mounted) {
    setMounted(true);
  }
  if (!open && settled) {
    setSettled(false);
  }

  useLayoutEffect(() => {
    if (reduced) {
      setRenderedOpen(open);
      setSettled(open);
      if (!open && unmountWhenClosed) setMounted(false);
      return;
    }
    if (open) {
      // A section that has just mounted must be styled closed once, or it
      // snaps open instead of growing.
      rootRef.current?.getBoundingClientRect();
      const frame = requestAnimationFrame(() => setRenderedOpen(true));
      return () => cancelAnimationFrame(frame);
    }
    setRenderedOpen(false);
  }, [open, reduced, unmountWhenClosed]);

  useEffect(() => {
    if (!open || !renderedOpen || settled) return;
    if (reduced) {
      setSettled(true);
      return;
    }
    const enter = getMotionTiming("enter");
    const timer = window.setTimeout(
      () => setSettled(true),
      enter.duration + 30,
    );
    return () => window.clearTimeout(timer);
  }, [open, renderedOpen, settled, reduced]);

  useEffect(() => {
    if (open || !unmountWhenClosed || reduced || !mounted) return;
    const exit = getMotionTiming("exit");
    const timer = window.setTimeout(
      () => setMounted(false),
      exit.duration + 30,
    );
    return () => window.clearTimeout(timer);
  }, [open, unmountWhenClosed, reduced, mounted]);

  if (unmountWhenClosed && !mounted && !open) return null;

  return (
    <div
      ref={rootRef}
      id={id}
      data-slot="expand-collapse"
      data-open={renderedOpen ? "true" : "false"}
      data-settled={settled ? "true" : "false"}
      inert={!open}
      aria-hidden={!open || undefined}
      onTransitionEnd={(event) => {
        if (
          event.target !== rootRef.current ||
          event.propertyName !== "grid-template-rows"
        ) {
          return;
        }
        if (open) {
          setSettled(true);
        } else if (unmountWhenClosed) {
          setMounted(false);
        }
      }}
      className={cn("ui-expand", className)}
    >
      <div className="ui-expand-inner">{children}</div>
    </div>
  );
}
