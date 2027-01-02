import { workTabPath } from "@/lib/work-route";
import { BackButton, SidebarIcon } from "@/ui/components/icon-button";
import { ShellBackProvider, useShellBack } from "@/ui/components/shell-back";
import {
  createContext,
  Suspense,
  useCallback,
  useContext,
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
import type { DrawerRootActions } from "@base-ui/react/drawer";
import type { DrawerModule } from "@/ui/components/phone-drawer";
import {
  loadDrawerModule,
  loadedDrawerModule,
} from "@/ui/lib/phone-drawer-loader";
import { useLocation, useNavigate, useOutlet } from "react-router-dom";
import { Calculator, Search, X } from "lucide-react";
import { useNetworkState } from "@kataria-syntex/app-core/network";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError } from "@kataria-syntex/app-core/toast";
import { useMasters } from "@/store/masters";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import {
  desktopWindow,
  hapticTap,
  supportsAttachedCalculator,
  supportsWorkTabs,
} from "@/lib/platform";
import {
  onWhatsAppCommand,
  supportsWhatsAppTab,
  type WhatsAppCommand,
} from "@/lib/platform-whatsapp";
import { restartCalculator, restartWorkHref } from "@/lib/restart-memory";
import { useShell } from "@/store/shell";
import {
  WHATSAPP_TAB_PATH,
  hasWorkTabs,
  isWhatsAppTab,
  useWorkTabs,
  type WorkTab,
} from "@/store/work-tabs";
import { SidebarBrand, ThreadsWordmark } from "@/ui/components/brand";
import { CompanySwitcher } from "@/ui/components/company-switcher";
import { OfflineBanner } from "@/ui/components/offline-banner";
import { GlyphSwap, StartGlyphSwap } from "@/ui/components/phone-glyph-swap";
import { PageSwipe, holdUntilSwiped } from "@/ui/components/phone-page-swipe";
import { PullRefresh } from "@/ui/components/pull-refresh";
import {
  DrawerAccount,
  Navigation,
  RouteLinks,
  UpdateSlot,
} from "@/ui/components/shell-navigation";
import {
  PhoneActionSync,
  WorkActionsSync,
} from "@/ui/components/shell-page-sync";
import {
  PageHeadingProvider,
  ScrolledPageTitle,
} from "@/ui/components/page-heading";
import { PhonePrimaryActionHostContext } from "@/ui/components/page-primary-action";
import { PhoneFilterActionHostContext } from "@/ui/components/phone-bottom-search";
import { routeSkeleton } from "@/ui/components/page-skeletons";
import { SECTIONS, firstWorkPath } from "@/ui/components/nav-config";
import { dragStyle, noDragStyle } from "@/ui/components/title-bar";
import { canOpenPath } from "@/ui/lib/route-access";
import {
  hasDockRoom,
  subscribeDockRoom,
  useCalculatorDock,
} from "@/store/calculator-dock";
import { Button } from "@/ui/components/ui/button";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { PageTransitionStage } from "@/ui/components/ui/motion-helpers";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { cn } from "@/ui/lib/cn";
import { foldWhileScrolling } from "@/ui/lib/primary-action-fold";
import {
  useFormFactor,
  useSidebarOpen,
  useWideLayout,
} from "@/ui/hooks/use-form-factor";
import { PrintChoiceHost } from "@/ui/hooks/use-print-choice";
import {
  SettingsReturnContext,
  useOpenSettings,
} from "@/ui/hooks/use-settings-navigation";
import { refreshWhatsAppStill } from "@/ui/lib/whatsapp-still";
import {
  clearWorkLayerScrollOffsets,
  useWorkLayerScrollHandoff,
  WORK_LAYER_PARAM,
} from "@/ui/lib/work-layers";
import {
  subscribeWorkShortcuts,
  type WorkShortcut,
} from "@/ui/lib/work-shortcuts";
import {
  setBoolAttr,
  useDocumentShellMounted,
  useDocumentTabbed,
} from "@/ui/lib/document-tabbed";
import {
  hasOpenDialog,
  hasOpenWorkDialog,
  hasVisibleWorkPage,
} from "@/ui/lib/overlay-registry";
import {
  blockWorkNavigation,
  hasPendingSave,
  reestablishSaveTrap,
  subscribePendingSave,
  PENDING_SAVE_BLOCK_COPY,
  OPEN_WORK_PAGE_BLOCK_COPY,
} from "@/ui/lib/save-guard";
import { useCloseOnChoiceOpen } from "@/ui/lib/choice-open";
import {
  anyTabHasUnsavedWork,
  subscribeWorkTabDirty,
} from "@/ui/lib/tab-work-state";
import {
  ChoiceScope,
  PageLauncher,
  preloadSearchDialog,
  useChoiceHost,
} from "@/ui/components/choice-page";
import {
  WorkTabBar,
  WorkTabPages,
  endWorkspace,
  useCurrentWorkTabs,
} from "./work-tabs";
import "./shell.css";

const items = SECTIONS.flatMap((section) => section.items);
const settingsLinks = items.filter((item) => item.to === "/settings");
// Both calculator presentations stay off the first paint, because neither is
// part of the page a person signs in to see: their own triggers warm the one
// they would open on hover and focus instead.
const loadCalculatorPage = () =>
  import("@/ui/components/calculator-page").then((module) => ({
    default: module.CalculatorPage,
  }));
const loadCalculatorDock = () =>
  import("@/ui/components/calculator-dock").then((module) => ({
    default: module.CalculatorDock,
  }));
const CalculatorPage = lazyRoute(loadCalculatorPage);
const CalculatorDock = lazyRoute(loadCalculatorDock);
const prefetchCalculatorPage = () => {
  void CalculatorPage.preload().catch(() => {});
};
const prefetchCalculatorDock = () => {
  void CalculatorDock.preload().catch(() => {});
};
/** The longest a shortcut typed in WhatsApp waits for a new picture of it. */
const WHATSAPP_STILL_WAIT_MS = 150;

/** The key each forwarded WhatsApp shortcut stands for, with Ctrl held. */
const WHATSAPP_COMMAND_KEYS: Record<WhatsAppCommand, string> = {
  search: "k",
  settings: ",",
  sidebar: "b",
};
const ShellContext = createContext(false);
/**
 * The wide top row's Calculator icon, between Search and the sidebar toggle.
 * Where the calculator is a page of its own it opens that page; everywhere else
 * it opens and closes the attached side column.
 */
function CalculatorTopButton({
  open,
  attached,
  onOpen,
}: {
  open: boolean;
  /** True where the calculator is the attached column rather than a page. */
  attached: boolean;
  onOpen: (trigger: HTMLButtonElement) => void;
}) {
  const prefetch = attached ? prefetchCalculatorDock : prefetchCalculatorPage;
  const tooltip = useTooltip(
    attached && open ? "Close calculator" : "Calculator",
  );
  return (
    <Button
      variant="ghost"
      size="icon"
      shape="control"
      className="shell-top-icon shell-calculator-trigger"
      {...tooltip}
      aria-label="Calculator"
      aria-current={open && !attached ? "page" : undefined}
      aria-expanded={attached ? open : undefined}
      onPointerEnter={(event) => {
        prefetch();
        tooltip.onPointerEnter(event);
      }}
      onFocus={(event) => {
        prefetch();
        tooltip.onFocus(event);
      }}
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <Calculator aria-hidden />
    </Button>
  );
}

warmLater(CalculatorPage.preload);
warmLater(CalculatorDock.preload);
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
  // Shared by every render of this shell: a drawer or calculator repaint must
  // not allocate a fresh URLSearchParams for the same address.
  const hasTask = useMemo(
    () => new URLSearchParams(location.search).has(WORK_LAYER_PARAM),
    [location.search],
  );
  // Keep the route mounted while its fields and controls reflow at the
  // breakpoint: the hold freezes the last settled form factor instead of
  // writing state during render, which re-rendered the whole shell twice for
  // one breakpoint change.
  const tabDirty = useSyncExternalStore(
    subscribeWorkTabDirty,
    anyTabHasUnsavedWork,
  );
  const [heldPhone, setHeldPhone] = useState(phone);
  const holdingPhone = pendingSave || hasTask || tabDirty;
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
  // sign-in or account change. A company switch stays out of the
  // chrome key on purpose: the sidebar, headers and drawer keep their mount,
  // and the workspace region inside the shell is keyed instead, so switching
  // companies never flashes the chrome. The form factor stays out of it for the
  // same reason: one shell serves both layouts, so a window crossing 768px
  // keeps its sidebar, its open calculator and the page it was holding instead
  // of tearing the whole subtree down and building it again.
  // Role and access are part of the scope: a change remounts the pages, so
  // none of them keeps rows or controls from the access it had before.
  const accountScope = `${user?.id}:${user?.authVersion}:${user?.role}:${JSON.stringify(user?.access)}`;
  const accessScope = `${accountScope}:${company.switches}`;
  const scope = `${accessScope}:${workspacePhone}`;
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
    // A stored scroll offset belongs to the account and company that scrolled
    // it, so a switch of either drops every one before this page is read
    // again: a visit to the same address starts at its own top instead of the
    // previous session's place.
    clearWorkLayerScrollOffsets();
    const params = new URLSearchParams(location.search);
    // Page layers belong to the previous company or account.
    if (!params.has(WORK_LAYER_PARAM) && !params.has("entry")) return;
    params.delete(WORK_LAYER_PARAM);
    params.delete("entry");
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
  // The phone Filter / Sort circle portals into its own slot beside the
  // bottom-left Search circle, for the same transform reason, and its state
  // lives above the shell for the same replacement reason.
  const [filterActionHost, setFilterActionHost] =
    useState<HTMLDivElement | null>(null);
  // The calculator's two presentations swap places when the window crosses
  // 768px, which remounts the shell, so its open state lives above that key: a
  // resize keeps the calculator open instead of dropping it and stranding the
  // history entry its page was holding. A sign-in or account change
  // remounts the shell for a different account, so an open calculator there
  // belongs to nobody and closes.
  // An update restart opens it again.
  const [calculatorOpen, setCalculatorOpen] = useState(
    () => restartCalculator(useAuth.getState().user?.id)?.open ?? false,
  );
  const calculatorScope = useRef(accountScope);
  if (calculatorScope.current !== accountScope) {
    calculatorScope.current = accountScope;
    if (calculatorOpen) setCalculatorOpen(false);
  }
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
            <PhoneFilterActionHostContext.Provider
              value={phone ? filterActionHost : null}
            >
              <Shell
                key={accountScope}
                companySwitches={company.switches}
                workspacePhone={workspacePhone}
                renderPage={renderPage}
                primaryActionHost={primaryActionHost}
                filterActionHost={filterActionHost}
                primaryActionHostRef={setPrimaryActionHost}
                filterActionHostRef={setFilterActionHost}
                calculatorOpen={calculatorOpen}
                onCalculatorOpenChange={setCalculatorOpen}
              >
                {children}
              </Shell>
            </PhoneFilterActionHostContext.Provider>
          </PhonePrimaryActionHostContext.Provider>
        </ChoiceScope>
      </ShellBackProvider>
    </PageHeadingProvider>
  );
}

/**
 * Closes an open choice overlay on a company switch so nothing opened for the
 * old company stays on screen.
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
 * Keeps the work tabs of one workspace. It is keyed, so a company switch starts
 * an empty workspace while the chrome around it keeps its mount.
 */
function WorkspaceRegion({
  enabled,
  wide,
  children,
}: {
  enabled: boolean;
  wide: boolean;
  children: (tabs: ReturnType<typeof useCurrentWorkTabs>) => ReactNode;
}) {
  return children(useCurrentWorkTabs(enabled, wide));
}

/**
 * Renders the work-tab page host on both layouts. Wide shows every retained
 * tab; phone shows the one active page through the same component chain, so a
 * clean resize across 768px keeps the page mounted instead of remounting it.
 */
function WorkTabPagesHost({
  workTabs,
  workspacePhone,
  currentHref,
  pathname,
  renderPage,
  occluded,
  scrollRef,
}: {
  workTabs: ReturnType<typeof useCurrentWorkTabs>;
  workspacePhone: boolean;
  currentHref: string;
  pathname: string;
  renderPage: (href: string) => ReactNode;
  occluded: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const activeTab =
    workTabs.tabs.find((tab) => tab.id === workTabs.activeId) ?? null;
  const phonePath = workTabPath(pathname);
  const phoneTab = useMemo<WorkTab | null>(() => {
    if (!workspacePhone) return null;
    if (!activeTab || isWhatsAppTab(activeTab))
      return workTabs.permitted
        ? null
        : { id: "phone", path: phonePath, href: currentHref };
    // One identity on every page, Settings included, so moving between them
    // never rebuilds the page host.
    return { ...activeTab, path: phonePath, href: currentHref };
  }, [workspacePhone, workTabs.permitted, activeTab, phonePath, currentHref]);
  return (
    <WorkTabPages
      tabs={workTabs.tabs}
      activeId={workTabs.activeId}
      renderPage={renderPage}
      // Phone's shell marks the scroll container inert for Search and
      // Calculator; the page wrapper stays non-inert so its floating More
      // circle keeps its slot and fades with the capsule.
      occluded={workspacePhone ? false : occluded}
      phone={workspacePhone}
      phoneScrollRef={scrollRef}
      phoneTab={phoneTab}
    />
  );
}

function ShellNetwork() {
  useNetworkState();
  return null;
}

const MENU_CIRCLE = {
  variant: "outline",
  size: "icon",
  shape: "circle",
  className: "mobile-shell-circle mobile-nav-trigger",
  "aria-label": "Open navigation",
} as const;

/**
 * The phone's top-left navigation circle. It stays fixed in the window's corner
 * beneath the open menu scrim.
 */
function PhoneNavigationTriggerHost({
  phone,
  drawer,
  handle,
  menuRef,
  searchOpen,
  forceMenu,
  onOpen,
}: {
  phone: boolean;
  drawer: DrawerModule | null;
  handle: ReturnType<DrawerModule["Drawer"]["createHandle"]> | null;
  menuRef: RefObject<HTMLButtonElement | null>;
  /** The Search page owns the screen, so the circle steps back with the header. */
  searchOpen: boolean;
  /** The Calculator page owns the screen, so the corner keeps the way out. */
  forceMenu: boolean;
  /** Opens the drawer from the fallback trigger before the drawer chunk lands. */
  onOpen: () => void;
}) {
  // Read here, not in `Shell`, so a work page's Back action never re-renders
  // the shell around this one circle.
  const backAction = useShellBack();
  if (!phone || (!forceMenu && backAction)) return null;
  return (
    <div
      className="mobile-nav-host"
      style={noDragStyle}
      data-search-open={searchOpen || undefined}
      inert={searchOpen}
    >
      {drawer && handle ? (
        <drawer.Drawer.Trigger
          handle={handle}
          ref={menuRef}
          render={<Button {...MENU_CIRCLE} />}
        >
          <SidebarIcon />
        </drawer.Drawer.Trigger>
      ) : (
        <Button
          {...MENU_CIRCLE}
          ref={menuRef}
          aria-haspopup="dialog"
          aria-expanded={false}
          onClick={onOpen}
        >
          <SidebarIcon />
        </Button>
      )}
    </div>
  );
}

/**
 * Header column one. A work page's Back circle keeps the shell's own Back
 * behaviour there; every other page holds an empty slot of the same width, so
 * the three-column row keeps the title centred on the header's own line while
 * `PhoneNavigationTriggerHost` owns the navigation circle from the shell layer.
 */
function PhoneHeaderStartSlot({
  forceMenu,
}: {
  /** The Calculator page takes that corner over, so this slot stays empty. */
  forceMenu: boolean;
}) {
  const backAction = useShellBack();
  return backAction && !forceMenu ? (
    <BackButton
      label={backAction.label}
      className="mobile-shell-circle mobile-back-circle"
      disabled={backAction.disabled}
      onClick={backAction.onBack}
    />
  ) : (
    <span aria-hidden="true" />
  );
}

function NavigationSwipeArea({
  drawer,
  modal,
  areaRef,
}: {
  drawer: DrawerModule;
  modal: boolean;
  areaRef: RefObject<HTMLDivElement | null>;
}) {
  const backAction = useShellBack();
  return (
    <drawer.Drawer.SwipeArea
      ref={areaRef}
      className="shell-nav-swipe-area"
      disabled={!modal || Boolean(backAction)}
      aria-hidden="true"
    />
  );
}

function Shell({
  children,
  renderPage,
  primaryActionHost,
  filterActionHost,
  primaryActionHostRef,
  filterActionHostRef,
  workspacePhone,
  companySwitches,
  calculatorOpen,
  onCalculatorOpenChange,
}: AppShellProps & {
  primaryActionHost: HTMLDivElement | null;
  filterActionHost: HTMLDivElement | null;
  /** Receives the slot that holds the floating phone primary action. */
  primaryActionHostRef: (node: HTMLDivElement | null) => void;
  /** Receives the slot that holds the phone Filter / Sort circle. */
  filterActionHostRef: (node: HTMLDivElement | null) => void;
  workspacePhone: boolean;
  /** How many company switches happened so far; keys the workspace region. */
  companySwitches: number;
  /** Owned above this shell, so a breakpoint never closes the calculator. */
  calculatorOpen: boolean;
  onCalculatorOpenChange: (open: boolean) => void;
}) {
  const location = useLocation();
  const outlet = useOutlet();
  const choice = useChoiceHost();
  const phone = useFormFactor();
  const wideLayout = useWideLayout();
  const user = useAuth((state) => state.user);
  // Kept mounted from the first open until its own exit reports back, so the
  // page and the attached column animate both directions without remounting.
  // A shell that mounts with the calculator already open, which is what a
  // window crossing the breakpoint does, holds the presentation that arrives
  // instead of waiting for another tap.
  const [calculatorHold, setCalculatorHold] = useState(calculatorOpen);
  const calculatorMounted = calculatorOpen || calculatorHold;
  // Read by the handlers below, so a trigger tapped twice never races state.
  const calculatorOpenRef = useRef(false);
  calculatorOpenRef.current = calculatorOpen;
  const calculatorOpenerRef = useRef<HTMLElement | null>(null);
  const calculatorDockRef = useRef<HTMLElement>(null);
  // Wide web and desktop attach the calculator column to either side from
  // 768px up. Phone, Android at every width, and a wide shell held below
  // 768px by unsaved work use the full-screen Calculator page instead.
  const attachedCalculator =
    !phone && wideLayout && supportsAttachedCalculator();
  const calculatorSide = useCalculatorDock((state) => state.side);
  const setCalculatorSide = useCalculatorDock((state) => state.setSide);
  const dockRoom = useSyncExternalStore(subscribeDockRoom, hasDockRoom);
  const calculatorJoined = useShell((state) => state.calculatorJoined);
  const setCalculatorJoined = useShell((state) => state.setCalculatorJoined);
  const dropSidebarBesideCalculator = useShell(
    (state) => state.dropSidebarBesideCalculator,
  );
  const openSidebarFromNarrowCalculator = useShell(
    (state) => state.openSidebarFromNarrowCalculator,
  );
  const calculatorAttachedOpenRef = useRef(false);
  calculatorAttachedOpenRef.current = calculatorOpen && attachedCalculator;
  const swapFrameRef = useRef(0);
  const shouldKeepJoined = useCallback(
    () => calculatorAttachedOpenRef.current,
    [],
  );
  /** The full-screen presentation, used wherever the column cannot attach. */
  const calculatorPageOpen = calculatorOpen && !attachedCalculator;
  const calculatorRight = calculatorJoined && calculatorSide === "right";
  useLayoutEffect(() => {
    if (!calculatorAttachedOpenRef.current) setCalculatorJoined(false);
  }, [attachedCalculator, calculatorOpen, setCalculatorJoined]);
  useLayoutEffect(() => {
    if (!dockRoom) dropSidebarBesideCalculator();
  }, [dockRoom, dropSidebarBesideCalculator]);
  useLayoutEffect(() => {
    if (!calculatorRight) return;
    document.documentElement.setAttribute("data-calculator-right", "true");
    return () => {
      document.documentElement.removeAttribute("data-calculator-right");
    };
  }, [calculatorRight]);
  useLayoutEffect(
    () => () => {
      if (swapFrameRef.current) cancelAnimationFrame(swapFrameRef.current);
      document.documentElement.removeAttribute("data-calculator-swap");
      useShell.getState().setCalculatorJoined(false);
    },
    [],
  );
  const moveCalculatorSide = useCallback(() => {
    const next = calculatorSide === "left" ? "right" : "left";
    document.documentElement.setAttribute("data-calculator-swap", "true");
    if (swapFrameRef.current) cancelAnimationFrame(swapFrameRef.current);
    // Hold the swap flag across commit and first painted frame so swapping
    // sides is one clean cut with no slide or page bounce.
    swapFrameRef.current = requestAnimationFrame(() => {
      swapFrameRef.current = requestAnimationFrame(() => {
        swapFrameRef.current = 0;
        document.documentElement.removeAttribute("data-calculator-swap");
      });
    });
    setCalculatorSide(next);
  }, [calculatorSide, setCalculatorSide]);
  // Search and the calculator open at once, ready for the first key, so their
  // code loads as soon as the page is idle and not after every other page.
  useEffect(() => {
    const warm = () => {
      if (!phone) void preloadSearchDialog();
      if (attachedCalculator) prefetchCalculatorDock();
      else prefetchCalculatorPage();
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warm, { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(warm, 200);
    return () => window.clearTimeout(timer);
  }, [phone, attachedCalculator]);
  // The Search launcher takes focus before the closing drawer finishes. The
  // Calculator page is an ordinary page of the shell, so the drawer stays modal
  // over it and keeps its usual Escape and focus behaviour; only the attached
  // column beside an interactive workspace leaves the drawer non-modal.
  const drawerModal =
    choice.current === null && !(attachedCalculator && calculatorOpen);
  function openSearch(trigger?: HTMLElement | null) {
    if (!phone) preloadSearchDialog();
    if (hasPendingSave()) {
      toastError(PENDING_SAVE_BLOCK_COPY);
      return;
    }
    if (hasVisibleWorkPage()) {
      toastError(OPEN_WORK_PAGE_BLOCK_COPY);
      return;
    }
    choice.openChoice({
      trigger,
      title: "Search",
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
  const [drawerModule, setDrawerModule] = useState<DrawerModule | null>(() =>
    loadedDrawerModule(),
  );
  const navigationHandle = useMemo(
    () => drawerModule?.Drawer.createHandle() ?? null,
    [drawerModule],
  );
  useEffect(() => {
    if (!phone || drawerModule) return;
    let active = true;
    void loadDrawerModule()
      .then((module) => {
        if (active) setDrawerModule(module);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [phone, drawerModule]);
  const pendingDrawerOpenRef = useRef(false);
  const openDrawer = useCallback(() => {
    if (navigationHandle) {
      navigationHandle.open(null);
      return;
    }
    pendingDrawerOpenRef.current = true;
    void loadDrawerModule()
      .then((module) => {
        setDrawerModule((current) => current ?? module);
      })
      .catch(() => {
        pendingDrawerOpenRef.current = false;
      });
  }, [navigationHandle]);
  useEffect(() => {
    if (!pendingDrawerOpenRef.current || !navigationHandle) return;
    pendingDrawerOpenRef.current = false;
    navigationHandle.open(null);
  }, [navigationHandle]);
  // The shell owns one tooltip system: every control below takes its label from
  // `useTooltip` and drops the native `title`, so a hover never draws the
  // browser's bubble beside the styled one.
  // The same circle opens and closes the Calculator page, so its label follows
  // the one aria-label the glyph swap already states.
  const calculatorTooltip = useTooltip(
    calculatorPageOpen ? "Close calculator" : "Calculator",
  );
  const navigationActionsRef = useRef<DrawerRootActions>(null);
  const closeNavigation = useCallback(
    () => navigationActionsRef.current?.close(),
    [],
  );
  const drawerOpenRef = useRef(false);
  const choiceOpeningRef = useRef(false);
  /**
   * Closes the layer that stands above the Calculator page and reports whether
   * it did, so a Back that belongs to the phone drawer leaves the calculator
   * where it was instead of closing the page underneath it.
   */
  const closeDrawerForBack = useCallback(() => {
    if (!drawerOpenRef.current) return false;
    closeNavigation();
    return true;
  }, [closeNavigation]);
  /**
   * Opens the calculator from either trigger. Both presentations take focus
   * themselves once they are mounted and on screen; a second tap on a trigger
   * that is already open simply brings that one back into focus instead of
   * closing it, because the X and Escape are its own ways out.
   */
  const openCalculator = useCallback(
    (trigger: HTMLElement | null) => {
      calculatorOpenerRef.current = trigger;
      if (calculatorOpenRef.current) {
        const page =
          pageRef.current?.querySelector<HTMLElement>(".calculator-page");
        (page ?? calculatorDockRef.current)?.focus({ preventScroll: true });
        return;
      }
      setCalculatorHold(true);
      onCalculatorOpenChange(true);
    },
    [onCalculatorOpenChange],
  );
  // Dismiss the navigation drawer before the launcher takes focus.
  useCloseOnChoiceOpen(() => {
    if (drawerOpenRef.current) {
      choiceOpeningRef.current = true;
      navigationActionsRef.current?.close();
    }
  });
  const settingsWide = !phone && location.pathname === "/settings";
  const workspaceOccluded = settingsWide || choice.current !== null;
  const previousSettingsWide = useRef(settingsWide);
  useEffect(() => {
    const previous = previousSettingsWide.current;
    previousSettingsWide.current = settingsWide;
    if (previous && !settingsWide) reestablishSaveTrap();
  }, [settingsWide]);
  const firstPath = firstWorkPath();
  const fallbackPath = firstPath === "/settings" ? "/" : firstPath;
  const [restartHref] = useState(() => restartWorkHref(user?.id));
  const lastWorkHref = useRef(restartHref ?? fallbackPath);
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
      item.to === workTabPath(location.pathname) &&
      item.to !== "/settings" &&
      // A page this person may not open never takes a work tab.
      canOpenPath(user, item.to),
  );
  const workTabsSupported = supportsWorkTabs() && Boolean(renderPage);
  const workTabsAvailable = !workspacePhone && workTabsSupported;
  // Desktop: the WhatsApp tab's address keeps the strip while a workspace is
  // open. With the tab closed (Back or Forward), the workspace returns to the
  // current tab; after a reload the route opens the first work page instead.
  const workspaceOpen = useWorkTabs((state) => state.tabs.length > 0);
  const whatsAppRoute =
    location.pathname === WHATSAPP_TAB_PATH &&
    supportsWhatsAppTab() &&
    workspaceOpen;
  const tabbed =
    workTabsAvailable && (settingsWide || whatsAppRoute || Boolean(tabRoute));
  // The top bar is the only direct-child header of the page column, so the
  // column states its presence and `shell.css` reads that instead of a
  // `:has(> .shell-topbar)` on every frame child change.
  const hasTopbar = !phone && (tabbed || desktopWindow() !== null);
  // One flag answers both halves of the wide bar: the document attribute its
  // tokens key off, and the bar's own tabbed modifier. Phone layouts have no
  // work tabs, so this reads exactly the condition the `.shell-topbar-tabbed`
  // header below mounts under, so the attribute can never disagree with the
  // class on screen, and neither needs a `:has()` on the root.
  const tabbedBar = tabbed && !phone;
  useDocumentTabbed(tabbedBar);
  // The shell owns its drag surfaces through `data-shell-mounted`, which the
  // document carries while either this shell or the boot frame is mounted.
  useDocumentShellMounted();
  // A company switch remounts the workspace region, so the work-tab workspace
  // starts empty exactly like a fresh shell while this chrome keeps its mount.
  // The form factor is not part of the key: moving the window across 768px
  // reflows the same tree, and a remount here would throw away the page's
  // drafts and its scroll position for a layout the CSS already paints.
  const workspaceKey = `company-${companySwitches}`;
  const workspaceHref = settingsWide ? lastWorkHref.current : currentHref;
  useLayoutEffect(() => {
    if (!settingsWide || !workTabsAvailable || useWorkTabs.getState().activeId)
      return;
    useWorkTabs.getState().navigate({ path: fallbackPath, href: fallbackPath });
  }, [fallbackPath, settingsWide, workTabsAvailable]);
  const toggleSidebar = useShell((state) => state.toggleSidebar);
  const sidebarOpen = useSidebarOpen();
  const searchTooltip = useTooltip("Search (Ctrl or Cmd + K)");
  const sidebarToggleTooltip = useTooltip(
    sidebarOpen
      ? "Close sidebar (Ctrl or Cmd + B)"
      : "Open sidebar (Ctrl or Cmd + B)",
  );
  const openSettings = useOpenSettings();
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // The phone column and a wide work tab pane are two different scroll boxes,
  // so a window crossing 768 pixels would start the layer at its top. This
  // hands the open layer's offset to whichever box the new presentation paints.
  useWorkLayerScrollHandoff(
    workspacePhone ? "phone" : "wide",
    currentHref,
    () => {
      const root = rootRef.current;
      if (!root) return null;
      return (
        root.querySelector<HTMLElement>(
          ".shell-tab-pane.shell-scroll:not([hidden])",
        ) ?? (tabbed ? null : scrollRef.current)
      );
    },
  );
  const pageRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const swipeAreaRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  /** True while the menu's last close came from a swipe. */
  const closedBySwipeRef = useRef(false);
  /**
   * Closes the calculator, whichever presentation is up. Escape, the X and Back
   * all land here; a route change closes it without pulling focus back to a
   * trigger the person has already left behind.
   */
  const closeCalculator = useCallback(
    (options?: { restoreFocus?: boolean }) => {
      onCalculatorOpenChange(false);
      if (options?.restoreFocus === false) return;
      const opener = calculatorOpenerRef.current;
      const target = opener?.isConnected
        ? opener
        : (sidebarToggleRef.current ?? menuRef.current);
      target?.focus({ preventScroll: true });
    },
    [onCalculatorOpenChange],
  );
  /** The page's own exit is over, so the shell can stop rendering it. */
  const calculatorExited = useCallback(() => {
    setCalculatorHold(false);
  }, []);
  /** A failed calculator chunk closes the presentation so the next open retries. */
  const calculatorLoadFailed = useCallback(() => {
    setCalculatorHold(false);
    onCalculatorOpenChange(false);
  }, [onCalculatorOpenChange]);
  // Set when the counterpart open/close control should take focus.
  const sidebarFocusRef = useRef(false);

  // `companySwitches` and `workspaceHref` swap the page under a slot that keeps
  // its mount, so each starts the fold again.
  useEffect(() => {
    const container = scrollRef.current;
    if (!phone || !primaryActionHost || !container) return;
    return foldWhileScrolling(container, primaryActionHost);
  }, [phone, primaryActionHost, workspaceHref, companySwitches]);

  // True from the page's first entry frame until its own exit reports back, so
  // the floating controls stay away while it is on screen. The attached column
  // leaves the page beside it usable and never sets it.
  const calculatorPageMounted = calculatorMounted && !attachedCalculator;

  /** Leaving for another page never pulls focus back to a trigger. */
  const closeCalculatorForNavigation = useCallback(() => {
    // Only the full-screen page is in the way of the page being opened.
    if (attachedCalculator) return;
    closeCalculator({ restoreFocus: false });
  }, [closeCalculator, attachedCalculator]);

  // Any move to another place leaves the calculator behind, because the
  // destination is what the person asked for. The page's own history entry
  // repeats the current href, so opening and closing it never lands here, a
  // wide work tab is another route and arrives as its own href, and a shell
  // that mounts with the calculator already open (a window crossing the
  // breakpoint) keeps it open until the place really changes. Tracking the tab
  // identity instead would close it on this shell's own first tab sync, which
  // fills the strip for the route already on screen.
  const calculatorRoute = `${currentHref}:${companySwitches}`;
  const settledRoute = useRef(calculatorRoute);
  useLayoutEffect(() => {
    if (settledRoute.current === calculatorRoute) return;
    settledRoute.current = calculatorRoute;
    if (!calculatorOpenRef.current) return;
    closeCalculatorForNavigation();
  }, [calculatorRoute, closeCalculatorForNavigation]);

  function toggleWideSidebar(moveFocus: boolean) {
    if (calculatorAttachedOpenRef.current && !dockRoom && !sidebarOpen) {
      // Below 1100px the sidebar and calculator cannot both stay open: opening
      // the sidebar closes the calculator (keeping its sums) and opens it.
      closeCalculator({ restoreFocus: false });
      openSidebarFromNarrowCalculator();
      sidebarFocusRef.current = moveFocus;
      return;
    }
    sidebarFocusRef.current = moveFocus;
    toggleSidebar(sidebarOpen);
  }
  useLayoutEffect(() => {
    if (!sidebarFocusRef.current) return;
    sidebarFocusRef.current = false;
    sidebarToggleRef.current?.focus({ preventScroll: true });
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
    if (!phone) drawerOpenRef.current = false;
  }, [phone]);
  /**
   * Runs one shell shortcut and reports whether it acted. Open dialogs, a
   * pending save and editable controls still refuse it, so the shell never
   * steals a key from a field or a confirmation. A shortcut queued during boot
   * arrives here with no event, which skips the event-only checks.
   */
  const runWorkShortcut = useEffectEvent(
    (shortcut: WorkShortcut, event: KeyboardEvent | null) => {
      // Start the Search chunk on the key press itself, before the guards and
      // the open path below decide whether the shortcut can run.
      if (shortcut === "search" && !phone) preloadSearchDialog();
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
      const tabbed = !phone && hasWorkTabs();
      if (
        blockWorkNavigation({
          allowTabbedTask: tabbed && shortcut === "settings",
          tabId: tabbed ? useWorkTabs.getState().activeId : null,
        })
      )
        return false;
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
        const run = () =>
          window.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: WHATSAPP_COMMAND_KEYS[command],
              ctrlKey: true,
              cancelable: true,
            }),
          );
        // Typed inside WhatsApp, so the picture under it is renewed first.
        const { tabs, activeId } = useWorkTabs.getState();
        const tab = tabs.find(({ id }) => id === activeId);
        if (!tab || !isWhatsAppTab(tab)) {
          run();
          return;
        }
        void Promise.race([
          refreshWhatsAppStill(tab.id),
          new Promise((resolve) =>
            window.setTimeout(resolve, WHATSAPP_STILL_WAIT_MS),
          ),
        ]).finally(run);
      }),
    [],
  );

  const calculatorDock = calculatorMounted && attachedCalculator && (
    <LazyLoadBoundary fallback={null} onError={calculatorLoadFailed}>
      <Suspense fallback={null}>
        <CalculatorDock
          ref={calculatorDockRef}
          side={calculatorSide}
          hasTopbar={hasTopbar}
          open={calculatorOpen}
          onMoveSide={moveCalculatorSide}
          onClose={() => closeCalculator()}
          shouldKeepJoined={shouldKeepJoined}
        />
      </Suspense>
    </LazyLoadBoundary>
  );
  const searchOpen = phone && choice.current !== null;
  /** A full-screen phone page stands over the floating controls. */
  const phoneCovered = searchOpen || (phone && calculatorPageOpen);

  return (
    <ShellContext.Provider value={true}>
      <SettingsReturnContext.Provider value={lastWorkHref.current}>
        <div
          ref={rootRef}
          data-sidebar={sidebarOpen ? "open" : "closed"}
          data-calculator-docked={calculatorJoined || undefined}
          data-calculator-side={calculatorSide}
          data-calculator-page-open={calculatorPageMounted || undefined}
          className="app-shell-root"
        >
          <a href="#main-content" className="shell-skip-link">
            Skip to main content
          </a>
          <div className="shell-body">
            <aside
              id="desktop-sidebar"
              className="shell-sidebar"
              aria-label="Sidebar"
            >
              {/* Phone never shows the wide sidebar, so its links and
                    company picker are not mounted there: the drawer has its
                    own, and the hidden copies would re-render on every route
                    change. */}
              {!phone && (
                <div className="shell-sidebar-panel">
                  {/* The wordmark, Search icon and toggle sit on the outer
                        `--sidebar` frame and never move. Closing the sidebar
                        hides only the panel below this top row. */}
                  <div className="shell-sidebar-top">
                    <div className="shell-brand-row" style={dragStyle}>
                      <SidebarBrand />
                    </div>
                    <div className="shell-sidebar-actions" style={noDragStyle}>
                      <Button
                        variant="ghost"
                        size="icon"
                        shape="control"
                        className="shell-top-icon shell-search-trigger"
                        {...searchTooltip}
                        onClick={(event) => openSearch(event.currentTarget)}
                        onPointerEnter={(event) => {
                          preloadSearchDialog();
                          searchTooltip.onPointerEnter(event);
                        }}
                        onFocus={(event) => {
                          preloadSearchDialog();
                          searchTooltip.onFocus(event);
                        }}
                        aria-label="Search"
                      >
                        <Search aria-hidden />
                      </Button>
                      <CalculatorTopButton
                        open={calculatorOpen}
                        attached={attachedCalculator}
                        onOpen={(trigger) =>
                          attachedCalculator && calculatorOpen
                            ? closeCalculator()
                            : openCalculator(trigger)
                        }
                      />
                      <Button
                        ref={sidebarToggleRef}
                        variant="ghost"
                        size="icon"
                        shape="control"
                        className="shell-top-icon shell-sidebar-toggle"
                        aria-label={
                          sidebarOpen ? "Close sidebar" : "Open sidebar"
                        }
                        {...sidebarToggleTooltip}
                        aria-expanded={sidebarOpen}
                        aria-controls="desktop-sidebar"
                        onClick={() => toggleWideSidebar(false)}
                      >
                        <SidebarIcon open={sidebarOpen} />
                      </Button>
                    </div>
                  </div>
                  <div className="shell-sidebar-content">
                    <div className="shell-company-row">
                      <div
                        className="shell-company-control"
                        style={noDragStyle}
                      >
                        <CompanySwitcher
                          variant={sidebarOpen ? "sidebar" : "rail"}
                        />
                      </div>
                    </div>
                    <Navigation
                      id="desktop-navigation"
                      collapsed={!sidebarOpen}
                      whatsapp={supportsWhatsAppTab()}
                      downloads
                      onNavigate={closeCalculatorForNavigation}
                    />
                    <div className="shell-sidebar-footer">
                      <UpdateSlot collapsed={!sidebarOpen} />
                      <RouteLinks
                        routes={settingsLinks}
                        collapsed={!sidebarOpen}
                        onNavigate={closeCalculatorForNavigation}
                      />
                    </div>
                  </div>
                </div>
              )}
            </aside>
            {calculatorSide === "left" && calculatorDock}
            <StartGlyphSwap phone={phone} forceMenu={calculatorPageOpen} />
            <GlyphSwap
              glyph={
                phone ? (calculatorPageOpen ? "close" : "calculator") : null
              }
              edge="end"
            />
            <div
              ref={pageRef}
              className="app-shell-col"
              data-topbar={hasTopbar ? "true" : undefined}
            >
              {/* First in the page column, so it is the first Tab stop. */}
              <PhoneNavigationTriggerHost
                phone={phone}
                drawer={drawerModule}
                handle={navigationHandle}
                menuRef={menuRef}
                searchOpen={searchOpen}
                forceMenu={calculatorPageOpen}
                onOpen={openDrawer}
              />
              {phone && (
                <PullRefresh pageRef={pageRef} isOpenRef={drawerOpenRef} />
              )}
              <WorkActionsSync
                phone={phone}
                rootRef={rootRef}
                scrollRef={scrollRef}
                href={workspaceHref}
                companySwitches={companySwitches}
              />
              <PhoneActionSync
                phone={phone}
                rootRef={rootRef}
                primaryHost={primaryActionHost}
                filterHost={filterActionHost}
              />
              <WorkspaceRegion
                key={workspaceKey}
                enabled={workTabsSupported}
                wide={!workspacePhone}
              >
                {(workTabs) => (
                  <>
                    {hasTopbar && (
                      <header
                        className={cn(
                          "shell-topbar",
                          tabbedBar && "shell-topbar-tabbed",
                        )}
                        style={dragStyle}
                      >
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
                      data-search-open={searchOpen || undefined}
                    >
                      <div
                        className="mobile-header-controls"
                        inert={searchOpen}
                      >
                        <PhoneHeaderStartSlot forceMenu={calculatorPageOpen} />
                        <ScrolledPageTitle
                          active={phone}
                          pinnedTitle={calculatorPageOpen ? "Calculator" : null}
                        />
                        {/* The top-right slot mirrors the top-left circle on
                              phone, so Calculator opens over the page from
                              here. It is the page's own toggle rather than a
                              popup trigger, and the circle keeps its solid
                              frame and crisp hairline border while only the
                              glyph inside changes hands. Wide layouts keep
                              the empty spacer and reach Calculator from the
                              sidebar. */}
                        {phone ? (
                          <Button
                            variant="outline"
                            size="icon"
                            shape="circle"
                            className="mobile-shell-circle mobile-calculator-trigger"
                            {...calculatorTooltip}
                            aria-label={
                              calculatorPageOpen
                                ? "Close calculator"
                                : "Calculator"
                            }
                            aria-expanded={calculatorPageOpen}
                            // The warm-up runs beside the label instead of
                            // replacing it, so the circle keeps its tooltip.
                            onPointerEnter={(event) => {
                              prefetchCalculatorPage();
                              calculatorTooltip.onPointerEnter(event);
                            }}
                            onFocus={(event) => {
                              prefetchCalculatorPage();
                              calculatorTooltip.onFocus(event);
                            }}
                            onClick={(event) =>
                              calculatorPageOpen
                                ? closeCalculator()
                                : openCalculator(event.currentTarget)
                            }
                          >
                            {calculatorPageOpen ? (
                              <X aria-hidden />
                            ) : (
                              <Calculator aria-hidden />
                            )}
                          </Button>
                        ) : (
                          <span aria-hidden="true" />
                        )}
                      </div>
                    </header>
                    <div
                      ref={scrollRef}
                      // The page under the Calculator and the Search pages
                      // keeps its mount, its drafts and its scroll position;
                      // it only stops answering pointers and keys.
                      inert={calculatorPageMounted || searchOpen}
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
                              tabbed ? "settings-retained-workspace" : undefined
                            }
                            inert={
                              tabbed && workspaceOccluded ? true : undefined
                            }
                          >
                            {workTabsSupported &&
                            renderPage &&
                            (tabbed || workspacePhone) ? (
                              <WorkTabPagesHost
                                workTabs={workTabs}
                                workspacePhone={workspacePhone}
                                currentHref={currentHref}
                                pathname={location.pathname}
                                renderPage={renderPage}
                                occluded={workspaceOccluded}
                                scrollRef={scrollRef}
                              />
                            ) : (
                              <Suspense
                                fallback={routeSkeleton(location.pathname)}
                              >
                                <PageTransitionStage
                                  phone={phone}
                                  href={workspaceHref}
                                  scrollRef={scrollRef}
                                >
                                  {renderPage
                                    ? renderPage(workspaceHref)
                                    : (children ?? outlet)}
                                </PageTransitionStage>
                              </Suspense>
                            )}
                          </div>
                          {/* Settings opens over the workspace as its own
                                window, and so does its loading window. */}
                          {settingsWide && (
                            <Suspense fallback={routeSkeleton("/settings")}>
                              {children ?? outlet}
                            </Suspense>
                          )}
                        </div>
                      </main>
                    </div>
                  </>
                )}
              </WorkspaceRegion>
              {/* The page mounts inside the column it covers, never in a
                    portal: the workspace below keeps its mount, its drafts and
                    its scroll position, and the shell keeps one stacking
                    context for its header circles, its drawer and this page. */}
              {calculatorPageMounted && (
                <LazyLoadBoundary
                  fallback={null}
                  onError={calculatorLoadFailed}
                >
                  <Suspense fallback={null}>
                    <CalculatorPage
                      open={calculatorOpen}
                      phone={phone}
                      onClose={closeCalculator}
                      onExited={calculatorExited}
                      isBlocked={() =>
                        drawerOpenRef.current || choice.current !== null
                      }
                      drawerBlocked={() => drawerOpenRef.current}
                      onBlockedBack={closeDrawerForBack}
                    />
                  </Suspense>
                </LazyLoadBoundary>
              )}
              {/* Floating phone controls live in the page column so the
                    shell keeps one stacking context. Their order is the
                    keyboard's: Filter / Sort, then the primary action host. */}
              <div
                ref={filterActionHostRef}
                className="mobile-filter-action-host"
                data-occluded={phoneCovered || undefined}
                inert={phoneCovered}
              />
              <div
                ref={primaryActionHostRef}
                className="mobile-primary-action-host"
                data-search-open={searchOpen || undefined}
                inert={phoneCovered}
              />
            </div>
            {/* Outside the page column, whose `z-index: 31` would trap the
                  phone Search page inside its stacking context and paint it
                  under the pinned circle (33) while the two morph past each
                  other. It reads only the choice scope and the stores, so the
                  shell body is as close to the page as it needs to be. */}
            <PageLauncher />
            {calculatorSide === "right" && calculatorDock}
          </div>
          {phone && drawerModule && navigationHandle && (
            <drawerModule.Drawer.Provider>
              <drawerModule.Drawer.Root
                handle={navigationHandle}
                actionsRef={navigationActionsRef}
                modal={drawerModal}
                swipeDirection="left"
                onOpenChange={(open, details) => {
                  closedBySwipeRef.current =
                    !open && details.reason === "swipe";
                  const wasOpen = drawerOpenRef.current;
                  drawerOpenRef.current = open;
                  if (wasOpen !== open) hapticTap();
                  if (open) {
                    choiceOpeningRef.current = false;
                    setBoolAttr(
                      drawerRef.current,
                      "data-swipe-open",
                      details.reason === "swipe",
                    );
                    if (details.reason === "swipe")
                      holdUntilSwiped(drawerRef.current, scrimRef.current);
                  } else {
                    setBoolAttr(drawerRef.current, "data-swipe-open", false);
                  }
                }}
              >
                <NavigationSwipeArea
                  drawer={drawerModule}
                  modal={drawerModal}
                  areaRef={swipeAreaRef}
                />
                <PageSwipe
                  pageRef={pageRef}
                  areaRef={swipeAreaRef}
                  isOpenRef={drawerOpenRef}
                />
                <drawerModule.Drawer.Portal keepMounted>
                  <drawerModule.Drawer.Viewport className="shell-nav-viewport">
                    <drawerModule.Drawer.Backdrop
                      ref={scrimRef}
                      className="shell-drawer-scrim"
                    />
                    <drawerModule.Drawer.Popup
                      ref={drawerRef}
                      id="mobile-navigation"
                      className="shell-nav-drawer"
                      finalFocus={() => {
                        // A finger never asked for focus, so no ring appears
                        // on the Menu circle after a swipe.
                        if (closedBySwipeRef.current) return false;
                        if (choiceOpeningRef.current) {
                          choiceOpeningRef.current = false;
                          return false;
                        }
                        // The Calculator page is a page, so the drawer hands
                        // focus back to its own Menu circle exactly as it does
                        // on every other page. Only a Search page or a work
                        // dialog above it keeps that focus.
                        if (choice.current !== null || hasOpenWorkDialog()) {
                          return false;
                        }
                        const active = document.activeElement;
                        const drawerEl = drawerRef.current;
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
                      <drawerModule.Drawer.Title className="sr-only">
                        Main navigation
                      </drawerModule.Drawer.Title>
                      <div className="shell-drawer-header">
                        <ThreadsWordmark />
                      </div>
                      <div className="shell-drawer-company">
                        <CompanySwitcher
                          variant="drawer"
                          note={<DrawerAccount />}
                          onNavigate={closeNavigation}
                        />
                      </div>
                      <div className="shell-drawer-scroll">
                        <Navigation
                          id="phone-navigation"
                          onNavigate={closeNavigation}
                        />
                      </div>
                      <div className="shell-drawer-bottom">
                        <RouteLinks
                          routes={settingsLinks}
                          circle
                          onNavigate={closeNavigation}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          shape="capsule"
                          className="shell-drawer-search"
                          onClick={() => {
                            choiceOpeningRef.current = true;
                            closeNavigation();
                            openSearch();
                          }}
                        >
                          <Search aria-hidden />
                          <span>Search</span>
                        </Button>
                      </div>
                      {/* Tapping the dimmed page, swiping or Back closes the
                          menu; this is the same way out for a screen reader. */}
                      <drawerModule.Drawer.Close className="sr-only">
                        Close navigation
                      </drawerModule.Drawer.Close>
                    </drawerModule.Drawer.Popup>
                  </drawerModule.Drawer.Viewport>
                </drawerModule.Drawer.Portal>
              </drawerModule.Drawer.Root>
            </drawerModule.Drawer.Provider>
          )}
        </div>
        <PrintChoiceHost />
      </SettingsReturnContext.Provider>
    </ShellContext.Provider>
  );
}
