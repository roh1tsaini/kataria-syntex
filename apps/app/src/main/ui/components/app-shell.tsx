import { workTabPath } from "@/lib/work-route";
import { BackButton, SidebarIcon } from "@/ui/components/icon-button";
import { ShellBackProvider, useShellBack } from "@/ui/components/shell-back";
import {
  createContext,
  lazy,
  memo,
  Suspense,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
  type ReactNode,
} from "react";
import { Drawer } from "@base-ui/react/drawer";
import { prefetchRoute } from "@/ui/App";
import { NavLink, useLocation, useNavigate, useOutlet } from "react-router-dom";
import { Calculator, Search } from "lucide-react";
import { useNetworkState } from "@kataria-syntex/app-core/network";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError } from "@kataria-syntex/app-core/toast";
import { useMasters } from "@/store/masters";
import {
  desktopWindow,
  onWhatsAppCommand,
  supportsFloatingCalculator,
  supportsWhatsAppTab,
  supportsWorkTabs,
  type WhatsAppCommand,
} from "@/lib/platform";
import { useShell } from "@/store/shell";
import { WHATSAPP_TAB_PATH, useWorkTabs } from "@/store/work-tabs";
import { CompanySwitcher } from "@/ui/components/company-switcher";
import { OfflineBanner } from "@/ui/components/offline-banner";
import {
  PageHeadingProvider,
  ScrolledPageTitle,
} from "@/ui/components/page-heading";
import { PhonePrimaryActionHostContext } from "@/ui/components/page-primary-action";
import { PhoneBottomSearch } from "@/ui/components/phone-bottom-search";
import { routeSkeleton } from "@/ui/components/page-skeletons";
import {
  SECTIONS,
  canOpenNavItem,
  firstWorkPath,
  type NavItem,
} from "@/ui/components/nav-config";
import { dragStyle, noDragStyle } from "@/ui/components/title-bar";
import { Button } from "@/ui/components/ui/button";
import { PageTransitionStage } from "@/ui/components/ui/motion-helpers";
import { cn } from "@/ui/lib/cn";
import { createLayoutFrame } from "@/ui/lib/layout-frame";
import { reducedMotionList } from "@/ui/lib/motion";
import { useFormFactor, useSidebarOpen } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import {
  SettingsReturnContext,
  useOpenSettings,
} from "@/ui/hooks/use-settings-navigation";
import { parseSecurityTasks, TASK_PARAM } from "@/ui/lib/task-stack";
import { OVERLAY_SHEET_PARAM, WORK_LAYER_PARAM } from "@/ui/lib/work-layers";
import {
  subscribeWorkShortcuts,
  type WorkShortcut,
} from "@/ui/lib/work-shortcuts";
import {
  useDocumentShellMounted,
  useDocumentTabbed,
} from "@/ui/lib/document-tabbed";
import { hasOpenDialog, hasVisibleWorkPage } from "@/ui/lib/overlay-registry";
import {
  blockWorkNavigation,
  hasPendingSave,
  subscribePendingSave,
  PENDING_SAVE_BLOCK_COPY,
  OPEN_WORK_PAGE_BLOCK_COPY,
} from "@/ui/lib/save-guard";
import {
  ChoiceScope,
  PageLauncher,
  useChoiceHost,
  useCloseOnChoiceOpen,
  type SearchFilterId,
} from "@/ui/components/choice-page";
import {
  WorkTabBar,
  WorkTabPages,
  endWorkspace,
  hasOpenWorkDialog,
  useCurrentWorkTabs,
} from "./work-tabs";
import "./shell.css";

const items = SECTIONS.flatMap((section) => section.items);
const settingsLinks = items.filter((item) => item.to === "/settings");
const loadCalculatorDialog = () =>
  import("@/ui/components/calculator-dialog").then((module) => ({
    default: module.CalculatorDialog,
  }));
const CalculatorDialog = lazy(loadCalculatorDialog);
const loadCalculatorPanel = () =>
  import("@/ui/components/calculator-panel").then((module) => ({
    default: module.CalculatorPanel,
  }));
const CalculatorPanel = lazy(loadCalculatorPanel);
const prefetchCalculator = (floating: boolean) => {
  const load = floating ? loadCalculatorPanel : loadCalculatorDialog;
  void load().catch(() => {});
};
/** The key each forwarded WhatsApp shortcut stands for, with Ctrl held. */
const WHATSAPP_COMMAND_KEYS: Record<WhatsAppCommand, string> = {
  search: "k",
  settings: ",",
  sidebar: "b",
};
const navigationSections = SECTIONS.map((section) => ({
  ...section,
  items: section.items.filter((item) => item.to !== "/settings"),
}));
const ShellContext = createContext(false);
// The floating phone action folds into an icon circle only for a deliberate
// downward scroll of a page that can really scroll. Any upward move, the top of
// the page or a new page unfolds it again; a pause keeps the current shape, so
// reading mid-page never makes the button bounce.
/** Downward travel the page needs before the action folds. */
const PRIMARY_ACTION_FOLD_TRAVEL = 24;
/** Scroll offset the page needs before the action may fold. */
const PRIMARY_ACTION_FOLD_TOP = 48;
/** Upward travel that unfolds the action again. */
const PRIMARY_ACTION_UNFOLD_TRAVEL = 16;
/** Scroll offset treated as the top of the page. */
const PRIMARY_ACTION_TOP = 24;
/** Content overflow, in pixels, a page needs before the action may fold. */
const PRIMARY_ACTION_MIN_OVERFLOW = 72;

const RouteLinks = memo(function RouteLinks({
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
});

function CalculatorSidebarButton({
  open,
  floating = false,
  onOpen,
}: {
  open: boolean;
  floating?: boolean;
  onOpen: (trigger: HTMLButtonElement) => void;
}) {
  return (
    <button
      type="button"
      className="shell-nav-link"
      aria-haspopup="dialog"
      aria-expanded={open}
      onPointerEnter={() => prefetchCalculator(floating)}
      onFocus={() => prefetchCalculator(floating)}
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <Calculator aria-hidden />
      <span>Calculator</span>
    </button>
  );
}

const Navigation = memo(function Navigation({
  onNavigate,
  id,
}: {
  onNavigate?: () => void;
  id: string;
}) {
  return (
    <nav id={id} aria-label="Main navigation" className="shell-navigation">
      {navigationSections.map((section) => (
        <div key={section.title} className="shell-nav-section">
          <p className="shell-section-label">{section.title}</p>
          <div className="shell-nav-list">
            <RouteLinks routes={section.items} onNavigate={onNavigate} />
          </div>
        </div>
      ))}
    </nav>
  );
});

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
  const pendingSave = useSyncExternalStore(
    subscribePendingSave,
    hasPendingSave,
  );
  const hasTask = new URLSearchParams(location.search).has(TASK_PARAM);
  // Keep the route mounted while its fields and controls reflow at the
  // breakpoint: the hold freezes the last settled form factor instead of
  // writing state during render, which re-rendered the whole shell twice for
  // one breakpoint change.
  const [heldPhone, setHeldPhone] = useState(phone);
  const holdingPhone = pendingSave || hasTask;
  const workspacePhone = holdingPhone ? heldPhone : phone;
  useLayoutEffect(() => {
    if (!holdingPhone && heldPhone !== phone) setHeldPhone(phone);
  }, [holdingPhone, heldPhone, phone]);
  // The first company arriving after start is not a company change: keep the
  // shell, its tabs and the open page instead of remounting them.
  const [company, setCompany] = useState({ id: companyId, switches: 0 });
  if (company.id !== companyId)
    setCompany({
      id: companyId,
      switches: company.id === null ? company.switches : company.switches + 1,
    });
  // The account scope remounts the choice host and the shell chrome on a
  // sign-in, permission or role change. A company switch stays out of the
  // chrome key on purpose: the sidebar, headers and drawer keep their mount,
  // and the workspace region inside the shell is keyed instead, so switching
  // companies never flashes the chrome.
  const accountScope = `${user?.id}:${user?.permissionVersion}:${user?.workRole?.version}`;
  const accessScope = `${accountScope}:${company.switches}`;
  const scope = `${accessScope}:${workspacePhone}`;
  const chromeScope = `${accountScope}:${workspacePhone}`;
  const settledScope = useRef<string | null>(null);
  // A new scope or leaving the shell (sign-out) ends the workspace. The first
  // mount and React's development remount keep the same scope, and a cleanup
  // followed at once by the next run is a scope change, not an exit.
  const workspaceScope = useRef<string | null>(null);
  const pendingExit = useRef<number | null>(null);
  useEffect(() => {
    if (inside) return;
    if (pendingExit.current !== null) {
      window.clearTimeout(pendingExit.current);
      pendingExit.current = null;
    }
    if (workspaceScope.current !== null && workspaceScope.current !== scope)
      endWorkspace();
    workspaceScope.current = scope;
    return () => {
      pendingExit.current = window.setTimeout(() => {
        pendingExit.current = null;
        workspaceScope.current = null;
        endWorkspace();
      }, 0);
    };
  }, [inside, scope]);
  useLayoutEffect(() => {
    if (inside || !loaded) return;
    const previous = settledScope.current;
    settledScope.current = accessScope;
    if (previous === null || previous === accessScope) return;
    const params = new URLSearchParams(location.search);
    // Page layers and a floating sheet belong to the previous company or
    // account, so a scope change closes them together.
    if (
      !params.has(WORK_LAYER_PARAM) &&
      !params.has("entry") &&
      !params.has(OVERLAY_SHEET_PARAM)
    )
      return;
    params.delete(WORK_LAYER_PARAM);
    params.delete("entry");
    params.delete(OVERLAY_SHEET_PARAM);
    const search = params.size ? `?${params.toString()}` : "";
    navigate(`${location.pathname}${search}${location.hash}`, {
      replace: true,
    });
  }, [inside, loaded, accessScope, location, navigate]);
  // The phone primary action portals into a slot inside the shell column so no
  // page transition transform can re-anchor it. The state lives here, above the
  // shell, so the slot can be replaced without re-rendering every page.
  const [primaryActionHost, setPrimaryActionHost] =
    useState<HTMLDivElement | null>(null);
  return inside ? (
    <>{children}</>
  ) : (
    <PageHeadingProvider>
      <ShellNetwork />
      <ShellBackProvider>
        <ChoiceScope key={accountScope}>
          <ChoiceResetOnCompanySwitch switches={company.switches} />
          <PhonePrimaryActionHostContext.Provider
            value={phone ? primaryActionHost : null}
          >
            <Shell
              key={chromeScope}
              companySwitches={company.switches}
              workspacePhone={workspacePhone}
              renderPage={renderPage}
              primaryActionHostRef={setPrimaryActionHost}
            >
              {children}
            </Shell>
          </PhonePrimaryActionHostContext.Provider>
        </ChoiceScope>
      </ShellBackProvider>
    </PageHeadingProvider>
  );
}

/**
 * Closes an open choice overlay on a company switch. The choice scope now
 * stays mounted across companies, so this replaces the reset its remount
 * used to perform: nothing opened for the old company stays on screen.
 */
function ChoiceResetOnCompanySwitch({ switches }: { switches: number }) {
  const { current, closeChoice } = useChoiceHost();
  const seen = useRef(switches);
  // Before paint, not after: the stale overlay never holds a visible frame
  // on the new company, and the synchronous close needs no second render.
  useLayoutEffect(() => {
    if (seen.current === switches) return;
    seen.current = switches;
    if (current !== null) closeChoice();
  }, [switches, current, closeChoice]);
  return null;
}

/**
 * Owns the work-tab bookkeeping for the shell's workspace region — the
 * empty-workspace reset on mount, the permission reconcile and the
 * route-to-tab sync — and hands the visible tabs to the chrome that renders
 * them. Keyed remounting (a company switch on a wide layout) starts an empty
 * workspace exactly like a fresh shell, while the chrome around the region
 * keeps its mount.
 */
function WorkspaceRegion({
  enabled,
  children,
}: {
  enabled: boolean;
  children: (tabs: ReturnType<typeof useCurrentWorkTabs>) => ReactNode;
}) {
  const workTabs = useCurrentWorkTabs(enabled);
  return <>{children(workTabs)}</>;
}

function ShellNetwork() {
  useNetworkState();
  return null;
}

/**
 * The phone's top-left navigation circle, pinned in the shell layer beside the
 * sliding page. It lives outside `.app-shell-col`, so the page's own slide
 * travels under it instead of over it, and it keeps that spot through an open,
 * a close and an edge swipe: `shell.css` hands the spot to the drawer's own
 * Close circle on one boolean flip at both ends, so exactly one circle is
 * painted on every frame.
 */
function PhoneNavigationTriggerHost({
  phone,
  handle,
  menuRef,
  searchOpen,
}: {
  phone: boolean;
  handle: ReturnType<typeof Drawer.createHandle>;
  menuRef: RefObject<HTMLButtonElement | null>;
  /** The Search page owns the screen, so the circle steps back with the header. */
  searchOpen: boolean;
}) {
  // Read here, not in `Shell`, so a work page's Back action never re-renders
  // the shell around this one circle.
  const backAction = useShellBack();
  if (!phone || backAction) return null;
  return (
    <div
      className="mobile-nav-host"
      style={noDragStyle}
      data-search-open={searchOpen ? "true" : undefined}
      inert={searchOpen || undefined}
      aria-hidden={searchOpen ? "true" : undefined}
    >
      <Drawer.Trigger
        handle={handle}
        ref={menuRef}
        render={
          <Button
            variant="outline"
            size="icon"
            shape="circle"
            className="mobile-shell-circle mobile-nav-trigger"
            aria-label="Open navigation"
          />
        }
      >
        <SidebarIcon />
      </Drawer.Trigger>
    </div>
  );
}

/**
 * Header column one. A work page's Back circle keeps the shell's own Back
 * behaviour there; every other page holds an empty slot of the same width, so
 * the three-column row keeps the title centred on the header's own line while
 * `PhoneNavigationTriggerHost` owns the navigation circle from the shell layer.
 */
function PhoneHeaderStartSlot() {
  const backAction = useShellBack();
  return backAction ? (
    <BackButton
      label={backAction.label}
      className="mobile-shell-circle"
      disabled={backAction.disabled}
      onClick={backAction.onBack}
    />
  ) : (
    <span aria-hidden="true" />
  );
}

function NavigationSwipeArea({
  modal,
  areaRef,
}: {
  modal: boolean;
  /** Lets the shell hear the finger leave, which no transition reports. */
  areaRef: RefObject<HTMLDivElement | null>;
}) {
  const backAction = useShellBack();
  return (
    <Drawer.SwipeArea
      ref={areaRef}
      className="shell-nav-swipe-area"
      disabled={!modal || Boolean(backAction)}
      aria-hidden="true"
    />
  );
}

/** True while a finger owns the navigation drawer's edge gesture. Base UI
 *  flags the dragging element, and that attribute is the state the sliding
 *  page's own offset follows — reading it costs an attribute check, not a
 *  layout. */
function swipeInProgress(): boolean {
  return document.querySelector(".shell-nav-swipe-area[data-swiping]") !== null;
}

/** The closed offset the sliding page lands on: the drawer popup's own width.
 *  It reads `0` while the popup is still hidden, so callers treat `0` as "the
 *  width is not measurable yet" rather than as a landed page. */
function drawerWidth(): number {
  return document.getElementById("mobile-navigation")?.offsetWidth ?? 0;
}

function Shell({
  children,
  renderPage,
  primaryActionHostRef,
  workspacePhone,
  companySwitches,
}: AppShellProps & {
  /** Receives the slot that holds the floating phone primary action. */
  primaryActionHostRef: (node: HTMLDivElement | null) => void;
  workspacePhone: boolean;
  /** How many company switches happened so far; keys the workspace region. */
  companySwitches: number;
}) {
  const location = useLocation();
  const outlet = useOutlet();
  const user = useAuth((state) => state.user);
  const choice = useChoiceHost();
  const phone = useFormFactor();
  const floatingCalculator = !phone && supportsFloatingCalculator();
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [calculatorMounted, setCalculatorMounted] = useState(false);
  const calculatorPanelRef = useRef<HTMLElement>(null);
  const calculatorTriggerRef = useRef<HTMLButtonElement>(null);
  // The launcher or calculator takes focus before the closing drawer finishes.
  const drawerModal = choice.current === null && !calculatorOpen;
  function openSearch(
    trigger?: HTMLElement | null,
    initialFilter: SearchFilterId = "all",
  ) {
    if (hasPendingSave()) {
      toastError(PENDING_SAVE_BLOCK_COPY);
      return;
    }
    if (hasVisibleWorkPage()) {
      toastError(OPEN_WORK_PAGE_BLOCK_COPY);
      return;
    }
    const fallbackTrigger = () => {
      if (trigger) return trigger;
      // The phone's own bottom-left circle sits at the bottom edge, where a
      // thumb already is; the drawer and navigation triggers keep the wide and
      // no-circle cases covered.
      const candidates = [
        document.querySelector<HTMLElement>(".mobile-search-circle"),
        document.querySelector<HTMLElement>(".shell-search-trigger"),
        document.querySelector<HTMLElement>(
          '.mobile-shell-circle[aria-label="Open navigation"]',
        ),
      ];
      return (
        trigger ?? candidates.find((element) => element?.offsetParent) ?? null
      );
    };
    choice.openChoice({
      trigger: fallbackTrigger(),
      title: "Search",
      initialFilter,
      onChoose: (row, close) => {
        // A pending save or another visible work page must block leaving.
        if (hasPendingSave()) {
          toastError(PENDING_SAVE_BLOCK_COPY);
          return;
        }
        if (hasVisibleWorkPage()) {
          toastError(OPEN_WORK_PAGE_BLOCK_COPY);
          return;
        }
        const parsedUrl = new URL(row.href, window.location.origin);
        if (workTabsAvailable && parsedUrl.pathname !== "/settings") {
          useWorkTabs.getState().navigate({
            path: workTabPath(parsedUrl.pathname),
            href: row.href,
          });
        }
        close(row.href);
      },
    });
  }
  const [navigationHandle] = useState(() => Drawer.createHandle());
  const navigationActionsRef = useRef<Drawer.Root.Actions>(null);
  const closeNavigation = useCallback(
    () => navigationActionsRef.current?.close(),
    [],
  );
  const drawerOpenRef = useRef(false);
  const choiceOpeningRef = useRef(false);
  const openCalculator = useCallback((trigger: HTMLButtonElement) => {
    calculatorTriggerRef.current = trigger;
    calculatorPanelRef.current?.focus({ preventScroll: true });
    setCalculatorMounted(true);
    setCalculatorOpen(true);
  }, []);
  // Dismiss the navigation drawer before the launcher takes focus.
  useCloseOnChoiceOpen(() => {
    if (drawerOpenRef.current) {
      choiceOpeningRef.current = true;
      navigationActionsRef.current?.close();
    }
  });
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
  // A company switch must not carry the old company's task layers into the
  // remembered work href, Settings' return target or the retained workspace.
  // The ref resets during render, before anything below reads it, the same
  // way a fresh shell starts from the first work page.
  const seenSwitches = useRef(companySwitches);
  if (seenSwitches.current !== companySwitches) {
    seenSwitches.current = companySwitches;
    lastWorkHref.current = fallbackPath;
  }
  const tabRoute = items.find(
    (item) =>
      item.to === workTabPath(location.pathname) && item.to !== "/settings",
  );
  const workTabsAvailable =
    !workspacePhone && supportsWorkTabs() && Boolean(renderPage);
  // Desktop: the WhatsApp tab's address keeps the strip while a workspace is
  // open. With the tab closed (Back or Forward), the workspace returns to the
  // current tab; after a reload the route opens the first work page instead.
  const workspaceOpen = useWorkTabs((state) => state.tabs.length > 0);
  const whatsAppRoute =
    location.pathname === WHATSAPP_TAB_PATH &&
    supportsWhatsAppTab() &&
    workspaceOpen;
  const tabbed =
    workTabsAvailable &&
    (settingsWide ||
      whatsAppRoute ||
      Boolean(tabRoute && canOpenNavItem(user, tabRoute)));
  // One flag answers both halves of the wide bar: the document attribute its
  // tokens key off, and the bar's own tabbed modifier. Phone layouts have no
  // work tabs, so this reads exactly the condition the `.shell-topbar-tabbed`
  // header below mounts under — the attribute can never disagree with the
  // class on screen, and neither needs a `:has()` on the root.
  const tabbedBar = tabbed && !phone;
  useDocumentTabbed(tabbedBar);
  // The shell owns its drag surfaces through `data-shell-mounted`, which the
  // document carries while either this shell or the boot frame is mounted.
  useDocumentShellMounted();
  // A company switch remounts the workspace region on wide layouts, so the
  // work-tab workspace starts empty exactly like a fresh shell while this
  // chrome keeps its mount. Phone layouts have no work tabs: the region
  // keeps its mount and only the page content inside is keyed, so the phone
  // header and floating action never rebuild mid-use.
  const workspaceKey = workspacePhone ? "phone" : `company-${companySwitches}`;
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
  const swipeAreaRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const sidebarCloseRef = useRef<HTMLButtonElement>(null);
  const sidebarOpenRef = useRef<HTMLButtonElement>(null);
  const closeCalculatorPanel = useCallback(() => {
    setCalculatorOpen(false);
    const trigger = sidebarOpenRef.current ?? calculatorTriggerRef.current;
    trigger?.focus({ preventScroll: true });
    if (document.activeElement !== trigger) menuRef.current?.focus();
  }, []);
  // Set when the counterpart open/close control should take focus.
  const sidebarFocusRef = useRef(false);

  // Fold the floating phone action into an icon circle on a deliberate downward
  // scroll, and unfold it on any upward move, near the top, or on a new route or
  // layer.
  useEffect(() => {
    const col = pageRef.current;
    const container = scrollRef.current;
    if (!phone || !col || !container) {
      delete col?.dataset.scrollDirection;
      return;
    }
    const reducedQuery = reducedMotionList();
    let lastTop = container.scrollTop;
    // Same-direction travel since the last reversal, so slow drags that move
    // a pixel or two per event still cross the thresholds.
    let travel = 0;
    let folded = false;
    let canScroll = false;

    const updateScrollable = () => {
      canScroll =
        container.scrollHeight >
        container.clientHeight + PRIMARY_ACTION_MIN_OVERFLOW;
    };

    const expand = () => {
      travel = 0;
      if (!folded) return;
      folded = false;
      delete col.dataset.scrollDirection;
    };

    const collapse = () => {
      folded = true;
      travel = 0;
      col.dataset.scrollDirection = "down";
    };

    const checkUnfold = () => {
      if (
        reducedQuery?.matches ||
        container.scrollTop <= PRIMARY_ACTION_TOP ||
        !canScroll
      ) {
        expand();
      }
    };

    const onScroll = () => {
      const top = container.scrollTop;
      const delta = top - lastTop;
      lastTop = top;
      if (delta !== 0) {
        travel =
          Math.sign(delta) === Math.sign(travel) ? travel + delta : delta;
      }
      if (reducedQuery?.matches || top <= PRIMARY_ACTION_TOP || !canScroll) {
        expand();
        return;
      }
      if (travel < -PRIMARY_ACTION_UNFOLD_TRAVEL) {
        expand();
        return;
      }
      if (folded) return;
      if (travel > PRIMARY_ACTION_FOLD_TRAVEL && top > PRIMARY_ACTION_FOLD_TOP)
        collapse();
    };

    // Rotating the phone, opening the keyboard, resizing the window, or a
    // filter emptying the list changes stage or container size and updates the
    // cached overflow state without reading layout on every scroll event.
    const layoutFrame = createLayoutFrame(() => {
      updateScrollable();
      lastTop = container.scrollTop;
      checkUnfold();
    });
    const resize = new ResizeObserver(layoutFrame.schedule);

    updateScrollable();
    expand();
    container.addEventListener("scroll", onScroll, { passive: true });
    reducedQuery?.addEventListener("change", expand);
    resize.observe(container);
    const main = container.firstElementChild;
    if (main) resize.observe(main, { box: "border-box" });
    const stage = container.querySelector(".shell-page-stage");
    if (stage && stage !== main) resize.observe(stage);
    return () => {
      container.removeEventListener("scroll", onScroll);
      reducedQuery?.removeEventListener("change", expand);
      resize.disconnect();
      layoutFrame.cancel();
      expand();
    };
    // A company switch remounts the workspace region on wide layouts, so the
    // listeners must re-attach to the fresh scroll container.
  }, [phone, deferredHref, companySwitches]);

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
    if (!phone) {
      pageRef.current?.classList.remove("drawer-moving");
      return;
    }
    // Reduced motion removes the page's transition, so a close that turns it on
    // mid-slide lands at rest without a `transitionend` to hear, and the stepped
    // aside trigger would stay hidden on a page that is already the plain page.
    // Clearing on the change itself hands the one circle back the moment the
    // page lands.
    const reducedQuery = reducedMotionList();
    if (!reducedQuery) return;
    const clearMoving = () => {
      if (reducedQuery.matches)
        pageRef.current?.classList.remove("drawer-moving");
    };
    reducedQuery.addEventListener("change", clearMoving);
    return () => reducedQuery.removeEventListener("change", clearMoving);
  }, [phone]);
  // A finger that drags the page the whole way open leaves it on the offset it
  // already keeps when the drawer settles, so dropping `[data-swiping]` swaps
  // the rule that paints the page and not the value it paints: no transition
  // runs, `transitionend` never arrives, and the flag would stay on a page that
  // is already at rest - holding the pinned trigger's blur pause and blocking
  // the handoff to the drawer's own Close circle. The flag's release is the one
  // event such a gesture does report: Base UI ends the gesture on the swipe
  // area itself (it captures the pointer there, and a touch always reports to
  // the element it started on), so the release arrives as an ordinary end
  // event, and the frame after it is when Base UI's own release styles are in
  // place to be measured.
  useEffect(() => {
    const area = swipeAreaRef.current;
    if (!phone || !area) return;
    let frame = 0;
    const settle = () => {
      frame = 0;
      const page = pageRef.current;
      if (!page || swipeInProgress()) return;
      const x = page.getBoundingClientRect().x;
      const drawerW = drawerWidth();
      const atRest = drawerOpenRef.current
        ? drawerW > 0 && Math.abs(x - drawerW) <= 1
        : Math.abs(x) <= 1;
      if (atRest) page.classList.remove("drawer-moving");
    };
    const release = () => {
      // A plain tap on the edge reports the same end events, so the gesture has
      // to be the one asking: a live swipe, or a page still travelling.
      if (
        !area.hasAttribute("data-swiping") &&
        !pageRef.current?.classList.contains("drawer-moving")
      )
        return;
      // Only the release matters, and a second gesture inside one frame must
      // cancel the measurement the first one queued.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(settle);
    };
    const ends = ["pointerup", "pointercancel", "touchend", "touchcancel"];
    for (const type of ends)
      area.addEventListener(type, release, { passive: true });
    return () => {
      for (const type of ends) area.removeEventListener(type, release);
      cancelAnimationFrame(frame);
    };
  }, [phone]);
  /**
   * Runs one shell shortcut and reports whether it acted. Open dialogs, a
   * pending save and editable controls still refuse it, so the shell never
   * steals a key from a field or a confirmation. A shortcut queued during boot
   * arrives here with no event, which skips the event-only checks.
   */
  const runWorkShortcut = useEffectEvent(
    (shortcut: WorkShortcut, event: KeyboardEvent | null) => {
      // An open dialog owns the keyboard. The registry holds every dialog the
      // app primitives mount, so this walks the open ones instead of running a
      // document query and a layout read per keystroke. The search launcher
      // never blocks the search shortcut; the phone search page is a choice
      // overlay rather than a registered dialog, so the open choice covers it.
      const businessDialog =
        hasOpenDialog(shortcut === "search") ||
        (shortcut !== "search" && choice.current !== null);
      if (businessDialog) return false;
      if (shortcut === "sidebar") {
        if (phone) return false;
        const editable =
          event?.target instanceof Element &&
          event.target.closest(
            "input, textarea, select, [contenteditable=true], [role=combobox]",
          );
        if (editable) return false;
        toggleWideSidebar(false);
        return true;
      }
      if (blockWorkNavigation()) return false;
      if (shortcut === "search") {
        if (drawerOpenRef.current) {
          choiceOpeningRef.current = true;
          navigationActionsRef.current?.close();
        }
        openSearch();
        return true;
      }
      navigationActionsRef.current?.close();
      openSettings();
      return true;
    },
  );
  useLayoutEffect(() => subscribeWorkShortcuts(runWorkShortcut), []);
  // Desktop: the same shortcuts pressed while WhatsApp had keyboard focus
  // arrive from the host and run through the guarded handler above.
  useEffect(
    () =>
      onWhatsAppCommand((command) => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: WHATSAPP_COMMAND_KEYS[command],
            ctrlKey: true,
            cancelable: true,
          }),
        );
      }),
    [],
  );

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
                {/* Phone never shows the wide sidebar, so its links and
                    company picker are not mounted there: the drawer has its
                    own, and the hidden copies would re-render on every route
                    change. */}
                {!phone && (
                  <div className="shell-sidebar-panel">
                    <div className="shell-brand-row" style={dragStyle}>
                      <div
                        className="shell-company-control"
                        style={noDragStyle}
                      >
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
                        <SidebarIcon open />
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
                      <CalculatorSidebarButton
                        open={calculatorOpen}
                        floating={floatingCalculator}
                        onOpen={openCalculator}
                      />
                      <RouteLinks routes={settingsLinks} />
                    </div>
                  </div>
                )}
              </aside>
              {/* Before the page column, which is the keyboard Tab order too:
                  the navigation circle stays the first stop in the shell. */}
              <PhoneNavigationTriggerHost
                phone={phone}
                handle={navigationHandle}
                menuRef={menuRef}
                searchOpen={phone && Boolean(choice.current)}
              />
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
                  // The drawer's own `data-open`/`data-swiping` and the page's
                  // `data-active` already drive the open surface tones: this
                  // class only keeps the pinned trigger in the spot for the
                  // whole slide instead of handing it over early, pauses its
                  // blur and holds the forced-colors page edge. It marks a page
                  // that is genuinely travelling between its open and at-rest
                  // positions - one that is opening, or one still standing off
                  // its closed edge - so a transition that starts on an already
                  // resting page never gets the class, and no second transition
                  // can follow it.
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
                  // A finished transform lands the page on one of its two rest
                  // positions - the closed edge or the drawer's own width - so
                  // the class goes on an opening slide and a closing one alike,
                  // and the pinned circle takes the corner back on that frame.
                  // It carries no geometry, so dropping it starts no second
                  // transition.
                  if (
                    event.target === event.currentTarget &&
                    event.nativeEvent.propertyName === "transform"
                  ) {
                    event.currentTarget.classList.remove("drawer-moving");
                  }
                }}
                onTransitionCancel={(event) => {
                  // A cancelled transition was interrupted by a new transform:
                  // a swipe that took over the page keeps its slide, a page
                  // still standing off its closed edge is a frame away from its
                  // own closing slide, and every other route to rest reports
                  // through `onOpenChangeComplete`. Only a page that has
                  // already landed - home, or full open - can drop the class
                  // here: dropping it for a page still travelling would paint
                  // the wrong circle over the moving edge.
                  if (
                    event.target !== event.currentTarget ||
                    event.nativeEvent.propertyName !== "transform" ||
                    swipeInProgress()
                  ) {
                    return;
                  }
                  const page = event.currentTarget;
                  const x = page.getBoundingClientRect().x;
                  const drawerW = drawerWidth();
                  const atFullWidth = drawerW > 0 && Math.abs(x - drawerW) <= 1;
                  if (
                    (page.hasAttribute("data-active") && atFullWidth) ||
                    (!page.hasAttribute("data-active") && x <= 1)
                  ) {
                    page.classList.remove("drawer-moving");
                  }
                }}
              >
                <WorkspaceRegion key={workspaceKey} enabled={tabbed}>
                  {(workTabs) => (
                    <>
                      {!phone &&
                        (tabbed || desktopWindow() || !sidebarOpen) && (
                          <header
                            className={cn(
                              "shell-topbar",
                              tabbedBar && "shell-topbar-tabbed",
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
                                <SidebarIcon />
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
                            phone && Boolean(choice.current)
                              ? "true"
                              : undefined
                          }
                        >
                          <PhoneHeaderStartSlot />
                          <ScrolledPageTitle active={phone} />
                          {/* The top-right slot mirrors the top-left circle on
                              phone, so Calculator opens over the page from
                              here. Wide layouts keep the empty spacer and
                              reach Calculator from the sidebar. */}
                          {phone ? (
                            <Button
                              ref={calculatorTriggerRef}
                              variant="outline"
                              size="icon"
                              shape="circle"
                              className="mobile-shell-circle mobile-calculator-trigger"
                              aria-label="Calculator"
                              title="Calculator"
                              aria-haspopup="dialog"
                              aria-expanded={calculatorOpen}
                              onPointerEnter={() => prefetchCalculator(false)}
                              onFocus={() => prefetchCalculator(false)}
                              onClick={(event) =>
                                openCalculator(event.currentTarget)
                              }
                            >
                              <Calculator aria-hidden />
                            </Button>
                          ) : (
                            <span aria-hidden="true" />
                          )}
                        </div>
                      </header>
                      {/* The floating phone action lives outside the scroll
                          container and outside the page frame, so a page
                          transition transform can never re-anchor it. */}
                      <div
                        ref={primaryActionHostRef}
                        className="mobile-primary-action-host"
                        data-search-open={
                          phone && Boolean(choice.current) ? "true" : undefined
                        }
                        inert={phone && Boolean(choice.current)}
                        aria-hidden={
                          phone && Boolean(choice.current) ? "true" : undefined
                        }
                      />
                      <PhoneBottomSearch
                        openSearch={openSearch}
                        occluded={phone && Boolean(choice.current)}
                      />
                      <div
                        ref={scrollRef}
                        inert={phone && Boolean(choice.current)}
                        aria-hidden={
                          phone && choice.current ? "true" : undefined
                        }
                        className={tabbed ? "shell-workspace" : "shell-scroll"}
                      >
                        <main
                          id="main-content"
                          tabIndex={-1}
                          className={cn(
                            "shell-main",
                            tabbed && "shell-main-tabbed",
                          )}
                        >
                          <div className="shell-page-stage">
                            <div
                              key={companySwitches}
                              className={
                                tabbed
                                  ? "settings-retained-workspace"
                                  : undefined
                              }
                              hidden={settingsTask}
                              inert={settingsTask}
                            >
                              {tabbed && renderPage ? (
                                <WorkTabPages
                                  tabs={workTabs.tabs}
                                  activeId={workTabs.activeId}
                                  renderPage={renderPage}
                                  occluded={
                                    settingsWide || choice.current !== null
                                  }
                                />
                              ) : (
                                <Suspense
                                  fallback={
                                    <DelayedSkeleton>
                                      {routeSkeleton(location.pathname)}
                                    </DelayedSkeleton>
                                  }
                                >
                                  <PageTransitionStage
                                    phone={phone}
                                    href={deferredHref}
                                    scrollRef={scrollRef}
                                  >
                                    {renderPage
                                      ? renderPage(deferredHref)
                                      : (children ?? outlet)}
                                  </PageTransitionStage>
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
                                {/* The page carries the gutter and the
                                    safe-area inset, so the sticky save bar
                                    docks flush against the scroll box like
                                    the wide work tabs. */}
                                <div
                                  className={
                                    tabbed ? "settings-task-page" : undefined
                                  }
                                >
                                  <Suspense
                                    fallback={
                                      <DelayedSkeleton>
                                        {routeSkeleton("/settings")}
                                      </DelayedSkeleton>
                                    }
                                  >
                                    {children ?? outlet}
                                  </Suspense>
                                </div>
                              </div>
                            )}
                          </div>
                        </main>
                      </div>
                    </>
                  )}
                </WorkspaceRegion>
              </Drawer.Indent>
              {/* Outside the page column, whose `z-index: 31` would trap the
                  phone Search page inside its stacking context and paint it
                  under the pinned circle (33) while the two morph past each
                  other. It reads only the choice scope and the stores, so the
                  shell body is as close to the page as it needs to be. */}
              <PageLauncher />
            </div>
            {phone && (
              <Drawer.Root
                handle={navigationHandle}
                actionsRef={navigationActionsRef}
                modal={drawerModal}
                swipeDirection="left"
                onOpenChangeComplete={(open) => {
                  // The popup reports its own exit, and Base UI can call that
                  // before the page's 220ms slide finishes, so an opening
                  // completion only drops the class on a page that has already
                  // reached the drawer's full width.
                  const page = pageRef.current;
                  if (!page) return;
                  const drawerW = drawerWidth();
                  if (
                    !open ||
                    (drawerW > 0 &&
                      Math.abs(page.getBoundingClientRect().x - drawerW) <= 1)
                  ) {
                    page.classList.remove("drawer-moving");
                  }
                }}
                onOpenChange={(open) => {
                  drawerOpenRef.current = open;
                  if (open) {
                    choiceOpeningRef.current = false;
                  }
                  const page = pageRef.current;
                  if (!page) return;
                  if (open) {
                    // The opening slide marks itself before its first paint, so
                    // the pinned circle already wears the drawer's own surface
                    // when the page starts to travel: `transitionstart` arrives
                    // one frame later than the slide itself. An unmeasurable
                    // drawer width means the popup has not been laid out yet,
                    // never that the page is already open.
                    const drawerW = drawerWidth();
                    const travels =
                      drawerW <= 0 ||
                      Math.abs(page.getBoundingClientRect().x - drawerW) > 1;
                    if (travels && !reducedMotionList()?.matches)
                      page.classList.add("drawer-moving");
                    else page.classList.remove("drawer-moving");
                    return;
                  }
                  // Closing can remove data-active before transform's
                  // transitionstart; the flag keeps the pinned trigger in the
                  // spot while the page still stands off its closed edge, holds
                  // its blur pause and the forced-colors page edge, and the
                  // drawer's own data-open and data-swiping say which surface
                  // it wears. Its offset comes from the drawer's
                  // runtime-registered swipe progress, so neither the open
                  // state nor an attribute alone says whether the page is still
                  // travelling - but a dismiss swipe dragged all the way home
                  // leaves the page at rest with the drawer's own Close still
                  // on screen for its exit, so data-active holds the class
                  // until `onOpenChangeComplete` clears it. It carries no
                  // geometry, so keeping it through that exit cannot start a
                  // phantom transition. A page already at rest with no drawer
                  // left to finish - a close before the first frame - drops the
                  // class instead of taking one it would never hear the end of.
                  // It runs once per drawer open or close, never on a gesture
                  // frame or a keystroke.
                  const moving =
                    page.hasAttribute("data-active") ||
                    Math.abs(page.getBoundingClientRect().x) > 1;
                  if (moving && !reducedMotionList()?.matches)
                    page.classList.add("drawer-moving");
                  else page.classList.remove("drawer-moving");
                }}
              >
                <NavigationSwipeArea
                  modal={drawerModal}
                  areaRef={swipeAreaRef}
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
                        if (
                          choice.current !== null ||
                          calculatorOpen ||
                          hasOpenWorkDialog()
                        ) {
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
                      {/* The whole sidebar scrolls as one column: the sticky
                          header, the Search row, the navigation and the
                          Settings footer all live here while the page slides
                          right over them. The popup itself stays free of
                          transforms so its own width is always the closed
                          offset the swipe area measures. */}
                      <div className="shell-drawer-content">
                        {/* The Close circle leads the header at the page's own
                            top-left corner, so the circle that opened the drawer
                            is the one that closes it: the page trigger steps
                            aside while the drawer owns that spot. */}
                        <div className="shell-drawer-header">
                          <Drawer.Close
                            render={
                              <Button
                                variant="outline"
                                size="icon"
                                shape="circle"
                                className="shell-drawer-close"
                                aria-label="Close navigation"
                                title="Close navigation"
                              >
                                <SidebarIcon open />
                              </Button>
                            }
                          />
                          <div className="shell-company-control">
                            <CompanySwitcher variant="drawer" />
                          </div>
                        </div>
                        <Drawer.Title className="sr-only">
                          Main navigation
                        </Drawer.Title>
                        {/* The phone's whole-app search sits where the wide
                            sidebar keeps it: directly under the top row, with
                            no desktop key cap on a touch layout. */}
                        <div className="shell-search-trigger-wrap">
                          <button
                            type="button"
                            className="shell-search-trigger"
                            aria-label="Search"
                            onClick={(event) => openSearch(event.currentTarget)}
                          >
                            <Search aria-hidden />
                            <span>Search</span>
                          </button>
                        </div>
                        <Navigation
                          id="phone-navigation"
                          onNavigate={closeNavigation}
                        />
                        <div className="shell-sidebar-footer">
                          <RouteLinks
                            routes={settingsLinks}
                            onNavigate={closeNavigation}
                          />
                        </div>
                      </div>
                    </Drawer.Popup>
                  </Drawer.Viewport>
                </Drawer.Portal>
              </Drawer.Root>
            )}
            {calculatorMounted && (
              <Suspense fallback={null}>
                {floatingCalculator ? (
                  <CalculatorPanel
                    ref={calculatorPanelRef}
                    open={calculatorOpen}
                    onClose={closeCalculatorPanel}
                  />
                ) : (
                  <CalculatorDialog
                    open={calculatorOpen}
                    onOpenChange={setCalculatorOpen}
                    returnFocus={phone ? calculatorTriggerRef : undefined}
                  />
                )}
              </Suspense>
            )}
          </div>
        </Drawer.Provider>
      </SettingsReturnContext.Provider>
    </ShellContext.Provider>
  );
}
