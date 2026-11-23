import { ShellBackProvider, useShellBack } from "@/ui/components/shell-back";
import {
  createContext,
  Suspense,
  useContext,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react";
import { Drawer } from "@base-ui/react/drawer";
import { prefetchRoute } from "@/ui/App";
import { NavLink, useLocation, useNavigate, useOutlet } from "react-router-dom";
import {
  ChevronLeft,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X,
} from "lucide-react";
import { useAuth, useNetworkState, toastError } from "@kataria-syntex/app-core";
import { useMasters } from "@/store/masters";
import { desktopWindow, supportsWorkTabs } from "@/lib/platform";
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
import { getMotionTiming } from "@/ui/lib/motion";
import { useFormFactor, useSidebarOpen } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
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
  PageLauncher,
  useChoiceHost,
  useCloseOnChoiceOpen,
} from "@/ui/components/choice-page";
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
  onNavigate,
}: {
  routes: NavItem[];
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
        onPointerEnter={() => prefetchRoute(item.to)}
        onFocus={() => prefetchRoute(item.to)}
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
        className={({ isActive }) =>
          cn("shell-nav-link", isActive && "shell-nav-link-active")
        }
      >
        <item.icon aria-hidden />
        <span>{item.label}</span>
      </NavLink>
    ));
}

function Navigation({
  onNavigate,
  id,
}: {
  onNavigate?: () => void;
  id: string;
}) {
  return (
    <nav id={id} aria-label="Main navigation" className="shell-navigation">
      {SECTIONS.map((section) => (
        <div key={section.title} className="shell-nav-section">
          <p className="shell-section-label">{section.title}</p>
          <div className="shell-nav-list">
            <RouteLinks
              routes={section.items.filter((item) => item.to !== "/settings")}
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
  exiting = false,
}: {
  children: ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
  exiting?: boolean;
}) {
  useLayoutEffect(() => {
    if (!exiting) scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [scrollRef, exiting]);
  return exiting ? (
    <div className="shell-page-frame shell-page-exit" aria-hidden="true" inert>
      {children}
    </div>
  ) : (
    <div className="shell-page-frame shell-page-enter">{children}</div>
  );
}

function ShellPageTransition({
  routeKey,
  phone,
  scrollRef,
  children,
}: {
  routeKey: string;
  phone: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const [activeKey, setActiveKey] = useState(routeKey);
  const committed = useRef({ key: routeKey, node: children });
  const [exiting, setExiting] = useState<{
    key: string;
    node: ReactNode;
  } | null>(null);
  if (activeKey !== routeKey) {
    setExiting(phone ? committed.current : null);
    setActiveKey(routeKey);
  }
  useLayoutEffect(() => {
    committed.current = { key: routeKey, node: children };
  });
  useEffect(() => {
    if (!exiting) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const frame = requestAnimationFrame(() => setExiting(null));
      return () => cancelAnimationFrame(frame);
    }
    const timer = window.setTimeout(
      () => setExiting(null),
      getMotionTiming("exit").duration,
    );
    return () => window.clearTimeout(timer);
  }, [exiting]);
  return (
    <div className="shell-page-transition">
      <ShellPageFrame key={routeKey} scrollRef={scrollRef}>
        {children}
      </ShellPageFrame>
      {exiting && (
        <ShellPageFrame key={exiting.key} scrollRef={scrollRef} exiting>
          {exiting.node}
        </ShellPageFrame>
      )}
    </div>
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
  // The first company arriving after start is not a company change: keep the
  // shell, its tabs and the open page instead of remounting them.
  const [company, setCompany] = useState({ id: companyId, switches: 0 });
  if (company.id !== companyId)
    setCompany({
      id: companyId,
      switches: company.id === null ? company.switches : company.switches + 1,
    });
  const accessScope = `${user?.id}:${user?.permissionVersion}:${user?.workRole?.version}:${company.switches}`;
  const scope = `${accessScope}:${phone}`;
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
      <ShellBackProvider>
        <ChoiceScope key={accessScope}>
          <Shell key={scope} renderPage={renderPage}>
            {children}
          </Shell>
        </ChoiceScope>
      </ShellBackProvider>
    </PageHeadingProvider>
  );
}

/** A visible work page blocks shell-level navigation. */
function visibleExternalWorkPage(): boolean {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-work-page]"),
  ).some((element) => element.getClientRects().length > 0);
}

function Shell({ children, renderPage }: AppShellProps) {
  const location = useLocation();
  const outlet = useOutlet();
  const user = useAuth((state) => state.user);
  const choice = useChoiceHost();
  // The launcher takes focus before the closing drawer's motion finishes.
  const drawerModal = choice.current === null;
  function openSearch(trigger?: HTMLElement | null) {
    if (hasPendingSave()) {
      toastError(PENDING_SAVE_BLOCK_COPY);
      return;
    }
    if (visibleExternalWorkPage()) {
      toastError(OPEN_WORK_PAGE_BLOCK_COPY);
      return;
    }
    const fallbackTrigger = () => {
      if (trigger) return trigger;
      const candidates = [
        document.querySelector<HTMLElement>(".shell-search-trigger"),
        document.querySelector<HTMLElement>(
          '.mobile-shell-header [aria-label="Search"]',
        ),
      ];
      return (
        trigger ?? candidates.find((element) => element?.offsetParent) ?? null
      );
    };
    choice.openChoice({
      trigger: fallbackTrigger(),
      title: "Search",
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
        const parsedUrl = new URL(row.href, window.location.origin);
        if (workTabsAvailable && parsedUrl.pathname !== "/settings") {
          useWorkTabs
            .getState()
            .navigate({ path: parsedUrl.pathname, href: row.href });
        }
        close(row.href);
      },
    });
  }
  const [navigationHandle] = useState(() => Drawer.createHandle());
  const navigationActionsRef = useRef<Drawer.Root.Actions>(null);
  const drawerOpenRef = useRef(false);
  const choiceOpeningRef = useRef(false);
  // Dismiss the navigation drawer before the launcher takes focus.
  useCloseOnChoiceOpen(() => {
    if (drawerOpenRef.current) {
      choiceOpeningRef.current = true;
      navigationActionsRef.current?.close();
    }
  });
  const phone = useFormFactor();
  const backAction = useShellBack();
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
  const workspaceHref = settingsWide ? lastWorkHref.current : currentHref;
  const deferredHref = useDeferredValue(workspaceHref);
  useLayoutEffect(() => {
    if (!settingsWide || !workTabsAvailable || useWorkTabs.getState().activeId)
      return;
    useWorkTabs.getState().navigate({ path: fallbackPath, href: fallbackPath });
  }, [fallbackPath, settingsWide, workTabsAvailable]);
  const toggleSidebar = useShell((state) => state.toggleSidebar);
  const sidebarOpen = useSidebarOpen();
  const openSettings = useOpenSettings();
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const sidebarCloseRef = useRef<HTMLButtonElement>(null);
  const sidebarOpenRef = useRef<HTMLButtonElement>(null);
  // Set when the counterpart open/close control should take focus.
  const sidebarFocusRef = useRef(false);
  useNetworkState();

  function toggleWideSidebar(moveFocus: boolean) {
    // A closing sidebar becomes inert and an opening one removes the Open
    // sidebar button; never leave focus stranded in either.
    const active = document.activeElement;
    sidebarFocusRef.current =
      moveFocus ||
      (sidebarOpen
        ? Boolean(sidebarRef.current?.contains(active))
        : active === sidebarOpenRef.current);
    toggleSidebar(sidebarOpen);
  }
  useLayoutEffect(() => {
    if (!sidebarFocusRef.current) return;
    sidebarFocusRef.current = false;
    const target = sidebarOpen
      ? sidebarCloseRef.current
      : sidebarOpenRef.current;
    target?.focus({ preventScroll: true });
  }, [sidebarOpen]);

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
  const openSearchFromShortcut = useEffectEvent(() => openSearch());
  const toggleSidebarFromShortcut = useEffectEvent(() =>
    toggleWideSidebar(false),
  );
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey
      )
        return;
      const searchShortcut = event.key.toLowerCase() === "k";
      const businessDialog = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[role="dialog"], [role="alertdialog"]',
        ),
      ).some(
        (dialog) =>
          dialog.getClientRects().length > 0 &&
          !dialog.matches(".shell-nav-drawer") &&
          !(
            searchShortcut &&
            dialog.matches(".page-launcher, .phone-search-overlay")
          ),
      );
      if (businessDialog) return;
      if (searchShortcut) {
        if (blockWorkNavigation()) return;
        event.preventDefault();
        if (drawerOpenRef.current) {
          choiceOpeningRef.current = true;
          navigationActionsRef.current?.close();
        }
        openSearchFromShortcut();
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
        toggleSidebarFromShortcut();
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [openSettings, phone]);

  return (
    <ShellContext.Provider value={true}>
      <SettingsReturnContext.Provider value={lastWorkHref.current}>
        <Drawer.Provider>
          <div
            data-sidebar={sidebarOpen ? "open" : "closed"}
            className="app-shell-root"
          >
            <a href="#main-content" className="shell-skip-link">
              Skip to main content
            </a>
            <div className="shell-body">
              <aside
                ref={sidebarRef}
                id="desktop-sidebar"
                className="shell-sidebar"
                aria-label="Sidebar"
                inert={!sidebarOpen}
              >
                <div className="shell-sidebar-panel">
                  <div className="shell-brand-row" style={dragStyle}>
                    <div className="shell-company-control" style={noDragStyle}>
                      <CompanySwitcher variant="sidebar" />
                    </div>
                    <Button
                      ref={sidebarCloseRef}
                      variant="ghost"
                      size="icon"
                      shape="circle"
                      className="shell-sidebar-toggle"
                      style={noDragStyle}
                      aria-label="Close sidebar"
                      title="Close sidebar (Ctrl or Cmd + B)"
                      aria-expanded={true}
                      aria-controls="desktop-sidebar"
                      onClick={() => toggleWideSidebar(true)}
                    >
                      <PanelLeftClose aria-hidden />
                    </Button>
                  </div>
                  <div className="shell-search-trigger-wrap">
                    <button
                      type="button"
                      onClick={(event) => openSearch(event.currentTarget)}
                      aria-label="Search"
                      title="Search (Ctrl or Cmd + K)"
                      className="shell-search-trigger"
                    >
                      <Search aria-hidden />
                      <span>Search</span>
                      <kbd>Ctrl K</kbd>
                    </button>
                  </div>
                  <Navigation id="desktop-navigation" />
                  <div className="shell-sidebar-footer">
                    <RouteLinks
                      routes={items.filter((item) => item.to === "/settings")}
                    />
                  </div>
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
                    event.nativeEvent.propertyName === "transform" &&
                    (event.currentTarget.hasAttribute("data-active") ||
                      Math.abs(event.currentTarget.getBoundingClientRect().x) >
                        1)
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
                {!phone && (tabbed || desktopWindow() || !sidebarOpen) && (
                  <header
                    className={cn(
                      "shell-topbar",
                      tabbed && "shell-topbar-tabbed",
                    )}
                    style={dragStyle}
                  >
                    {!sidebarOpen && (
                      <Button
                        ref={sidebarOpenRef}
                        variant="ghost"
                        size="icon"
                        shape="circle"
                        className="shell-sidebar-toggle"
                        style={noDragStyle}
                        aria-label="Open sidebar"
                        title="Open sidebar (Ctrl or Cmd + B)"
                        aria-expanded={false}
                        aria-controls="desktop-sidebar"
                        onClick={() => toggleWideSidebar(true)}
                      >
                        <PanelLeftOpen aria-hidden />
                      </Button>
                    )}
                    {tabbed && (
                      <WorkTabBar
                        tabs={workTabs.tabs}
                        activeId={workTabs.activeId}
                      />
                    )}
                  </header>
                )}
                <OfflineBanner />
                <header
                  className="mobile-shell-header"
                  style={noDragStyle}
                  data-search-open={
                    phone && choice.current ? "true" : undefined
                  }
                >
                  <div
                    className="mobile-header-controls"
                    inert={phone && Boolean(choice.current)}
                    aria-hidden={
                      phone && Boolean(choice.current) ? "true" : undefined
                    }
                  >
                    {phone && backAction ? (
                      <Button
                        variant="outline"
                        size="icon"
                        shape="circle"
                        className="mobile-shell-circle"
                        aria-label={backAction.label}
                        title={backAction.label}
                        disabled={backAction.disabled}
                        onClick={backAction.onBack}
                      >
                        <ChevronLeft
                          className="size-6 -translate-x-px"
                          aria-hidden
                        />
                      </Button>
                    ) : (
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
                    )}
                    <ScrolledPageTitle active={phone} />
                    <Button
                      variant="outline"
                      size="icon"
                      shape="circle"
                      className="mobile-shell-circle"
                      aria-label="Search"
                      onClick={(event) => openSearch(event.currentTarget)}
                    >
                      <Search className="size-5" aria-hidden />
                    </Button>
                  </div>
                </header>
                <div
                  ref={scrollRef}
                  inert={phone && Boolean(choice.current)}
                  aria-hidden={phone && choice.current ? "true" : undefined}
                  className={tabbed ? "shell-workspace" : "shell-scroll"}
                >
                  {import.meta.env.DEV && import.meta.env.MODE === "demo" && (
                    <div className="shell-demo-notice" role="note">
                      <strong>UI demo</strong>
                      <span>Sample records reset when the demo restarts.</span>
                    </div>
                  )}
                  <main
                    id="main-content"
                    tabIndex={-1}
                    className={cn("shell-main", tabbed && "shell-main-tabbed")}
                  >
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
                          <Suspense
                            fallback={
                              <DelayedSkeleton>
                                {routeSkeleton(location.pathname)}
                              </DelayedSkeleton>
                            }
                          >
                            <ShellPageTransition
                              phone={phone}
                              routeKey={deferredHref.split(/[?#]/, 1)[0]}
                              scrollRef={scrollRef}
                            >
                              {renderPage
                                ? renderPage(deferredHref)
                                : (children ?? outlet)}
                            </ShellPageTransition>
                          </Suspense>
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
                  </main>
                </div>
                <PageLauncher />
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
                  drawerOpenRef.current = open;
                  if (open) choiceOpeningRef.current = false;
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
                  disabled={!drawerModal || (phone && !!backAction)}
                  aria-hidden="true"
                />
                <Drawer.Portal keepMounted>
                  <Drawer.Viewport className="shell-nav-viewport">
                    <Drawer.Backdrop className="shell-drawer-scrim" />
                    <Drawer.Popup
                      id="mobile-navigation"
                      className="shell-nav-drawer"
                      finalFocus={() => {
                        if (choiceOpeningRef.current) {
                          choiceOpeningRef.current = false;
                          return false;
                        }
                        if (choice.current !== null || hasOpenWorkDialog()) {
                          return false;
                        }
                        const active = document.activeElement;
                        const drawerEl =
                          document.getElementById("mobile-navigation");
                        if (
                          active &&
                          active !== document.body &&
                          drawerEl &&
                          !drawerEl.contains(active)
                        ) {
                          return false;
                        }
                        return menuRef.current;
                      }}
                      aria-describedby={undefined}
                      style={noDragStyle}
                    >
                      <div className="shell-drawer-header">
                        <BrandLockup />
                        <Drawer.Close
                          render={
                            <Button
                              variant="outline"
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
