import { workTabPath } from "@/lib/work-route";
import { BackButton, SidebarIcon } from "@/ui/components/icon-button";
import { ShellBackProvider, useShellBack } from "@/ui/components/shell-back";
import {
  createContext,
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
  type HTMLAttributes,
  type RefObject,
  type ReactNode,
} from "react";
import type {
  DrawerIndentState,
  DrawerPopupState,
  DrawerRootActions,
  DrawerSwipeAreaState,
} from "@base-ui/react/drawer";
import type { DrawerModule } from "@/ui/components/phone-drawer";
import {
  loadDrawerModule,
  loadedDrawerModule,
} from "@/ui/lib/phone-drawer-loader";
import {
  cancelRouteDataPrefetch,
  prefetchRoute,
  prefetchRouteDataSoon,
} from "@/ui/App";
import { NavLink, useLocation, useNavigate, useOutlet } from "react-router-dom";
import { Calculator, ChevronLeft, Search, X } from "lucide-react";
import { useNetworkState } from "@kataria-syntex/app-core/network";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError } from "@kataria-syntex/app-core/toast";
import { useMasters } from "@/store/masters";
import { lazyRoute } from "@/lib/lazy-route";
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
import { USER_ROLE_LABELS } from "@kataria-syntex/shared/access";
import { ThreadsWordmark } from "@/ui/components/brand";
import { CompanySwitcher } from "@/ui/components/company-switcher";
import { OfflineBanner } from "@/ui/components/offline-banner";
import { WhatsAppIcon } from "./whatsapp-host";
import {
  PageHeadingProvider,
  ScrolledPageTitle,
} from "@/ui/components/page-heading";
import { PhonePrimaryActionHostContext } from "@/ui/components/page-primary-action";
import { PhoneFilterActionHostContext } from "@/ui/components/phone-bottom-search";
import { routeSkeleton } from "@/ui/components/page-skeletons";
import {
  SECTIONS,
  firstWorkPath,
  sectionsFor,
  type NavItem,
} from "@/ui/components/nav-config";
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
import {
  getKeyboardInsetState,
  subscribeKeyboardInsetState,
} from "@/ui/lib/keyboard-inset";
import { createLayoutFrame } from "@/ui/lib/layout-frame";
import { getMotionTiming, reducedMotionList } from "@/ui/lib/motion";
import {
  useFormFactor,
  useSidebarOpen,
  useWideLayout,
} from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import {
  SettingsReturnContext,
  useOpenSettings,
} from "@/ui/hooks/use-settings-navigation";
import { refreshWhatsAppStill } from "@/ui/lib/whatsapp-still";
import { clearLoadedShape } from "@/ui/lib/loaded-shape";
import {
  clearWorkLayerScrollOffsets,
  OVERLAY_SHEET_PARAM,
  useWorkLayerScrollHandoff,
  WORK_LAYER_PARAM,
} from "@/ui/lib/work-layers";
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
  hasOpenWorkDialog,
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

const NavItemLink = memo(function NavItemLink({
  item,
  phone,
  collapsed = false,
  circle = false,
  onNavigate,
}: {
  item: NavItem;
  phone: boolean;
  /** True on the collapsed wide icon rail, where rows show tooltips. */
  collapsed?: boolean;
  /** True in the phone drawer footer, where the link is a floating circle. */
  circle?: boolean;
  onNavigate?: () => void;
}) {
  const tooltip = useTooltip(collapsed ? item.label : undefined, {
    placement: "right",
  });
  return (
    <NavLink
      {...tooltip}
      to={item.to}
      end={item.end}
      aria-label={circle ? item.label : undefined}
      className={({ isActive }) =>
        circle
          ? cn(
              "mobile-shell-circle mobile-drawer-settings",
              isActive && "mobile-drawer-settings-active",
            )
          : cn("shell-nav-link", isActive && "shell-nav-link-active")
      }
      onPointerEnter={(event) => {
        prefetchRoute(item.to);
        prefetchRouteDataSoon(item.to);
        tooltip.onPointerEnter(event);
      }}
      onPointerLeave={() => {
        cancelRouteDataPrefetch(item.to);
        tooltip.onPointerLeave();
      }}
      onFocus={(event) => {
        prefetchRoute(item.to);
        prefetchRouteDataSoon(item.to);
        tooltip.onFocus(event);
      }}
      onBlur={() => {
        cancelRouteDataPrefetch(item.to);
        tooltip.onBlur();
      }}
      onClick={(event) => {
        const allowTabbedTask =
          !phone && item.to === "/settings" && hasWorkTabs();
        if (
          blockWorkNavigation(
            allowTabbedTask ? { allowTabbedTask: true } : undefined,
          )
        ) {
          event.preventDefault();
          return;
        }
        if (!phone && hasOpenWorkDialog()) {
          event.preventDefault();
          return;
        }
        onNavigate?.();
      }}
    >
      <item.icon aria-hidden />
      {!circle && <span>{item.label}</span>}
    </NavLink>
  );
});

/** Desktop wide sidebar: opens or selects the single WhatsApp work tab. */
const WhatsAppNavLink = memo(function WhatsAppNavLink({
  collapsed = false,
  onNavigate,
}: {
  /** True on the collapsed wide icon rail, where rows show tooltips. */
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const tooltip = useTooltip(collapsed ? "WhatsApp" : undefined, {
    placement: "right",
  });
  const active = useWorkTabs((state) => {
    const tab = state.tabs.find((item) => item.id === state.activeId);
    return tab ? isWhatsAppTab(tab) : false;
  });
  return (
    <NavLink
      {...tooltip}
      to={WHATSAPP_TAB_PATH}
      className={cn("shell-nav-link", active && "shell-nav-link-active")}
      onPointerEnter={(event) => tooltip.onPointerEnter(event)}
      onPointerLeave={() => tooltip.onPointerLeave()}
      onFocus={(event) => tooltip.onFocus(event)}
      onBlur={() => tooltip.onBlur()}
      onClick={(event) => {
        if (blockWorkNavigation()) {
          event.preventDefault();
          return;
        }
        if (hasOpenWorkDialog()) {
          event.preventDefault();
          return;
        }
        useWorkTabs.getState().openWhatsApp();
        onNavigate?.();
      }}
    >
      <WhatsAppIcon aria-hidden />
      <span>WhatsApp</span>
    </NavLink>
  );
});

const RouteLinks = memo(function RouteLinks({
  routes,
  onNavigate,
  collapsed = false,
  circle = false,
}: {
  routes: NavItem[];
  onNavigate?: () => void;
  /** True on the collapsed wide icon rail, where rows show tooltips. */
  collapsed?: boolean;
  /** True in the phone drawer footer, where links render as floating circles. */
  circle?: boolean;
}) {
  const phone = useFormFactor();
  return routes.map((item) => (
    <NavItemLink
      key={item.to}
      item={item}
      phone={phone}
      collapsed={collapsed}
      circle={circle}
      onNavigate={onNavigate}
    />
  ));
});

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
      className="shell-calculator-trigger"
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

/**
 * The update button brings the updates store with it, which loads after the
 * first paint, so its place stays empty until both are here.
 */
const UpdateButton = lazyRoute(() =>
  import("@/ui/components/update-button").then((module) => ({
    default: module.UpdateButton,
  })),
);
function UpdateSlot({ collapsed }: { collapsed: boolean }) {
  return (
    <LazyLoadBoundary fallback={null}>
      <Suspense fallback={null}>
        <UpdateButton collapsed={collapsed} />
      </Suspense>
    </LazyLoadBoundary>
  );
}

/** Who is signed in, under the company name in the phone menu. */
function DrawerAccount() {
  const name = useAuth((state) => state.user?.name);
  const role = useAuth((state) => state.user?.role);
  if (!name || !role) return null;
  return (
    <span className="company-switcher-note">
      {name} · {USER_ROLE_LABELS[role]}
    </span>
  );
}

const Navigation = memo(function Navigation({
  onNavigate,
  id,
  collapsed = false,
  whatsapp = false,
  downloads = false,
}: {
  onNavigate?: () => void;
  id: string;
  /** True on the collapsed wide icon rail, where rows show tooltips. */
  collapsed?: boolean;
  /** Desktop wide sidebar: offer the WhatsApp work tab in the menu. */
  whatsapp?: boolean;
  /** Wide plain-browser sidebar: offer Download app at the end of Manage. */
  downloads?: boolean;
}) {
  const user = useAuth((state) => state.user);
  const sections = useMemo(
    () => sectionsFor(user, { downloads }),
    [user, downloads],
  );
  return (
    <nav id={id} aria-label="Main navigation" className="shell-navigation">
      {sections.map((section, index) => (
        <div key={section.title} className="shell-nav-section">
          <p className="shell-section-label">{section.title}</p>
          <div className="shell-nav-list">
            <RouteLinks
              routes={section.items}
              onNavigate={onNavigate}
              collapsed={collapsed}
            />
            {whatsapp && index === 0 && (
              <WhatsAppNavLink collapsed={collapsed} onNavigate={onNavigate} />
            )}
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
    // previous session's place. The column widths a register painted belong to
    // that scope too, so the next company measures its own.
    clearWorkLayerScrollOffsets();
    clearLoadedShape();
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
 * Owns the work-tab bookkeeping for the shell's workspace region: the
 * empty-workspace reset on mount and the route-to-tab sync. It hands the visible tabs to the chrome that renders
 * them. Keyed remounting (a company switch on a wide layout) starts an empty
 * workspace exactly like a fresh shell, while the chrome around the region
 * keeps its mount.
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
  const workTabs = useCurrentWorkTabs(enabled, wide);
  return <>{children(workTabs)}</>;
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
    if (workTabs.permitted) {
      if (!activeTab || isWhatsAppTab(activeTab)) return null;
      return { ...activeTab, path: phonePath, href: currentHref };
    }
    return { id: `phone:${phonePath}`, path: phonePath, href: currentHref };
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

/**
 * The phone's top-left navigation circle. It is fixed inside the page column:
 * at rest that is the window's corner, and while the drawer opens the column's
 * own transform carries it away with the rest of the page.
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
      data-search-open={searchOpen ? "true" : undefined}
      inert={searchOpen || undefined}
      aria-hidden={searchOpen ? "true" : undefined}
    >
      {drawer && handle ? (
        <drawer.Drawer.Trigger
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
        </drawer.Drawer.Trigger>
      ) : (
        <Button
          ref={menuRef}
          variant="outline"
          size="icon"
          shape="circle"
          className="mobile-shell-circle mobile-nav-trigger"
          aria-label="Open navigation"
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
  backRef,
  forceMenu,
}: {
  /** The Back circle that owns the corner the navigation circle leaves. */
  backRef: RefObject<HTMLButtonElement | null>;
  /** The Calculator page takes that corner over, so this slot stays empty. */
  forceMenu: boolean;
}) {
  const backAction = useShellBack();
  return backAction && !forceMenu ? (
    <BackButton
      ref={backRef}
      label={backAction.label}
      className="mobile-shell-circle"
      disabled={backAction.disabled}
      onClick={backAction.onBack}
    />
  ) : (
    <span aria-hidden="true" />
  );
}

/** The corner glyph that just left, held on screen for one cross-fade. */
type LeavingGlyph = {
  /** Which glyph left: the navigation pair or the calculator pair. */
  glyph: "menu" | "back" | "calculator" | "close";
  /** The edge the corner sits on, so one layer serves both circles. */
  edge: "start" | "end";
  /** Bumped per swap, so two swaps in a row restart the animation. */
  id: number;
};

/**
 * The decorative copy of the glyph that just left a phone corner circle, so the
 * outgoing and incoming glyphs cross-fade over one another instead of the
 * circle standing empty for the length of the entry animation. It paints in the
 * same fixed spot as the real circle and takes no pointer, name or focus: the
 * incoming button owns all three from its first frame.
 */
function LeavingGlyphLayer({ leaving }: { leaving: LeavingGlyph | null }) {
  if (!leaving) return null;
  return (
    <span
      key={leaving.id}
      className="mobile-glyph-cross"
      data-edge={leaving.edge}
      aria-hidden="true"
      style={noDragStyle}
    >
      {leaving.glyph === "menu" ? (
        <SidebarIcon />
      ) : leaving.glyph === "back" ? (
        <ChevronLeft className="-translate-x-px" aria-hidden />
      ) : leaving.glyph === "calculator" ? (
        <Calculator aria-hidden />
      ) : (
        <X aria-hidden />
      )}
    </span>
  );
}

/** Frames of slack past the leave animation, so the glyph never blinks back
 * for a render before its own CSS animation has finished. */
const LEAVING_GLYPH_SLACK_MS = 60;

/**
 * Keeps one leaving glyph on screen for the swap that just happened, and
 * retires it on the frame its animation ends. The timer is the fallback for a
 * window that never reports the animation end.
 */
function useLeavingGlyph(): {
  leaving: LeavingGlyph | null;
  show: (glyph: LeavingGlyph["glyph"], edge: LeavingGlyph["edge"]) => void;
} {
  const [leaving, setLeaving] = useState<LeavingGlyph | null>(null);
  const sequence = useRef(0);
  const timer = useRef(0);
  const show = useCallback(
    (glyph: LeavingGlyph["glyph"], edge: LeavingGlyph["edge"]) => {
      sequence.current += 1;
      setLeaving({ glyph, edge, id: sequence.current });
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(
        () => setLeaving(null),
        // The glyph's own leave animation runs on the shared enter timing, so
        // the fallback follows that token instead of a second hardcoded number
        // that drifts from it. Under reduced motion the animation is gone and
        // the glyph retires on the slack alone.
        getMotionTiming("enter").duration + LEAVING_GLYPH_SLACK_MS,
      );
    },
    [],
  );
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { leaving, show };
}

/**
 * The phone's top-left corner wears one circle at a time: the navigation
 * button on the register and the top-level pages, and a work page's Back
 * button inside a page or a Settings section. Both real buttons keep their
 * name, their `aria-expanded` and their focus treatment, and exactly one of
 * them is ever mounted; this cross-morphs the pair, so the swap reads as one
 * control changing shape instead of two teleporting. It lives in its own
 * component so the Back action never re-renders the shell for it.
 */
function PhoneStartGlyphMorph({
  phone,
  menuRef,
  backRef,
  forceMenu,
}: {
  phone: boolean;
  menuRef: RefObject<HTMLButtonElement | null>;
  backRef: RefObject<HTMLButtonElement | null>;
  forceMenu: boolean;
}) {
  const backAction = useShellBack();
  const kind: "menu" | "back" | null = !phone
    ? null
    : backAction && !forceMenu
      ? "back"
      : "menu";
  const shown = useRef<"menu" | "back" | null>(null);
  const glyphRef = useRef<Animation | null>(null);
  const { leaving, show } = useLeavingGlyph();
  useLayoutEffect(() => {
    const previous = shown.current;
    shown.current = kind;
    // A first mount, a page that arrives with no corner to hand over and a
    // crossing of the 768px breakpoint all start from `null`: none of them is
    // a swap between the two circles, so none of them animates a glyph.
    if (previous === null || kind === null || previous === kind) return;
    const incoming = (
      kind === "back" ? backRef : menuRef
    ).current?.querySelector("svg");
    const timing = getMotionTiming("enter");
    // Reduced motion reports a zero duration, which leaves a straight cut.
    if (!incoming || timing.duration === 0) return;
    if (typeof incoming.animate !== "function") return;
    glyphRef.current?.cancel();
    // The outgoing glyph stays painted under the incoming one for the same
    // beat, so the circle never shows an empty centre mid-swap.
    show(previous, "start");
    // The glyph arrives from the side it came from: a Back circle slides in
    // from the end of the row, the navigation circle from the start of it.
    const travel = kind === "back" ? 4 : -4;
    const motion = incoming.animate(
      [
        { opacity: 0, transform: `translate3d(${travel}px, 0, 0) scale(0.76)` },
        { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
      ],
      timing,
    );
    glyphRef.current = motion;
    const clear = () => {
      if (glyphRef.current === motion) glyphRef.current = null;
    };
    void motion.finished.then(clear, clear);
  }, [kind, backRef, menuRef, show]);
  // No `fill: forwards` anywhere: the glyph settles on its own resting
  // transform and the circle's frame never carries one, while the chevron's
  // optical shift rides `translate` rather than `transform` and stays intact.
  useLayoutEffect(
    () => () => {
      glyphRef.current?.cancel();
      glyphRef.current = null;
    },
    [],
  );
  return <LeavingGlyphLayer leaving={leaving} />;
}

/**
 * The phone's top-right circle keeps one steady frame while the glyph inside it
 * changes hands: `Calculator` while the page is closed, `X` while it is open.
 * Both glyphs take the swap together, so the circle a thumb is already on never
 * moves and never empties, and a first mount, a breakpoint switch or reduced
 * motion cuts straight to it.
 */
function CalculatorTriggerGlyphMorph({
  phone,
  open,
  triggerRef,
}: {
  phone: boolean;
  open: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const shown = useRef<boolean | null>(null);
  const glyphRef = useRef<Animation | null>(null);
  const { leaving, show } = useLeavingGlyph();
  useLayoutEffect(() => {
    const previous = shown.current;
    shown.current = open;
    if (!phone || previous === null || previous === open) return;
    const incoming = triggerRef.current?.querySelector("svg");
    const timing = getMotionTiming("enter");
    // Reduced motion reports a zero duration, which leaves a straight cut.
    if (!incoming || timing.duration === 0) return;
    if (typeof incoming.animate !== "function") return;
    glyphRef.current?.cancel();
    show(previous ? "close" : "calculator", "end");
    // Both glyphs cross-fade in place, so the pair reads as one control
    // changing purpose without a sideways slide.
    const motion = incoming.animate(
      [
        { opacity: 0, transform: "scale(0.76)" },
        { opacity: 1, transform: "scale(1)" },
      ],
      timing,
    );
    glyphRef.current = motion;
    const clear = () => {
      if (glyphRef.current === motion) glyphRef.current = null;
    };
    void motion.finished.then(clear, clear);
  }, [phone, open, triggerRef, show]);
  useLayoutEffect(
    () => () => {
      glyphRef.current?.cancel();
      glyphRef.current = null;
    },
    [],
  );
  return <LeavingGlyphLayer leaving={leaving} />;
}

function setBoolAttr(element: HTMLElement | null, name: string, on: boolean) {
  if (!element) return;
  if (on) {
    if (element.getAttribute(name) !== "true")
      element.setAttribute(name, "true");
  } else if (element.hasAttribute(name)) {
    element.removeAttribute(name);
  }
}

/** The menu under the page, which comes forward with the finger. */
const DRAWER_BODY_SELECTOR = ".shell-drawer-body";
const DRAWER_REVEAL_VAR = "--drawer-reveal";
type DrawerPopupSyncSnapshot = {
  open: boolean;
  transitionStatus: DrawerPopupState["transitionStatus"];
  swiping: boolean;
};

type DrawerSyncState = {
  popupOpen: boolean;
  transitionStatus: DrawerPopupState["transitionStatus"];
  popupSwiping: boolean;
  swipeAreaSwiping: boolean;
  indentActive: boolean;
  moving: boolean;
};

function DrawerIndentStateSync({
  active,
  onSync,
}: {
  active: boolean;
  onSync: (active: boolean) => void;
}) {
  useLayoutEffect(() => {
    onSync(active);
  }, [active, onSync]);
  useLayoutEffect(() => () => onSync(false), [onSync]);
  return null;
}

function DrawerSwipeAreaStateSync({
  swiping,
  onSync,
}: {
  swiping: boolean;
  onSync: (swiping: boolean) => void;
}) {
  useLayoutEffect(() => {
    onSync(swiping);
  }, [swiping, onSync]);
  useLayoutEffect(() => () => onSync(false), [onSync]);
  return null;
}

function DrawerPopupStateSync({
  open,
  transitionStatus,
  swiping,
  onSync,
}: DrawerPopupSyncSnapshot & {
  onSync: (snapshot: DrawerPopupSyncSnapshot) => void;
}) {
  useLayoutEffect(() => {
    onSync({ open, transitionStatus, swiping });
  }, [open, transitionStatus, swiping, onSync]);
  useLayoutEffect(
    () => () =>
      onSync({ open: false, transitionStatus: undefined, swiping: false }),
    [onSync],
  );
  return null;
}

/**
 * Mirrors whether a work page Back action owns the phone header corner onto
 * `.shell-nav-drawer[data-has-back="true"]`, replacing `body:not(:has(.mobile-nav-host))`
 * without subscribing `Shell` to `useShellBack`.
 */
function DrawerBackFlagSync({
  drawerRef,
}: {
  drawerRef: RefObject<HTMLDivElement | null>;
}) {
  const hasBack = Boolean(useShellBack());
  useLayoutEffect(() => {
    setBoolAttr(drawerRef.current, "data-has-back", hasBack);
  }, [drawerRef, hasBack]);
  return null;
}

/** The first visible sticky action bar a phone page holds, if any. */
function visibleWorkPageActions(
  container: HTMLElement | null,
): HTMLElement | null {
  if (!container) return null;
  for (const bar of container.querySelectorAll<HTMLElement>(
    ".work-page-actions",
  )) {
    if (bar.closest("[hidden], [inert], .shell-page-exit") === null) return bar;
  }
  return null;
}

/** The first visible wide heading whose own actions make it sticky. */
function visibleWorkPageHeading(
  container: HTMLElement | null,
): HTMLElement | null {
  if (!container) return null;
  for (const heading of container.querySelectorAll<HTMLElement>(
    '.work-page-heading[data-work-page-actions="true"]',
  )) {
    if (heading.closest("[hidden], [inert], .shell-page-exit") === null)
      return heading;
  }
  return null;
}

/** How close to the bottom edge a docked action bar has to sit. */
const WORK_ACTIONS_PINNED_SLACK = 8;

/** True when the page column holds receipt cards or a register loading frame:
 *  the shapes that need the floating action's clearance. */
function hasRegisterContent(container: HTMLElement | null): boolean {
  return container?.querySelector(".receipt-cards, .register-loading") !== null;
}

/**
 * Mirrors the visible page's sticky action bar onto the shell: on phone, one
 * attribute on `.app-shell-col` and the shell root says a bar is on screen, and
 * one says whether it is really docked at the bottom edge, which is what makes
 * it collide with the floating Search circle. On wide, a ResizeObserver follows
 * the visible action-bearing heading and publishes its border-box height as
 * `--work-heading-h`, which every wide scroller reads for its top clearance.
 * The component lives outside the page tree, so page navigation never
 * re-renders `Shell`, and no ancestor `:has()` sweep is needed.
 */
function PhoneWorkActionsSync({
  phone,
  tabbed,
  rootRef,
  pageRef,
  scrollRef,
  deferredHref,
  companySwitches,
}: {
  phone: boolean;
  tabbed: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  pageRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  deferredHref: string;
  companySwitches: number;
}) {
  // Run synchronous sync before paint on client navigation when the shell refs
  // are already attached, avoiding a 1-frame flash of the bottom search circle.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const column = pageRef.current;
    const container = scrollRef.current;
    if (!root || !column || !container) return;
    const bar = visibleWorkPageActions(container);
    if (phone) {
      root.style.removeProperty("--work-heading-h");
      setBoolAttr(column, "data-work-actions", bar !== null);
      setBoolAttr(root, "data-work-actions", bar !== null);
      setBoolAttr(column, "data-register", hasRegisterContent(container));
    } else {
      const heading = visibleWorkPageHeading(container);
      if (heading) {
        root.style.setProperty(
          "--work-heading-h",
          `${heading.getBoundingClientRect().height}px`,
        );
      } else root.style.removeProperty("--work-heading-h");
      if (!tabbed) setBoolAttr(container, "data-work-actions", bar !== null);
    }
  }, [
    phone,
    tabbed,
    rootRef,
    deferredHref,
    companySwitches,
    pageRef,
    scrollRef,
  ]);

  // Attach observers after mount commit. An outer Suspense boundary can leave
  // the refs unset during the first effect pass, so retry only that attachment
  // on the next frame instead of leaving the sticky heading unmeasured.
  useEffect(() => {
    let attachFrame: number | null = null;
    let disconnect: (() => void) | null = null;
    const attach = () => {
      const root = rootRef.current;
      const column = pageRef.current;
      const container = scrollRef.current;
      if (!root || !column || !container) {
        attachFrame = requestAnimationFrame(attach);
        return;
      }
      attachFrame = null;
      let bar: HTMLElement | null = null;
      let heading: HTMLElement | null = null;
      const measureHeading = () => {
        if (
          phone ||
          heading === null ||
          !heading.isConnected ||
          heading.closest("[hidden], [inert], .shell-page-exit") !== null
        ) {
          root.style.removeProperty("--work-heading-h");
          return;
        }
        root.style.setProperty(
          "--work-heading-h",
          `${heading.getBoundingClientRect().height}px`,
        );
      };
      const syncHeading = () => {
        const next = phone ? null : visibleWorkPageHeading(container);
        if (next !== heading) {
          headingResize.disconnect();
          heading = next;
          if (heading) headingResize.observe(heading);
        }
        measureHeading();
      };
      const headingResize = new ResizeObserver(measureHeading);
      // One rect read per coalesced frame, and only while a bar exists: the bar
      // is sticky, so its own edge is the answer for both the docked state and
      // the bottom padding the page reserves for it. The keyboard's visible edge
      // comes from the shared store, because a keyboard that resized the layout
      // keeps `--keyboard-inset` at 0 while moving the visible bottom up.
      const pinnedFrame = createLayoutFrame(() => {
        const pinned =
          bar !== null &&
          bar.getBoundingClientRect().bottom >=
            getKeyboardInsetState().visibleBottom - WORK_ACTIONS_PINNED_SLACK;
        setBoolAttr(column, "data-work-actions-pinned", pinned);
        // The floating Search circle is a sibling of the page column, so the one
        // attribute it answers to is written on the shell root instead of an
        // ancestor `:has()` scan.
        setBoolAttr(root, "data-work-actions-pinned", pinned);
      });
      const sync = () => {
        bar = visibleWorkPageActions(container);
        if (phone) {
          setBoolAttr(column, "data-work-actions", bar !== null);
          // The Search circle and the floating action are siblings of the page
          // column, so the one attribute they answer to is written on the shell
          // root as well, and no ancestor `:has()` scan is needed.
          setBoolAttr(root, "data-work-actions", bar !== null);
          setBoolAttr(column, "data-register", hasRegisterContent(container));
          pinnedFrame.schedule();
        } else {
          if (!tabbed)
            setBoolAttr(container, "data-work-actions", bar !== null);
        }
        syncHeading();
      };
      sync();
      // A work page can reveal its action bar once async record data loads,
      // which resizes `.shell-main` / `.shell-page-stage` before paint while
      // keeping register scrolling free of observer callbacks.
      const resize = new ResizeObserver(sync);
      const main = container.firstElementChild;
      if (main) resize.observe(main);
      const stage = container.querySelector(".shell-page-stage");
      if (stage && stage !== main) resize.observe(stage);
      // Fixed-height tab stages do not resize when their lazy work page mounts.
      // Watch DOM insertions only, never scroll or style mutations. Matching a
      // replacement heading also matters when loading resolves to a real record.
      // `sync` is a no-op whenever the visible heading has not changed.
      const headingMount = phone
        ? null
        : new MutationObserver(() => {
            if (visibleWorkPageHeading(container) === heading) return;
            sync();
          });
      headingMount?.observe(stage ?? container, {
        childList: true,
        subtree: true,
      });
      // The docked state moves with the scroll, so it is sampled through the
      // shared layout frame instead of inside the scroll event.
      if (phone) {
        container.addEventListener("scroll", pinnedFrame.schedule, {
          passive: true,
        });
      }
      // The keyboard moves the visible bottom without a scroll or a resize of
      // the page column, so the pinned check follows the shared store too.
      const unsubscribeKeyboard = phone
        ? subscribeKeyboardInsetState(pinnedFrame.schedule)
        : null;
      disconnect = () => {
        resize.disconnect();
        headingResize.disconnect();
        headingMount?.disconnect();
        root.style.removeProperty("--work-heading-h");
        container.removeEventListener("scroll", pinnedFrame.schedule);
        pinnedFrame.cancel();
        unsubscribeKeyboard?.();
        if (phone) {
          delete column.dataset.workActions;
          delete column.dataset.workActionsPinned;
          delete column.dataset.register;
          delete root.dataset.workActions;
          delete root.dataset.workActionsPinned;
        }
        delete container.dataset.workActions;
      };
    };
    attach();
    return () => {
      if (attachFrame !== null) cancelAnimationFrame(attachFrame);
      disconnect?.();
    };
  }, [
    phone,
    tabbed,
    rootRef,
    deferredHref,
    companySwitches,
    pageRef,
    scrollRef,
  ]);
  return null;
}

/**
 * Mirrors the phone floating action's presence onto the page column.
 *
 * The action portals into `.mobile-primary-action-host`, a slot that follows the
 * column so the drawer's transform never carries it, which also means no rule
 * below the column can select the action and its page together. The shell
 * states the fact on the column as `data-page-action`, beside the `data-work-`
 * attributes it already writes there, and the page's own clearance rule in
 * `shell.css` reads it instead of a sibling `:has()` sweep. The slot gains and
 * loses its child in its own commit, so the attribute follows a child-list
 * observer on that one node rather than a render dependency.
 */
function PhonePageActionSync({
  phone,
  rootRef,
  pageRef,
}: {
  phone: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  pageRef: RefObject<HTMLDivElement | null>;
}) {
  /** The slot and column the observer watches, once both refs are attached. */
  const tracked = useRef<{
    host: HTMLElement;
    column: HTMLElement;
    observer: MutationObserver;
  } | null>(null);
  const attach = useCallback(() => {
    const root = rootRef.current;
    const column = pageRef.current;
    if (!phone || !root || !column) return;
    const host = root.querySelector<HTMLElement>(".mobile-primary-action-host");
    if (!host) return;
    const publish = () => {
      setBoolAttr(column, "data-page-action", host.childElementCount > 0);
    };
    publish();
    const current = tracked.current;
    if (current?.host === host && current.column === column) return;
    current?.observer.disconnect();
    const observer = new MutationObserver(publish);
    observer.observe(host, { childList: true });
    tracked.current = { host, column, observer };
  }, [phone, rootRef, pageRef]);
  // The layout pass covers a client navigation, where the refs are attached by
  // the time the shell's effects run. A shell that boots behind an outer
  // Suspense boundary still has them empty here, so the mount effect below
  // attaches on the commit that fills them.
  useLayoutEffect(attach);
  useEffect(attach, [attach]);
  // The observer never outlives the shell that attached it.
  useLayoutEffect(
    () => () => {
      tracked.current?.observer.disconnect();
      tracked.current = null;
    },
    [],
  );
  return null;
}

/**
 * Mirrors the phone Filter / Sort circle's presence onto the shell root and
 * the page column, the same way `PhonePageActionSync` mirrors the floating
 * action.
 *
 * The circle portals into `.mobile-filter-action-host`, a slot that follows
 * the column so the drawer's transform never carries it, which also means no
 * rule below the column can select the circle and its page together. The shell
 * states the fact as `data-filter-action` on both the root and the column, and
 * `screens.css` reads it to reserve room for the bottom-left Filter / Sort
 * circle in the floating action's `--fab-max-w`, so the expanded capsule never
 * slides under it. Screens with no register (Home) never mount a circle and
 * keep the full-width capsule formula. The slot gains and loses its
 * child in its own commit, so the attribute follows a child-list observer on
 * that one node rather than a render dependency.
 */
function PhoneFilterActionSync({
  phone,
  rootRef,
  pageRef,
}: {
  phone: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  pageRef: RefObject<HTMLDivElement | null>;
}) {
  /** The slot, root and column the observer watches, once refs are attached. */
  const tracked = useRef<{
    host: HTMLElement;
    root: HTMLElement;
    column: HTMLElement;
    observer: MutationObserver;
  } | null>(null);
  const attach = useCallback(() => {
    const root = rootRef.current;
    const column = pageRef.current;
    if (!phone || !root || !column) {
      // A phone-to-wide resize or a detached ref must not leave the observer
      // or its attributes behind on the wide shell.
      const current = tracked.current;
      if (current) {
        current.observer.disconnect();
        tracked.current = null;
        setBoolAttr(current.root, "data-filter-action", false);
        setBoolAttr(current.column, "data-filter-action", false);
      }
      return;
    }
    const host = root.querySelector<HTMLElement>(".mobile-filter-action-host");
    if (!host) return;
    const publish = () => {
      const present = host.childElementCount > 0;
      setBoolAttr(root, "data-filter-action", present);
      setBoolAttr(column, "data-filter-action", present);
    };
    publish();
    const current = tracked.current;
    if (
      current?.host === host &&
      current.root === root &&
      current.column === column
    ) {
      return;
    }
    current?.observer.disconnect();
    const observer = new MutationObserver(publish);
    observer.observe(host, { childList: true });
    tracked.current = { host, root, column, observer };
  }, [phone, rootRef, pageRef]);
  // The layout pass covers a client navigation, where the refs are attached by
  // the time the shell's effects run. A shell that boots behind an outer
  // Suspense boundary still has them empty here, so the mount effect below
  // attaches on the commit that fills them.
  useLayoutEffect(attach);
  useEffect(attach, [attach]);
  // The observer never outlives the shell that attached it.
  useLayoutEffect(
    () => () => {
      tracked.current?.observer.disconnect();
      tracked.current = null;
    },
    [],
  );
  return null;
}

/**
 * Mirrors the phone More circle's presence onto the shell root and the page
 * column, the same way `PhoneFilterActionSync` mirrors the Filter / Sort
 * circle. `screens.css` reads `data-more-action` to reserve room for the More
 * circle in the floating action's `--fab-max-w`, so a long capsule label can
 * never push More onto the Filter circle. The More circle portals into
 * `.mobile-primary-action-host` beside the capsule, so the attribute follows a
 * child-list observer on that one node and covers both the real More menu and
 * the boot frame's disabled More circle.
 */
function PhoneMoreActionSync({
  phone,
  rootRef,
  pageRef,
}: {
  phone: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  pageRef: RefObject<HTMLDivElement | null>;
}) {
  const tracked = useRef<{
    host: HTMLElement;
    root: HTMLElement;
    column: HTMLElement;
    observer: MutationObserver;
  } | null>(null);
  const attach = useCallback(() => {
    const root = rootRef.current;
    const column = pageRef.current;
    if (!phone || !root || !column) {
      const current = tracked.current;
      if (current) {
        current.observer.disconnect();
        tracked.current = null;
        setBoolAttr(current.root, "data-more-action", false);
        setBoolAttr(current.column, "data-more-action", false);
      }
      return;
    }
    const host = root.querySelector<HTMLElement>(".mobile-primary-action-host");
    if (!host) return;
    const publish = () => {
      const present = host.querySelector(".more-menu-fab") !== null;
      setBoolAttr(root, "data-more-action", present);
      setBoolAttr(column, "data-more-action", present);
    };
    publish();
    const current = tracked.current;
    if (
      current?.host === host &&
      current.root === root &&
      current.column === column
    ) {
      return;
    }
    current?.observer.disconnect();
    const observer = new MutationObserver(publish);
    observer.observe(host, { childList: true });
    tracked.current = { host, root, column, observer };
  }, [phone, rootRef, pageRef]);
  useLayoutEffect(attach);
  useEffect(attach, [attach]);
  useLayoutEffect(
    () => () => {
      tracked.current?.observer.disconnect();
      tracked.current = null;
    },
    [],
  );
  return null;
}

/** How far a finger travels before the page decides which way it is going. */
const PAGE_SWIPE_SLOP = 8;
/** The side a swipe has to start from. It reaches past the strip that Android's
 *  own Back gesture takes, so a thumb always finds it. */
const PAGE_SWIPE_SIDE = 44;

/** True where a sideways drag already has a job of its own. */
function ownsSidewaysDrag(target: EventTarget | null, page: HTMLElement) {
  if (!(target instanceof Element)) return true;
  if (target.closest('input, textarea, [contenteditable="true"]')) return true;
  for (
    let node: Element | null = target;
    node && node !== page;
    node = node.parentElement
  ) {
    // A strip that is already scrolled takes the drag back to its start first.
    if (node.scrollLeft > 0) return true;
  }
  return false;
}

/**
 * Opens the menu from a right swipe that starts at the left side of the page.
 * The page watches the finger and, once the drag is clearly sideways, replays it
 * on the drawer's own swipe area. Taps on whatever sits at that side still work.
 */
function PageSwipe({
  pageRef,
  areaRef,
}: {
  pageRef: RefObject<HTMLDivElement | null>;
  areaRef: RefObject<HTMLDivElement | null>;
}) {
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    let start: Touch | null = null;
    let handedOver = false;
    const replay = (type: string, touch: Touch) => {
      const area = areaRef.current;
      if (!area) return;
      const copy = new Touch({
        identifier: touch.identifier,
        target: area,
        clientX: touch.clientX,
        clientY: touch.clientY,
      });
      const live = type === "touchend" || type === "touchcancel" ? [] : [copy];
      area.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          cancelable: true,
          touches: live,
          targetTouches: live,
          changedTouches: [copy],
        }),
      );
    };
    const onStart = (event: TouchEvent) => {
      handedOver = false;
      start =
        event.touches.length === 1 &&
        (event.touches[0]?.clientX ?? Infinity) <= PAGE_SWIPE_SIDE &&
        !page.hasAttribute("data-active") &&
        !event.defaultPrevented &&
        !ownsSidewaysDrag(event.target, page)
          ? (event.touches[0] ?? null)
          : null;
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch) return;
      if (!handedOver) {
        const dx = touch.clientX - start.clientX;
        const dy = Math.abs(touch.clientY - start.clientY);
        if (Math.max(Math.abs(dx), dy) < PAGE_SWIPE_SLOP) return;
        // Up, down or left belongs to the page; the browser may also have
        // started scrolling already, and then the move cannot be taken over.
        if (dx < dy * 1.5 || !event.cancelable) {
          start = null;
          return;
        }
        handedOver = true;
        // From here, not from the first touch, so the card never jumps.
        replay("touchstart", touch);
      }
      event.preventDefault();
      replay("touchmove", touch);
    };
    const onEnd = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      if (handedOver && touch) {
        // The finger moved the page, so its release is not a tap.
        if (event.cancelable) event.preventDefault();
        replay(event.type, touch);
      }
      start = null;
      handedOver = false;
    };
    page.addEventListener("touchstart", onStart, { passive: true });
    page.addEventListener("touchmove", onMove, { passive: false });
    page.addEventListener("touchend", onEnd);
    page.addEventListener("touchcancel", onEnd);
    return () => {
      page.removeEventListener("touchstart", onStart);
      page.removeEventListener("touchmove", onMove);
      page.removeEventListener("touchend", onEnd);
      page.removeEventListener("touchcancel", onEnd);
    };
  }, [pageRef, areaRef]);
  return null;
}

function NavigationSwipeArea({
  drawer,
  modal,
  areaRef,
  onSwipingChange,
}: {
  drawer: DrawerModule;
  modal: boolean;
  /** Lets the shell hear the finger leave, which no transition reports. */
  areaRef: RefObject<HTMLDivElement | null>;
  onSwipingChange: (swiping: boolean) => void;
}) {
  const backAction = useShellBack();
  const renderSwipeArea = useCallback(
    (props: HTMLAttributes<HTMLElement>, state: DrawerSwipeAreaState) => (
      <div {...props}>
        <DrawerSwipeAreaStateSync
          swiping={state.swiping}
          onSync={onSwipingChange}
        />
      </div>
    ),
    [onSwipingChange],
  );
  return (
    <drawer.Drawer.SwipeArea
      ref={areaRef}
      className="shell-nav-swipe-area"
      disabled={!modal || Boolean(backAction)}
      aria-hidden="true"
      render={renderSwipeArea}
    />
  );
}

function Shell({
  children,
  renderPage,
  primaryActionHostRef,
  filterActionHostRef,
  workspacePhone,
  companySwitches,
  calculatorOpen,
  onCalculatorOpenChange,
}: AppShellProps & {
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
  const calculatorTriggerRef = useRef<HTMLButtonElement>(null);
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
    const root = rootRef.current;
    if (root) root.setAttribute("data-calculator-swap", "true");
    document.documentElement.setAttribute("data-calculator-swap", "true");
    if (swapFrameRef.current) cancelAnimationFrame(swapFrameRef.current);
    // Hold the swap flag across commit and first painted frame so swapping
    // sides is one clean cut with no slide or page bounce.
    swapFrameRef.current = requestAnimationFrame(() => {
      swapFrameRef.current = requestAnimationFrame(() => {
        swapFrameRef.current = 0;
        rootRef.current?.removeAttribute("data-calculator-swap");
        document.documentElement.removeAttribute("data-calculator-swap");
      });
    });
    setCalculatorSide(next);
  }, [calculatorSide, setCalculatorSide]);
  // Warm the wide Search dialog and the Calculator presentation this shell
  // opens once the page is idle, so the first open does not wait on a lazy
  // chunk download. Phone Search lives in the shell bundle already.
  useEffect(() => {
    const warm = () => {
      if (!phone) preloadSearchDialog();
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
    const fallbackTrigger = () => {
      if (trigger) return trigger;
      // Phone returns focus to the Menu circle; wide keeps its sidebar trigger.
      const candidates = [
        document.querySelector<HTMLElement>(".shell-search-trigger"),
        document.querySelector<HTMLElement>(
          '.mobile-shell-circle[aria-label="Open navigation"]',
        ),
      ];
      return (
        trigger ??
        candidates.find(
          (element) =>
            element instanceof HTMLElement &&
            element.isConnected &&
            element.getClientRects().length > 0 &&
            element.closest("[hidden], [inert]") === null &&
            getComputedStyle(element).visibility !== "hidden",
        ) ??
        null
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
  const deferredHref = useDeferredValue(workspaceHref);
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
  const swipeAreaRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  /** Cached drawer width maintained by ResizeObserver so open/close paths skip offsetWidth reads. */
  const drawerWidthRef = useRef(0);
  /** True while `.app-shell-col`'s GPU transform transition is actively running. */
  const transformRunningRef = useRef(false);
  /** True while the menu's last close came from a swipe. */
  const closedBySwipeRef = useRef(false);
  /** Live phone drawer flags mirrored onto `.app-shell-root` and `.shell-nav-drawer` data attributes. */
  const drawerSyncRef = useRef<DrawerSyncState>({
    popupOpen: false,
    transitionStatus: undefined,
    popupSwiping: false,
    swipeAreaSwiping: false,
    indentActive: false,
    moving: false,
  });
  const syncDrawerDom = useCallback(() => {
    const root = rootRef.current;
    const drawer = drawerRef.current;
    const s = drawerSyncRef.current;
    const swipeMode = s.swipeAreaSwiping
      ? "opening"
      : s.popupSwiping
        ? "dismissing"
        : null;
    setBoolAttr(root, "data-drawer-open", s.popupOpen);
    setBoolAttr(root, "data-drawer-moving", s.moving);
    if (root) {
      if (swipeMode) {
        if (root.getAttribute("data-drawer-swiping") !== swipeMode) {
          root.setAttribute("data-drawer-swiping", swipeMode);
        }
      } else if (root.hasAttribute("data-drawer-swiping")) {
        root.removeAttribute("data-drawer-swiping");
        // The menu goes back to its tap states on the same frame.
        drawer
          ?.querySelector<HTMLElement>(DRAWER_BODY_SELECTOR)
          ?.style.removeProperty(DRAWER_REVEAL_VAR);
      }
    }
    const page = pageRef.current;
    page?.classList.toggle("drawer-moving", s.moving);
  }, []);
  // The drawer's own popup measures its height in a layout effect while it
  // opens, and that read has to lay the shell out. Writing the shell's flags
  // from the event handler put the whole shell's invalidation in front of that
  // read; the microtask below lands after the commit and still before the
  // first painted slide frame, so every frame looks the same and the layout
  // the popup forces only covers its own subtree.
  const drawerSyncQueued = useRef(false);
  const queueDrawerDom = useCallback(() => {
    const s = drawerSyncRef.current;
    // A finger owns the slide during a swipe and Base UI mirrors its progress
    // on the page in the same task, so the swipe flags keep a direct write.
    if (s.popupSwiping || s.swipeAreaSwiping) {
      syncDrawerDom();
      return;
    }
    if (drawerSyncQueued.current) return;
    drawerSyncQueued.current = true;
    queueMicrotask(() => {
      drawerSyncQueued.current = false;
      syncDrawerDom();
    });
  }, [syncDrawerDom]);
  const setDrawerMoving = useCallback(
    (moving: boolean) => {
      if (drawerSyncRef.current.moving === moving) return;
      drawerSyncRef.current.moving = moving;
      queueDrawerDom();
    },
    [queueDrawerDom],
  );
  const syncIndentState = useCallback(
    (active: boolean) => {
      // The page column stays a plain div across the lazy drawer load, so the
      // shell writes the indent's active flag itself instead of letting Base
      // UI's `Drawer.Indent` own the column element.
      const page = pageRef.current;
      if (page) page.toggleAttribute("data-active", active);
      if (drawerSyncRef.current.indentActive === active) return;
      drawerSyncRef.current.indentActive = active;
      queueDrawerDom();
    },
    [queueDrawerDom],
  );
  const syncSwipeAreaState = useCallback(
    (swiping: boolean) => {
      if (drawerSyncRef.current.swipeAreaSwiping === swiping) return;
      drawerSyncRef.current.swipeAreaSwiping = swiping;
      queueDrawerDom();
    },
    [queueDrawerDom],
  );
  const syncPopupState = useCallback(
    ({ open, transitionStatus, swiping }: DrawerPopupSyncSnapshot) => {
      const s = drawerSyncRef.current;
      if (
        s.popupOpen === open &&
        s.transitionStatus === transitionStatus &&
        s.popupSwiping === swiping
      ) {
        return;
      }
      s.popupOpen = open;
      s.transitionStatus = transitionStatus;
      s.popupSwiping = swiping;
      queueDrawerDom();
    },
    [queueDrawerDom],
  );
  const getDrawerWidth = useCallback(
    () => drawerWidthRef.current || (drawerRef.current?.offsetWidth ?? 0),
    [],
  );
  // The drawer's indent element is a hidden probe beside the drawer root, not
  // the page column itself: swapping the column from a div to `Drawer.Indent`
  // when the lazy drawer chunk lands remounted the whole page on a clean
  // wide-to-phone resize. The probe still receives Base UI's active flag and
  // swipe progress, and the shell mirrors both onto the stable column.
  const renderIndentProbe = useCallback(
    (props: HTMLAttributes<HTMLElement>, state: DrawerIndentState) => (
      <div {...props} className="drawer-indent-probe" hidden>
        <DrawerIndentStateSync active={state.active} onSync={syncIndentState} />
      </div>
    ),
    [syncIndentState],
  );
  // Native transition listeners on the page column: React's JSX typings omit
  // `transitionstart` and `transitioncancel`, and the column's own transform
  // transition is the one signal the drawer handoff reads.
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const onStart = (event: TransitionEvent) => {
      // `.app-shell-col` itself runs only `transform` during a drawer slide
      // (the corner caps and the shadow corners ride their own transitions as
      // descendants), so a starting transform on the column marks the page
      // moving without forcing a synchronous layout read.
      if (
        event.target === page &&
        event.propertyName === "transform" &&
        !reducedMotionList()?.matches
      ) {
        transformRunningRef.current = true;
        setDrawerMoving(true);
      }
    };
    const onEnd = (event: TransitionEvent) => {
      // A finished transform lands the page on one of its two rest positions -
      // the closed edge or the drawer's own width - so clearing the moving flag
      // completes the atomic handoff to the drawer Close circle and releases
      // the compositor layers. The caps and shadow corners land on the same
      // curve.
      if (event.target === page && event.propertyName === "transform") {
        transformRunningRef.current = false;
        setDrawerMoving(false);
      }
    };
    const onCancel = (event: TransitionEvent) => {
      // A cancelled transition was interrupted by a new transform: a swipe
      // that took over the page keeps its slide, a page still standing off its
      // closed edge is a frame away from its own closing slide, and every other
      // route to rest reports through `onOpenChangeComplete`.
      if (event.target !== page || event.propertyName !== "transform") return;
      transformRunningRef.current = false;
      if (
        drawerSyncRef.current.swipeAreaSwiping ||
        drawerSyncRef.current.popupSwiping
      ) {
        return;
      }
      const x = page.getBoundingClientRect().x;
      const drawerW = getDrawerWidth();
      const atFullWidth = drawerW > 0 && Math.abs(x - drawerW) <= 1;
      if (
        (drawerSyncRef.current.indentActive && atFullWidth) ||
        (!drawerSyncRef.current.indentActive && x <= 1)
      ) {
        setDrawerMoving(false);
      }
    };
    page.addEventListener("transitionstart", onStart);
    page.addEventListener("transitionend", onEnd);
    page.addEventListener("transitioncancel", onCancel);
    return () => {
      page.removeEventListener("transitionstart", onStart);
      page.removeEventListener("transitionend", onEnd);
      page.removeEventListener("transitioncancel", onCancel);
    };
  }, [getDrawerWidth, setDrawerMoving]);
  const renderDrawerPopup = useCallback(
    (props: HTMLAttributes<HTMLElement>, state: DrawerPopupState) => (
      <div {...props}>
        <DrawerPopupStateSync
          open={state.open}
          transitionStatus={state.transitionStatus}
          swiping={state.swiping}
          onSync={syncPopupState}
        />
        {props.children}
      </div>
    ),
    [syncPopupState],
  );
  /** The phone Back circle that takes the pinned corner inside a work page. */
  const backCircleRef = useRef<HTMLButtonElement>(null);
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

  // Fold the floating phone action into an icon circle on a deliberate downward
  // scroll, and unfold it on any upward move, near the top, or on a new route or
  // layer. Reduced motion removes the transition, never the state: this effect
  // reads no motion preference and writes the same fold either way, because the
  // stylesheet is what cuts the circle at once instead of animating its width.
  // Nothing here waits on an animation frame either: the one frame used below
  // only coalesces resize writes, which run under any motion preference.
  useEffect(() => {
    const root = rootRef.current;
    const container = scrollRef.current;
    if (!phone || !root || !container) return;
    // The fold belongs to the floating action, so it is written on the slot the
    // action is portaled into and no selector above that slot answers for it.
    // That slot is a sibling of the page column, so it is read from the shell
    // root instead of the column.
    const foldHost = root.querySelector<HTMLElement>(
      ".mobile-primary-action-host",
    );
    if (!foldHost) return;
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
      delete foldHost.dataset.scrollDirection;
    };

    const collapse = () => {
      folded = true;
      travel = 0;
      foldHost.dataset.scrollDirection = "down";
    };

    const checkUnfold = () => {
      if (container.scrollTop <= PRIMARY_ACTION_TOP || !canScroll) expand();
    };

    const onScroll = () => {
      const top = container.scrollTop;
      const delta = top - lastTop;
      lastTop = top;
      if (delta !== 0) {
        travel =
          Math.sign(delta) === Math.sign(travel) ? travel + delta : delta;
      }
      if (top <= PRIMARY_ACTION_TOP || !canScroll) {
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
    resize.observe(container);
    const main = container.firstElementChild;
    if (main) resize.observe(main, { box: "border-box" });
    const stage = container.querySelector(".shell-page-stage");
    if (stage && stage !== main) resize.observe(stage);
    return () => {
      container.removeEventListener("scroll", onScroll);
      resize.disconnect();
      layoutFrame.cancel();
      expand();
    };
    // The action slot sits outside the page region a company switch keys, so a
    // switch swaps the page under a slot that keeps its mount: this run clears
    // the fold and re-reads whether the new page can scroll. `workspaceKey`
    // covers the held form factor's remount, which rebuilds the slot and the
    // scroll container, and `deferredHref` the route swap, which swaps the
    // page under that same slot.
  }, [phone, workspaceKey, deferredHref, companySwitches]);

  const [phoneScrolled, setPhoneScrolled] = useState(false);
  useEffect(() => {
    if (!phone) {
      setPhoneScrolled(false);
      return;
    }
    const page = pageRef.current;
    const defaultScroller = scrollRef.current;
    let activeScroller: HTMLElement | null = null;
    const sync = () => {
      const next = (activeScroller?.scrollTop ?? 0) > 2;
      setPhoneScrolled((prev) => (prev === next ? prev : next));
    };
    const attach = (target: HTMLElement | null) => {
      if (activeScroller === target) {
        sync();
        return;
      }
      activeScroller?.removeEventListener("scroll", sync);
      activeScroller = target;
      activeScroller?.addEventListener("scroll", sync, { passive: true });
      sync();
    };

    if (!calculatorPageOpen) {
      attach(defaultScroller);
      return () => {
        activeScroller?.removeEventListener("scroll", sync);
      };
    }

    // Calculator lazy-loads inside `.app-shell-col`, so watch until its
    // `.calculator-page-stage` mounts if not yet in the DOM.
    const findCalculatorScroller = () =>
      page?.querySelector<HTMLElement>(".calculator-page-stage") ?? null;
    attach(findCalculatorScroller());
    if (activeScroller || !page) {
      return () => {
        activeScroller?.removeEventListener("scroll", sync);
      };
    }
    const observer = new MutationObserver(() => {
      const stage = findCalculatorScroller();
      if (!stage) return;
      attach(stage);
      observer.disconnect();
    });
    observer.observe(page, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      activeScroller?.removeEventListener("scroll", sync);
    };
  }, [phone, calculatorPageOpen, currentHref, companySwitches]);

  // The Calculator page is on screen from its first entry frame until its own
  // exit reports back. One attribute on the column says so, which is how the
  // phone hides the floating action and the bottom-left search circle without a
  // document-wide `:has()` scan. The attached column never sets it, because
  // the workspace beside it stays on screen and stays interactive.
  const calculatorPageMounted = calculatorMounted && !attachedCalculator;
  useLayoutEffect(() => {
    setBoolAttr(
      pageRef.current,
      "data-calculator-page-open",
      calculatorPageMounted,
    );
    // The floating action and the bottom-left search circle sit beside the page
    // column, so the same flag is mirrored on the shell root they do descend
    // from.
    setBoolAttr(
      rootRef.current,
      "data-calculator-page-open",
      calculatorPageMounted,
    );
  }, [calculatorPageMounted, workspaceKey]);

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
    const drawer = drawerRef.current;
    if (!phone || !drawer) {
      drawerWidthRef.current = 0;
      return;
    }
    const resize = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const width =
        entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
      if (width > 0) drawerWidthRef.current = width;
    });
    resize.observe(drawer);
    return () => {
      resize.disconnect();
      drawerWidthRef.current = 0;
    };
  }, [phone]);
  useEffect(() => {
    if (!phone) {
      drawerOpenRef.current = false;
      transformRunningRef.current = false;
      setDrawerMoving(false);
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
      if (reducedQuery.matches) {
        transformRunningRef.current = false;
        setDrawerMoving(false);
      }
    };
    reducedQuery.addEventListener("change", clearMoving);
    return () => reducedQuery.removeEventListener("change", clearMoving);
  }, [phone, setDrawerMoving]);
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
      const swiping =
        drawerSyncRef.current.swipeAreaSwiping ||
        drawerSyncRef.current.popupSwiping;
      if (!page || swiping) return;
      const x = page.getBoundingClientRect().x;
      const drawerW = getDrawerWidth();
      const atRest = drawerOpenRef.current
        ? drawerW > 0 && Math.abs(x - drawerW) <= 1
        : Math.abs(x) <= 1;
      if (atRest) setDrawerMoving(false);
    };
    const release = () => {
      // A plain tap on the edge reports the same end events, so the gesture has
      // to be the one asking: a live swipe, or a page still travelling.
      if (
        !drawerSyncRef.current.swipeAreaSwiping &&
        !drawerSyncRef.current.moving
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
  }, [phone, getDrawerWidth, setDrawerMoving]);
  // The menu under the page comes forward with the finger. Base UI registers its
  // swipe progress without inheritance, so it is mirrored onto the menu's own
  // body; `syncDrawerDom` clears it when the swipe flag drops.
  useEffect(() => {
    const page = pageRef.current;
    const root = rootRef.current;
    if (!phone || !page || !root) return;
    const mirror = () => {
      const swiping = root.getAttribute("data-drawer-swiping");
      if (!swiping) return;
      const progress = Number(
        page.style.getPropertyValue("--drawer-swipe-progress"),
      );
      if (!Number.isFinite(progress)) return;
      const scale = swiping === "opening" ? progress : 1 - progress;
      const value = `${Math.min(1, Math.max(0, scale))}`;
      drawerRef.current
        ?.querySelector<HTMLElement>(DRAWER_BODY_SELECTOR)
        ?.style.setProperty(DRAWER_REVEAL_VAR, value);
    };
    const observer = new MutationObserver(mirror);
    observer.observe(page, { attributes: true, attributeFilter: ["style"] });
    return () => {
      observer.disconnect();
    };
  }, [phone]);
  // Base UI's hidden indent probe carries the drawer's swipe progress on its
  // own style; copy it onto the stable page column so the slide and the corner
  // caps keep reading `--drawer-swipe-progress` from the column.
  useEffect(() => {
    if (!phone || !drawerModule) return;
    const page = pageRef.current;
    const probe = rootRef.current?.querySelector<HTMLElement>(
      ".drawer-indent-probe",
    );
    if (!page || !probe) return;
    const sync = () => {
      const value = probe.style.getPropertyValue("--drawer-swipe-progress");
      if (value) page.style.setProperty("--drawer-swipe-progress", value);
      else page.style.removeProperty("--drawer-swipe-progress");
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(probe, { attributes: true, attributeFilter: ["style"] });
    return () => {
      observer.disconnect();
      page.style.removeProperty("--drawer-swipe-progress");
    };
  }, [phone, drawerModule]);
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
      const allowTabbedTask =
        shortcut === "settings" && !phone && hasWorkTabs();
      if (
        blockWorkNavigation(
          allowTabbedTask ? { allowTabbedTask: true } : undefined,
        )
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

  return (
    <ShellContext.Provider value={true}>
      <SettingsReturnContext.Provider value={lastWorkHref.current}>
        <>
          <div
            ref={rootRef}
            data-sidebar={sidebarOpen ? "open" : "closed"}
            data-calculator-docked={calculatorJoined || undefined}
            data-calculator-side={calculatorSide}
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
                        <div className="shell-brand-wordmark">
                          <ThreadsWordmark />
                        </div>
                      </div>
                      <div
                        className="shell-sidebar-actions"
                        style={noDragStyle}
                      >
                        <Button
                          variant="ghost"
                          size="icon"
                          shape="control"
                          className="shell-search-trigger"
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
                          className="shell-sidebar-toggle"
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
              {calculatorMounted &&
                attachedCalculator &&
                calculatorSide === "left" && (
                  <LazyLoadBoundary
                    fallback={null}
                    onError={calculatorLoadFailed}
                  >
                    <Suspense fallback={null}>
                      <CalculatorDock
                        ref={calculatorDockRef}
                        side="left"
                        hasTopbar={hasTopbar}
                        open={calculatorOpen}
                        onMoveSide={moveCalculatorSide}
                        onClose={() => closeCalculator()}
                        shouldKeepJoined={shouldKeepJoined}
                      />
                    </Suspense>
                  </LazyLoadBoundary>
                )}
              {/* Outside the page column so its slide never carries the copy:
                  it paints the glyph that just left the corner under the one
                  that arrived, so no frame of the swap shows an empty circle. */}
              <PhoneStartGlyphMorph
                phone={phone}
                menuRef={menuRef}
                backRef={backCircleRef}
                forceMenu={calculatorPageOpen}
              />
              {/* The top-right circle's pair uses the same layer and the same
                  enter timing. */}
              <CalculatorTriggerGlyphMorph
                phone={phone}
                open={calculatorPageOpen}
                triggerRef={calculatorTriggerRef}
              />
              <div
                ref={pageRef}
                className="app-shell-col"
                data-topbar={hasTopbar ? "true" : undefined}
                onClickCapture={(event) => {
                  if (!event.currentTarget.hasAttribute("data-active")) return;
                  event.preventDefault();
                  event.stopPropagation();
                  navigationActionsRef.current?.close();
                }}
              >
                {/* First in the page column, so it is the first Tab stop and
                    lifts away with the page as one card. */}
                <PhoneNavigationTriggerHost
                  phone={phone}
                  drawer={drawerModule}
                  handle={navigationHandle}
                  menuRef={menuRef}
                  searchOpen={phone && Boolean(choice.current)}
                  forceMenu={calculatorPageOpen}
                  onOpen={openDrawer}
                />
                <PhoneWorkActionsSync
                  phone={phone}
                  tabbed={tabbed}
                  rootRef={rootRef}
                  pageRef={pageRef}
                  scrollRef={scrollRef}
                  deferredHref={deferredHref}
                  companySwitches={companySwitches}
                />
                <PhonePageActionSync
                  phone={phone}
                  rootRef={rootRef}
                  pageRef={pageRef}
                />
                <PhoneFilterActionSync
                  phone={phone}
                  rootRef={rootRef}
                  pageRef={pageRef}
                />
                <PhoneMoreActionSync
                  phone={phone}
                  rootRef={rootRef}
                  pageRef={pageRef}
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
                        data-scrolled={
                          phone && phoneScrolled ? "true" : "false"
                        }
                        data-search-open={
                          phone && choice.current ? "true" : undefined
                        }
                      >
                        <div
                          className="mobile-shell-header-backdrop"
                          aria-hidden="true"
                        />
                        <div
                          className="mobile-header-controls"
                          inert={phone && Boolean(choice.current)}
                          aria-hidden={
                            phone && Boolean(choice.current)
                              ? "true"
                              : undefined
                          }
                        >
                          <PhoneHeaderStartSlot
                            backRef={backCircleRef}
                            forceMenu={calculatorPageOpen}
                          />
                          <ScrolledPageTitle
                            active={phone}
                            pinnedTitle={
                              calculatorPageOpen ? "Calculator" : null
                            }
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
                              ref={calculatorTriggerRef}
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
                        inert={
                          calculatorPageMounted ||
                          (phone && Boolean(choice.current))
                        }
                        aria-hidden={
                          calculatorPageMounted || (phone && choice.current)
                            ? "true"
                            : undefined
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
                              inert={
                                tabbed && workspaceOccluded ? true : undefined
                              }
                              aria-hidden={
                                tabbed && workspaceOccluded ? "true" : undefined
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
                                hidden
                                inert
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
                {/* The floating controls are fixed inside the page column, so
                    they lift away with the card. Their order is the keyboard's:
                    Filter / Sort, then the primary action host. */}
                <div
                  ref={filterActionHostRef}
                  className="mobile-filter-action-host"
                  data-occluded={
                    phone && (Boolean(choice.current) || calculatorPageOpen)
                      ? "true"
                      : undefined
                  }
                  inert={
                    phone && (Boolean(choice.current) || calculatorPageOpen)
                  }
                  aria-hidden={
                    phone && (Boolean(choice.current) || calculatorPageOpen)
                      ? "true"
                      : undefined
                  }
                />
                <div
                  ref={primaryActionHostRef}
                  className="mobile-primary-action-host"
                  data-search-open={
                    phone && Boolean(choice.current) ? "true" : undefined
                  }
                  inert={
                    phone && (Boolean(choice.current) || calculatorPageOpen)
                  }
                  aria-hidden={
                    phone && (Boolean(choice.current) || calculatorPageOpen)
                      ? "true"
                      : undefined
                  }
                />
              </div>
              {/* Outside the page column, whose `z-index: 31` would trap the
                  phone Search page inside its stacking context and paint it
                  under the pinned circle (33) while the two morph past each
                  other. It reads only the choice scope and the stores, so the
                  shell body is as close to the page as it needs to be. */}
              <PageLauncher />
              {calculatorMounted &&
                attachedCalculator &&
                calculatorSide === "right" && (
                  <LazyLoadBoundary
                    fallback={null}
                    onError={calculatorLoadFailed}
                  >
                    <Suspense fallback={null}>
                      <CalculatorDock
                        ref={calculatorDockRef}
                        side="right"
                        hasTopbar={hasTopbar}
                        open={calculatorOpen}
                        onMoveSide={moveCalculatorSide}
                        onClose={() => closeCalculator()}
                        shouldKeepJoined={shouldKeepJoined}
                      />
                    </Suspense>
                  </LazyLoadBoundary>
                )}
            </div>
            {phone && drawerModule && navigationHandle && (
              <drawerModule.Drawer.Provider>
                <drawerModule.Drawer.Root
                  handle={navigationHandle}
                  actionsRef={navigationActionsRef}
                  modal={drawerModal}
                  swipeDirection="left"
                  onOpenChangeComplete={(open) => {
                    // The popup reports its own exit, and Base UI can call that
                    // before the page's 220ms slide finishes, so an opening
                    // completion only drops the flag once the page has landed at
                    // the cached drawer width.
                    const page = pageRef.current;
                    if (!page) return;
                    if (!open) {
                      transformRunningRef.current = false;
                      setDrawerMoving(false);
                      return;
                    }
                    if (transformRunningRef.current) return;
                    const drawerW = getDrawerWidth();
                    if (
                      drawerW > 0 &&
                      Math.abs(page.getBoundingClientRect().x - drawerW) <= 1
                    ) {
                      setDrawerMoving(false);
                    }
                  }}
                  onOpenChange={(open, details) => {
                    closedBySwipeRef.current =
                      !open && details.reason === "swipe";
                    const wasOpen = drawerOpenRef.current;
                    drawerOpenRef.current = open;
                    if (wasOpen !== open) hapticTap();
                    if (open) {
                      choiceOpeningRef.current = false;
                      // Mark the opening slide before first paint with no layout
                      // read; `onTransitionEnd` or swipe-release settle clears it.
                      setDrawerMoving(!reducedMotionList()?.matches);
                      return;
                    }
                    // Closing removes `data-active` before `transitionstart`:
                    // hold the moving flag while the page slides shut (or while a
                    // swipe-dismissed drawer finishes exiting) without forcing a
                    // layout read in the click/Escape handler.
                    const moving =
                      drawerSyncRef.current.indentActive ||
                      drawerSyncRef.current.moving ||
                      drawerSyncRef.current.popupSwiping ||
                      drawerSyncRef.current.swipeAreaSwiping;
                    setDrawerMoving(moving && !reducedMotionList()?.matches);
                  }}
                >
                  <NavigationSwipeArea
                    drawer={drawerModule}
                    modal={drawerModal}
                    areaRef={swipeAreaRef}
                    onSwipingChange={syncSwipeAreaState}
                  />
                  <PageSwipe pageRef={pageRef} areaRef={swipeAreaRef} />
                  <drawerModule.Drawer.Portal keepMounted>
                    <drawerModule.Drawer.Viewport className="shell-nav-viewport">
                      <drawerModule.Drawer.Backdrop className="shell-drawer-scrim" />
                      <drawerModule.Drawer.Popup
                        ref={drawerRef}
                        id="mobile-navigation"
                        className="shell-nav-drawer"
                        render={renderDrawerPopup}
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
                        <DrawerBackFlagSync drawerRef={drawerRef} />
                        <drawerModule.Drawer.Title className="sr-only">
                          Main navigation
                        </drawerModule.Drawer.Title>
                        {/* The menu lies under the page and comes forward as the
                          page lifts away. The popup itself stays free of
                          transforms, because its width is the offset the swipe
                          area measures. */}
                        <div className="shell-drawer-body">
                          <div className="shell-drawer-header">
                            <ThreadsWordmark />
                          </div>
                          <div className="shell-drawer-scroll">
                            <div className="shell-drawer-company">
                              <CompanySwitcher
                                variant="drawer"
                                note={<DrawerAccount />}
                                onNavigate={closeNavigation}
                              />
                            </div>
                            <Navigation
                              id="phone-navigation"
                              onNavigate={closeNavigation}
                            />
                          </div>
                          <div className="shell-drawer-bottom">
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
                            <RouteLinks
                              routes={settingsLinks}
                              circle
                              onNavigate={closeNavigation}
                            />
                          </div>
                          {/* Tapping the page, swiping or Back closes the menu;
                            this is the same way out for a screen reader. */}
                          <drawerModule.Drawer.Close className="sr-only">
                            Close navigation
                          </drawerModule.Drawer.Close>
                        </div>
                      </drawerModule.Drawer.Popup>
                    </drawerModule.Drawer.Viewport>
                  </drawerModule.Drawer.Portal>
                </drawerModule.Drawer.Root>
                <drawerModule.Drawer.Indent render={renderIndentProbe} />
              </drawerModule.Drawer.Provider>
            )}
          </div>
        </>
      </SettingsReturnContext.Provider>
    </ShellContext.Provider>
  );
}
