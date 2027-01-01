import {
  memo,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import "./work-tabs.css";
import { isWhatsAppTab, useWorkTabs, type WorkTab } from "@/store/work-tabs";
import {
  focusWhatsAppTab,
  onWhatsAppFocusReturn,
  setWhatsAppTab,
  whatsAppAccounts,
  type WhatsAppTabBounds,
} from "@/lib/platform-whatsapp";
import { toast } from "@/ui/components/toast";
import { setToastsDocked } from "@/ui/components/toast-store";
import { LoadingButton } from "@/ui/components/loading-button";
import { Spinner } from "@/ui/components/ui/spinner";
import {
  clearWhatsAppStill,
  refreshWhatsAppStill,
  useWhatsAppStill,
} from "@/ui/lib/whatsapp-still";
import { WhatsAppIcon, useWhatsAppHostState } from "./whatsapp-host";
import {
  APP_OVERLAY_SELECTOR,
  appOverlayCovers,
  appOverlayOpen,
} from "@/ui/lib/app-overlays";
import { lazyRoute } from "@/lib/lazy-route";
import { paneId, tabId } from "./work-tab-ids";
import { createLayoutFrame } from "@/ui/lib/layout-frame";
import { getMotionTiming } from "@/ui/lib/motion";

const WhatsAppToolbar = lazyRoute(() =>
  import("./whatsapp-toolbar").then((module) => ({
    default: module.WhatsAppToolbar,
  })),
);

/** A fresh workspace can render the previous workspace's tabs for one pass
 *  before it resets; only tabs still in the store may drive the host. */
export function liveWhatsAppTab(id: string) {
  return useWorkTabs
    .getState()
    .tabs.some((tab) => tab.id === id && isWhatsAppTab(tab));
}

export function releaseWhatsApp(hosted: RefObject<string | null>) {
  if (hosted.current === null) return;
  hosted.current = null;
  // Closes the views and deletes waiting files; the linked session stays.
  void setWhatsAppTab(null).catch(() => undefined);
}

/** Attribute changes that can show or hide a menu, popup or dialog. */
const WATCHED_ATTRIBUTES = [
  "hidden",
  "inert",
  "data-open",
  "data-state",
  "aria-hidden",
  "data-expanded",
];
/**
 * The overlay surfaces without the open-state parts of APP_OVERLAY_SELECTOR.
 * A mutation record is read after it lands, so an overlay that just closed no
 * longer matches its open-state selector; its role, slot, calculator scope or
 * toast region is still matchable. A toast stack is matched on its own so an
 * expansion toggle is caught in both directions.
 */
const OVERLAY_OWNER_SELECTOR = `${APP_OVERLAY_SELECTOR}, [data-calculator-scope], .toast-region, .toast-stack`;

/** An element that is an overlay, sits inside one or holds one. */
function overlayRelated(element: Element) {
  return (
    element.closest(OVERLAY_OWNER_SELECTOR) !== null ||
    element.querySelector(OVERLAY_OWNER_SELECTOR) !== null
  );
}

/**
 * Whether a mutation batch can change what `appOverlayOpen()` sees. A text
 * swap cannot, and neither can an attribute edit on an element with no
 * overlay above it or below it; both still count when they touch one. An
 * Element added or removed always counts: it can be an overlay itself, or
 * carry one.
 */
function overlayMutations(records: MutationRecord[]) {
  for (const record of records) {
    if (record.type === "childList") {
      for (const node of record.addedNodes)
        if (node instanceof Element) return true;
      for (const node of record.removedNodes)
        if (node instanceof Element) return true;
      // A text-only change still resizes an overlay with no element child.
      if (record.target instanceof Element && overlayRelated(record.target))
        return true;
      continue;
    }
    if (record.target instanceof Element && overlayRelated(record.target))
      return true;
  }
  return false;
}

/** WhatsApp has painted its first full screen by then. */
const STILL_SETTLE_MS = 600;

/** Every presentation sent to the host carries a larger number than the
 *  last, so a late message never reshows WhatsApp that a newer one hid. */
let presentationRevision = 0;

const TOAST_REGION_SELECTOR = ".toast-region";
const DOCK_VARS = [
  "--toast-dock-top",
  "--toast-dock-row-h",
  "--toast-dock-right",
  "--toast-dock-width",
] as const;
const TOAST_BUTTON_SELECTOR =
  '.toast-region .toast-slot[data-tier="front"]:not([data-closing="true"]) button';

/** Focus on the front notification; false when there is none to take it. */
function focusNotice() {
  const button = document.querySelector<HTMLElement>(TOAST_BUTTON_SELECTOR);
  button?.focus();
  return button !== null;
}

/** A CSS length token in pixels, such as `--space-2`. */
function tokenPx(name: string) {
  return (
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(name),
    ) || 0
  );
}

/** Desktop: the WhatsApp tab. A compact top bar (account button, reload, and
 *  waiting note when needed) sits above an edge-to-edge canvas that the host
 *  fills with WhatsApp Web. The canvas shows a quiet opening cue or a Retry
 *  while WhatsApp is not on screen, and a calm muted surface while a dialog
 *  or panel covers it. The "+" new work tab menu draws on its own overlay
 *  view above WhatsApp, so it never hides it. */
export const WhatsAppTabPane = memo(function WhatsAppTabPane({
  tab,
  visible,
  occluded,
}: {
  tab: WorkTab;
  visible: boolean;
  occluded: boolean;
}) {
  const paneRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const host = useWhatsAppHostState();
  const [covered, setCovered] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [toolbarNode, setToolbarNode] = useState<HTMLDivElement | null>(null);
  // The toolbar's own menu and dialogs hide WhatsApp before they paint.
  const held = useRef(false);
  const measureRef = useRef<() => void>(() => undefined);
  const onCover = useCallback((next: boolean) => {
    if (held.current === next) return;
    held.current = next;
    measureRef.current();
  }, []);
  const focusWhatsApp = useCallback(
    () => focusWhatsAppTab(tab.id, "whatsapp"),
    [tab.id],
  );
  // Tab past the toolbar enters WhatsApp; if WhatsApp refuses focus, it
  // moves on to the notifications, then the selected tab. Shift+Tab before
  // the toolbar returns to the selected tab.
  const onTabOut = useCallback(
    (direction: "forward" | "back") => {
      const focusTab = () => document.getElementById(tabId(tab.id))?.focus();
      if (direction === "back") {
        focusTab();
        return;
      }
      void focusWhatsAppTab(tab.id, "whatsapp")
        .catch(() => false)
        .then((entered) => {
          if (!entered && !focusNotice()) focusTab();
        });
    },
    [tab.id],
  );
  const load = host?.paneState ?? "loading";
  const still = useWhatsAppStill();
  const live = load === "ready" || load === "signed-out";
  const activeAccount = host?.activeAccountId;
  // Keeps the picture under WhatsApp fresh. Whatever opens a dialog is a move,
  // a press or a key in the app first, so the picture is renewed by then.
  useEffect(() => {
    if (!visible || !live) return;
    const soon = window.setTimeout(
      () => void refreshWhatsAppStill(tab.id),
      STILL_SETTLE_MS,
    );
    const onMove = () => void refreshWhatsAppStill(tab.id, 1_000);
    const onPress = () => void refreshWhatsAppStill(tab.id, 250);
    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("keydown", onPress, true);
    return () => {
      window.clearTimeout(soon);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("keydown", onPress, true);
    };
  }, [tab.id, visible, live, load]);
  // Another account, a reload or a closed tab: the picture is of the wrong one.
  useEffect(() => {
    if (!live) return;
    return clearWhatsAppStill;
  }, [live, activeAccount]);
  const activeLabel =
    host?.accounts.find((account) => account.id === host.activeAccountId)
      ?.label ?? "Account 1";

  useLayoutEffect(() => {
    const pane = paneRef.current;
    const frame = frameRef.current;
    const canvas = canvasRef.current;
    if (!pane || !frame || !canvas) return;
    // Per run, so a remount always re-sends its presentation.
    let sent: string | null = null;
    let frameId = 0;
    let overlayShown = appOverlayOpen();
    let heldEdge = 0;
    let holdTimer = 0;
    const shellLayoutState = () => {
      const shell = document.querySelector(".app-shell-root");
      return {
        sidebar: shell?.getAttribute("data-sidebar"),
        calculatorDocked: shell?.getAttribute("data-calculator-docked"),
        calculatorSide: shell?.getAttribute("data-calculator-side"),
      };
    };
    let shellLayout = shellLayoutState();
    const root = document.documentElement;
    const toolbar = pane.querySelector<HTMLElement>(".whatsapp-toolbar");
    const lead = pane.querySelector<HTMLElement>(".whatsapp-toolbar-lead");
    const waitingChip = pane.querySelector<HTMLElement>(
      ".whatsapp-waiting-chip",
    );
    const setRootVar = (name: string, value: string) => {
      if (root.style.getPropertyValue(name) !== value)
        root.style.setProperty(name, value);
    };
    // WhatsApp draws above the app, so notifications dock at the right end of
    // the toolbar row, in the free slot after the left controls and waiting
    // note. The canvas never moves for them.
    const placeDock = () => {
      if (!toolbar) return;
      const bar = toolbar.getBoundingClientRect();
      const style = getComputedStyle(toolbar);
      const gap = Number.parseFloat(style.columnGap) || 0;
      const borderBottom = Number.parseFloat(style.borderBottomWidth) || 0;
      const end = bar.right - (Number.parseFloat(style.paddingRight) || 0);
      const chip = pane.querySelector(".whatsapp-waiting-chip");
      const start =
        Math.max(
          bar.left + (Number.parseFloat(style.paddingLeft) || 0),
          lead?.getBoundingClientRect().right ?? 0,
          chip?.getBoundingClientRect().right ?? 0,
        ) + gap;
      setRootVar("--toast-dock-top", `${Math.round(bar.top)}px`);
      setRootVar(
        "--toast-dock-row-h",
        `${Math.max(0, Math.round(bar.height - borderBottom))}px`,
      );
      setRootVar(
        "--toast-dock-right",
        `${Math.max(0, Math.round(root.clientWidth - end))}px`,
      );
      setRootVar(
        "--toast-dock-width",
        `${Math.max(0, Math.round(Math.min(tokenPx("--toast-dock-max-w"), end - start)))}px`,
      );
    };

    const present = (
      bounds: WhatsAppTabBounds | null,
      hidden: boolean,
      radius = 0,
    ) => {
      if (!liveWhatsAppTab(tab.id)) return;
      setCovered(hidden);
      const key = bounds
        ? `${bounds.x}:${bounds.y}:${bounds.width}:${bounds.height}:${radius}`
        : `hidden:${hidden}`;
      if (key === sent) return;
      sent = key;
      presentationRevision += 1;
      // Null bounds keep the tab, its accounts and waiting files alive.
      void setWhatsAppTab({
        id: tab.id,
        revision: presentationRevision,
        bounds,
        radius,
      }).catch(() => undefined);
    };

    const measure = () => {
      if (!visible) {
        present(null, false);
        return;
      }
      placeDock();
      overlayShown = appOverlayCovers(canvas);
      if (
        occluded ||
        held.current ||
        document.visibilityState !== "visible" ||
        overlayShown
      ) {
        present(null, true);
        return;
      }
      const rect = canvas.getBoundingClientRect();
      // A closing sidebar slides over the already widened pane. WhatsApp
      // keeps its left edge until the slide ends, then widens once.
      const left = Math.max(rect.left, heldEdge);
      const width = rect.right - left;
      if (width < 1 || rect.height < 1) {
        present(null, false);
        return;
      }
      present({ x: left, y: rect.top, width, height: rect.height }, false, 0);
    };
    measureRef.current = measure;
    measure();
    if (visible) setToastsDocked(true);
    if (!visible) {
      return () => {
        measureRef.current = () => undefined;
      };
    }

    const schedule = () => {
      if (frameId) return;
      frameId = requestAnimationFrame(() => {
        frameId = 0;
        measure();
      });
    };
    const releaseHold = () => {
      window.clearTimeout(holdTimer);
      if (!heldEdge) return;
      heldEdge = 0;
      schedule();
    };
    const onShellLayoutChange = () => {
      const next = shellLayoutState();
      const sidebarChanged = next.sidebar !== shellLayout.sidebar;
      const dockedChanged =
        next.calculatorDocked !== shellLayout.calculatorDocked;
      const sideChanged = next.calculatorSide !== shellLayout.calculatorSide;
      if (!sidebarChanged && !dockedChanged && !sideChanged) return;
      const closing =
        shellLayout.sidebar === "open" && next.sidebar === "closed";
      const sideSwap =
        sideChanged &&
        next.calculatorDocked === "true" &&
        shellLayout.calculatorDocked === "true";
      shellLayout = next;
      window.clearTimeout(holdTimer);
      heldEdge = 0;
      if (closing && !sideSwap) {
        heldEdge =
          document.querySelector(".shell-sidebar")?.getBoundingClientRect()
            .right ?? 0;
        // Reduced motion has no slide and so no transition end.
        holdTimer = window.setTimeout(
          releaseHold,
          getMotionTiming("navigation").duration + 120,
        );
      }
      measure();
      // A swap can move x without changing width, so ResizeObserver will not
      // fire; re-measure on the next frame too so settled bounds are published.
      if (sideSwap || dockedChanged) schedule();
    };
    const onTransitionEnd = (event: TransitionEvent) => {
      if (
        (event.propertyName !== "inline-size" &&
          event.propertyName !== "width" &&
          event.propertyName !== "margin-left" &&
          event.propertyName !== "margin-right" &&
          event.propertyName !== "transform") ||
        !(event.target instanceof Element) ||
        !event.target.matches(
          ".shell-sidebar, .calculator-dock, .shell-workspace, .shell-scroll",
        )
      ) {
        return;
      }
      // The sidebar or attached calculator has finished sliding. `releaseHold`
      // widens a closing pane once the sidebar is out of the way, and the fresh
      // measure settles the native view on the final bounds even when no edge
      // was held.
      releaseHold();
      schedule();
    };
    // Checked on the next animation frame before paint: coalesces rapid DOM
    // mutations while still hiding WhatsApp before a menu, popup, or dialog
    // appears on screen.
    const mutationFrame = createLayoutFrame(() => {
      onShellLayoutChange();
      const shown = appOverlayCovers(canvas);
      if (shown === overlayShown) return;
      overlayShown = shown;
      if (shown) measure();
      else schedule();
    });

    const focusTab = () => document.getElementById(tabId(tab.id))?.focus();
    const focusToolbar = () => {
      const control = pane.querySelector<HTMLElement>(
        ".whatsapp-toolbar button:not(:disabled)",
      );
      if (control) control.focus();
      else focusTab();
    };
    /** Into WhatsApp (or its attach card); when it is not on screen, on to
     *  the next stop in the loop. */
    const enterWhatsApp = async (target: "whatsapp" | "card") => {
      const entered = await focusWhatsAppTab(tab.id, target).catch(() => false);
      if (entered) return;
      if (target === "card") focusToolbar();
      else if (!focusNotice()) focusTab();
    };
    // One F6 loop for the whole tab: selected tab, toolbar, WhatsApp,
    // attach card, notifications, back to the selected tab. Shift+F6 runs it
    // backwards. Captured first, so the notification stack's own F6 waits.
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        occluded ||
        appOverlayOpen()
      )
        return;
      const active = document.activeElement;
      if (event.key === "F6") {
        event.preventDefault();
        event.stopPropagation();
        const inToolbar = !!pane
          .querySelector(".whatsapp-toolbar")
          ?.contains(active);
        const inToasts = !!document
          .querySelector(TOAST_REGION_SELECTOR)
          ?.contains(active);
        if (!event.shiftKey) {
          if (inToolbar) void enterWhatsApp("whatsapp");
          else if (inToasts) focusTab();
          else focusToolbar();
        } else if (inToolbar) {
          focusTab();
        } else if (inToasts) {
          void enterWhatsApp("card");
        } else {
          if (!focusNotice()) void enterWhatsApp("card");
        }
        return;
      }
      if (
        event.target === pane &&
        !event.shiftKey &&
        (event.key === "Enter" || event.key === " ")
      ) {
        event.preventDefault();
        focusToolbar();
      }
    };
    const stopFocusReturn = onWhatsAppFocusReturn((target) => {
      if (target === "toolbar") focusToolbar();
      else if (target === "notifications") {
        if (!focusNotice()) focusTab();
      } else focusTab();
    });

    const resize = new ResizeObserver(schedule);
    resize.observe(pane);
    resize.observe(canvas);
    // The dock slot follows the account name and the waiting note.
    if (lead) resize.observe(lead);
    if (waitingChip) resize.observe(waitingChip);
    const toolbarMutations = new MutationObserver(() => {
      const chip = pane.querySelector(".whatsapp-waiting-chip");
      if (chip) resize.observe(chip);
      schedule();
    });
    if (toolbar) toolbarMutations.observe(toolbar, { childList: true });
    const shellRoot = document.querySelector(".app-shell-root");
    const sidebarMutations = new MutationObserver(onShellLayoutChange);
    if (shellRoot)
      sidebarMutations.observe(shellRoot, {
        attributes: true,
        attributeFilter: [
          "data-sidebar",
          "data-calculator-docked",
          "data-calculator-side",
        ],
      });
    const mutations = new MutationObserver((records) => {
      // Text swaps and attribute edits on elements with no overlay above or
      // below them cannot change what appOverlayOpen() sees, so they never
      // wake the measuring frame.
      if (overlayMutations(records)) mutationFrame.schedule();
    });
    mutations.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: WATCHED_ATTRIBUTES,
    });
    window.addEventListener("resize", schedule);
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("visibilitychange", schedule);
    document.addEventListener("transitionend", onTransitionEnd);
    document.addEventListener("transitioncancel", onTransitionEnd);
    return () => {
      measureRef.current = () => undefined;
      // A pane unmounted while its tab is still live (a resize to phone) hides
      // the native view instead of leaving it over the phone layout.
      if (liveWhatsAppTab(tab.id)) {
        presentationRevision += 1;
        void setWhatsAppTab({
          id: tab.id,
          revision: presentationRevision,
          bounds: null,
          radius: 0,
        }).catch(() => undefined);
      }
      setToastsDocked(false);
      DOCK_VARS.forEach((name) => root.style.removeProperty(name));
      cancelAnimationFrame(frameId);
      mutationFrame.cancel();
      window.clearTimeout(holdTimer);
      resize.disconnect();
      toolbarMutations.disconnect();
      sidebarMutations.disconnect();
      mutations.disconnect();
      stopFocusReturn();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("visibilitychange", schedule);
      document.removeEventListener("transitionend", onTransitionEnd);
      document.removeEventListener("transitioncancel", onTransitionEnd);
    };
  }, [tab.id, visible, occluded, toolbarNode]);

  function retry() {
    if (retrying) return;
    setRetrying(true);
    void whatsAppAccounts
      .reload(tab.id)
      .then((result) => {
        if (!result.ok)
          toast.error("Could not reload WhatsApp", {
            description: "Try again in a moment.",
          });
      })
      .catch(() => undefined)
      .finally(() => setRetrying(false));
  }

  const status = covered
    ? "WhatsApp is hidden while a menu or dialog is open."
    : load === "failed"
      ? `WhatsApp did not load for ${activeLabel}.`
      : load === "ready"
        ? `WhatsApp is open for ${activeLabel}.`
        : load === "signed-out"
          ? `${activeLabel} needs to sign in. Scan the QR code in WhatsApp with the phone.`
          : `Opening WhatsApp for ${activeLabel}.`;

  return (
    <div
      ref={paneRef}
      id={paneId(tab.id)}
      role="tabpanel"
      aria-labelledby={tabId(tab.id)}
      aria-describedby={hintId}
      tabIndex={0}
      hidden={!visible}
      inert={!visible}
      className="shell-tab-pane shell-tab-pane-whatsapp"
    >
      <Suspense
        fallback={<div className="whatsapp-toolbar" aria-hidden="true" />}
      >
        <WhatsAppToolbar
          toolbarRef={setToolbarNode}
          tabId={tab.id}
          active={visible}
          state={host}
          covered={covered}
          onCover={onCover}
          focusWhatsApp={focusWhatsApp}
          onTabOut={onTabOut}
        />
      </Suspense>
      <div className="whatsapp-stage">
        <div ref={frameRef} className="whatsapp-canvas-frame">
          <div ref={canvasRef} className="whatsapp-canvas">
            {/* WhatsApp lies over this picture of itself, so hiding it for a
                dialog or panel changes nothing on screen. The quiet mark
                stands in only until the first picture is taken. */}
            {live && still && (
              <img
                src={still}
                alt=""
                className="whatsapp-still"
                draggable={false}
              />
            )}
            {covered && live && !still && (
              <div className="whatsapp-pane-covered" aria-hidden="true">
                <WhatsAppIcon />
              </div>
            )}
            {load === "loading" && (
              <div className="whatsapp-pane-opening" aria-hidden="true">
                <Spinner />
                <span>Opening WhatsApp</span>
              </div>
            )}
            {load === "failed" && (
              <div className="whatsapp-pane-failed">
                <p className="whatsapp-pane-failed-title">
                  WhatsApp did not load
                </p>
                <p className="whatsapp-pane-failed-text">
                  Check the internet connection, then try again.
                </p>
                <LoadingButton
                  variant="outline"
                  size="sm"
                  loading={retrying}
                  onClick={retry}
                >
                  Try again
                </LoadingButton>
              </div>
            )}
          </div>
        </div>
      </div>
      <span role="status" className="sr-only">
        {status}
      </span>
      <span id={hintId} className="sr-only">
        Press F6 to move between the tabs, the WhatsApp toolbar, WhatsApp and
        notifications.
      </span>
    </div>
  );
});
