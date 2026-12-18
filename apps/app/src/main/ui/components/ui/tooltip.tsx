import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { getMotionTiming } from "@/ui/lib/motion";
import "./primitives.css";

/**
 * The app's one tooltip: a small label that explains a circular control on
 * hover or keyboard focus.
 *
 * Why not `@base-ui/react/tooltip`: `icon-button.tsx` lives in the boot
 * `shell-shared` chunk, so everything it imports lands on the sign-in first
 * paint. The Base UI family is claimed by `vendor-overlay-menu`, which also
 * carries menu, context-menu, menubar, popover and preview-card, so importing
 * it here would put all of those bytes behind the first screen. This
 * primitive is a hook plus one `.ui-tooltip` node: no dependency, no portal
 * machinery, and no React re-render per hover.
 *
 * Behaviour:
 * - Opens after `TOOLTIP_DELAY` ms on a real hover, and at once on keyboard
 *   focus. A tap never leaves one behind: the hover branch needs
 *   `(hover: hover)`, and only a focus the pointer did not cause opens one.
 * - The label is decorative. The control's own `aria-label` already names it,
 *   so the node is `aria-hidden` with no role and no `aria-describedby` ever
 *   points at a node that does not exist yet.
 * - It enters and leaves on the shared motion tokens; reduced motion removes
 *   the travel, never the label.
 */

/** Long enough that a passing pointer never flashes a label. */
const TOOLTIP_DELAY = 450;

/** The enter's own travel: four pixels from the side the label sits on. */
const TOOLTIP_TRAVEL = 4;

/** A label centered on a control at the viewport edge keeps this gutter. */
const TOOLTIP_EDGE_GUTTER = 8;

type Placement = "top" | "bottom" | "right";
type PreferredPlacement = "auto" | "right";

/** One visible label at a time: a second hover replaces the first. */
let activeNode: HTMLDivElement | null = null;
/** The label still fading out, so a new one can clear it instead of stacking. */
let exitingNode: HTMLDivElement | null = null;
let exitingAnim: Animation | null = null;
let showTimer = 0;
/** The control whose hover started `showTimer`, so only it can cancel it. */
let pendingTimerOwner: HTMLElement | null = null;

/**
 * Real pointer activity, tracked at module scope. An overlay that opens under
 * a stationary pointer moves a fresh control beneath it, and the browser fires
 * `pointerenter` on that control even though the person never moved: only a
 * recent genuine move may arm a hover label.
 */
let lastPointerActivity: "move" | "press" | "key" | null = null;
let lastPointerMoveAt = 0;
let pointerTrackingAttached = false;

function trackPointerMove() {
  lastPointerActivity = "move";
  lastPointerMoveAt = performance.now();
}

function trackPointerPress() {
  lastPointerActivity = "press";
}

/** A key can open an overlay under a stationary pointer exactly like a press
 *  can, so it is activity that is not a hover. */
function trackKeyPress() {
  lastPointerActivity = "key";
}

/** Attaches the passive capture listeners once, in a browser only. */
function attachPointerTracking() {
  if (pointerTrackingAttached || typeof window === "undefined") return;
  pointerTrackingAttached = true;
  window.addEventListener("pointermove", trackPointerMove, {
    capture: true,
    passive: true,
  });
  for (const type of ["pointerdown", "pointerup", "pointercancel"] as const) {
    window.addEventListener(type, trackPointerPress, {
      capture: true,
      passive: true,
    });
  }
  window.addEventListener("keydown", trackKeyPress, {
    capture: true,
    passive: true,
  });
}

attachPointerTracking();

/**
 * Cancels the pending hover timer. With an owner, only that control's own
 * timer is dropped: a sibling leaving must not take another control's pending
 * label. Without one (scroll, resize, Escape, a replacement) the timer is
 * cancelled whatever started it.
 */
function clearShowTimer(owner?: HTMLElement | null) {
  if (owner !== undefined && pendingTimerOwner !== owner) return;
  if (showTimer) {
    clearTimeout(showTimer);
    showTimer = 0;
  }
  pendingTimerOwner = null;
}

/** Takes one label off the page and forgets it if it was the fading one. */
function removeNode(node: HTMLDivElement) {
  node.remove();
  if (exitingNode === node) {
    exitingNode = null;
    exitingAnim = null;
  }
}

/**
 * Drops a label that is still fading out, at once. An exit that is cancelled
 * reports back through its own `oncancel`, so the node never outlives this
 * call, and a new label is never drawn under an old one.
 */
function clearExiting() {
  const node = exitingNode;
  const animation = exitingAnim;
  exitingNode = null;
  exitingAnim = null;
  animation?.cancel();
  node?.remove();
}

/** True where the device has a pointer that can hover and leave again. */
function canHover(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(hover: hover)").matches
  );
}

function detachTracking() {
  window.removeEventListener("scroll", dismissTooltip, true);
  window.removeEventListener("resize", dismissTooltip);
  window.removeEventListener("keydown", dismissOnEscape, true);
}

/** A label anchored to a control cannot follow it, so any scroll or resize
 *  takes it away instead of leaving it over the wrong thing. The wrapper is
 *  needed because a listener would hand `hideTooltip` the event itself. */
function dismissTooltip() {
  hideTooltip();
}

/** Escape dismisses the visible label. A hover leaves the control unfocused, so
 *  its own keydown handler never sees the key and the label would outlive it. */
function dismissOnEscape(event: KeyboardEvent) {
  if (event.key !== "Escape") return;
  hideTooltip();
}

function hideTooltip(immediate = false, owner?: HTMLDivElement | null) {
  if (owner !== undefined) {
    // A control dismisses only the label it owns. One whose label was already
    // replaced or dismissed leaves the current label to its owner.
    if (owner === null || activeNode !== owner) return;
  } else {
    clearShowTimer();
  }
  const node = activeNode;
  activeNode = null;
  detachTracking();
  if (!node) return;
  const { duration, easing } = getMotionTiming("exit");
  if (immediate || duration <= 0) {
    removeNode(node);
    return;
  }
  const animation = node.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration,
    easing,
    fill: "forwards",
  });
  exitingNode = node;
  exitingAnim = animation;
  // Both endings clean up: a cancelled exit would otherwise leave an
  // `opacity: 0` node behind in the document body for good.
  animation.onfinish = () => removeNode(node);
  animation.oncancel = () => removeNode(node);
}

/** A label needs this much room above its control to sit there. */
const TOOLTIP_TOP_ROOM = 56;

/**
 * True when there is no room above the control for a label. Inside a dialog
 * the measurement is taken from the dialog's own top edge as well: the label
 * portals to the document body, so above a Close circle pinned to the top of a
 * dialog it would land on the scrim instead of inside the panel.
 */
function lacksRoomAbove(anchor: HTMLElement, rect: DOMRect): boolean {
  if (rect.top < TOOLTIP_TOP_ROOM) return true;
  const dialog = anchor.closest<HTMLElement>('[data-slot="dialog-content"]');
  if (!dialog) return false;
  return rect.top - dialog.getBoundingClientRect().top < TOOLTIP_TOP_ROOM;
}

/**
 * Places the label above the control, flipping it below when there is no room
 * above it. The label is already in the document, so its own width can hold
 * its center inside the viewport: a circle at the left or right edge keeps its
 * label on screen.
 */
function placeNode(
  node: HTMLDivElement,
  anchor: HTMLElement,
  preferred: PreferredPlacement,
): Placement {
  const rect = anchor.getBoundingClientRect();
  if (preferred === "right") {
    const halfH = node.offsetHeight / 2;
    const anchorCenterY = rect.top + rect.height / 2;
    const clampedY = Math.max(
      TOOLTIP_EDGE_GUTTER + halfH,
      Math.min(window.innerHeight - TOOLTIP_EDGE_GUTTER - halfH, anchorCenterY),
    );
    node.style.left = `${Math.round(rect.right)}px`;
    node.style.top = `${Math.round(clampedY)}px`;
    node.dataset.placement = "right";
    return "right";
  }
  const placement: Placement = lacksRoomAbove(anchor, rect) ? "bottom" : "top";
  const halfW = node.offsetWidth / 2;
  const anchorCenterX = rect.left + rect.width / 2;
  const clampedX = Math.max(
    TOOLTIP_EDGE_GUTTER + halfW,
    Math.min(window.innerWidth - TOOLTIP_EDGE_GUTTER - halfW, anchorCenterX),
  );
  node.style.left = `${Math.round(clampedX)}px`;
  node.style.top = `${Math.round(
    placement === "top" ? rect.top : rect.bottom,
  )}px`;
  node.dataset.placement = placement;
  return placement;
}

function showTooltip(
  anchor: HTMLElement,
  label: string,
  preferred: PreferredPlacement,
): HTMLDivElement {
  hideTooltip(true);
  clearExiting();
  const node = document.createElement("div");
  node.className = "ui-tooltip";
  // The control's own `aria-label` names it; this node only mirrors those
  // words for the eye, so assistive tech is never told the same thing twice.
  // It carries no `role`, because a decorative node with `aria-hidden` must
  // not also claim to be a tooltip.
  node.setAttribute("aria-hidden", "true");
  node.textContent = label;
  // Measured in the document: `placeNode` reads `offsetWidth` to keep the
  // label inside the viewport, which a detached node cannot report.
  document.body.appendChild(node);
  const placement = placeNode(node, anchor, preferred);
  activeNode = node;
  window.addEventListener("scroll", dismissTooltip, true);
  window.addEventListener("resize", dismissTooltip);
  // Capture phase, so the label goes even when a focused child handles the key
  // first; the event is not consumed, so whatever owns Escape keeps it.
  window.addEventListener("keydown", dismissOnEscape, true);
  const { duration, easing } = getMotionTiming("enter");
  if (duration <= 0) return node;
  // The slide rides `transform`, not `translate`: `translate` holds the
  // centering offset the stylesheet set, and an animated `translate` would
  // replace it and park the label off its control.
  const fromTransform =
    placement === "right"
      ? `translateX(${-TOOLTIP_TRAVEL}px)`
      : `translateY(${placement === "top" ? TOOLTIP_TRAVEL : -TOOLTIP_TRAVEL}px)`;
  const toTransform = placement === "right" ? "translateX(0)" : "translateY(0)";
  node.animate(
    [
      { opacity: 0, transform: fromTransform },
      { opacity: 1, transform: toTransform },
    ],
    { duration, easing, fill: "backwards" },
  );
  return node;
}

/**
 * Hover and focus handlers for one control, plus the effect that takes the
 * label away when the control unmounts. Spread the result onto the control
 * itself: several circular buttons are render targets for a Base UI part, so
 * they must stay a single element and cannot be wrapped.
 */
export function useTooltip(
  label: string | null | undefined,
  options?: { placement?: PreferredPlacement },
): {
  onPointerEnter: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerLeave: () => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerDown: () => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onFocus: (event: ReactFocusEvent<HTMLElement>) => void;
  onBlur: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
} {
  const anchorRef = useRef<HTMLElement | null>(null);
  const pointerFocus = useRef(false);
  const labelRef = useRef(label);
  const placementRef = useRef<PreferredPlacement>(options?.placement ?? "auto");
  /** The label node this control currently owns, so a rename retitles it. */
  const shownNodeRef = useRef<HTMLDivElement | null>(null);
  // True when the hover timer rejected a layout-induced enter. A layout
  // shift can put a control under a stationary pointer, and the browser
  // fires pointerenter without any real movement. The timer correctly
  // refuses that enter, but Chromium then fires only pointermove (never a
  // second pointerenter) when the person finally moves inside the same
  // control, so this flag lets that first real move re-arm the hover.
  const suppressedEnterRef = useRef(false);
  // The timer and the focus handlers read this ref, so it follows the prop on
  // the commit that changed it, never during render. A visible label is kept in
  // sync in the same commit: a toggle that renames itself must never leave the
  // old words hanging over the control.
  useLayoutEffect(() => {
    const previousPlacement = placementRef.current;
    labelRef.current = label;
    placementRef.current = options?.placement ?? "auto";
    const node = shownNodeRef.current;
    // Another control already replaced or dismissed this node.
    if (node && node !== activeNode) {
      shownNodeRef.current = null;
      return;
    }
    if (!node) return;
    const anchor = anchorRef.current;
    if (!label || !anchor?.isConnected) {
      hideTooltip(true);
      shownNodeRef.current = null;
      return;
    }
    if (
      node.textContent !== label ||
      previousPlacement !== placementRef.current
    ) {
      node.textContent = label;
      placeNode(node, anchor, placementRef.current);
    }
  });

  // A control that unmounts takes its own label, and only its own, with it.
  useEffect(
    () => () => {
      clearShowTimer(anchorRef.current);
      hideTooltip(true, shownNodeRef.current);
      anchorRef.current = null;
      shownNodeRef.current = null;
      suppressedEnterRef.current = false;
    },
    [],
  );

  // Arms the hover timer for one control. The arm time is captured so the
  // expiry check judges pointer activity against when the hover started, not
  // against when a loaded CPU eventually fires the timer: a setTimeout lag
  // must never reject a genuine stationary hover.
  const scheduleShow = useCallback((anchor: HTMLElement) => {
    const armedAt = performance.now();
    anchorRef.current = anchor;
    clearShowTimer();
    showTimer = window.setTimeout(() => {
      showTimer = 0;
      pendingTimerOwner = null;
      const liveText = labelRef.current;
      if (!anchor.isConnected || !liveText) return;
      // An overlay opening under a stationary pointer moves a fresh control
      // under it, and the browser enters that control on its own. Only a
      // genuine move near the arm time may open a label; an enter that still
      // sits on the press or key that opened the overlay must not.
      if (lastPointerActivity !== "move" || lastPointerMoveAt < armedAt - 250) {
        // No label will follow this enter: drop the anchor so a later leave
        // does not try to dismiss one this control never showed, and remember
        // the suppression so a real move inside the control can re-arm it.
        anchorRef.current = null;
        suppressedEnterRef.current = true;
        return;
      }
      shownNodeRef.current = showTooltip(
        anchor,
        liveText,
        placementRef.current,
      );
    }, TOOLTIP_DELAY);
    pendingTimerOwner = anchor;
  }, []);

  const onPointerEnter = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      suppressedEnterRef.current = false;
      const text = labelRef.current;
      if (!text || event.pointerType === "touch" || !canHover()) return;
      scheduleShow(event.currentTarget);
    },
    [scheduleShow],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      // Only a suppressed layout-induced enter re-arms on a move. A normal
      // hover already has its timer running, and a label the user dismissed
      // with Escape while still hovered stays dismissed: both return here
      // without touching any timer.
      if (!suppressedEnterRef.current) return;
      const text = labelRef.current;
      if (!text) return;
      if (event.pointerType === "touch" || !canHover()) return;
      if (lastPointerActivity !== "move") return;
      suppressedEnterRef.current = false;
      scheduleShow(event.currentTarget);
    },
    [scheduleShow],
  );

  const onPointerLeave = useCallback(() => {
    suppressedEnterRef.current = false;
    clearShowTimer(anchorRef.current);
    const owner = shownNodeRef.current;
    anchorRef.current = null;
    shownNodeRef.current = null;
    hideTooltip(false, owner);
  }, []);

  // A tap focuses the control too, and a label left over the page after the
  // finger lifts would be noise, so pointer-caused focus never opens one. The
  // flag clears on every way a press can end, so a gesture that is cancelled
  // or lifted outside the control still leaves the next keyboard focus free to
  // open a label.
  const onPointerDown = useCallback(() => {
    suppressedEnterRef.current = false;
    pointerFocus.current = true;
  }, []);

  const onPointerUp = useCallback(() => {
    pointerFocus.current = false;
  }, []);

  const onPointerCancel = useCallback(() => {
    pointerFocus.current = false;
  }, []);

  const onFocus = useCallback((event: ReactFocusEvent<HTMLElement>) => {
    const fromPointer = pointerFocus.current;
    pointerFocus.current = false;
    if (fromPointer) return;
    const text = labelRef.current;
    if (!text || !event.currentTarget.matches(":focus-visible")) return;
    anchorRef.current = event.currentTarget;
    shownNodeRef.current = showTooltip(
      event.currentTarget,
      text,
      placementRef.current,
    );
  }, []);

  const onBlur = useCallback(() => {
    suppressedEnterRef.current = false;
    pointerFocus.current = false;
    clearShowTimer(anchorRef.current);
    const owner = shownNodeRef.current;
    anchorRef.current = null;
    shownNodeRef.current = null;
    hideTooltip(false, owner);
  }, []);

  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    suppressedEnterRef.current = false;
    clearShowTimer(anchorRef.current);
    const owner = shownNodeRef.current;
    shownNodeRef.current = null;
    hideTooltip(false, owner);
  }, []);

  return {
    onPointerEnter,
    onPointerLeave,
    onPointerMove,
    onPointerDown,
    onPointerUp,
    onPointerCancel,
    onFocus,
    onBlur,
    onKeyDown,
  };
}
