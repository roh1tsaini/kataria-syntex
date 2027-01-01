import { workTabPath } from "@/lib/work-route";
import {
  Activity,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { takeRestartTabs } from "@/lib/restart-memory";
import {
  dropKeptView,
  keepViews,
  keptView,
  noteView,
} from "@/lib/restart-views";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { canOpenPath } from "@/ui/lib/route-access";
import { Plus, X } from "lucide-react";
import { useCloseOnChoiceOpen } from "@/ui/lib/choice-open";
import "./work-tabs.css";
import {
  WHATSAPP_TAB_PATH,
  isWhatsAppTab,
  useWorkTabs,
  workTabEditingConflict,
  type WorkTab,
} from "@/store/work-tabs";
import {
  resetWhatsAppWorkspace,
  supportsWhatsAppTab,
  type WhatsAppMenuAction,
  type WhatsAppMenuEntry,
  type WhatsAppMenuIconName,
  type WhatsAppMenuRequest,
} from "@/lib/platform-whatsapp";
import { useWhatsAppOverlayMenu } from "@/ui/lib/whatsapp-menu";
import { toast } from "@/ui/components/toast";
import { useConfirm } from "@/ui/components/confirm-dialog";
import {
  clearWorkTabDirtyForTab,
  tabHasUnsavedWork,
  WorkTabIdContext,
} from "@/ui/lib/tab-work-state";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { LazyOverlayError } from "@/ui/components/ui/lazy-overlay-error";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { WhatsAppIcon } from "./whatsapp-host";
import { hasOpenWorkDialog } from "@/ui/lib/overlay-registry";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import { blockTabNavigation } from "@/ui/lib/save-guard";
import { PageTransitionStage } from "@/ui/components/ui/motion-helpers";
import {
  SECTIONS,
  firstWorkPath,
  sectionsFor,
  taskTabLabel,
} from "./nav-config";
import {
  clearWorkTabLabel,
  clearWorkTabLabels,
  useWorkTabLabelsVersion,
  workTabLabelFor,
} from "@/ui/lib/work-tab-label";
import { routeSkeleton } from "./page-skeletons";
import { dragStyle, noDragStyle } from "./title-bar";
import { ErrorBoundary } from "./error-boundary";
import { paneId, tabId } from "./work-tab-ids";
import {
  WhatsAppTabPane,
  liveWhatsAppTab,
  releaseWhatsApp,
} from "./whatsapp-tab-pane";
import { usePointerDrag } from "@/ui/hooks/use-pointer-drag";
import { createLayoutFrame } from "@/ui/lib/layout-frame";
import { getMotionTiming, useLiveReducedMotion } from "@/ui/lib/motion";

const WorkTabMenu = lazyRoute(() =>
  import("./work-tab-menu").then((module) => ({
    default: module.WorkTabMenu,
  })),
);
warmLater(WorkTabMenu.preload);

const pages = SECTIONS.flatMap((section) => section.items).filter(
  (item) => item.to !== "/settings",
);
/** The overlay menu draws the same icons as the "+" menu's page rows. */
const TAB_MENU_ICONS: Record<string, WhatsAppMenuIconName> = {
  "/": "home",
  "/orders": "orders",
  "/job-work": "job-work",
  "/challans": "challans",
  "/color-recipes": "color-recipes",
  "/masters": "masters",
  "/recycle-bin": "recycle-bin",
  "/logs": "history",
  "/users": "users",
};
const TAB_LIFT_SCALE = 1.03;

/** A Lucide icon, or the app's WhatsApp mark for the WhatsApp tab. */
type TabIcon = ComponentType<{ "aria-hidden"?: boolean | "true" | "false" }>;
type TabMeta = { label: string; icon: TabIcon };
const WHATSAPP_TAB_META: TabMeta = { label: "WhatsApp", icon: WhatsAppIcon };

/** The label and icon a tab shows. The Desktop WhatsApp tab is not a `+`
 *  picker page, so it carries its own. An open task layer names the tab, and
 *  a page that knows its record registers a more exact label. */
function tabMeta(tab: WorkTab): TabMeta | undefined {
  if (tab.path === WHATSAPP_TAB_PATH) return WHATSAPP_TAB_META;
  const base = pages.find((page) => page.to === tab.path);
  if (!base) return undefined;
  return {
    label:
      workTabLabelFor(tab.id, tab.href) ??
      taskTabLabel(tab.path, tab.href) ??
      base.label,
    icon: base.icon,
  };
}

/**
 * A button inside one tab. The strip draws its tabs from a `map`, and a hook
 * cannot be called there, so each select and close control is its own
 * component: both carry the shared styled tooltip and no native `title`.
 */
function TabControl({
  label,
  className,
  onKeyDown,
  ...props
}: Omit<ComponentProps<"button">, "title"> & { label: string }) {
  const tooltip = useTooltip(label);
  return (
    <button
      type="button"
      className={className}
      {...tooltip}
      // A tab keeps its own key handling, so Escape still dismisses the label
      // instead of one handler replacing the other.
      onKeyDown={(event) => {
        tooltip.onKeyDown(event);
        onKeyDown?.(event);
      }}
      {...props}
    />
  );
}

/** The workspace ended: sign-out, or an account, firm or form-factor
 *  change. Shares still being prepared for it are dropped, and
 *  Desktop discards its WhatsApp tab and waiting files, even before any
 *  WhatsApp tab was shown. */
export function endWorkspace() {
  void resetWhatsAppWorkspace().catch(() => undefined);
}

type TabDragLayout = {
  left: number;
  width: number;
  scrollLeft: number;
  paddingStart: number;
  paddingEnd: number;
  /** Scrollable content width at drag start, before any tab moves. */
  contentWidth: number;
  midpoints: { id: string; x: number }[];
  offset: number;
  paintedOffset: number;
};

/** A released tab waiting to settle, with its painted left edge at release. */
type TabDrop = { id: string; left: number | null };

/** A visible confirmation, a pending or uncertain save, or an open entry
 *  form blocks tab work. Read-only work pages such as send details do not. */
function tabWorkBlocked() {
  return hasOpenWorkDialog() || blockTabNavigation();
}

export function useCurrentWorkTabs(enabled: boolean, wide = true) {
  const location = useLocation();
  const navigate = useNavigate();
  const tabs = useWorkTabs((state) => state.tabs);
  const activeId = useWorkTabs((state) => state.activeId);
  const href = `${location.pathname}${location.search}${location.hash}`;
  const user = useAuth((state) => state.user);
  const allowedPaths = useMemo(() => {
    const paths = pages
      .map((item) => item.to)
      .filter((path) => canOpenPath(user, path));
    // Web and Android never allow, keep or render a WhatsApp tab.
    if (supportsWhatsAppTab()) paths.push(WHATSAPP_TAB_PATH);
    return paths;
  }, [user]);
  const allowed = useMemo(() => new Set(allowedPaths), [allowedPaths]);
  const path = workTabPath(location.pathname);
  const permitted = enabled && allowed.has(path);
  const visibleTabs = useMemo(
    () => tabs.filter((tab) => allowed.has(tab.path)),
    [tabs, allowed],
  );
  const visibleActiveId = visibleTabs.some((tab) => tab.id === activeId)
    ? activeId
    : (visibleTabs[0]?.id ?? null);

  // A fresh shell (account, company or form-factor change) starts an empty
  // workspace before any tab sync runs. Leaving and re-entering the tabbed
  // routes (like visiting Settings) keeps the retained tabs instead.
  useLayoutEffect(() => {
    useWorkTabs.getState().reset();
    clearWorkTabLabels();
    // The first shell after an update restart gets its tabs back.
    const saved = takeRestartTabs(useAuth.getState().user?.id);
    if (saved && wide)
      useWorkTabs
        .getState()
        .restore(saved.tabs, saved.active)
        .forEach((id, index) => {
          if (id) keepViews(id, saved.tabs[index]?.views ?? {});
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Runs once per workspace, like the reset it follows.
  }, []);
  useLayoutEffect(() => {
    const state = useWorkTabs.getState();
    const shown = state.tabs.find((tab) => tab.id === state.activeId);
    const next = state.reconcile(allowedPaths);
    // A dropped tab moves the address bar with the strip instead of
    // highlighting the surviving tab over a page the shell no longer shows.
    if (next && next !== href && shown?.href === href)
      navigate(next, { replace: true });
  }, [allowedPaths, href, navigate]);
  useLayoutEffect(() => {
    if (!permitted) return;
    if (location.pathname === WHATSAPP_TAB_PATH) {
      if (!wide) {
        // Phone has no WhatsApp tab: return to the active work page, or open
        // the first work page when the WhatsApp tab was the only one.
        const state = useWorkTabs.getState();
        const active = state.tabs.find((tab) => tab.id === state.activeId);
        if (active && !isWhatsAppTab(active)) {
          navigate(active.href, { replace: true });
          return;
        }
        const other = state.tabs.find((tab) => !isWhatsAppTab(tab));
        if (other) {
          state.select(other.id);
          navigate(other.href, { replace: true });
          return;
        }
        const target = firstWorkPath();
        state.open({ path: workTabPath(target), href: target });
        navigate(target, { replace: true });
        return;
      }
      // The WhatsApp tab is opened only by a share. Back or Forward to it
      // selects that single tab and never turns another tab into WhatsApp.
      const state = useWorkTabs.getState();
      const whatsApp = state.tabs.find(isWhatsAppTab);
      if (whatsApp) {
        state.select(whatsApp.id);
        return;
      }
      // Its tab has closed: stay on the current tab's page instead.
      const active = state.tabs.find((tab) => tab.id === state.activeId);
      navigate(active?.href ?? firstWorkPath(), { replace: true });
      return;
    }
    // Only a committed URL change replaces page content. Selecting or opening a
    // tab updates its identity first and must not sync the outgoing URL into it.
    const state = useWorkTabs.getState();
    // Phone shows one page, so a hidden tab editing the same record must not
    // steal the address while the person works there.
    const owner = wide ? workTabEditingConflict(href, state.activeId) : null;
    if (owner) {
      state.select(owner.id);
      if (owner.href !== href) navigate(owner.href, { replace: true });
      toast.info("Already open in another tab", {
        description: "Carry on there. This tab stays as it was.",
      });
      return;
    }
    state.navigate({ path, href });
  }, [href, location.pathname, navigate, path, permitted, wide]);

  return {
    tabs: visibleTabs,
    activeId: visibleActiveId,
    permitted,
  };
}

type ClosingTabGhost = {
  id: string;
  label: string;
  icon: TabIcon;
  index: number;
  width: number;
  active: boolean;
  /** The tab was the strip's last one, so the gap to its left collapses. */
  isLast: boolean;
};

/** The fallback that retires a closing ghost when its `animationend` never
 *  arrives, for example in a backgrounded window. */
const TAB_GHOST_FALLBACK_MS = 150;

export function WorkTabBar({
  tabs,
  activeId,
}: {
  tabs: WorkTab[];
  activeId: string | null;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  useWorkTabLabelsVersion();
  const { confirm: confirmTabClose, dialog: closeTabDialog } = useConfirm();
  const closingTab = useRef(false);
  // Read through a ref: closing a tab can wait for an answer, and the address
  // may have moved by then.
  const currentHref = useRef("");
  currentHref.current = `${location.pathname}${location.search}${location.hash}`;
  const reducedMotion = useLiveReducedMotion();
  const stripRef = useRef<HTMLDivElement>(null);
  const dragLayout = useRef<TabDragLayout | null>(null);
  const tabDrop = useRef<TabDrop | null>(null);
  const dragRun = useRef(0);
  const focusAfterClose = useRef(false);
  const settleMotions = useRef<Animation[]>([]);
  const ghostCount = useRef(0);
  // Safety timers that retire closing ghosts whose animationend never fires.
  const ghostTimers = useRef(new Map<string, number>());
  const [closingGhosts, setClosingGhosts] = useState<ClosingTabGhost[]>([]);
  // The tab that replaces a closed lone tab mounts under the pointer that
  // just clicked Close. Its first frames carry `data-fresh`, which holds the
  // close button's hover transition off so the swap stays still; the marker
  // clears after two frames, once the hover fill has applied instantly.
  const [freshId, setFreshId] = useState<string | null>(null);
  useEffect(() => {
    if (!freshId) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setFreshId(null));
    });
    return () => {
      cancelAnimationFrame(first);
      if (second) cancelAnimationFrame(second);
    };
  }, [freshId]);
  const [dropCommitted, setDropCommitted] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuMounted, setMenuMounted] = useState(false);
  const [menuRetry, setMenuRetry] = useState(0);
  const barRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const addId = useId();
  useEffect(() => {
    if (menuOpen) setMenuMounted(true);
  }, [menuOpen]);
  const wasMenuOpen = useRef(false);
  useEffect(() => {
    if (wasMenuOpen.current && !menuOpen)
      addRef.current?.focus({ preventScroll: true });
    wasMenuOpen.current = menuOpen;
  }, [menuOpen]);
  const preloadWorkTabMenu = () => {
    void WorkTabMenu.preload().catch(() => {});
  };
  const [maxTabs, setMaxTabs] = useState(Number.POSITIVE_INFINITY);
  // New tabs stop once every tab would shrink to its minimum width, so the
  // strip never overflows past the window edge; the cap follows the window,
  // pointer type and text scale. Style tokens are cached outside resize ticks
  // so a side panel drag only reads the widths it compares.
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    let barGap = 0;
    let tabGap = 0;
    let minTab = 0;
    const readStyles = () => {
      const style = getComputedStyle(bar);
      barGap = Number.parseFloat(style.columnGap) || 0;
      const strip = stripRef.current;
      tabGap = strip
        ? Number.parseFloat(getComputedStyle(strip).columnGap) || 0
        : 0;
      minTab = Number.parseFloat(style.getPropertyValue("--work-tab-min-w"));
    };
    const measure = () => {
      if (!Number.isFinite(minTab) || minTab <= 0) return;
      const room =
        bar.clientWidth - (addRef.current?.offsetWidth ?? 0) - barGap;
      setMaxTabs(Math.max(1, Math.floor((room + tabGap) / (minTab + tabGap))));
    };
    const refresh = () => {
      readStyles();
      measure();
    };
    refresh();
    const frame = createLayoutFrame(measure);
    const observer = new ResizeObserver(frame.schedule);
    observer.observe(bar);
    const coarse = window.matchMedia("(pointer: coarse)");
    coarse.addEventListener("change", refresh);
    const textScale = new MutationObserver(refresh);
    textScale.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-text-size", "data-text-large"],
    });
    return () => {
      coarse.removeEventListener("change", refresh);
      textScale.disconnect();
      observer.disconnect();
      frame.cancel();
    };
  }, []);
  const atTabLimit = tabs.length >= maxTabs;
  const addLabel = atTabLimit
    ? "No room for more tabs. Close a tab to open another."
    : "New work tab";
  const addTooltip = useTooltip(addLabel);
  // Over the WhatsApp tab, the `+` menu draws on the transparent view above
  // WhatsApp so the tab stays visible; other tabs keep the in-page menu.
  const whatsAppActive =
    supportsWhatsAppTab() &&
    tabs.some((tab) => tab.id === activeId && isWhatsAppTab(tab));
  const newTabMenuRequest = (): Omit<WhatsAppMenuRequest, "menuId"> | null => {
    const trigger = addRef.current;
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const entries: WhatsAppMenuEntry[] = [];
    for (const section of sectionsFor(useAuth.getState().user, {
      downloads: true,
    })) {
      entries.push({ type: "group-label", label: section.title });
      for (const item of section.items) {
        entries.push({
          type: "item",
          id: "open-tab",
          value: item.to,
          label: item.label,
          icon: TAB_MENU_ICONS[item.to] ?? "file",
        });
      }
    }
    if (supportsWhatsAppTab()) {
      entries.push({ type: "group-label", label: "Desktop" });
      entries.push({
        type: "item",
        id: "open-whatsapp",
        label: "WhatsApp",
        icon: "whatsapp",
      });
    }
    return {
      label: "New work tab pages",
      entries,
      anchor: {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      },
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  };
  const onNewTabMenuAction = (action: WhatsAppMenuAction) => {
    if (action.id === "open-tab" && action.value) openNewTab(action.value);
    else if (action.id === "open-whatsapp") openWhatsAppTab();
  };
  const tellNoRoom = () =>
    toast.info("Too many tabs open", {
      description: "Close one to open another.",
    });
  const openNewTab = (path: string) => {
    if (atTabLimit || tabWorkBlocked()) return;
    useWorkTabs.getState().open({ path, href: path });
    navigate(path);
  };
  const openWhatsAppTab = () => {
    if (tabWorkBlocked()) return;
    const state = useWorkTabs.getState();
    if (atTabLimit && !state.tabs.some(isWhatsAppTab)) {
      tellNoRoom();
      return;
    }
    state.openWhatsApp();
    navigate(WHATSAPP_TAB_PATH);
  };
  const newTabMenu = useWhatsAppOverlayMenu({
    enabled: whatsAppActive,
    triggerRef: addRef,
    buildRequest: newTabMenuRequest,
    onAction: onNewTabMenuAction,
  });
  const closeNewTabMenu = newTabMenu.close;
  const addOpen = whatsAppActive ? newTabMenu.open : menuOpen;
  useCloseOnChoiceOpen(() => {
    setMenuOpen(false);
    closeNewTabMenu();
  });
  useEffect(() => {
    if (atTabLimit) {
      setMenuOpen(false);
      closeNewTabMenu();
    }
  }, [atTabLimit, closeNewTabMenu]);
  const stopMotions = useCallback(() => {
    for (const motion of settleMotions.current) motion.cancel();
    settleMotions.current = [];
    for (const timer of ghostTimers.current.values())
      window.clearTimeout(timer);
    ghostTimers.current.clear();
  }, []);
  useEffect(() => {
    if (reducedMotion) {
      stopMotions();
      setClosingGhosts([]);
    }
    return stopMotions;
  }, [reducedMotion, stopMotions]);

  function removeGhost(ghostId: string) {
    const timer = ghostTimers.current.get(ghostId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      ghostTimers.current.delete(ghostId);
    }
    setClosingGhosts((current) =>
      current.filter((entry) => entry.id !== ghostId),
    );
  }

  function reorder(fromId: string, toId: string) {
    const from = tabs.find((tab) => tab.id === fromId);
    const toIndex = tabs.findIndex((tab) => tab.id === toId);
    if (!from || toIndex < 0 || fromId === toId || tabWorkBlocked())
      return false;
    useWorkTabs.getState().reorder(fromId, toId);
    const label = tabMeta(from)?.label;
    setAnnouncement(
      `${label ?? "Tab"} moved to position ${toIndex + 1} of ${tabs.length}.`,
    );
    return true;
  }

  function dragOffset(deltaX: number) {
    const strip = stripRef.current;
    const layout = dragLayout.current;
    if (!strip || !layout) return 0;
    const { left, width, paddingStart, paddingEnd } = layout;
    const liftInset = (width * (TAB_LIFT_SCALE - 1)) / 2;
    // Stay between the resting positions of the first and last tabs so the
    // lifted tab never meets the sidebar toggle, + button or window controls.
    // Bounds span the whole scrollable strip so offscreen tabs stay reachable.
    const contentWidth = Math.max(strip.clientWidth, layout.contentWidth);
    const min = paddingStart - left + liftInset;
    const max = contentWidth - paddingEnd - left - width - liftInset;
    if (min >= max) return 0;
    const offset = deltaX + strip.scrollLeft - layout.scrollLeft;
    return Math.max(min, Math.min(offset, max));
  }

  const { getPointerHandlers, draggingId, hoveredDropTarget } = usePointerDrag({
    ignoreSelector: ".work-tab-close",
    onStart({ id, source }) {
      const strip = stripRef.current;
      const slot = source.parentElement;
      if (!strip || !slot) return;
      // Measure resting geometry: end any settle motion first.
      for (const motion of settleMotions.current) motion.cancel();
      settleMotions.current = [];
      for (const settling of strip.querySelectorAll<HTMLElement>(
        "[data-tab-settling]",
      )) {
        for (const motion of settling.getAnimations({ subtree: true }))
          motion.cancel();
        delete settling.dataset.tabSettling;
      }
      const scrollLeft = strip.scrollLeft;
      const contentLeft = strip.getBoundingClientRect().left - scrollLeft;
      const { left, width } = slot.getBoundingClientRect();
      const midpoints = Array.from(
        strip.querySelectorAll<HTMLElement>("[data-work-tab-slot]"),
        (element) => {
          const bounds = element.getBoundingClientRect();
          return {
            id: element.dataset.workTabSlot ?? "",
            x: bounds.left - contentLeft + bounds.width / 2,
          };
        },
      ).filter((entry) => entry.id !== id);
      const style = getComputedStyle(strip);
      dragLayout.current = {
        left: left - contentLeft,
        width,
        scrollLeft,
        paddingStart: parseFloat(style.paddingLeft) || 0,
        paddingEnd: parseFloat(style.paddingRight) || 0,
        contentWidth: Math.max(strip.clientWidth, strip.scrollWidth),
        midpoints,
        offset: 0,
        paintedOffset: 0,
      };
      dragRun.current += 1;
      tabDrop.current = null;
      // A scrolling strip clips both axes. When every tab fits, paint the
      // lifted tab and its shadow over the page instead of cutting them off.
      if (strip.scrollWidth <= strip.clientWidth) {
        strip.dataset.dragUnclipped = "true";
      } else {
        delete strip.dataset.dragUnclipped;
      }
      const gap = parseFloat(style.columnGap) || 0;
      strip.style.setProperty("--tab-drag-space", `${width + gap}px`);
      source.style.setProperty("--tab-drag-offset", "0px");
      source.style.setProperty("--tab-drag-scale", String(TAB_LIFT_SCALE));
      setDropCommitted(false);
    },
    getDropTarget({ origin, position }) {
      const layout = dragLayout.current;
      if (!layout) return null;
      const offset = dragOffset(position.x - origin.x);
      layout.offset = offset;
      const center = layout.left + layout.width / 2;
      // Compare the leading edge to the original slots, which stay fixed while
      // their tabs slide. Using the moving tabs for hit testing would flicker.
      const edge = center + offset + Math.sign(offset) * (layout.width / 2);
      const target =
        offset < 0
          ? layout.midpoints.find(({ x }) => x < center && x >= edge)
          : layout.midpoints.findLast(({ x }) => x > center && x <= edge);
      return target?.id ?? null;
    },
    onFrame({ source }) {
      // Hit testing has already measured this frame's scroll position.
      const layout = dragLayout.current;
      if (!layout || layout.offset === layout.paintedOffset) return;
      source.style.setProperty("--tab-drag-offset", `${layout.offset}px`);
      layout.paintedOffset = layout.offset;
    },
    onFinish({ id, source }, targetId) {
      const layout = dragLayout.current;
      dragLayout.current = null;
      const slotLeft = source.parentElement?.getBoundingClientRect().left;
      const committed = targetId !== null && reorder(id, targetId);
      tabDrop.current = {
        id,
        left:
          committed && layout && slotLeft !== undefined
            ? slotLeft + layout.paintedOffset
            : null,
      };
      setDropCommitted(committed);
    },
  });

  // Glide a released tab from where it was dropped into its new slot. A
  // cancelled drag returns through the CSS transition instead. The tab stays
  // above its neighbours and unclipped until every settling motion ends.
  useLayoutEffect(() => {
    const drop = tabDrop.current;
    const strip = stripRef.current;
    if (!drop || draggingId !== null || !strip) return;
    tabDrop.current = null;
    const run = dragRun.current;
    const slot = strip.querySelector<HTMLElement>(
      `[data-work-tab-slot="${CSS.escape(drop.id)}"]`,
    );
    const release = () => {
      if (dragRun.current !== run) return;
      settleMotions.current = [];
      delete strip.dataset.dragUnclipped;
      if (slot) delete slot.dataset.tabSettling;
      setDropCommitted(false);
    };
    if (!slot) {
      release();
      return;
    }
    if (drop.left !== null && !reducedMotion) {
      const delta = drop.left - slot.getBoundingClientRect().left;
      const timing = getMotionTiming("reorder");
      if (Math.abs(delta) >= 0.5 && timing.duration > 0)
        slot.animate(
          [{ translate: `${delta}px 0` }, { translate: "0 0" }],
          timing,
        );
    }
    const motions = slot.getAnimations({ subtree: true });
    if (!motions.length) {
      release();
      return;
    }
    slot.dataset.tabSettling = "true";
    settleMotions.current = motions;
    void Promise.allSettled(motions.map((motion) => motion.finished)).then(
      release,
    );
  }, [draggingId, tabs, reducedMotion]);
  const sourceIndex = tabs.findIndex((tab) => tab.id === draggingId);
  const targetIndex = tabs.findIndex((tab) => tab.id === hoveredDropTarget);

  // The first placement of the selected tab is instant, so the strip never
  // animates while it opens; once a switch actually moves the strip, it glides
  // sideways to follow the tab instead of jumping. Only a switch that lands
  // outside the strip's own window has anywhere to glide to, so a lone tab -
  // including the replacement a lone-tab close puts in its slot - stays put.
  const stripScrollKey = useRef<string | null>(null);
  useLayoutEffect(() => {
    const strip = stripRef.current;
    const key = `${activeId ?? ""}|${tabs.length}`;
    const settle =
      stripScrollKey.current !== null && stripScrollKey.current !== key;
    stripScrollKey.current = key;
    if (!strip) return;
    // A strip whose tabs all fit has nowhere to scroll.
    if (strip.scrollWidth <= strip.clientWidth + 1) return;
    const selected = strip.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!selected) return;
    const stripBox = strip.getBoundingClientRect();
    const selectedBox = selected.getBoundingClientRect();
    const outside =
      selectedBox.left < stripBox.left || selectedBox.right > stripBox.right;
    selected.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior:
        settle && outside && tabs.length > 1 && !reducedMotion
          ? "smooth"
          : "instant",
    });
  }, [activeId, tabs.length, reducedMotion]);

  useLayoutEffect(() => {
    if (!focusAfterClose.current) return;
    const selected = stripRef.current?.querySelector<HTMLButtonElement>(
      '[aria-selected="true"]',
    );
    if (!selected) return;
    focusAfterClose.current = false;
    if (!hasOpenWorkDialog()) selected.focus();
  }, [activeId, tabs.length]);

  // A plain mouse wheel over an overflowing strip scrolls it sideways. A
  // trackpad already sends inline deltas, so only a vertical wheel is
  // translated, and only while there is something to reach; the browser keeps
  // its own scrolling everywhere else, which is why the listener is not passive.
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if (strip.scrollWidth <= strip.clientWidth + 1) return;
      event.preventDefault();
      strip.scrollLeft += event.deltaY;
    };
    strip.addEventListener("wheel", onWheel, { passive: false });
    return () => strip.removeEventListener("wheel", onWheel);
  }, []);

  function select(tab: WorkTab) {
    if (tabWorkBlocked()) return;
    useWorkTabs.getState().select(tab.id);
    if (tab.href !== currentHref.current) navigate(tab.href);
  }

  async function close(id: string, restoreFocus = false) {
    if (tabWorkBlocked() || closingTab.current) return;
    const tab = tabs.find((item) => item.id === id);
    if (!tab) return;
    if (tabHasUnsavedWork(id)) {
      closingTab.current = true;
      try {
        if (useWorkTabs.getState().activeId !== id) {
          useWorkTabs.getState().select(id);
          if (tab.href !== currentHref.current) navigate(tab.href);
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          );
        }
        const discard = await confirmTabClose({
          title: "Close tab with unsaved changes?",
          description: "They will be lost.",
          confirmLabel: "Close tab",
          destructive: true,
        });
        if (!discard) return;
      } finally {
        closingTab.current = false;
      }
    }
    finishClose(id, restoreFocus);
  }

  function finishClose(id: string, restoreFocus = false) {
    const closingLoneTab = tabs.length === 1;
    if (!reducedMotion && !closingLoneTab) {
      const closingIndex = tabs.findIndex((tab) => tab.id === id);
      const closingTab = closingIndex >= 0 ? tabs[closingIndex] : undefined;
      const closingItem = closingTab ? tabMeta(closingTab) : undefined;
      const slotEl = stripRef.current?.querySelector<HTMLElement>(
        `[data-work-tab-slot="${CSS.escape(id)}"]`,
      );
      if (closingItem && slotEl) {
        ghostCount.current += 1;
        const ghost: ClosingTabGhost = {
          id: `${id}-closing-${ghostCount.current}`,
          label: closingItem.label,
          icon: closingItem.icon,
          index: closingIndex,
          width: slotEl.getBoundingClientRect().width,
          active: useWorkTabs.getState().activeId === id,
          isLast: closingIndex === tabs.length - 1,
        };
        setClosingGhosts((current) => [...current, ghost]);
        // The animation end retires the ghost; the timer only catches a lost
        // animationend, for example in a backgrounded window.
        ghostTimers.current.set(
          ghost.id,
          window.setTimeout(
            () => removeGhost(ghost.id),
            getMotionTiming("reorder").duration + TAB_GHOST_FALLBACK_MS,
          ),
        );
      }
    }
    const wasActive = useWorkTabs.getState().activeId === id;
    focusAfterClose.current = restoreFocus;
    useWorkTabs.getState().close(id);
    clearWorkTabDirtyForTab(id);
    clearWorkTabLabel(id);
    if (!wasActive) return;
    const next = useWorkTabs.getState();
    const target = next.tabs.find((tab) => tab.id === next.activeId);
    if (target) {
      if (target.href !== currentHref.current) navigate(target.href);
      return;
    }
    // The final tab closes into a fresh instance of the first permitted page.
    const fallback = firstWorkPath();
    const page = pages.find((item) => item.to === fallback);
    if (page) useWorkTabs.getState().open({ path: page.to, href: page.to });
    if (fallback !== currentHref.current) navigate(fallback);
    if (!closingLoneTab) return;
    // The lone tab is replaced in its own slot and at once, so the strip never
    // moves and nothing blinks.
    const replacement = useWorkTabs.getState().activeId;
    if (!replacement) return;
    setFreshId(replacement);
  }

  const renderClosingGhost = (ghost: ClosingTabGhost) => {
    const GhostIcon = ghost.icon;
    return (
      <div
        key={ghost.id}
        role="presentation"
        aria-hidden="true"
        inert
        className="work-tab-slot work-tab-slot-closing"
        data-closing-edge={ghost.isLast ? "end" : "middle"}
        style={{ "--tab-closing-width": `${ghost.width}px` } as CSSProperties}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) removeGhost(ghost.id);
        }}
      >
        <div className="work-tab" data-active={ghost.active}>
          <div className="work-tab-select">
            <GhostIcon aria-hidden="true" />
            <span>{ghost.label}</span>
          </div>
          {/* Keeps the live tab's exact layout, so the label never shifts
              wider on the frame the ghost replaces it. */}
          <span className="work-tab-close" aria-hidden="true">
            <X aria-hidden="true" />
          </span>
        </div>
      </div>
    );
  };

  return (
    <div ref={barRef} className="work-tabs" style={dragStyle}>
      <div
        ref={stripRef}
        style={noDragStyle}
        role="tablist"
        aria-label="Open work pages"
        className="work-tab-list"
        data-drop-committed={dropCommitted || undefined}
      >
        {tabs.flatMap((tab, index) => {
          const item = tabMeta(tab);
          if (!item) return [];
          const active = tab.id === activeId;
          const lifted = tab.id === draggingId;
          const shift =
            targetIndex !== -1 && index > sourceIndex && index <= targetIndex
              ? "left"
              : targetIndex !== -1 &&
                  index < sourceIndex &&
                  index >= targetIndex
                ? "right"
                : undefined;
          const { onPointerDown } = getPointerHandlers(tab.id);
          return [
            ...closingGhosts
              .filter((ghost) => ghost.index === index)
              .map(renderClosingGhost),
            <div
              key={tab.id}
              role="presentation"
              className="work-tab-slot"
              data-work-tab-slot={tab.id}
              data-active-slot={active || undefined}
              data-fresh={tab.id === freshId || undefined}
              data-drag-origin={lifted || undefined}
            >
              <div
                role="presentation"
                className="work-tab"
                data-active={active}
                data-dragging={lifted || undefined}
                data-shift={shift}
                onPointerDown={(event) => {
                  // A lone tab has nowhere to go, so it never lifts.
                  if (tabs.length > 1 && !tabWorkBlocked())
                    onPointerDown(event);
                }}
              >
                <TabControl
                  label={item.label}
                  role="tab"
                  id={tabId(tab.id)}
                  aria-controls={paneId(tab.id)}
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  className="work-tab-select"
                  onClick={() => select(tab)}
                  onAuxClick={(event) => {
                    if (event.button === 1) {
                      event.preventDefault();
                      void close(tab.id, false);
                    }
                  }}
                  onKeyDown={(event) => {
                    const controls = Array.from(
                      stripRef.current?.querySelectorAll<HTMLButtonElement>(
                        '[role="tab"]',
                      ) ?? [],
                    );
                    const index = controls.indexOf(event.currentTarget);
                    if (
                      event.key === "Delete" &&
                      !event.altKey &&
                      !event.ctrlKey &&
                      !event.metaKey &&
                      !event.shiftKey
                    ) {
                      event.preventDefault();
                      void close(tab.id, true);
                      return;
                    }
                    if (
                      event.altKey &&
                      event.shiftKey &&
                      !event.ctrlKey &&
                      !event.metaKey &&
                      (event.key === "ArrowLeft" || event.key === "ArrowRight")
                    ) {
                      event.preventDefault();
                      const destination =
                        tabs[index + (event.key === "ArrowLeft" ? -1 : 1)];
                      if (
                        destination &&
                        !draggingId &&
                        reorder(tab.id, destination.id)
                      ) {
                        requestAnimationFrame(() =>
                          document.getElementById(tabId(tab.id))?.focus(),
                        );
                      }
                      return;
                    }
                    if (
                      event.altKey ||
                      event.ctrlKey ||
                      event.metaKey ||
                      event.shiftKey
                    )
                      return;
                    const target =
                      event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? controls.length - 1
                          : event.key === "ArrowRight"
                            ? (index + 1) % controls.length
                            : event.key === "ArrowLeft"
                              ? (index + controls.length - 1) % controls.length
                              : null;
                    if (target !== null) {
                      event.preventDefault();
                      controls[target]?.focus();
                    }
                  }}
                >
                  <item.icon aria-hidden="true" />
                  <span>{item.label}</span>
                </TabControl>
                {/* The tab already closes on Delete, so this stays out of the
                    tab order: one stop per tab, and the pointer still reaches
                    the same control by its accessible name. */}
                <TabControl
                  label={`Close ${item.label} tab`}
                  className="work-tab-close"
                  tabIndex={-1}
                  aria-label={`Close ${item.label} tab`}
                  onClick={(event) =>
                    void close(
                      tab.id,
                      event.detail === 0 ||
                        event.currentTarget.matches(":focus-visible"),
                    )
                  }
                >
                  <X aria-hidden="true" />
                </TabControl>
              </div>
            </div>,
          ];
        })}
        {closingGhosts
          .filter((ghost) => ghost.index >= tabs.length)
          .map(renderClosingGhost)}
      </div>
      <span role="status" className="sr-only">
        {announcement}
      </span>
      <button
        ref={addRef}
        id={addId}
        type="button"
        className="work-tab-add"
        style={noDragStyle}
        // `aria-disabled` instead of `disabled`, so the control keeps its hover
        // tooltip, its focus ring and the sentence that says why it refuses.
        aria-disabled={atTabLimit || undefined}
        aria-label={addLabel}
        aria-haspopup="menu"
        aria-expanded={addOpen}
        data-popup-open={addOpen ? "" : undefined}
        {...addTooltip}
        onPointerEnter={(event) => {
          addTooltip.onPointerEnter(event);
          preloadWorkTabMenu();
        }}
        onFocus={(event) => {
          addTooltip.onFocus(event);
          preloadWorkTabMenu();
        }}
        onPointerDown={(event) => {
          addTooltip.onPointerDown();
          if (!whatsAppActive) return;
          newTabMenu.onPointerDown();
          event.currentTarget.focus({ preventScroll: true });
        }}
        onClick={(event) => {
          if (atTabLimit) tellNoRoom();
          else if (tabWorkBlocked()) return;
          else if (whatsAppActive) newTabMenu.onClick(event);
          else setMenuOpen((open) => !open);
        }}
      >
        <Plus aria-hidden="true" />
      </button>
      {menuMounted && !whatsAppActive && (
        <LazyLoadBoundary
          resetKey={menuRetry}
          fallback={
            <LazyOverlayError
              open={menuOpen}
              onOpenChange={(open) => {
                if (!open) setMenuOpen(false);
              }}
              title="New work tab"
              onRetry={() => setMenuRetry((value) => value + 1)}
            />
          }
        >
          <Suspense fallback={null}>
            <WorkTabMenu
              open={menuOpen}
              onOpenChange={(open) => {
                if (!open || (!atTabLimit && !tabWorkBlocked()))
                  setMenuOpen(open);
              }}
              anchorRef={addRef}
              triggerId={addId}
              supportsWhatsApp={supportsWhatsAppTab()}
              onOpenTab={openNewTab}
              onOpenWhatsApp={openWhatsAppTab}
            />
          </Suspense>
        </LazyLoadBoundary>
      )}
      {closeTabDialog}
    </div>
  );
}

export function WorkTabPages({
  tabs,
  activeId,
  renderPage,
  occluded = false,
  phone = false,
  phoneScrollRef,
  phoneTab = null,
}: {
  tabs: WorkTab[];
  activeId: string | null;
  renderPage: (href: string) => ReactNode;
  /** Settings or Search is open over the workspace. */
  occluded?: boolean;
  /** Phone renders the one active page through the same tab-page chain. */
  phone?: boolean;
  /** The shell's phone scroll container, which owns the page scroll. */
  phoneScrollRef?: RefObject<HTMLDivElement | null>;
  /** The single page a phone layout shows; null while the store syncs. */
  phoneTab?: WorkTab | null;
}) {
  // Desktop: the host keeps WhatsApp alive until told the tab is gone. Only a
  // tab this workspace actually hosted is ever closed, so a share still
  // making its file is never cancelled by a workspace that had no WhatsApp.
  const whatsAppId = tabs.find(isWhatsAppTab)?.id ?? null;
  const hostedWhatsApp = useRef<string | null>(null);
  useEffect(() => {
    if (whatsAppId !== null && liveWhatsAppTab(whatsAppId)) {
      hostedWhatsApp.current = whatsAppId;
      return;
    }
    // Closed or replaced by navigation.
    if (whatsAppId === null) releaseWhatsApp(hostedWhatsApp);
  }, [whatsAppId]);
  // Workspace reset: sign-out, account, firm or form-factor change.
  useEffect(() => () => releaseWhatsApp(hostedWhatsApp), []);
  const renderedTabs = phone ? (phoneTab ? [phoneTab] : []) : tabs;
  const renderedActiveId = phone ? (phoneTab?.id ?? null) : activeId;
  return (
    <div
      className={
        phone ? "work-tab-pages work-tab-pages-phone" : "work-tab-pages"
      }
    >
      {renderedTabs.map((tab) =>
        isWhatsAppTab(tab) && supportsWhatsAppTab() ? (
          <WhatsAppTabPane
            key={tab.id}
            tab={tab}
            visible={tab.id === renderedActiveId}
            occluded={occluded}
          />
        ) : (
          <WorkTabPage
            key={tab.id}
            tab={tab}
            visible={tab.id === renderedActiveId}
            occluded={occluded}
            renderPage={renderPage}
            phone={phone}
            phoneScrollRef={phoneScrollRef}
          />
        ),
      )}
    </div>
  );
}

const SCROLL_HOLD_MS = 15_000;
/** Checks in a row the pane must rest at its place: the loading frame can be
 *  long enough too, and the page that replaces it would start at the top. */
const SCROLL_SETTLED_TICKS = 10;

/** Moves a pane to `goal` as its content grows, and stops once it rests there
 *  or a person takes over. A timer, not frames: the window may be in the
 *  tray, where no frame is drawn. */
function holdScroll(pane: HTMLElement, goal: number, done: () => void) {
  const until = Date.now() + SCROLL_HOLD_MS;
  let settled = 0;
  const stop = () => {
    window.clearInterval(timer);
    for (const type of ["wheel", "pointerdown", "keydown"])
      pane.removeEventListener(type, finish);
  };
  const finish = () => {
    stop();
    done();
  };
  const timer = window.setInterval(() => {
    const most = pane.scrollHeight - pane.clientHeight;
    settled = most >= goal && pane.scrollTop === goal ? settled + 1 : 0;
    if (settled === 0) pane.scrollTop = Math.min(goal, most);
    if (settled >= SCROLL_SETTLED_TICKS || Date.now() > until) finish();
  }, 100);
  for (const type of ["wheel", "pointerdown", "keydown"])
    pane.addEventListener(type, finish, { passive: true });
  return stop;
}

const WorkTabPage = memo(function WorkTabPage({
  tab,
  visible,
  occluded = false,
  renderPage,
  phone = false,
  phoneScrollRef,
}: {
  tab: WorkTab;
  visible: boolean;
  /** Settings or Search covers the retained workspace. */
  occluded?: boolean;
  renderPage: (href: string) => ReactNode;
  /** Phone renders the page inline in the shell's own scroll container. */
  phone?: boolean;
  phoneScrollRef?: RefObject<HTMLDivElement | null>;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const scrollName = `${tab.path}:scroll`;
  // A restart brings the page back where it was scrolled to. Its rows arrive
  // after it, so the place is held until the page is long enough.
  const [scrollGoal] = useState(() => keptView(tab.id, scrollName, 0));
  const goalPending = useRef(!phone && scrollGoal > 0);
  const position = useRef(0);
  useEffect(() => {
    const pane = scroll.current;
    if (!visible || !pane || !goalPending.current) return;
    dropKeptView(tab.id, scrollName);
    return holdScroll(pane, scrollGoal, () => {
      goalPending.current = false;
    });
  }, [visible, scrollGoal, scrollName, tab.id]);
  const pathname = tab.href.split(/[?#]/, 1)[0] ?? tab.path;
  const lastPath = useRef(pathname);
  useLayoutEffect(() => {
    if (phone) {
      position.current = 0;
      return;
    }
    if (visible && scroll.current) scroll.current.scrollTop = position.current;
  }, [phone, visible]);
  useLayoutEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    position.current = 0;
    if (!phone && scroll.current) scroll.current.scrollTop = 0;
  }, [pathname, phone]);
  return (
    <WorkTabIdContext.Provider value={phone ? null : tab.id}>
      <div
        ref={scroll}
        id={phone ? undefined : paneId(tab.id)}
        role={phone ? undefined : "tabpanel"}
        aria-labelledby={phone ? undefined : tabId(tab.id)}
        hidden={!visible}
        inert={!visible || occluded}
        aria-hidden={occluded ? "true" : undefined}
        onScroll={(event) => {
          if (phone || !visible) return;
          position.current = event.currentTarget.scrollTop;
          noteView(tab.id, scrollName, position.current);
        }}
        className={
          phone
            ? "shell-tab-pane-phone"
            : `shell-tab-pane${visible ? " shell-scroll" : ""}`
        }
      >
        <Activity mode={visible ? "visible" : "hidden"}>
          <div className={phone ? "shell-tab-page-phone" : "shell-tab-page"}>
            <Suspense fallback={routeSkeleton(pathname)}>
              <PageTransitionStage
                href={tab.href}
                phone={phone}
                scrollRef={phone ? (phoneScrollRef ?? scroll) : scroll}
              >
                <ErrorBoundary resetOn={tab.href}>
                  {renderPage(tab.href)}
                </ErrorBoundary>
              </PageTransitionStage>
            </Suspense>
          </div>
        </Activity>
      </div>
    </WorkTabIdContext.Provider>
  );
});
