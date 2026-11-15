import {
  createContext,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react";
import { Drawer } from "@base-ui/react/drawer";
import {
  AnimatePresence,
  motion,
  useIsPresent,
  useReducedMotion,
} from "motion/react";
import { NavLink, useLocation, useNavigate, useOutlet } from "react-router-dom";
import { Menu, PanelLeftClose, PanelLeftOpen, Search, X } from "lucide-react";
import { useAuth, useNetworkState, toastError } from "@kataria-syntex/app-core";
import { useMasters } from "@/store/masters";
import { supportsWorkTabs } from "@/lib/platform";
import { useShell } from "@/store/shell";
import { useWorkTabs } from "@/store/work-tabs";
import { BrandLockup } from "@/ui/components/brand";
import { CompanySwitcher } from "@/ui/components/company-switcher";
import { OfflineBanner } from "@/ui/components/offline-banner";
import {
  PageHeadingProvider,
  ScrolledPageTitle,
} from "@/ui/components/page-heading";
import { routeSkeleton } from "@/ui/components/page-skeletons";
import {
  SECTIONS,
  canOpenNavItem,
  firstWorkPath,
  type NavItem,
} from "@/ui/components/nav-config";
import { dragStyle, noDragStyle } from "@/ui/components/title-bar";
import { Button } from "@/ui/components/ui/button";
import { cn } from "@/ui/lib/cn";
import { useFormFactor, useSidebarDefault } from "@/ui/hooks/use-form-factor";
import {
  SettingsReturnContext,
  useOpenSettings,
} from "@/ui/hooks/use-settings-navigation";
import { parseSecurityTasks, TASK_PARAM } from "@/ui/lib/task-stack";
import {
  blockWorkNavigation,
  hasPendingSave,
  PENDING_SAVE_BLOCK_COPY,
  OPEN_WORK_PAGE_BLOCK_COPY,
} from "@/ui/lib/save-guard";
import {
  ChoiceScope,
  ChoiceSlot,
  useChoiceHost,
  useCloseOnChoiceOpen,
} from "@/ui/components/choice-page";
import { getMotionTransition } from "@/ui/lib/motion";
import {
  WorkTabBar,
  WorkTabPages,
  hasOpenWorkDialog,
  useCurrentWorkTabs,
} from "./work-tabs";
import "./shell.css";

const items = SECTIONS.flatMap((section) => section.items);
const ShellContext = createContext(false);

function RouteLinks({
  routes,
  compact = false,
  onNavigate,
}: {
  routes: NavItem[];
  compact?: boolean;
  onNavigate?: () => void;
}) {
  const phone = useFormFactor();
  const user = useAuth((state) => state.user);
  return routes
    .filter((item) => canOpenNavItem(user, item))
    .map((item) => (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.end}
        onClick={(event) => {
          if (blockWorkNavigation()) {
            event.preventDefault();
            return;
          }
          if (!phone && hasOpenWorkDialog()) {
            event.preventDefault();
            return;
          }
          onNavigate?.();
        }}
        title={compact ? item.label : undefined}
        aria-label={compact ? item.label : undefined}
        className={({ isActive }) =>
          cn(
            "shell-nav-link",
            compact && "shell-nav-link-compact",
            isActive && "shell-nav-link-active",
          )
        }
      >
        <item.icon aria-hidden />
        {!compact && <span>{item.label}</span>}
      </NavLink>
    ));
}

function Navigation({
  compact = false,
  onNavigate,
  id,
}: {
  compact?: boolean;
  onNavigate?: () => void;
  id: string;
}) {
  return (
    <nav id={id} aria-label="Main navigation" className="shell-navigation">
      {SECTIONS.map((section) => (
        <div key={section.title} className="shell-nav-section">
          {!compact && <p className="shell-section-label">{section.title}</p>}
          <div className="shell-nav-list">
            <RouteLinks
              routes={section.items.filter((item) => item.to !== "/settings")}
              compact={compact}
              onNavigate={onNavigate}
            />
          </div>
        </div>
      ))}
    </nav>
  );
}

function ShellPageFrame({
  children,
  scrollRef,
  reducedMotion,
}: {
  children: ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
  reducedMotion: boolean;
}) {
  const present = useIsPresent();

  // Reset before the new page paints; a normal effect shows a frame at the old scroll offset.
  useLayoutEffect(() => {
    if (present) scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [present, scrollRef]);

  return (
    <motion.div
      className="shell-page-frame"
      initial={reducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -6 }}
      transition={
        reducedMotion
          ? { duration: 0 }
          : getMotionTransition(present ? "enter" : "exit")
      }
      aria-hidden={!present}
      inert={!present}
    >
      {children}
    </motion.div>
  );
}

type AppShellProps = {
  children?: ReactNode;
  renderPage?: (href: string) => ReactNode;
};

export function AppShell({ children, renderPage }: AppShellProps) {
  const inside = useContext(ShellContext);
  const user = useAuth((state) => state.user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const loaded = useMasters((state) => state.loaded);
  const phone = useFormFactor();
  const location = useLocation();
  const navigate = useNavigate();
  const scope = `${user?.id}:${user?.permissionVersion}:${user?.workRole?.version}:${companyId}:${phone}`;
  const accessScope = `${user?.id}:${user?.permissionVersion}:${user?.workRole?.version}:${companyId}`;
  const settledScope = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (inside || !loaded) return;
    const previous = settledScope.current;
    settledScope.current = accessScope;
    if (previous === null || previous === accessScope) return;
    const params = new URLSearchParams(location.search);
    if (!params.has("task") && !params.has("entry")) return;
    params.delete("task");
    params.delete("entry");
    const search = params.size ? `?${params.toString()}` : "";
    navigate(`${location.pathname}${search}${location.hash}`, {
      replace: true,
    });
  }, [inside, loaded, accessScope, location, navigate]);
  return inside ? (
    <>{children}</>
  ) : (
    <PageHeadingProvider>
      <ChoiceScope key={scope}>
        <Shell key={scope} renderPage={renderPage}>
          {children}
        </Shell>
      </ChoiceScope>
    </PageHeadingProvider>
  );
}

/** A visible work page other than a choice page blocks shell-level navigation. */
function visibleExternalWorkPage(): boolean {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-work-page]"),
  ).some(
    (element) =>
      element.dataset.workPage !== "choice" &&
      element.getClientRects().length > 0,
  );
}

function Shell({ children, renderPage }: AppShellProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const outlet = useOutlet();
  const user = useAuth((state) => state.user);
  const choice = useChoiceHost();
  // A choice page takes focus before the closing drawer's motion finishes.
  const drawerModal = choice.current === null;
  const routeSearchOwner = useRef({}).current;
  const searchRows = useMemo(
    () =>
      items
        .filter((item) => canOpenNavItem(user, item))
        .map((item) => ({
          id: item.to,
          label: item.label,
          description: item.description,
          icon: item.icon,
        })),
    [user],
  );
  function openSearch(createTab = false, trigger?: HTMLElement | null) {
    if (hasPendingSave()) {
      toastError(PENDING_SAVE_BLOCK_COPY);
      return;
    }
    if (visibleExternalWorkPage()) {
      toastError(OPEN_WORK_PAGE_BLOCK_COPY);
      return;
    }
    const fallbackTrigger = () => {
      const candidates = [
        document.querySelector<HTMLElement>(".shell-search-trigger"),
        document.querySelector<HTMLElement>(
          '.mobile-shell-header [aria-label="Search pages"]',
        ),
        document.querySelector<HTMLElement>(".work-tab-add"),
      ];
      return (
        trigger ?? candidates.find((element) => element?.offsetParent) ?? null
      );
    };
    choice.openChoice({
      kind: "route-search",
      owner: routeSearchOwner,
      trigger: fallbackTrigger(),
      title: "Go to a page",
      rows: searchRows,
      onChoose: (row, close) => {
        // A pending save or another visible work page must block leaving.
        if (hasPendingSave()) {
          toastError(PENDING_SAVE_BLOCK_COPY);
          return;
        }
        if (visibleExternalWorkPage()) {
          toastError(OPEN_WORK_PAGE_BLOCK_COPY);
          return;
        }
        const item = items.find((entry) => entry.to === row.id);
        if (!item) return;
        if (item.to === "/settings") {
          close("/settings");
          return;
        }
        if (workTabsAvailable) {
          const page = { path: item.to, href: item.to };
          if (createTab) useWorkTabs.getState().open(page);
          else useWorkTabs.getState().navigate(page);
        }
        close(item.to);
      },
    });
  }
  const [navigationHandle] = useState(() => Drawer.createHandle());
  const navigationActionsRef = useRef<Drawer.Root.Actions>(null);
  // A choice page replaces the content; the phone drawer would trap focus
  // above it, so any choice page closes the drawer first.
  useCloseOnChoiceOpen(() => navigationActionsRef.current?.close());
  const phone = useFormFactor();
  const settingsWide = !phone && location.pathname === "/settings";
  const params = new URLSearchParams(location.search);
  const settingsTask =
    settingsWide &&
    user?.role === "super_admin" &&
    params.get("section") === "security" &&
    parseSecurityTasks(params.get(TASK_PARAM)).length > 0;
  const firstPath = firstWorkPath(user);
  const fallbackPath = firstPath === "/settings" ? "/" : firstPath;
  const lastWorkHref = useRef(fallbackPath);
  const currentHref = `${location.pathname}${location.search}${location.hash}`;
  useLayoutEffect(() => {
    if (location.pathname !== "/settings") lastWorkHref.current = currentHref;
  }, [currentHref, location.pathname]);
  const tabRoute = items.find(
    (item) => item.to === location.pathname && item.to !== "/settings",
  );
  const workTabsAvailable = !phone && supportsWorkTabs() && Boolean(renderPage);
  const tabbed =
    workTabsAvailable &&
    (settingsWide || Boolean(tabRoute && canOpenNavItem(user, tabRoute)));
  const workTabs = useCurrentWorkTabs(tabbed);
  useLayoutEffect(() => {
    if (!settingsWide || !workTabsAvailable || useWorkTabs.getState().activeId)
      return;
    useWorkTabs.getState().navigate({ path: fallbackPath, href: fallbackPath });
  }, [fallbackPath, settingsWide, workTabsAvailable]);
  const reducedMotion = useReducedMotion() ?? false;
  const sidebar = useShell((state) => state.sidebar);
  const toggleSidebar = useShell((state) => state.toggleSidebar);
  const defaultExpanded = useSidebarDefault();
  const expanded = sidebar ? sidebar === "expanded" : defaultExpanded;
  const openSettings = useOpenSettings();
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  useNetworkState();

  useEffect(() => {
    void useMasters
      .getState()
      .load()
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    navigationActionsRef.current?.close();
  }, [location.pathname]);
  useEffect(() => {
    if (!phone) pageRef.current?.classList.remove("drawer-moving");
  }, [phone]);
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey
      )
        return;
      const businessDialog = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[role="dialog"], [role="alertdialog"]',
        ),
      ).some(
        (dialog) =>
          dialog.getClientRects().length > 0 &&
          !dialog.matches(".shell-nav-drawer"),
      );
      if (businessDialog) return;
      if (event.key.toLowerCase() === "k") {
        if (blockWorkNavigation()) return;
        event.preventDefault();
        navigationActionsRef.current?.close();
        openSearch();
      }
      if (event.key === ",") {
        if (blockWorkNavigation()) return;
        event.preventDefault();
        navigationActionsRef.current?.close();
        openSettings();
      }
      const editable =
        event.target instanceof Element &&
        event.target.closest(
          "input, textarea, select, [contenteditable=true], [role=combobox]",
        );
      if (event.key.toLowerCase() === "b" && !editable && !phone) {
        event.preventDefault();
        toggleSidebar(expanded);
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [expanded, openSettings, phone, toggleSidebar]);

  return (
    <ShellContext.Provider value={true}>
      <SettingsReturnContext.Provider value={lastWorkHref.current}>
        <Drawer.Provider>
          <div
            data-sidebar={expanded ? "expanded" : "rail"}
            className="app-shell-root"
          >
            <a href="#main-content" className="shell-skip-link">
              Skip to main content
            </a>
            <div className="shell-body">
              <aside className="shell-sidebar">
                <div className="shell-brand-row" style={dragStyle}>
                  <div className="shell-company-control" style={noDragStyle}>
                    <CompanySwitcher variant="sidebar" compact={!expanded} />
                  </div>
                </div>
                <div className="shell-search-trigger-wrap">
                  <button
                    type="button"
                    onClick={(event) => openSearch(false, event.currentTarget)}
                    aria-label="Search pages"
                    title="Search pages (Ctrl or Cmd + K)"
                    className="shell-search-trigger"
                  >
                    <Search aria-hidden />
                    {expanded && (
                      <>
                        <span>Go to a page</span>
                        <kbd>Ctrl K</kbd>
                      </>
                    )}
                  </button>
                </div>
                <Navigation compact={!expanded} id="desktop-navigation" />
                <div className="shell-sidebar-tools">
                  <button
                    type="button"
                    onClick={() => toggleSidebar(expanded)}
                    aria-label={
                      expanded ? "Collapse sidebar" : "Expand sidebar"
                    }
                    title={
                      expanded
                        ? "Collapse sidebar (Ctrl or Cmd + B)"
                        : "Expand sidebar (Ctrl or Cmd + B)"
                    }
                    aria-expanded={expanded}
                    aria-controls="desktop-navigation"
                    className={cn(
                      "shell-nav-link",
                      !expanded && "shell-nav-link-compact",
                    )}
                  >
                    {expanded ? (
                      <PanelLeftClose aria-hidden />
                    ) : (
                      <PanelLeftOpen aria-hidden />
                    )}
                    {expanded && <span>Collapse sidebar</span>}
                  </button>
                </div>
                <div className="shell-sidebar-footer">
                  <RouteLinks
                    routes={items.filter((item) => item.to === "/settings")}
                    compact={!expanded}
                  />
                </div>
              </aside>
              <Drawer.Indent
                ref={pageRef}
                className="app-shell-col"
                onClickCapture={(event) => {
                  if (!event.currentTarget.hasAttribute("data-active")) return;
                  event.preventDefault();
                  event.stopPropagation();
                  navigationActionsRef.current?.close();
                }}
                onTransitionStart={(event) => {
                  if (
                    event.target === event.currentTarget &&
                    event.nativeEvent.propertyName === "transform"
                  ) {
                    event.currentTarget.classList.add("drawer-moving");
                  }
                }}
                onTransitionEnd={(event) => {
                  if (
                    event.target === event.currentTarget &&
                    event.nativeEvent.propertyName === "transform" &&
                    !event.currentTarget.hasAttribute("data-active") &&
                    Math.abs(event.currentTarget.getBoundingClientRect().x) <= 1
                  ) {
                    event.currentTarget.classList.remove("drawer-moving");
                  }
                }}
                onTransitionCancel={(event) => {
                  if (
                    event.target === event.currentTarget &&
                    event.nativeEvent.propertyName === "transform" &&
                    !event.currentTarget.hasAttribute("data-active") &&
                    Math.abs(event.currentTarget.getBoundingClientRect().x) <= 1
                  ) {
                    event.currentTarget.classList.remove("drawer-moving");
                  }
                }}
              >
                <header
                  className={cn(
                    "shell-topbar",
                    tabbed && "shell-topbar-tabbed",
                  )}
                  style={dragStyle}
                >
                  {tabbed && (
                    <WorkTabBar
                      tabs={workTabs.tabs}
                      activeId={workTabs.activeId}
                      onNewTab={() => openSearch(true, null)}
                    />
                  )}
                </header>
                <OfflineBanner />
                <header className="mobile-shell-header" style={noDragStyle}>
                  <Drawer.Trigger
                    handle={navigationHandle}
                    ref={menuRef}
                    render={
                      <Button
                        variant="outline"
                        size="icon"
                        shape="circle"
                        className="mobile-shell-circle"
                        aria-label="Open navigation"
                      />
                    }
                  >
                    <Menu className="size-5" aria-hidden />
                  </Drawer.Trigger>
                  <ScrolledPageTitle active={phone} floating />
                  <Button
                    variant="outline"
                    size="icon"
                    shape="circle"
                    className="mobile-shell-circle"
                    aria-label="Search pages"
                    onClick={(event) => openSearch(false, event.currentTarget)}
                  >
                    <Search className="size-5" aria-hidden />
                  </Button>
                </header>
                <div
                  ref={scrollRef}
                  className={tabbed ? "shell-workspace" : "shell-scroll"}
                >
                  {import.meta.env.DEV && import.meta.env.MODE === "demo" && (
                    <div
                      className={cn(
                        "shell-demo-notice",
                        tabbed && "shell-demo-notice-tabbed",
                      )}
                      role="note"
                    >
                      <strong>UI demo</strong>
                      <span>
                        Sample records. Changes reset when the demo restarts.
                      </span>
                    </div>
                  )}
                  <main
                    id="main-content"
                    tabIndex={-1}
                    className={cn("shell-main", tabbed && "shell-main-tabbed")}
                  >
                    <ChoiceSlot>
                      <div className="shell-page-stage">
                        <div
                          className={
                            tabbed ? "settings-retained-workspace" : undefined
                          }
                          hidden={settingsTask}
                          inert={settingsTask}
                        >
                          {tabbed && renderPage ? (
                            <WorkTabPages
                              tabs={workTabs.tabs}
                              activeId={workTabs.activeId}
                              renderPage={renderPage}
                            />
                          ) : (
                            <AnimatePresence initial={false} mode="sync">
                              <ShellPageFrame
                                key={
                                  settingsWide
                                    ? new URL(
                                        lastWorkHref.current,
                                        window.location.origin,
                                      ).pathname
                                    : location.pathname
                                }
                                scrollRef={scrollRef}
                                reducedMotion={reducedMotion}
                              >
                                <Suspense
                                  fallback={routeSkeleton(
                                    settingsWide
                                      ? fallbackPath
                                      : location.pathname,
                                  )}
                                >
                                  {settingsWide && renderPage
                                    ? renderPage(lastWorkHref.current)
                                    : (children ?? outlet)}
                                </Suspense>
                              </ShellPageFrame>
                            </AnimatePresence>
                          )}
                        </div>
                        {settingsWide && (
                          <div
                            className={
                              tabbed
                                ? "settings-task-workspace shell-scroll"
                                : undefined
                            }
                            hidden={!settingsTask}
                            inert={!settingsTask}
                          >
                            <Suspense fallback={routeSkeleton("/settings")}>
                              {children ?? outlet}
                            </Suspense>
                          </div>
                        )}
                      </div>
                    </ChoiceSlot>
                  </main>
                </div>
              </Drawer.Indent>
            </div>
            {phone && (
              <Drawer.Root
                handle={navigationHandle}
                actionsRef={navigationActionsRef}
                modal={drawerModal}
                swipeDirection="left"
                onOpenChangeComplete={(open) => {
                  if (!open) pageRef.current?.classList.remove("drawer-moving");
                }}
                onOpenChange={(open) => {
                  const page = pageRef.current;
                  if (open || !page) return;
                  // Closing can remove data-active before transform's transitionstart;
                  // retain the rounded clip during that frame and interrupted swipes.
                  const moving =
                    page.hasAttribute("data-active") ||
                    Math.abs(page.getBoundingClientRect().x) > 1;
                  if (
                    moving &&
                    !window.matchMedia("(prefers-reduced-motion: reduce)")
                      .matches
                  )
                    page.classList.add("drawer-moving");
                  else page.classList.remove("drawer-moving");
                }}
              >
                <Drawer.SwipeArea
                  className="shell-nav-swipe-area"
                  disabled={!drawerModal}
                  aria-hidden="true"
                />
                <Drawer.Portal keepMounted>
                  <Drawer.Viewport className="shell-nav-viewport">
                    <Drawer.Backdrop className="shell-drawer-scrim" />
                    <Drawer.Popup
                      id="mobile-navigation"
                      className="shell-nav-drawer"
                      finalFocus={() =>
                        hasOpenWorkDialog() ? false : menuRef.current
                      }
                      aria-describedby={undefined}
                      style={noDragStyle}
                    >
                      <div className="shell-drawer-header">
                        <BrandLockup />
                        <Drawer.Close
                          render={
                            <Button
                              variant="ghost"
                              size="icon"
                              shape="circle"
                              aria-label="Close navigation"
                            />
                          }
                        >
                          <X className="size-5" aria-hidden />
                        </Drawer.Close>
                      </div>
                      <Drawer.Title className="sr-only">
                        Main navigation
                      </Drawer.Title>
                      <div className="shell-drawer-company">
                        <CompanySwitcher variant="drawer" />
                      </div>
                      <Navigation
                        id="phone-navigation"
                        onNavigate={() => navigationActionsRef.current?.close()}
                      />
                      <div className="shell-sidebar-footer">
                        <RouteLinks
                          routes={items.filter(
                            (item) => item.to === "/settings",
                          )}
                          onNavigate={() =>
                            navigationActionsRef.current?.close()
                          }
                        />
                      </div>
                    </Drawer.Popup>
                  </Drawer.Viewport>
                </Drawer.Portal>
              </Drawer.Root>
            )}
          </div>
        </Drawer.Provider>
      </SettingsReturnContext.Provider>
    </ShellContext.Provider>
  );
}
