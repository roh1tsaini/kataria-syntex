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
  focusWhatsAppTab,
  onWhatsAppFocusReturn,
  resetWhatsAppWorkspace,
  setWhatsAppTab,
  supportsWhatsAppTab,
  whatsAppAccounts,
  type WhatsAppMenuAction,
  type WhatsAppMenuEntry,
  type WhatsAppMenuIconName,
  type WhatsAppMenuRequest,
  type WhatsAppTabBounds,
} from "@/lib/platform-whatsapp";
import { useWhatsAppOverlayMenu } from "@/ui/lib/whatsapp-menu";
import { toast } from "@/ui/components/toast";
import { useConfirm } from "@/ui/components/confirm-dialog";
import {
  clearWorkTabDirtyForTab,
  tabHasUnsavedWork,
  WorkTabIdContext,
} from "@/ui/lib/tab-work-state";
import { setToastsDocked } from "@/ui/components/toast-store";
import { LoadingButton } from "@/ui/components/loading-button";
import { Spinner } from "@/ui/components/ui/spinner";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { LazyOverlayError } from "@/ui/components/ui/lazy-overlay-error";
import { useTooltip } from "@/ui/components/ui/tooltip";
import {
  clearWhatsAppStill,
  refreshWhatsAppStill,
  useWhatsAppStill,
} from "@/ui/lib/whatsapp-still";
import { WhatsAppIcon, useWhatsAppHostState } from "./whatsapp-host";
import { hasOpenWorkDialog as hasRegisteredWorkDialog } from "@/ui/lib/overlay-registry";
import {
  APP_OVERLAY_SELECTOR,
  appOverlayCovers,
  appOverlayOpen,
} from "@/ui/lib/app-overlays";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
const WhatsAppToolbar = lazyRoute(() =>
  import("./whatsapp-toolbar").then((module) => ({
    default: module.WhatsAppToolbar,
  })),
);
const WorkTabMenu = lazyRoute(() =>
  import("./work-tab-menu").then((module) => ({
    default: module.WorkTabMenu,
  })),
);
warmLater(WorkTabMenu.preload);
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
import { usePointerDrag } from "@/ui/hooks/use-pointer-drag";
import { createLayoutFrame } from "@/ui/lib/layout-frame";
import { useLiveReducedMotion } from "@/ui/lib/motion";

const pages = SECTIONS.flatMap((section) => section.items).filter(
  (item) => item.to !== "/settings",
);
/** The overlay menu draws the same icons as the "+" menu's page rows. */
const TAB_MENU_ICONS: Record<string, WhatsAppMenuIconName> = {
  "/": "home",
  "/orders": "orders",
  "/job-work": "job-work",
  "/challans": "challans",
  "/tracker": "tracker",
  "/color-recipes": "color-recipes",
  "/masters": "masters",
  "/recycle-bin": "recycle-bin",
  "/history": "history",
  "/users": "users",
};
const paneId = (id: string) => `work-page-${encodeURIComponent(id)}`;
const tabId = (id: string) => `work-tab-${encodeURIComponent(id)}`;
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

function cssTimeMs(value: string) {
  // The production CSS minifier rewrites `200ms` to `.2s`, so a leading dot
  // is a normal token value and not only a hand-written one.
  const match = /^(\d*\.?\d+)(ms|s)$/.exec(value.trim());
  if (!match) return 0;
  return Number(match[1]) * (match[2] === "s" ? 1000 : 1);
}

export function hasOpenWorkDialog() {
  // Forms, sheets, confirmations and the search surfaces register themselves,
  // so the tabs read the registry instead of sweeping the document for a
  // dialog and measuring it on every tab change and shortcut.
  return hasRegisteredWorkDialog();
}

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
      toast.info("This record is already open in another tab", {
        description: "Continue editing there. This tab kept its previous page.",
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
  const currentHref = `${location.pathname}${location.search}${location.hash}`;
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
  // Tabs present when the strip first has tabs, or whose opening motion has
  // ended, never play the opening motion again.
  const knownIds = useRef<Set<string> | null>(null);
  if (knownIds.current === null && tabs.length > 0) {
    knownIds.current = new Set(tabs.map((tab) => tab.id));
  }
  // A workspace that starts over, on a company switch, replaces every tab at
  // once. None of them was opened by hand, so none plays the opening motion.
  const known = knownIds.current;
  if (known && tabs.length > 0 && !tabs.some((tab) => known.has(tab.id)))
    for (const tab of tabs) known.add(tab.id);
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
  // A long session opens and closes many tabs, and every closed id would stay
  // in `knownIds` forever. Once the set outgrows the live tabs, keep only ids
  // that are still live (or a ghost still on screen), so no live tab ever
  // replays its opening motion.
  useEffect(() => {
    const known = knownIds.current;
    if (!known || known.size <= tabs.length * 2 + 16) return;
    const live = new Set(tabs.map((tab) => tab.id));
    for (const ghost of closingGhosts) live.add(ghost.id);
    for (const id of known) if (!live.has(id)) known.delete(id);
  }, [tabs, closingGhosts]);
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
  // The `+` names itself the same way on hover as it does to a screen reader,
  // and says why it refuses once the strip is full. One styled label replaces
  // the native `title`, which would draw a second bubble beside it.
  const addTooltip = useTooltip(
    atTabLimit
      ? "No room for more tabs. Close a tab to open another."
      : "New work tab",
  );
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
      model: {
        kind: "new-tab",
        ariaLabel: "New work tab pages",
        entries,
      },
      anchor: {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      side: "bottom",
      align: "start",
      sideOffset: 6,
      collisionPadding: 12,
    };
  };
  const onNewTabMenuAction = (action: WhatsAppMenuAction) => {
    if (action.id === "open-tab" && action.value) {
      if (atTabLimit || tabWorkBlocked()) return;
      useWorkTabs.getState().open({ path: action.value, href: action.value });
      navigate(action.value);
      return;
    }
    if (action.id === "open-whatsapp") {
      if (tabWorkBlocked()) return;
      const state = useWorkTabs.getState();
      const existing = state.tabs.find(isWhatsAppTab);
      if (!existing && atTabLimit) {
        toast.info("No room for more tabs", {
          description: "Close a tab to open another.",
        });
        return;
      }
      state.openWhatsApp();
      navigate(WHATSAPP_TAB_PATH);
    }
  };
  const openNewTab = (path: string) => {
    if (atTabLimit || tabWorkBlocked()) return;
    useWorkTabs.getState().open({ path, href: path });
    navigate(path);
  };
  const openWhatsAppTab = () => {
    if (tabWorkBlocked()) return;
    const state = useWorkTabs.getState();
    const existing = state.tabs.find(isWhatsAppTab);
    if (!existing && atTabLimit) {
      toast.info("No room for more tabs", {
        description: "Close a tab to open another.",
      });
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
  useEffect(() => {
    if (!reducedMotion) return;
    setClosingGhosts([]);
    for (const timer of ghostTimers.current.values())
      window.clearTimeout(timer);
    ghostTimers.current.clear();
    // Reduced motion skips every opening, so none may replay when it ends.
    for (const tab of tabs) knownIds.current?.add(tab.id);
  }, [reducedMotion, tabs]);
  useEffect(() => {
    if (!reducedMotion) return;
    for (const motion of settleMotions.current) motion.cancel();
    settleMotions.current = [];
  }, [reducedMotion]);
  useEffect(
    () => () => {
      for (const motion of settleMotions.current) motion.cancel();
      for (const timer of ghostTimers.current.values())
        window.clearTimeout(timer);
      ghostTimers.current.clear();
    },
    [],
  );

  function finishOpening(slot: HTMLElement) {
    const id = slot.dataset.workTabSlot;
    if (id) knownIds.current?.add(id);
    delete slot.dataset.entering;
  }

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
      // Measure resting geometry: end any settle or opening motion first.
      for (const motion of settleMotions.current) motion.cancel();
      settleMotions.current = [];
      for (const settling of strip.querySelectorAll<HTMLElement>(
        "[data-tab-settling]",
      )) {
        for (const motion of settling.getAnimations({ subtree: true }))
          motion.cancel();
        delete settling.dataset.tabSettling;
      }
      for (const opening of strip.querySelectorAll<HTMLElement>(
        "[data-entering]",
      )) {
        for (const motion of opening.getAnimations({ subtree: true }))
          motion.cancel();
        finishOpening(opening);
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
      const style = getComputedStyle(slot);
      const duration = cssTimeMs(
        style.getPropertyValue("--duration-tab-reorder"),
      );
      const easing = style.getPropertyValue("--ease-out").trim() || "linear";
      if (Math.abs(delta) >= 0.5 && duration > 0) {
        slot.animate([{ translate: `${delta}px 0` }, { translate: "0 0" }], {
          duration,
          easing,
        });
      }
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
  // A strip whose tabs still fit the window cannot scroll to a tab, so the
  // rect reads below would only force layout straight after the incoming
  // page's render for an answer that cannot change the frame. The observer
  // records whether the strip can scroll at all after layout has run, where
  // the read costs nothing; the switch effect re-checks the cheap overflow
  // question itself when the flag still says no.
  const stripScrolls = useRef(false);
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const measure = () => {
      stripScrolls.current = strip.scrollWidth > strip.clientWidth + 1;
    };
    const frame = createLayoutFrame(measure);
    const observer = new ResizeObserver(frame.schedule);
    observer.observe(strip);
    for (const slot of strip.children) observer.observe(slot);
    return () => {
      observer.disconnect();
      frame.cancel();
    };
  }, [tabs]);
  useLayoutEffect(() => {
    const strip = stripRef.current;
    const key = `${activeId ?? ""}|${tabs.length}`;
    const settle =
      stripScrollKey.current !== null && stripScrollKey.current !== key;
    stripScrollKey.current = key;
    if (!strip) return;
    // The observer lands a frame after layout, so a strip that only started to
    // overflow when the window narrowed still answers false here. Two integer
    // reads settle it: no rect, no scroll, and the answer decides whether the
    // box reads below are needed at all.
    if (!stripScrolls.current) {
      stripScrolls.current = strip.scrollWidth > strip.clientWidth + 1;
    }
    if (!stripScrolls.current) return;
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
    if (tab.href !== currentHref) navigate(tab.href);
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
          if (tab.href !== currentHref) navigate(tab.href);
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
        const duration = cssTimeMs(
          getComputedStyle(slotEl).getPropertyValue("--duration-tab-reorder"),
        );
        setClosingGhosts((current) => [...current, ghost]);
        // The animation end retires the ghost; the timer only catches a lost
        // animationend, for example in a backgrounded window.
        ghostTimers.current.set(
          ghost.id,
          window.setTimeout(
            () => removeGhost(ghost.id),
            duration + TAB_GHOST_FALLBACK_MS,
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
      if (target.href !== currentHref) navigate(target.href);
      return;
    }
    // The final tab closes into a fresh instance of the first permitted page.
    const fallback = firstWorkPath();
    const page = pages.find((item) => item.to === fallback);
    if (page) useWorkTabs.getState().open({ path: page.to, href: page.to });
    if (fallback !== currentHref) navigate(fallback);
    if (!closingLoneTab) return;
    // The lone tab is replaced in its own slot: the replacement is known
    // before it renders, so it never plays the opening motion and the strip
    // never moves. The swap itself is instant, so nothing blinks.
    const replacement = useWorkTabs.getState().activeId;
    if (!replacement) return;
    knownIds.current?.add(replacement);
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
          const entering =
            !reducedMotion &&
            knownIds.current !== null &&
            !knownIds.current.has(tab.id);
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
              data-entering={entering || undefined}
              data-fresh={tab.id === freshId || undefined}
              data-drag-origin={lifted || undefined}
              onAnimationEnd={(event) => {
                if (event.target === event.currentTarget)
                  finishOpening(event.currentTarget);
              }}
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
      {whatsAppActive ? (
        <button
          ref={addRef}
          type="button"
          className="work-tab-add"
          style={noDragStyle}
          // `aria-disabled` instead of `disabled`, so the control keeps its
          // hover tooltip, its focus ring and the sentence that tells a person
          // why it refuses, which a dead native button cannot.
          aria-disabled={atTabLimit || undefined}
          aria-label={
            atTabLimit
              ? "New work tab unavailable. Close a tab to open another."
              : "New work tab"
          }
          aria-haspopup="menu"
          aria-expanded={newTabMenu.open}
          data-popup-open={newTabMenu.open ? "" : undefined}
          {...addTooltip}
          onPointerDown={(event) => {
            addTooltip.onPointerDown();
            newTabMenu.onPointerDown();
            event.currentTarget.focus({ preventScroll: true });
          }}
          onClick={(event) => {
            if (atTabLimit) {
              toast.info("No room for more tabs", {
                description: "Close a tab to open another.",
              });
              return;
            }
            if (tabWorkBlocked()) return;
            newTabMenu.onClick(event);
          }}
        >
          <Plus aria-hidden="true" />
        </button>
      ) : (
        <>
          <button
            ref={addRef}
            id={addId}
            type="button"
            className="work-tab-add"
            style={noDragStyle}
            // `aria-disabled` instead of `disabled`, so the control keeps its
            // hover tooltip, its focus ring and the sentence that tells a person
            // why it refuses, which a dead native button cannot.
            aria-disabled={atTabLimit || undefined}
            aria-label={
              atTabLimit
                ? "New work tab unavailable. Close a tab to open another."
                : "New work tab"
            }
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            data-popup-open={menuOpen ? "" : undefined}
            {...addTooltip}
            onPointerEnter={(event) => {
              addTooltip.onPointerEnter(event);
              preloadWorkTabMenu();
            }}
            onFocus={(event) => {
              addTooltip.onFocus(event);
              preloadWorkTabMenu();
            }}
            onClick={() => {
              if (atTabLimit) {
                toast.info("No room for more tabs", {
                  description: "Close a tab to open another.",
                });
                return;
              }
              if (tabWorkBlocked()) return;
              setMenuOpen((open) => !open);
            }}
          >
            <Plus aria-hidden="true" />
          </button>
          {menuMounted && (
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
        </>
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

/** A fresh workspace can render the previous workspace's tabs for one pass
 *  before it resets; only tabs still in the store may drive the host. */
function liveWhatsAppTab(id: string) {
  return useWorkTabs
    .getState()
    .tabs.some((tab) => tab.id === id && isWhatsAppTab(tab));
}

function releaseWhatsApp(hosted: RefObject<string | null>) {
  if (hosted.current === null) return;
  hosted.current = null;
  // Closes the views and deletes waiting files; the linked session stays.
  void setWhatsAppTab(null).catch(() => undefined);
}

// Attribute changes that can show or hide a menu, popup or dialog. The
// sidebar attribute is watched on the shell root itself below instead of
// through this body-wide list (which stays its fallback if no shell root is
// mounted). Pane size and position changes reach the resize observers.
const WATCHED_ATTRIBUTES = [
  "hidden",
  "inert",
  "data-open",
  "data-state",
  "aria-hidden",
  "data-sidebar",
  "data-calculator-docked",
  "data-calculator-side",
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
    // The shell layout flags are watched here only as the no-shell-root fallback.
    if (
      record.attributeName === "data-sidebar" ||
      record.attributeName === "data-calculator-docked" ||
      record.attributeName === "data-calculator-side"
    )
      return true;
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

function firstToastButton() {
  return document.querySelector<HTMLElement>(TOAST_BUTTON_SELECTOR);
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
const WhatsAppTabPane = memo(function WhatsAppTabPane({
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
          if (entered) return;
          const toastButton = firstToastButton();
          if (toastButton) toastButton.focus();
          else focusTab();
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
          cssTimeMs(
            getComputedStyle(document.documentElement).getPropertyValue(
              "--duration-navigation",
            ),
          ) + 120,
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
      const toastButton = firstToastButton();
      if (target === "whatsapp" && toastButton) toastButton.focus();
      else if (target === "whatsapp") focusTab();
      else focusToolbar();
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
          const toastButton = firstToastButton();
          if (toastButton) toastButton.focus();
          else void enterWhatsApp("card");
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
        const toastButton = firstToastButton();
        if (toastButton) toastButton.focus();
        else focusTab();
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
    // The sidebar flag lives on one root element, so watch that element
    // directly instead of waking the body-wide frame for every sidebar
    // toggle. `onSidebarChange` runs as a microtask either way; the body
    // observer below keeps the attribute only as a no-root fallback.
    const shellRoot = document.querySelector(".app-shell-root");
    const sidebarMutations = new MutationObserver(onShellLayoutChange);
    if (shellRoot) {
      sidebarMutations.observe(shellRoot, {
        attributes: true,
        attributeFilter: [
          "data-sidebar",
          "data-calculator-docked",
          "data-calculator-side",
        ],
      });
    }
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
      attributeFilter: shellRoot
        ? WATCHED_ATTRIBUTES.filter(
            (name) =>
              name !== "data-sidebar" &&
              name !== "data-calculator-docked" &&
              name !== "data-calculator-side",
          )
        : WATCHED_ATTRIBUTES,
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
