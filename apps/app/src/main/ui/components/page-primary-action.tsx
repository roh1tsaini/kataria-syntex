import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "@/ui/components/ui/button";
import { hasOpenOverlay } from "@/ui/lib/app-overlays";
import {
  hasOpenWorkDialog,
  hasVisibleWorkPage,
} from "@/ui/lib/overlay-registry";
import {
  isAnchorVisible,
  useAnchorVisible,
} from "@/ui/components/phone-bottom-search";
import { useTooltip } from "@/ui/components/ui/tooltip";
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
 * Phone labels for the two long Job work actions. The phone capsule shares its
 * bottom line with the More, Filter / Sort and Search circles, so the full
 * wide labels fold it to an icon circle at common phone widths; the short
 * labels match the work tab labels and keep the capsule readable.
 */
const PHONE_LABELS: Record<string, string> = {
  "New Job Work Challan": "New challan",
  "Receive from job worker": "New receive",
};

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
  onPointerEnter,
  onFocus,
  ...props
}: PagePrimaryActionProps) {
  const phone = useFormFactor();
  const displayLabel = phone ? (PHONE_LABELS[label] ?? label) : label;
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
      // The Calculator page and the app's other overlays cover the page's own
      // action, so New must not fire underneath them.
      if (hasOpenWorkDialog() || hasOpenOverlay()) return;
      // A work page on screen owns the key through its own action; the
      // registry answers from the mounted pages instead of a document sweep.
      if (hasVisibleWorkPage()) return;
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

  // Measure the full label and capsule before first paint. A capsule whose
  // complete readable label cannot fit folds to its icon circle instead of
  // clipping the text into a fragment.
  useLayoutEffect(() => {
    const buttonEl = buttonRef.current;
    const labelEl = labelRef.current;
    if (!portaled || !visible || !buttonEl || !labelEl) {
      if (buttonEl) {
        buttonEl.style.removeProperty("--fab-label-w");
        delete buttonEl.dataset.fabMeasured;
        delete buttonEl.dataset.fabFold;
      }
      return;
    }

    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      // scrollWidth is unaffected by scale transforms during enter motion;
      // +1px absorbs subpixel rounding so ordinary labels never trigger ellipsis.
      const width = Math.ceil(labelEl.scrollWidth);
      if (width <= 0) {
        buttonEl.style.removeProperty("--fab-label-w");
        delete buttonEl.dataset.fabMeasured;
        delete buttonEl.dataset.fabFold;
        return;
      }
      buttonEl.style.setProperty("--fab-label-w", `${width + 1}px`);
      buttonEl.dataset.fabMeasured = "true";

      // Resolve the exact expanded formula and the available maximum in the
      // button's own token context. Using the expanded formula even while
      // folded prevents a folded measurement from unfolding itself again.
      const probe = document.createElement("span");
      probe.setAttribute("aria-hidden", "true");
      probe.style.cssText =
        "position:absolute;display:block;visibility:hidden;pointer-events:none;padding:0;border:0;max-width:none";
      buttonEl.append(probe);
      probe.style.width =
        "calc(var(--space-grid) * 2 + var(--fab-icon-size) + var(--space-inline) + var(--fab-label-w) + var(--border-w) * 2)";
      const fullWidth = probe.getBoundingClientRect().width;
      probe.style.width = "var(--fab-max-w)";
      const maxWidth = probe.getBoundingClientRect().width;
      probe.remove();
      if (fullWidth > 0 && maxWidth > 0 && fullWidth > maxWidth + 0.5) {
        buttonEl.dataset.fabFold = "true";
      } else {
        delete buttonEl.dataset.fabFold;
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
    const shell = buttonEl.closest(".app-shell-root");
    if (shell) {
      textScaleObserver.observe(shell, {
        attributes: true,
        attributeFilter: ["data-filter-action", "data-more-action"],
      });
    }
    window.addEventListener("resize", measure);
    void document.fonts?.ready.then(measure);

    return () => {
      cancelled = true;
      resize.disconnect();
      textScaleObserver.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [portaled, visible, displayLabel]);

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

  // The capsule states the shortcut its key fires, in the one styled label the
  // shell's other controls use, instead of the browser's own bubble.
  const tooltip = useTooltip(resolvedTitle);

  const button = (
    <Button
      ref={assignButtonRef}
      shape="capsule"
      className={cn("page-primary-action", className)}
      {...tooltip}
      onPointerEnter={(event) => {
        tooltip.onPointerEnter(event);
        onPointerEnter?.(event);
      }}
      onFocus={(event) => {
        tooltip.onFocus(event);
        onFocus?.(event);
      }}
      aria-label={ariaLabel ?? displayLabel}
      data-fab-handoff={handoff ? "true" : undefined}
      {...props}
    >
      {icon}
      <span ref={labelRef}>{displayLabel}</span>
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
