import {
  Activity,
  Suspense,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Plus, X } from "lucide-react";
import "./work-tabs.css";
import { useAuth } from "@kataria-syntex/app-core";
import { useWorkTabs, type WorkTab } from "@/store/work-tabs";
import { blockWorkNavigation } from "@/ui/lib/save-guard";
import { SECTIONS, canOpenNavItem, firstWorkPath } from "./nav-config";
import { routeSkeleton } from "./page-skeletons";
import { dragStyle, noDragStyle } from "./title-bar";
import { ErrorBoundary } from "./error-boundary";

const pages = SECTIONS.flatMap((section) => section.items).filter(
  (item) => item.to !== "/settings",
);
const paneId = (id: string) => `work-page-${encodeURIComponent(id)}`;
const tabId = (id: string) => `work-tab-${encodeURIComponent(id)}`;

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
  const visibleTabs = tabs.filter((tab) => allowed.has(tab.path));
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
  onNewTab,
}: {
  tabs: WorkTab[];
  activeId: string | null;
  onNewTab: () => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const currentHref = `${location.pathname}${location.search}${location.hash}`;
  const user = useAuth((state) => state.user);
  const stripRef = useRef<HTMLDivElement>(null);
  const dragged = useRef<string | null>(null);
  const focusAfterClose = useRef(false);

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
      >
        {tabs.map((tab) => {
          const item = pages.find((page) => page.to === tab.path);
          if (!item) return null;
          const active = tab.id === activeId;
          return (
            <div
              key={tab.id}
              role="presentation"
              className="work-tab"
              data-active={active}
              draggable
              onDragStart={(event) => {
                dragged.current = tab.id;
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", tab.id);
              }}
              onDragEnd={() => {
                dragged.current = null;
              }}
              onDragOver={(event) => {
                if (dragged.current && !tabWorkBlocked()) {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragged.current && !tabWorkBlocked())
                  useWorkTabs.getState().reorder(dragged.current, tab.id);
                dragged.current = null;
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
                    if (tabWorkBlocked()) return;
                    const destination =
                      tabs[index + (event.key === "ArrowLeft" ? -1 : 1)];
                    if (destination) {
                      useWorkTabs.getState().reorder(tab.id, destination.id);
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
          );
        })}
      </div>
      <button
        type="button"
        className="work-tab-add"
        style={noDragStyle}
        aria-label="New work tab"
        title="New work tab"
        onClick={() => {
          if (!tabWorkBlocked()) onNewTab();
        }}
      >
        <Plus aria-hidden="true" />
      </button>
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
  return (
    <div className="work-tab-pages">
      {tabs.map((tab) => (
        <WorkTabPage
          key={tab.id}
          tab={tab}
          visible={tab.id === activeId}
          renderPage={renderPage}
        />
      ))}
    </div>
  );
}

function WorkTabPage({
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
              <Suspense fallback={routeSkeleton(tab.path)}>
                {renderPage(tab.href)}
              </Suspense>
            </ErrorBoundary>
          </div>
        </div>
      </Activity>
    </div>
  );
}
