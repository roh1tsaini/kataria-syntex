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
import {
  getMotionTiming,
  planPageTransition,
  reducedMotionList,
  useLiveReducedMotion,
} from "@/ui/lib/motion";

function prefersReducedMotion(): boolean {
  return reducedMotionList()?.matches ?? false;
}

/**
 * Pages and views above this many elements are not copied for a transition.
 * The snapshot is a synchronous deep clone of the outgoing subtree, so a big
 * page skips it and the incoming page carries the change at full opacity.
 * Phones get the tighter cap because the clone lands in the frame where the
 * new page should paint.
 */
const SMALL_VIEW_NODES_PHONE = 400;
const SMALL_VIEW_NODES_WIDE = 1500;

/**
 * The largest height difference a List/Board switch still morphs on the main
 * thread. Past it the outgoing ghost and the incoming content cross-fade and
 * the host takes its new height at once: animating a large height re-lays out
 * the whole list on every frame, for a movement nobody can follow anyway.
 */
const VIEW_SWITCH_HEIGHT_MORPH_MAX = 72;
// Route summaries and tables can differ much more than sibling views. Keep a
// larger but bounded glide for those page changes, while huge jumps stay instant.
const ROUTE_HEIGHT_MORPH_MAX = 640;

/**
 * The outgoing subtree copied for a transition, or null when it is at or
 * over the cap (the live collection counts it without cloning). Identity
 * stripping and the primary-action trim share one selector pass over the
 * clone: this runs inside the commit that paints the incoming page, so
 * each extra pass is paid before that frame paints. The list is static,
 * so removing an action mid-pass cannot skip a later match.
 */
function prepareGhostClone(source: HTMLElement): HTMLElement | null {
  const limit = isPhonePresentation()
    ? SMALL_VIEW_NODES_PHONE
    : SMALL_VIEW_NODES_WIDE;
  if (source.getElementsByTagName("*").length >= limit) return null;
  const clone = source.cloneNode(true) as HTMLElement;
  clone.removeAttribute("id");
  clone.removeAttribute("data-work-page");
  clone.setAttribute("aria-hidden", "true");
  clone.inert = true;
  for (const el of clone.querySelectorAll<HTMLElement>(
    "[id], [data-work-page], input[name], .page-primary-action, .page-primary-action-anchor",
  )) {
    if (
      el.classList.contains("page-primary-action") ||
      el.classList.contains("page-primary-action-anchor")
    ) {
      el.remove();
    } else {
      el.removeAttribute("id");
      el.removeAttribute("data-work-page");
      if (el instanceof HTMLInputElement) el.removeAttribute("name");
    }
  }
  return clone;
}

type PageTransitionSnapshot =
  | { kind: "instant"; resetScroll: boolean }
  | {
      kind: "push" | "pop" | "morph";
      resetScroll: boolean;
      /** Null for a large outgoing page, which is not copied. */
      clone: HTMLElement | null;
      prevTopOffset: number;
      prevLeftOffset: number;
      prevFrameWidth: number;
      prevFrameHeight: number;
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
 * - Wide route change: crossfade the outgoing page and morph a bounded height
 *   difference, while the incoming page stays fully opaque. Large pages skip
 *   the clone so a route commit never stalls on a deep copy.
 * - Phone route change: instant swap at full opacity with a scroll reset.
 * - Phone `?task=` or Settings `?section=` depth change: iOS push/pop slide
 *   with underlay shift and dim. The incoming page never fades from
 *   transparent.
 * - Wide `?task=`/`?section=` change and same-depth phone change: instant
 *   swap without a scroll reset, so the page frame never drops below full
 *   opacity.
 * - A page at or above the element cap (`SMALL_VIEW_NODES_PHONE`) is not
 *   copied: the incoming page slides in at full opacity with no underlay.
 * - Reduced motion: instant swap.
 */
export class PageTransitionStage extends Component<PageTransitionStageProps> {
  private readonly stageRef = createRef<HTMLDivElement>();
  private readonly frameRef = createRef<HTMLDivElement>();
  private readonly ghostRef = createRef<HTMLDivElement>();
  private animations: Animation[] = [];
  private activeGhost: HTMLElement | null = null;
  private morphResizeObserver: ResizeObserver | null = null;
  private reducedQuery: MediaQueryList | null = null;

  private readonly handleReducedChange = () => {
    if (this.reducedQuery?.matches) this.clearTransition();
  };

  override componentDidMount() {
    this.reducedQuery = reducedMotionList();
    this.reducedQuery?.addEventListener("change", this.handleReducedChange);
  }

  override componentWillUnmount() {
    this.reducedQuery?.removeEventListener("change", this.handleReducedChange);
    this.clearTransition();
  }

  private clearTransition() {
    this.morphResizeObserver?.disconnect();
    this.morphResizeObserver = null;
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
    const stage = this.stageRef.current;
    if (stage) {
      stage.style.removeProperty("height");
      delete stage.dataset.switchingHeight;
    }
  }

  override getSnapshotBeforeUpdate(
    prevProps: PageTransitionStageProps,
  ): PageTransitionSnapshot | null {
    const plan = planPageTransition(prevProps.href, this.props.href, {
      phone: this.props.phone,
      reduced: prefersReducedMotion(),
    });
    if (!plan) return null;
    if (plan.kind === "instant") {
      return { kind: "instant", resetScroll: plan.resetScroll };
    }

    const frame = this.frameRef.current;
    if (!frame || !frame.getClientRects().length) {
      return { kind: "instant", resetScroll: plan.resetScroll };
    }
    const scroll = this.props.scrollRef.current;
    const scrollRect = scroll?.getBoundingClientRect();
    const frameRect = frame.getBoundingClientRect();

    return {
      kind: plan.kind,
      resetScroll: plan.resetScroll,
      clone: prepareGhostClone(frame),
      prevTopOffset: scrollRect ? frameRect.top - scrollRect.top : 0,
      prevLeftOffset: scrollRect ? frameRect.left - scrollRect.left : 0,
      prevFrameWidth: frameRect.width,
      prevFrameHeight: frameRect.height,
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

    if (snapshot.kind === "morph") {
      // A large outgoing page was not copied: keep the incoming page instant
      // rather than paying for a deep clone or hiding it behind a fade.
      if (!snapshot.clone || !ghostHost) return;
      const exitTiming = getMotionTiming("exit");
      const enterTiming = getMotionTiming("enter");
      if (exitTiming.duration <= 0 && enterTiming.duration <= 0) return;

      const scrollRect = scroll?.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();
      const ghost = document.createElement("div");
      ghost.className =
        "shell-page-frame shell-page-exit shell-transition-ghost shell-route-morph-ghost";
      ghost.setAttribute("aria-hidden", "true");
      ghost.inert = true;
      ghost.style.top = `${scrollRect ? scrollRect.top - stageRect.top : 0}px`;
      ghost.style.left = `${scrollRect ? scrollRect.left - stageRect.left : 0}px`;
      ghost.style.width = `${scrollRect?.width ?? snapshot.viewportWidth}px`;
      ghost.style.height = `${scrollRect?.height ?? snapshot.viewportHeight}px`;
      ghost.style.zIndex = "2";
      frame.style.zIndex = "1";

      snapshot.clone.style.position = "absolute";
      snapshot.clone.style.top = `${snapshot.prevTopOffset}px`;
      snapshot.clone.style.left = `${snapshot.prevLeftOffset}px`;
      snapshot.clone.style.width = `${snapshot.prevFrameWidth}px`;
      ghost.appendChild(snapshot.clone);
      this.activeGhost = ghost;
      ghostHost.appendChild(ghost);

      const nextHeight = frame.getBoundingClientRect().height;
      const heightDelta = Math.abs(nextHeight - snapshot.prevFrameHeight);
      const heightChanged =
        heightDelta > 0.5 &&
        heightDelta <= ROUTE_HEIGHT_MORPH_MAX &&
        enterTiming.duration > 0 &&
        typeof stage.animate === "function";
      stage.style.height = `${snapshot.prevFrameHeight}px`;
      stage.dataset.switchingHeight = "true";

      const ghostAnim = ghost.animate(
        [
          { opacity: 1, transform: "scale(1)" },
          { opacity: 0, transform: "scale(0.985)" },
        ],
        { ...exitTiming, fill: "forwards" },
      );
      this.animations.push(ghostAnim);
      let heightAnim: Animation | null = null;
      if (heightChanged) {
        let targetHeight = nextHeight;
        const animateHeight = (from: number, to: number) => {
          const animation = stage.animate(
            [{ height: `${from}px` }, { height: `${to}px` }],
            enterTiming,
          );
          this.animations.push(animation);
          animation.onfinish = () => {
            if (this.animations.includes(animation)) {
              stage.style.removeProperty("height");
              delete stage.dataset.switchingHeight;
              this.clearTransition();
            }
          };
          return animation;
        };
        heightAnim = animateHeight(snapshot.prevFrameHeight, nextHeight);
        // The animation owns the height while the natural incoming height is
        // already underneath it, so the next layout never gets a blank frame.
        stage.style.removeProperty("height");
        // A destination can replace its skeleton with records during the morph.
        // Retarget the live height instead of letting that later read jump.
        this.morphResizeObserver = new ResizeObserver(() => {
          if (!heightAnim || !stage.dataset.switchingHeight) return;
          const latestHeight = frame.getBoundingClientRect().height;
          if (Math.abs(latestHeight - targetHeight) < 0.5) return;
          const currentHeight = stage.getBoundingClientRect().height;
          const previous = heightAnim;
          this.animations = this.animations.filter(
            (animation) => animation !== previous,
          );
          previous.cancel();
          targetHeight = latestHeight;
          heightAnim = animateHeight(currentHeight, targetHeight);
        });
        this.morphResizeObserver.observe(frame);
      } else {
        stage.style.removeProperty("height");
        delete stage.dataset.switchingHeight;
      }
      ghostAnim.onfinish = () => {
        if (this.activeGhost === ghost) {
          ghost.remove();
          this.activeGhost = null;
        }
        if (!heightAnim && this.animations.includes(ghostAnim)) {
          this.clearTransition();
        }
      };
      return;
    }

    // A large outgoing page was not copied: the incoming page slides in at
    // full opacity, with no ghost under it. Fading it from transparent would
    // flash the background and header through the page for the whole slide.
    if (!snapshot.clone) {
      const navTiming = getMotionTiming("navigation");
      if (navTiming.duration <= 0) return;
      const slideFrom =
        snapshot.kind === "push"
          ? "translate3d(18%, 0, 0)"
          : "translate3d(-12%, 0, 0)";
      const frameAnim = frame.animate(
        [{ transform: slideFrom }, { transform: "translate3d(0, 0, 0)" }],
        navTiming,
      );
      this.animations.push(frameAnim);
      frameAnim.onfinish = () => {
        if (this.animations.includes(frameAnim)) {
          this.clearTransition();
        }
      };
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

/**
 * The phone presentation applies below 768px, as CSS and `useFormFactor`
 * do. The query list is cached on the `matchMedia` reference, as
 * `reducedMotionList` does: this runs in the same commit as the clone, and
 * a fresh list per call is pure allocation.
 */
let cachedMatchMediaFn: typeof window.matchMedia | null = null;
let cachedPhoneList: MediaQueryList | null = null;

function isPhonePresentation(): boolean {
  const matchMedia =
    typeof window === "undefined" || typeof window.matchMedia !== "function"
      ? null
      : window.matchMedia;
  if (matchMedia !== cachedMatchMediaFn) {
    cachedMatchMediaFn = matchMedia;
    cachedPhoneList = matchMedia ? matchMedia("(min-width: 768px)") : null;
  }
  return cachedPhoneList ? !cachedPhoneList.matches : false;
}

/**
 * Crossfades with a subtle scale when switching between sibling views such as
 * List and Board or phone board columns, animating host height from the
 * outgoing view to the incoming view on wide layouts while preserving scroll
 * position. Phone sets the incoming height at once. The incoming view never
 * goes transparent: it stays visible under the fading outgoing ghost, and a
 * large outgoing view that has no ghost eases in from near-full opacity.
 * Reduced motion swaps immediately.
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
    this.reducedQuery = reducedMotionList();
    this.reducedQuery?.addEventListener("change", this.handleReducedChange);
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
    const clone = prepareGhostClone(content);
    return {
      clone,
      height: host.getBoundingClientRect().height,
      scrollTop: scroll ? scroll.scrollTop : null,
      animateHeight: !phone && clone !== null,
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

    // A large outgoing view has no ghost: the new content eases in by
    // itself from near-full opacity and the host takes the incoming height
    // at once. Starting from transparent would flash a blank frame.
    const clone = snapshot.clone;
    if (!clone) {
      const enterAnim = content.animate(
        [
          { opacity: 0.92, transform: "scale(0.985)" },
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

      // Measure before starting scale so the natural height is untransformed.
      const nextHeight = currentContent.getBoundingClientRect().height;
      const heightDelta = Math.abs(nextHeight - snapshot.height);
      // A small height change morphs on the main thread, which is cheap and
      // keeps the card around the view in place. A large one would re-lay out
      // the whole host on every frame, so past the cap the incoming height
      // lands at once and the content's own scale carries the switch.
      const heightChanged =
        snapshot.animateHeight &&
        heightDelta > 0.5 &&
        heightDelta <= VIEW_SWITCH_HEIGHT_MORPH_MAX &&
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
      // The incoming view stays fully visible under the fading ghost, so
      // only its scale eases in; its opacity never drops, and there is no
      // gap where both views are transparent.
      const enterAnim = currentContent.animate(
        [{ transform: "scale(0.985)" }, { transform: "scale(1)" }],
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
