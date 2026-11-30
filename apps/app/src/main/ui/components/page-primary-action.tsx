import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "@/ui/components/ui/button";
import { hasOpenOverlay, hasOpenWorkDialog } from "@/ui/components/work-tabs";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";

/**
 * The shell slot outside the animated page frame. `.shell-page-frame` is
 * transformed during route transitions, and a transform on any ancestor makes
 * that ancestor the containing block for `position: fixed`, which pushed the
 * phone action inside an empty table and then teleported it to the viewport
 * bottom. Portalling to this host keeps the action anchored to the viewport.
 */
export const PhonePrimaryActionHostContext = createContext<HTMLElement | null>(
  null,
);

export type PagePrimaryActionProps = Omit<
  ComponentProps<typeof Button>,
  "shape" | "children"
> & {
  icon: ReactNode;
  label: string;
};

/**
 * A page is active only while none of its ancestors up to the scroll container
 * hides it: a background `work-page-host`, an inactive work layer and a
 * transition ghost clone all set one of these markers.
 */
function isAnchorVisible(anchor: HTMLElement): boolean {
  const stop = anchor.closest(".shell-main") ?? document.body;
  for (
    let element = anchor.parentElement;
    element && element !== stop;
    element = element.parentElement
  ) {
    if (
      element.hidden ||
      element.hasAttribute("inert") ||
      element.classList.contains("shell-page-exit")
    )
      return false;
  }
  return true;
}

/**
 * Reports whether the page holding the anchor is the active one. Runs before
 * the first paint so a page that mounts already hidden never shows the action.
 */
function useAnchorVisible(
  anchorRef: RefObject<HTMLSpanElement | null>,
  enabled: boolean,
): boolean {
  const [visible, setVisible] = useState(false);
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!enabled || !anchor) {
      setVisible(false);
      return;
    }
    setVisible(isAnchorVisible(anchor));
    const observer = new MutationObserver(() => {
      setVisible(isAnchorVisible(anchor));
    });
    const stop = anchor.closest(".shell-main") ?? document.body;
    for (
      let element: HTMLElement | null = anchor;
      element && element !== stop;
      element = element.parentElement
    ) {
      observer.observe(element, {
        attributes: true,
        attributeFilter: ["hidden", "inert", "class"],
      });
    }
    return () => observer.disconnect();
  }, [anchorRef, enabled]);
  return visible;
}

/**
 * Phone FAB handoff. A sibling route swap unmounts one page's action and
 * mounts the next one into the same host in the same commit, so the incoming
 * action must take over in place instead of replaying its entrance, or the
 * capsule blinks out and fades back in on every navigation between two pages
 * that both hold one. Tracking is per host: a layered page's action never
 * reads another host's unmount as its own handoff.
 */
type FabHostState = {
  /** The owners currently mounted into this host. */
  active: Set<symbol>;
  /** The owner that most recently unmounted from this host. */
  lastOwner: symbol | null;
  lastUnmountedAt: number;
};

const fabHosts = new WeakMap<Element, FabHostState>();
const FAB_HANDOFF_MS = 120;

function fabHostState(host: Element): FabHostState {
  let state = fabHosts.get(host);
  if (!state) {
    state = { active: new Set(), lastOwner: null, lastUnmountedAt: -Infinity };
    fabHosts.set(host, state);
  }
  return state;
}

/**
 * The one primary action of a page.
 *
 * Wide layouts keep the labelled capsule beside the page heading. On phone it
 * floats at the bottom right, so it is rendered beside the heading as a marker
 * span only and portalled into `PhonePrimaryActionHostContext`, which the shell
 * places outside `.shell-scroll` and outside `PageTransitionStage`.
 */
export function PagePrimaryAction({
  icon,
  label,
  className,
  ref,
  title,
  "aria-label": ariaLabel,
  ...props
}: PagePrimaryActionProps) {
  const phone = useFormFactor();
  const host = useContext(PhonePrimaryActionHostContext);
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const labelRef = useRef<HTMLSpanElement | null>(null);
  // One symbol per component instance, shared across StrictMode's synthetic
  // cleanup and remount, so that remount is never mistaken for a handoff.
  const instanceRef = useRef<symbol>(Symbol("fab"));
  const portaled = phone && host !== null;
  const visible = useAnchorVisible(anchorRef, portaled);
  const [handoff, setHandoff] = useState(false);

  // The outgoing page's action cleans up before this mount effect runs in
  // the same commit, so the handoff check reads the host's tracker at a
  // moment no render-time initial state could see yet. This mount takes over
  // in place when another distinct owner is already active on the host, or a
  // different owner just left it inside the handoff window; StrictMode's
  // remount shares this instance's own symbol, so `lastOwner === id` and a
  // first mount never reads as a handoff. The capsule only portals after the
  // anchor visibility pass above re-renders, still before the first paint, so
  // the gating attribute is in place before the capsule ever paints.
  useLayoutEffect(() => {
    if (!portaled || !host) return;
    const state = fabHostState(host);
    const id = instanceRef.current;
    const tookOver =
      [...state.active].some((owner) => owner !== id) ||
      (state.lastOwner !== null &&
        state.lastOwner !== id &&
        performance.now() - state.lastUnmountedAt < FAB_HANDOFF_MS);
    setHandoff(tookOver);
    state.active.add(id);
    return () => {
      state.active.delete(id);
      state.lastOwner = id;
      state.lastUnmountedAt = performance.now();
    };
  }, [portaled, host]);

  useEffect(() => {
    if (phone) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== "n"
      ) {
        return;
      }
      const focusTarget =
        event.target instanceof Element ? event.target : document.activeElement;
      if (
        focusTarget instanceof HTMLElement &&
        (focusTarget.isContentEditable ||
          focusTarget.closest(
            'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="combobox"], [role="menu"], [role="listbox"]',
          ))
      ) {
        return;
      }
      // The floating calculator and other overlays keep N for themselves.
      if (hasOpenWorkDialog() || hasOpenOverlay()) return;
      const workPageOpen = Array.from(
        document.querySelectorAll<HTMLElement>("[data-work-page]"),
      ).some(
        (element) =>
          element.getClientRects().length > 0 &&
          !element.closest("[hidden], [inert], .shell-page-exit"),
      );
      if (workPageOpen) return;
      const buttonEl = buttonRef.current;
      if (
        !buttonEl ||
        buttonEl.disabled ||
        buttonEl.getAttribute("aria-disabled") === "true" ||
        buttonEl.getClientRects().length === 0 ||
        !isAnchorVisible(buttonEl)
      ) {
        return;
      }
      event.preventDefault();
      buttonEl.click();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phone]);

  // Measure the single-line label width before first paint so the phone capsule
  // can animate an explicit pixel width smoothly between expanded and folded.
  useLayoutEffect(() => {
    const buttonEl = buttonRef.current;
    const labelEl = labelRef.current;
    if (!portaled || !visible || !buttonEl || !labelEl) {
      if (buttonEl) {
        buttonEl.style.removeProperty("--fab-label-w");
        delete buttonEl.dataset.fabMeasured;
      }
      return;
    }

    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      // scrollWidth is unaffected by scale transforms during enter motion;
      // +1px absorbs subpixel rounding so ordinary labels never trigger ellipsis.
      const width = Math.ceil(labelEl.scrollWidth);
      if (width > 0) {
        buttonEl.style.setProperty("--fab-label-w", `${width + 1}px`);
        buttonEl.dataset.fabMeasured = "true";
      } else {
        buttonEl.style.removeProperty("--fab-label-w");
        delete buttonEl.dataset.fabMeasured;
      }
    };

    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(labelEl);
    const textScaleObserver = new MutationObserver(measure);
    textScaleObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-text-size", "data-text-large"],
    });
    void document.fonts?.ready.then(measure);

    return () => {
      cancelled = true;
      resize.disconnect();
      textScaleObserver.disconnect();
    };
  }, [portaled, visible, label]);

  const assignButtonRef = (node: HTMLButtonElement | null) => {
    buttonRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  };

  const resolvedTitle = phone
    ? title
    : title
      ? title.includes("(N)")
        ? title
        : `${title} (N)`
      : `${label} (N)`;

  const button = (
    <Button
      ref={assignButtonRef}
      shape="capsule"
      className={cn("page-primary-action", className)}
      aria-label={ariaLabel ?? label}
      title={resolvedTitle}
      data-fab-handoff={handoff ? "true" : undefined}
      {...props}
    >
      {icon}
      <span ref={labelRef}>{label}</span>
    </Button>
  );

  if (!portaled) return button;

  return (
    <>
      <span ref={anchorRef} className="page-primary-action-anchor" hidden />
      {host && visible ? createPortal(button, host) : null}
    </>
  );
}
