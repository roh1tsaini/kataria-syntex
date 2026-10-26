import {
  type ReactNode,
  createContext,
  useContext,
  Suspense,
  useEffect,
  useMemo,
  useState,
  useRef,
  useCallback,
} from "react";
import { NavLink, useLocation, useNavigate, Outlet } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  LayoutGrid,
  List,
  LogOut,
  PanelLeft,
  X,
  type LucideIcon,
} from "lucide-react";
import { COMPANY_DETAILS } from "@kataria-syntex/shared";
import { ButtonGroup } from "@/ui/components/ui/button-group";
import { IconButton } from "@/ui/components/icon-button";
import { NavTile } from "@/ui/components/nav-tile";
import { SearchField } from "@/ui/components/ui/search-field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import { Avatar, AvatarFallback } from "@/ui/components/ui/avatar";
import { BrandMark } from "@/ui/components/brand";
import { CompanySwitcher } from "@/ui/components/company-switcher";
import { PageTransition } from "@/ui/components/motion";
import { routeSkeleton } from "@/ui/components/page-skeletons";
import { OfflineBanner } from "@/ui/components/offline-banner";
import {
  useAuth,
  useNetworkState,
  readNavDensity,
  writeNavDensity,
  type NavDensity,
} from "@kataria-syntex/app-core";
import { useViewPathname } from "@/ui/lib/modal-route";
import {
  isItemActive,
  SECTIONS,
  SIDEBAR_STORAGE_KEY,
  type NavSection,
} from "@/ui/components/nav-config";
import { useMasters } from "@/store/masters";
import { cn } from "@/ui/lib/cn";
import { EASE_OUT, MORPH, MORPH_EXIT } from "@/ui/lib/motion";
import { dragStyle, noDragStyle } from "@/ui/components/title-bar";

const NAV_LAYOUTS: {
  value: NavDensity;
  label: string;
  icon: LucideIcon;
}[] = [
  { value: "list", label: "List", icon: List },
  { value: "grid", label: "Grid", icon: LayoutGrid },
];

const NAV_LAYOUT_ITEMS = NAV_LAYOUTS.map(({ value, label }) => ({
  value,
  label,
}));

/** List/Grid dropdown (design.md "Option lists"). */
function NavDensityToggle({
  value,
  onChange,
}: {
  value: NavDensity;
  onChange: (next: NavDensity) => void;
}) {
  const active =
    NAV_LAYOUTS.find((option) => option.value === value) ?? NAV_LAYOUTS[0];
  const ActiveIcon = active.icon;

  return (
    <Select
      sheetTitle="Choose navigation layout"
      items={NAV_LAYOUT_ITEMS}
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next);
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={`Navigation layout: ${active.label}`}
      >
        <ActiveIcon className="size-4" aria-hidden />
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {NAV_LAYOUTS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <option.icon className="size-4" aria-hidden />
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Brand({ compact }: { compact?: boolean }) {
  if (compact) {
    return (
      <div title="KS Biz App">
        <BrandMark label="KS" />
      </div>
    );
  }
  return (
    <div className="flex w-full min-w-0 items-center gap-2.5 px-1">
      <div className="relative shrink-0">
        <BrandMark />
        <span className="absolute -bottom-0.5 -right-0.5 size-1.5 rounded-full bg-success ring-2 ring-card" />
      </div>
      <div className="min-w-0 overflow-hidden leading-tight">
        <div className="flex items-center gap-1 truncate text-sm font-semibold tracking-tight">
          <span>KS</span>
          <span className="font-medium text-muted-foreground">Biz App</span>
        </div>
        <div className="truncate text-xs font-normal text-muted-foreground">
          {COMPANY_DETAILS.name}
        </div>
      </div>
    </div>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="px-3 pb-1 pt-3">
      <span className="select-none text-xs font-medium text-muted-foreground">
        {children}
      </span>
    </div>
  );
}

/** Expanded sidebar navigation. */
function NavList({
  sections,
  pathname,
  onNavigate,
  density = "list",
}: {
  sections: NavSection[];
  pathname: string;
  onNavigate?: () => void;
  density?: NavDensity;
}) {
  const rowCls =
    "flex min-h-9 items-center gap-2 rounded-2xl px-3 text-sm max-sm:min-h-11 touch-44";
  const iconCls = "size-4";
  const grid = density === "grid";
  // The real location, so a modal row captures the screen to keep behind it
  // even while the overlay's own pathname is current.
  const location = useLocation();

  const itemsCls = grid ? "grid grid-cols-2 gap-2" : "flex flex-col gap-1";

  return (
    <nav className="flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:thin] px-3 py-3">
      {sections.map((section, i) => (
        <div key={section.title} className={cn(i > 0 && "mt-3")}>
          <SectionLabel>{section.title}</SectionLabel>
          <div className={itemsCls}>
            {section.items.map((item) => {
              const active = isItemActive(item, pathname);
              if (grid) {
                return (
                  <NavTile
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    state={item.modal ? { background: location } : undefined}
                    icon={item.icon}
                    label={item.label}
                  />
                );
              }
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  state={item.modal ? { background: location } : undefined}
                  onClick={onNavigate}
                  className={cn(
                    "flex items-center",
                    rowCls,
                    active
                      ? "bg-accent font-medium text-accent-foreground"
                      : "text-muted-foreground [@media(hover:hover)]:hover:bg-muted [@media(hover:hover)]:hover:text-foreground active:bg-muted active:text-foreground",
                  )}
                >
                  <item.icon className={cn(iconCls, "shrink-0")} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                </NavLink>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

/** Nav filter for the desktop sidebar. Typing narrows the nav list in place;
 *  an empty query shows everything, and Escape clears the field. */
function NavSearch({
  value,
  onChange,
  inputRef,
}: {
  value: string;
  onChange: (next: string) => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className="shrink-0 px-3 pt-3">
      <SearchField
        value={value}
        onChange={onChange}
        label="Search navigation"
        inputRef={inputRef}
        shortcut="⌘K"
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            e.stopPropagation();
            onChange("");
          }
        }}
      />
    </div>
  );
}

/** Collapsed desktop rail: icons only, tooltips via title. */
function NavRail({
  sections,
  pathname,
  onNavigate,
}: {
  sections: NavSection[];
  pathname: string;
  onNavigate?: () => void;
}) {
  const location = useLocation();
  return (
    <nav className="flex flex-1 flex-col items-center gap-1 overflow-y-auto py-2 [scrollbar-width:none]">
      {sections
        .flatMap((s) => s.items)
        .map((item) => {
          const active = isItemActive(item, pathname);
          return (
            <IconButton
              key={item.to}
              render={
                <NavLink
                  to={item.to}
                  end={item.end}
                  state={item.modal ? { background: location } : undefined}
                  onClick={onNavigate}
                  title={item.label}
                  aria-label={item.label}
                />
              }
              nativeButton={false}
              className={cn(
                "relative",
                active ? "text-foreground" : "text-muted-foreground",
              )}
            >
              <item.icon className="relative" aria-hidden />
              {active && (
                <span
                  aria-hidden
                  className="absolute bottom-2 left-1/2 size-1 -translate-x-1/2 rounded-full bg-foreground"
                />
              )}
            </IconButton>
          );
        })}
    </nav>
  );
}

function UserFooter({ compact }: { compact?: boolean }) {
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);

  const onLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
      navigate("/auth", { replace: true });
    } catch {
      // Local session state is already torn down by the store; stay put.
    } finally {
      setLoggingOut(false);
    }
  };

  if (compact) {
    return (
      <div className="flex justify-center border-t border-border py-2">
        <ButtonGroup orientation="vertical">
          <ThemeSelect variant="icon" />
          <IconButton
            onClick={() => void onLogout()}
            disabled={loggingOut}
            aria-label="Log out"
            title="Log out"
            className="[@media(hover:hover)]:hover:text-destructive"
          >
            <LogOut aria-hidden />
          </IconButton>
        </ButtonGroup>
      </div>
    );
  }

  return (
    <div className="shrink-0 border-t border-border px-2.5 py-2.5">
      <div className="flex items-center gap-2.5">
        <Avatar className="size-10 shrink-0 bg-accent text-sm font-semibold text-accent-foreground">
          <AvatarFallback>
            {user?.name.slice(0, 1).toUpperCase() ?? "K"}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium text-foreground">
              {user?.name}
            </span>
          </div>
          <div className="mt-0.5 truncate text-xs text-muted-foreground">
            {user?.email ?? user?.phone ?? COMPANY_DETAILS.name}
          </div>
        </div>
        <ButtonGroup>
          <ThemeSelect variant="icon" />
          <IconButton
            onClick={() => void onLogout()}
            disabled={loggingOut}
            aria-label="Log out"
            title="Log out"
            className="[@media(hover:hover)]:hover:text-destructive"
          >
            <LogOut aria-hidden />
          </IconButton>
        </ButtonGroup>
      </div>
    </div>
  );
}

/** Mobile full-screen nav: brand header, shared nav rows, footer with identity
 * left and theme/logout actions right. */
function MobileDrawerContent({
  sections,
  pathname,
  onClose,
}: {
  sections: NavSection[];
  pathname: string;
  onClose: () => void;
}) {
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);
  // Read once per account; the key is account-scoped, so a sign-in as
  // someone else starts from that account's own choice.
  const accountId = user?.id ?? null;
  const [density, setDensity] = useState<NavDensity>(() =>
    readNavDensity(accountId),
  );
  useEffect(() => {
    setDensity(readNavDensity(accountId));
  }, [accountId]);
  const changeDensity = (next: NavDensity) => {
    setDensity(next);
    writeNavDensity(accountId, next);
  };

  const onLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
      navigate("/auth", { replace: true });
    } catch {
      // Local session state is already torn down by the store; stay put.
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-card text-foreground">
      <div className="shrink-0 px-4 pb-3 pt-[calc(1.25rem+var(--safe-area-inset-top))]">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 pt-1">
            <div className="truncate text-2xl font-bold tracking-tight">
              KS Biz App
            </div>
            <div className="mt-1">
              <CompanySwitcher variant="drawer" />
            </div>
          </div>
          <IconButton
            onClick={onClose}
            aria-label="Close navigation"
            title="Close navigation"
          >
            <X aria-hidden />
          </IconButton>
        </div>
        <div className="mt-3 flex justify-end md:hidden">
          <NavDensityToggle value={density} onChange={changeDensity} />
        </div>
      </div>

      <NavList
        sections={sections}
        pathname={pathname}
        onNavigate={onClose}
        density={density}
      />

      <div className="shrink-0 border-t border-border px-4 pt-3 pb-[calc(0.875rem+var(--safe-area-inset-bottom))]">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Avatar className="size-10 shrink-0 bg-accent text-sm font-semibold text-accent-foreground">
              <AvatarFallback>
                {user?.name.slice(0, 1).toUpperCase() ?? "K"}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-medium">{user?.name}</div>
              <div className="mt-0.5 truncate text-xs text-muted-foreground">
                {user?.email ?? user?.phone ?? COMPANY_DETAILS.name}
              </div>
            </div>
          </div>
          <ButtonGroup className="shrink-0">
            <ThemeSelect variant="icon" />
            <IconButton
              onClick={() => void onLogout()}
              disabled={loggingOut}
              aria-label="Log out"
              title="Log out"
              className="[@media(hover:hover)]:hover:text-destructive"
            >
              <LogOut aria-hidden />
            </IconButton>
          </ButtonGroup>
        </div>
      </div>
    </div>
  );
}

function HeaderBar({
  sections,
  onOpenMobile,
  floating = false,
}: {
  sections: NavSection[];
  onOpenMobile: () => void;
  floating?: boolean;
}) {
  const location = useLocation();

  if (floating) {
    return (
      <div className="fixed left-4 top-[calc(1rem+var(--safe-area-inset-top))] z-40 md:hidden">
        <IconButton
          aria-label="Open navigation menu"
          title="Open navigation menu"
          onClick={onOpenMobile}
          className="shadow-md"
        >
          <PanelLeft aria-hidden />
        </IconButton>
      </div>
    );
  }

  const currentLabel = (() => {
    for (const section of sections) {
      for (const item of section.items) {
        if (isItemActive(item, location.pathname)) return item.label;
      }
    }
    return "Home";
  })();

  return (
    // The header owns its band as a drag surface — nothing else lays a drag
    // rect over it, so its free middle moves the window and every control
    // inside it is no-drag (nested island + the app-wide rule in globals.css).
    <header
      className="sticky top-0 z-30 hidden items-center gap-2 border-b border-border bg-card px-4 pr-[calc(1rem+var(--wc-w))] sm:pl-5 sm:pr-[calc(1.25rem+var(--wc-w))] xl:pl-6 xl:pr-[calc(1.5rem+var(--wc-w))] md:flex"
      style={{
        ...dragStyle,
        // 52px row plus the status-bar inset: 44px control + 3.5px of focus
        // ring room above and below. The min-height keeps the content box
        // from shrinking when the inset is non-zero.
        minHeight: "calc(3.25rem + var(--safe-area-inset-top))",
        paddingTop: "var(--safe-area-inset-top)",
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <div className="truncate text-sm font-medium tracking-tight text-foreground">
          {currentLabel}
        </div>
      </div>

      {/* no-drag island nested inside the drag row — a descendant is always
          collected after its ancestor, so this wins regardless of z-index. */}
      <div
        className="ml-auto flex min-w-0 items-center gap-3"
        style={noDragStyle}
      >
        <CompanySwitcher variant="header" />
      </div>
    </header>
  );
}

const AppShellContext = createContext<boolean>(false);

/** Sidebar rail↔full crossfade — both renderings share one motion wrapper. */
function RailCrossfade({ children }: { children: ReactNode }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      className="flex min-h-0 flex-1 flex-col"
      initial={reduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={
        reduceMotion
          ? { opacity: 0 }
          : { opacity: 0, transition: { duration: 0.11, ease: EASE_OUT } }
      }
      transition={
        reduceMotion ? { duration: 0 } : { duration: 0.14, ease: EASE_OUT }
      }
    >
      {children}
    </motion.div>
  );
}

function InnerPageLoader({ pathname }: { pathname: string }) {
  // One skeleton per screen, shaped like the content it stands in for
  // (design.md Section 3.1).
  return routeSkeleton(pathname);
}

export function AppShell({ children }: { children?: ReactNode }) {
  const isInsideShell = useContext(AppShellContext);
  if (isInsideShell) {
    return <>{children}</>;
  }
  return <AppShellInternal>{children}</AppShellInternal>;
}

function AppShellInternal({ children }: { children?: ReactNode }) {
  const location = useLocation();
  // Structural reads (transition key, skeleton, scroll resets) follow the
  // background screen while the settings overlay is open — the overlay's own
  // pathname must never remount or reset the screen behind it.
  const viewPathname = useViewPathname();
  const reduceMotion = useReducedMotion();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });
  const drawerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Base UI dialogs portal to <body> above the drawer, and the drawer itself is
  // a role="dialog" — so a dialog "on top" is any dialog outside the drawer.
  // While one is open it owns Tab, Escape and initial focus.
  const dialogOnTop = useCallback((): HTMLElement | null => {
    const drawer = drawerRef.current;
    if (!drawer) return null;
    for (const node of document.querySelectorAll<HTMLElement>(
      '[role="dialog"]',
    )) {
      if (node === drawer || drawer.contains(node)) continue;
      // Base UI keeps a closed portal mounted; a hidden dialog is not on top.
      if (node.hidden || node.getClientRects().length === 0) continue;
      return node;
    }
    return null;
  }, []);

  const sections = SECTIONS;

  // Sidebar search narrows the nav in place; items that don't match drop out,
  // and sections left empty disappear.
  const [navQuery, setNavQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const filteredSections = useMemo(() => {
    const q = navQuery.trim().toLowerCase();
    if (!q) return sections;
    return sections
      .map((section) => ({
        ...section,
        items: section.items.filter((item) =>
          item.label.toLowerCase().includes(q),
        ),
      }))
      .filter((section) => section.items.length > 0);
  }, [sections, navQuery]);

  // Clearing the query when the rail collapses keeps a half-typed filter from
  // reappearing as an empty nav when the sidebar opens again.
  useEffect(() => {
    if (railCollapsed) setNavQuery("");
  }, [railCollapsed]);

  const toggleRail = useCallback(() => {
    setRailCollapsed((v) => !v);
  }, []);

  // Hovering the collapsed rail previews the full sidebar as an overlay.
  // Timers give hover intent; the page underneath never moves.
  const [railHot, setRailHot] = useState(false);
  const railTimer = useRef<number | null>(null);
  const clearRailTimer = () => {
    if (railTimer.current) {
      window.clearTimeout(railTimer.current);
      railTimer.current = null;
    }
  };
  useEffect(
    () => () => {
      if (railTimer.current) window.clearTimeout(railTimer.current);
    },
    [],
  );
  const onRailEnter = () => {
    if (!railCollapsed) return;
    clearRailTimer();
    railTimer.current = window.setTimeout(() => setRailHot(true), 120);
  };
  const onRailLeave = () => {
    clearRailTimer();
    railTimer.current = window.setTimeout(() => setRailHot(false), 180);
  };
  // Pinning the sidebar open cancels any pending hover preview.
  useEffect(() => {
    if (!railCollapsed) {
      clearRailTimer();
      setRailHot(false);
    }
  }, [railCollapsed]);
  const railOpen = !railCollapsed || railHot;

  useNetworkState();

  // Reference data for the company switcher and every entry form. Failures
  // are the pages' business: they retry with their own error surfaces.
  useEffect(() => {
    useMasters
      .getState()
      .load()
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname, location.search]);

  // The drawer is a phone surface: a wider viewport drops it instead of
  // leaving the screen parked off-centre.
  useEffect(() => {
    const query = window.matchMedia("(min-width: 768px)");
    const drop = () => {
      if (query.matches) setMobileOpen(false);
    };
    drop();
    query.addEventListener("change", drop);
    return () => query.removeEventListener("change", drop);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(railCollapsed));
    } catch {
      // private mode — collapse state just won't persist
    }
  }, [railCollapsed]);

  useEffect(() => {
    // Instant reset, not the stylesheet's smooth scroll: the route has
    // already changed, so a scroll animation would play under the page
    // entrance and read as lag.
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    // Desktop scroller lives below the header — reset it on navigation too.
    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [viewPathname]);

  // Focus the drawer when it opens, keep Tab inside it while it is open, and
  // hand focus back to the trigger on close — `aria-modal` promises both.
  useEffect(() => {
    if (!mobileOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    const el = drawerRef.current;
    const focusables = () =>
      Array.from(
        el?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((node) => node.offsetParent !== null);
    const id = window.setTimeout(() => {
      // A dialog opened over the drawer owns initial focus.
      if (dialogOnTop()) return;
      (focusables()[0] ?? el)?.focus({ preventScroll: true });
    }, 120);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      // The dialog traps Tab itself; wrapping here would yank focus back to
      // the drawer's first row.
      if (dialogOnTop()) return;
      const items = focusables();
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      const inside = !!el && !!active && el.contains(active);
      // Wrap at either end, and pull focus back if it escaped the sheet.
      if (!inside || (e.shiftKey ? active === first : active === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("keydown", onKeyDown);
      if (opener && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [mobileOpen, dialogOnTop]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing =
        !!el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.isContentEditable);
      // An open modal surface (the settings window; the nav drawer below) owns
      // the keyboard — shell shortcuts target the screen behind it and stay
      // off. Base UI dialogs use `role="dialog"`, so that is the selector.
      const inModal = !!el?.closest('[role="dialog"]');
      if (
        !typing &&
        !inModal &&
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "b"
      ) {
        e.preventDefault();
        toggleRail();
      }
      if (
        !typing &&
        !inModal &&
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "k"
      ) {
        e.preventDefault();
        if (railCollapsed) toggleRail();
        window.setTimeout(
          () => searchRef.current?.focus({ preventScroll: true }),
          railCollapsed ? 220 : 0,
        );
      }
      if (e.key === "Escape" && mobileOpen) {
        // A dialog opened from the drawer owns Escape: one press closes the
        // dialog only, never both surfaces.
        const openDialog = dialogOnTop();
        const targetDialog = el?.closest<HTMLElement>('[role="dialog"]');
        const targetInOpenDialog =
          !!targetDialog && !drawerRef.current?.contains(targetDialog);
        if (!openDialog && !targetInOpenDialog) setMobileOpen(false);
      }
      if (e.key === "Escape" && railHot) setRailHot(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileOpen, toggleRail, railHot, dialogOnTop]);

  // Lock body scroll while the drawer is open.
  useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileOpen]);

  return (
    <AppShellContext.Provider value={true}>
      <div className="app-shell-root min-h-dvh w-full bg-background">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-2xl focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground"
        >
          Skip to main content
        </a>

        {/* Desktop sidebar — pinned open it is a layout column; a collapsed
            rail expands on hover as an overlay (design.md Section 4/Section 5). The aside
            itself carries no app-region: its brand row owns the window's
            top-left drag band (see the row below), and every row under it is
            ordinary clickable surface. */}
        <motion.aside
          layout
          layoutRoot
          transition={{
            layout: reduceMotion
              ? { duration: 0 }
              : railOpen
                ? MORPH
                : MORPH_EXIT,
          }}
          onMouseEnter={onRailEnter}
          onMouseLeave={onRailLeave}
          className={cn(
            // Full window height — the brand row is the top-left corner of
            // the window; --tl-inset clears the macOS traffic lights above it.
            "fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-border bg-card pt-[var(--tl-inset)] md:flex",
            railOpen ? "w-[14.5rem]" : "w-14",
          )}
        >
          <AnimatePresence mode="wait" initial={false}>
            {!railOpen ? (
              <RailCrossfade key="rail">
                {/* Rail brand row: the window's top-left drag band. */}
                <div
                  className="flex min-h-13 shrink-0 items-center justify-center border-b border-border"
                  style={dragStyle}
                >
                  <Brand compact />
                </div>
                <div className="flex justify-center pb-1 pt-2">
                  <IconButton
                    onClick={toggleRail}
                    title="Expand sidebar (Ctrl+B)"
                    aria-label="Expand sidebar"
                  >
                    <PanelLeft aria-hidden />
                  </IconButton>
                </div>
                <NavRail sections={sections} pathname={location.pathname} />
                <UserFooter compact />
              </RailCrossfade>
            ) : (
              <RailCrossfade key="full">
                {/* Full brand row: drag band for the window's top-left corner.
                    The brand text is part of the band; the toggle is a
                    nested no-drag island (plus the app-wide control rule), so
                    the window never drags out from under the click. */}
                <div
                  className="flex min-h-13 shrink-0 items-center gap-2 border-b border-border px-2.5"
                  style={dragStyle}
                >
                  <div className="min-w-0 flex-1">
                    <Brand />
                  </div>
                  <IconButton
                    onClick={toggleRail}
                    title="Collapse sidebar (Ctrl+B)"
                    aria-label="Collapse sidebar"
                    style={noDragStyle}
                  >
                    <PanelLeft aria-hidden />
                  </IconButton>
                </div>
                <NavSearch
                  value={navQuery}
                  onChange={setNavQuery}
                  inputRef={searchRef}
                />
                <NavList
                  sections={filteredSections}
                  pathname={location.pathname}
                />
                <UserFooter />
              </RailCrossfade>
            )}
          </AnimatePresence>
        </motion.aside>

        {/* Phone reveal layer: the drawer is pinned behind the screen, and
            opening slides the whole screen right by the drawer width. A
            plain wrapper, `contents` from md so the desktop flex chain and
            the rail padding transition are untouched. */}
        <div
          className={cn(
            "md:contents",
            "max-md:relative max-md:z-10 max-md:bg-background max-md:transition-[translate] max-md:ease-drawer motion-reduce:transition-none",
            mobileOpen
              ? "max-md:translate-x-[var(--drawer-width)] max-md:duration-[440ms]"
              : "max-md:translate-x-0 max-md:duration-[340ms]",
          )}
        >
          {/* Desktop: the header stays a fixed row and the routed content
              scrolls in .shell-scroll below it, so the page scrollbar starts
              under the header line — never beside the window controls. */}
          <div
            className={cn(
              "app-shell-col flex min-h-dvh flex-col transition-[padding-left] morph-layout motion-reduce:transition-none",
              railCollapsed ? "md:pl-14" : "morph-open md:pl-[14.5rem]",
            )}
          >
            <div className="hidden md:block">
              <HeaderBar
                sections={sections}
                onOpenMobile={() => setMobileOpen(true)}
              />
            </div>
            <OfflineBanner />

            <div ref={scrollRef} className="shell-scroll">
              <main id="main-content" className="min-w-0" tabIndex={-1}>
                <AnimatePresence mode="wait" initial={false}>
                  <PageTransition
                    key={viewPathname}
                    className="mx-auto w-full max-w-[75rem] px-4 pt-16 pb-8 sm:px-5 md:pt-6 xl:px-6"
                  >
                    <Suspense
                      fallback={<InnerPageLoader pathname={viewPathname} />}
                    >
                      {children ?? <Outlet />}
                    </Suspense>
                  </PageTransition>
                </AnimatePresence>
              </main>
            </div>
          </div>
        </div>

        {/* Phone menu trigger: outside the reveal layer so it stays fixed to
            the viewport while the page scrolls; it fades out while the drawer
            is open and is the focus target restored on close. */}
        <div
          inert={mobileOpen}
          className={cn(
            "relative z-30 transition-opacity duration-200 motion-reduce:transition-none md:hidden",
            mobileOpen ? "opacity-0" : "opacity-100",
          )}
        >
          <HeaderBar
            sections={sections}
            onOpenMobile={() => setMobileOpen(true)}
            floating
          />
        </div>

        {/* Close target over the exposed right strip of the screen. */}
        <button
          type="button"
          tabIndex={-1}
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
          className={cn(
            "fixed inset-y-0 right-0 z-20 md:hidden",
            mobileOpen ? "left-[var(--drawer-width)]" : "hidden",
          )}
        />

        {/* Phone nav: pinned under the screen, revealed as the screen slides
            right. Opened by the menu button; closed by X, Escape, the exposed
            strip or any route change. */}
        <div
          ref={drawerRef}
          role={mobileOpen ? "dialog" : undefined}
          aria-modal={mobileOpen || undefined}
          aria-label={mobileOpen ? "Navigation" : undefined}
          inert={!mobileOpen}
          className="fixed inset-y-0 left-0 z-0 w-[var(--drawer-width)] bg-card md:hidden"
        >
          <MobileDrawerContent
            sections={sections}
            pathname={location.pathname}
            onClose={() => setMobileOpen(false)}
          />
        </div>
      </div>
    </AppShellContext.Provider>
  );
}
