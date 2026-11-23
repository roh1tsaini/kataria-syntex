import {
  Activity,
  memo,
  Suspense,
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Plus, X } from "lucide-react";
import { Menu } from "@base-ui/react/menu";
import { prefetchRoute } from "@/ui/App";
import { useCloseOnChoiceOpen } from "./choice-page";
import "./work-tabs.css";
import { useAuth } from "@kataria-syntex/app-core";
import { useWorkTabs, type WorkTab } from "@/store/work-tabs";
import { blockWorkNavigation } from "@/ui/lib/save-guard";
import { SECTIONS, canOpenNavItem, firstWorkPath } from "./nav-config";
import { routeSkeleton } from "./page-skeletons";
import { dragStyle, noDragStyle } from "./title-bar";
import { ErrorBoundary } from "./error-boundary";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { usePointerDrag } from "@/ui/hooks/use-pointer-drag";

const pages = SECTIONS.flatMap((section) => section.items).filter(
  (item) => item.to !== "/settings",
);
const paneId = (id: string) => `work-page-${encodeURIComponent(id)}`;
const tabId = (id: string) => `work-tab-${encodeURIComponent(id)}`;
const TAB_LIFT_SCALE = 1.03;

type TabDragLayout = {
  left: number;
  width: number;
  scrollLeft: number;
  midpoints: { id: string; x: number }[];
};

export function hasOpenWorkDialog() {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      '[role="dialog"], [role="alertdialog"]',
    ),
  ).some((dialog) => dialog.getClientRects().length > 0);
}

/** A visible confirmation or a pending/uncertain save blocks tab work. */
function tabWorkBlocked() {
  return hasOpenWorkDialog() || blockWorkNavigation();
}

export function useCurrentWorkTabs(enabled: boolean) {
  const location = useLocation();
  const user = useAuth((state) => state.user);
  const tabs = useWorkTabs((state) => state.tabs);
  const activeId = useWorkTabs((state) => state.activeId);
  const href = `${location.pathname}${location.search}${location.hash}`;
  const allowedPaths = useMemo(
    () =>
      pages.filter((item) => canOpenNavItem(user, item)).map((item) => item.to),
    [user],
  );
  const allowed = useMemo(() => new Set(allowedPaths), [allowedPaths]);
  const permitted = enabled && allowed.has(location.pathname);
  const visibleTabs = useMemo(
    () => tabs.filter((tab) => allowed.has(tab.path)),
    [tabs, allowed],
  );
  const visibleActiveId = visibleTabs.some((tab) => tab.id === activeId)
    ? activeId
    : (visibleTabs[0]?.id ?? null);

  // A fresh shell (permission, role, company or form-factor change) starts
  // an empty workspace before any tab sync runs. Leaving and re-entering the
  // tabbed routes (like visiting Settings) keeps the retained tabs instead.
  useLayoutEffect(() => {
    useWorkTabs.getState().reset();
  }, []);
  useLayoutEffect(() => {
    useWorkTabs.getState().reconcile(allowedPaths);
  }, [allowedPaths]);
  useLayoutEffect(() => {
    if (!permitted) return;
    // Only a committed URL change replaces page content. Selecting or opening a
    // tab updates its identity first and must not sync the outgoing URL into it.
    useWorkTabs.getState().navigate({ path: location.pathname, href });
  }, [href, location.pathname, permitted]);

  return {
    tabs: visibleTabs,
    activeId: visibleActiveId,
  };
}

export function WorkTabBar({
  tabs,
  activeId,
}: {
  tabs: WorkTab[];
  activeId: string | null;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const currentHref = `${location.pathname}${location.search}${location.hash}`;
  const user = useAuth((state) => state.user);
  const stripRef = useRef<HTMLDivElement>(null);
  const dragLayout = useRef<TabDragLayout | null>(null);
  const focusAfterClose = useRef(false);
  const [dropCommitted, setDropCommitted] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  useCloseOnChoiceOpen(() => setMenuOpen(false));

  function reorder(fromId: string, toId: string) {
    const from = tabs.find((tab) => tab.id === fromId);
    const toIndex = tabs.findIndex((tab) => tab.id === toId);
    if (!from || toIndex < 0 || fromId === toId || tabWorkBlocked())
      return false;
    useWorkTabs.getState().reorder(fromId, toId);
    const label = pages.find((page) => page.to === from.path)?.label;
    setAnnouncement(
      `${label ?? "Tab"} moved to position ${toIndex + 1} of ${tabs.length}.`,
    );
    return true;
  }

  function dragOffset(deltaX: number) {
    const strip = stripRef.current;
    const layout = dragLayout.current;
    if (!strip || !layout) return 0;
    const { left, width } = layout;
    const liftInset = (width * (TAB_LIFT_SCALE - 1)) / 2;
    const min = strip.scrollLeft - left + liftInset;
    const max = strip.scrollLeft + strip.clientWidth - left - width - liftInset;
    const offset = deltaX + strip.scrollLeft - layout.scrollLeft;
    return Math.max(min, Math.min(offset, max));
  }

  const { getPointerHandlers, draggingId, hoveredDropTarget } = usePointerDrag({
    ignoreSelector: ".work-tab-close",
    onStart({ id, source }) {
      const strip = stripRef.current;
      const slot = source.parentElement;
      if (!strip || !slot) return;
      const contentLeft = strip.getBoundingClientRect().left - strip.scrollLeft;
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
      dragLayout.current = {
        left: left - contentLeft,
        width,
        scrollLeft: strip.scrollLeft,
        midpoints,
      };
      const gap = parseFloat(getComputedStyle(strip).columnGap);
      strip.style.setProperty("--tab-drag-space", `${width + gap}px`);
      source.style.setProperty("--tab-drag-offset", "0px");
      source.style.setProperty("--tab-drag-scale", String(TAB_LIFT_SCALE));
      setDropCommitted(false);
    },
    getDropTarget({ origin, position }) {
      const layout = dragLayout.current;
      if (!layout) return null;
      const offset = dragOffset(position.x - origin.x);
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
    onFrame({ source, origin, position }) {
      source.style.setProperty(
        "--tab-drag-offset",
        `${dragOffset(position.x - origin.x)}px`,
      );
    },
    onFinish({ id }, targetId) {
      dragLayout.current = null;
      const committed = targetId !== null && reorder(id, targetId);
      setDropCommitted(committed);
    },
  });
  const sourceIndex = tabs.findIndex((tab) => tab.id === draggingId);
  const targetIndex = tabs.findIndex((tab) => tab.id === hoveredDropTarget);

  useLayoutEffect(() => {
    stripRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId, tabs.length]);

  useLayoutEffect(() => {
    if (!focusAfterClose.current) return;
    const selected = stripRef.current?.querySelector<HTMLButtonElement>(
      '[aria-selected="true"]',
    );
    if (!selected) return;
    focusAfterClose.current = false;
    if (!tabWorkBlocked()) selected.focus();
  }, [activeId, tabs.length]);

  function select(tab: WorkTab) {
    if (tabWorkBlocked()) return;
    useWorkTabs.getState().select(tab.id);
    if (tab.href !== currentHref) navigate(tab.href);
  }

  function close(id: string) {
    if (tabWorkBlocked()) return;
    const wasActive = useWorkTabs.getState().activeId === id;
    focusAfterClose.current = true;
    useWorkTabs.getState().close(id);
    if (!wasActive) return;
    const next = useWorkTabs.getState();
    const target = next.tabs.find((tab) => tab.id === next.activeId);
    if (target) {
      if (target.href !== currentHref) navigate(target.href);
      return;
    }
    // The final tab closes into a fresh instance of the first permitted page.
    const fallback = firstWorkPath(user);
    const page = pages.find((item) => item.to === fallback);
    if (page) useWorkTabs.getState().open({ path: page.to, href: page.to });
    if (fallback !== currentHref) navigate(fallback);
  }

  return (
    <div className="work-tabs" style={dragStyle}>
      <div
        ref={stripRef}
        style={noDragStyle}
        role="tablist"
        aria-label="Open work pages"
        className="work-tab-list"
        data-drop-committed={dropCommitted || undefined}
      >
        {tabs.map((tab, index) => {
          const item = pages.find((page) => page.to === tab.path);
          if (!item) return null;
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
          return (
            <div
              key={tab.id}
              role="presentation"
              className="work-tab-slot"
              data-work-tab-slot={tab.id}
              data-drag-origin={lifted || undefined}
            >
              <div
                role="presentation"
                className="work-tab"
                data-active={active}
                data-dragging={lifted || undefined}
                data-shift={shift}
                onPointerDown={(event) => {
                  if (!tabWorkBlocked()) onPointerDown(event);
                }}
              >
                <button
                  type="button"
                  role="tab"
                  id={tabId(tab.id)}
                  aria-controls={paneId(tab.id)}
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  title={item.label}
                  className="work-tab-select"
                  onClick={() => select(tab)}
                  onAuxClick={(event) => {
                    if (event.button === 1) {
                      event.preventDefault();
                      close(tab.id);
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
                      close(tab.id);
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
                </button>
                <button
                  type="button"
                  className="work-tab-close"
                  aria-label={`Close ${item.label} tab`}
                  title={`Close ${item.label} tab`}
                  onClick={() => close(tab.id)}
                >
                  <X aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <span role="status" className="sr-only">
        {announcement}
      </span>
      <Menu.Root
        open={menuOpen}
        onOpenChange={(open) => {
          if (!open || !tabWorkBlocked()) setMenuOpen(open);
        }}
      >
        <Menu.Trigger
          className="work-tab-add"
          style={noDragStyle}
          aria-label="New work tab"
          title="New work tab"
        >
          <Plus aria-hidden="true" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner
            side="bottom"
            align="start"
            sideOffset={6}
            collisionPadding={12}
            className="isolate z-50"
          >
            <Menu.Popup
              aria-label="New work tab pages"
              data-slot="menu-content"
              className="ui-menu z-50 max-h-(--available-height) overflow-y-auto rounded-(--radius-surface) border border-border bg-popover p-2 text-popover-foreground shadow-(--shadow-popover) outline-none"
            >
              {SECTIONS.map((section) => {
                const items = section.items.filter(
                  (item) =>
                    item.to !== "/settings" && canOpenNavItem(user, item),
                );
                if (!items.length) return null;
                return (
                  <Menu.Group key={section.title}>
                    <Menu.GroupLabel className="px-3 py-2 text-xs font-medium text-muted-foreground">
                      {section.title}
                    </Menu.GroupLabel>
                    {items.map((item) => (
                      <Menu.Item
                        key={item.to}
                        className="ui-menu-item flex min-h-(--row-h-menu) w-full items-center gap-2 rounded-(--radius-menu-item) px-3 py-2 text-(length:--text-body) outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground [&_svg]:size-4"
                        onMouseEnter={() => prefetchRoute(item.to)}
                        onFocus={() => prefetchRoute(item.to)}
                        onClick={() => {
                          if (tabWorkBlocked()) return;
                          useWorkTabs
                            .getState()
                            .open({ path: item.to, href: item.to });
                          navigate(item.to);
                          setMenuOpen(false);
                        }}
                      >
                        <item.icon aria-hidden="true" />
                        {item.label}
                      </Menu.Item>
                    ))}
                  </Menu.Group>
                );
              })}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}

export function WorkTabPages({
  tabs,
  activeId,
  renderPage,
}: {
  tabs: WorkTab[];
  activeId: string | null;
  renderPage: (href: string) => ReactNode;
}) {
  const workspace = useMemo(() => ({ tabs, activeId }), [tabs, activeId]);
  const displayed = useDeferredValue(workspace);
  const path = tabs.find((tab) => tab.id === activeId)?.path;
  return (
    <div className="work-tab-pages">
      <Suspense
        fallback={
          <DelayedSkeleton>{path && routeSkeleton(path)}</DelayedSkeleton>
        }
      >
        {displayed.tabs.map((tab) => (
          <WorkTabPage
            key={tab.id}
            tab={tab}
            visible={tab.id === displayed.activeId}
            renderPage={renderPage}
          />
        ))}
      </Suspense>
    </div>
  );
}

const WorkTabPage = memo(function WorkTabPage({
  tab,
  visible,
  renderPage,
}: {
  tab: WorkTab;
  visible: boolean;
  renderPage: (href: string) => ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const position = useRef(0);
  const lastPath = useRef(tab.path);
  useLayoutEffect(() => {
    if (visible && scroll.current) scroll.current.scrollTop = position.current;
  }, [visible]);
  useLayoutEffect(() => {
    if (lastPath.current === tab.path) return;
    lastPath.current = tab.path;
    position.current = 0;
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [tab.path]);
  return (
    <div
      ref={scroll}
      id={paneId(tab.id)}
      role="tabpanel"
      aria-labelledby={tabId(tab.id)}
      tabIndex={0}
      hidden={!visible}
      inert={!visible}
      onScroll={(event) => {
        if (visible) position.current = event.currentTarget.scrollTop;
      }}
      className={`shell-tab-pane${visible ? " shell-scroll shell-page-frame" : ""}`}
    >
      <Activity mode={visible ? "visible" : "hidden"}>
        <div className="shell-tab-page">
          <div key={tab.path}>
            <ErrorBoundary resetOn={tab.href}>
              {renderPage(tab.href)}
            </ErrorBoundary>
          </div>
        </div>
      </Activity>
    </div>
  );
});
