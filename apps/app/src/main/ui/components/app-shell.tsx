import {
  createContext,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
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
import {
  ArrowUpRight,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X,
} from "lucide-react";
import { useNetworkState } from "@kataria-syntex/app-core";
import { useMasters } from "@/store/masters";
import { useShell } from "@/store/shell";
import { BrandLockup, BrandMark } from "@/ui/components/brand";
import { CompanySwitcher } from "@/ui/components/company-switcher";
import { OfflineBanner } from "@/ui/components/offline-banner";
import {
  PageHeadingProvider,
  ScrolledPageTitle,
} from "@/ui/components/page-heading";
import { routeSkeleton } from "@/ui/components/page-skeletons";
import {
  SECTIONS,
  isItemActive,
  type NavItem,
} from "@/ui/components/nav-config";
import { dragStyle, noDragStyle } from "@/ui/components/title-bar";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import { cn } from "@/ui/lib/cn";
import { useFormFactor, useSidebarDefault } from "@/ui/hooks/use-form-factor";
import { useOpenSettings } from "@/ui/hooks/use-settings-navigation";
import { EASE_OUT } from "@/ui/lib/motion";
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
  const openSettings = useOpenSettings();
  const phone = useFormFactor();
  return routes.map((item) =>
    item.to === "/settings" && !phone ? (
      <button
        key={item.to}
        type="button"
        title={compact ? item.label : undefined}
        aria-label={compact ? item.label : undefined}
        className={cn("shell-nav-link", compact && "shell-nav-link-compact")}
        onClick={() => {
          onNavigate?.();
          openSettings();
        }}
      >
        <item.icon aria-hidden />
        {!compact && <span>{item.label}</span>}
      </button>
    ) : (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.end}
        onClick={onNavigate}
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
    ),
  );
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
          : { duration: present ? 0.22 : 0.16, ease: EASE_OUT }
      }
      aria-hidden={!present}
      inert={!present}
    >
      {children}
    </motion.div>
  );
}

function SearchDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const matches = items.filter((item) =>
    `${item.label} ${item.description}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );

  useEffect(() => {
    resultRef.current
      ?.querySelector(`[data-result-index="${selected}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  function choose(index: number) {
    const item = matches[index];
    if (!item) return;
    onOpenChange(false);
    setQuery("");
    setSelected(0);
    if (item.to === "/settings") openSettings();
    else navigate(item.to);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setQuery("");
          setSelected(0);
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        initialFocus={inputRef}
        finalFocus={() =>
          document.querySelector("[data-settings-dialog]") ? false : true
        }
        className="shell-search-dialog"
      >
        <DialogTitle className="sr-only">Go to a page</DialogTitle>
        <DialogDescription className="sr-only">
          Search the app. Use the arrow keys to choose a page and Enter to open
          it.
        </DialogDescription>
        <div className="shell-search-input">
          <InputGroup>
            <InputGroupAddon align="inline-start">
              <Search className="size-5" aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              ref={inputRef}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setSelected(0);
              }}
              placeholder="Go to a page…"
              aria-label="Search pages"
              aria-controls="route-results"
              aria-activedescendant={
                matches[selected] ? `route-result-${selected}` : undefined
              }
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              autoComplete="off"
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setSelected((value) =>
                    Math.max(0, Math.min(value + 1, matches.length - 1)),
                  );
                }
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setSelected((value) => Math.max(value - 1, 0));
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  choose(selected);
                }
              }}
            />
          </InputGroup>
          <Button
            variant="ghost"
            size="icon"
            shape="circle"
            aria-label="Close search"
            onClick={() => {
              setQuery("");
              setSelected(0);
              onOpenChange(false);
            }}
          >
            <X className="size-4" aria-hidden />
          </Button>
        </div>
        <p className="shell-search-label">Pages</p>
        <div
          ref={resultRef}
          id="route-results"
          role="listbox"
          aria-label="Pages"
          className="shell-search-results"
        >
          {matches.map((item, index) => (
            <button
              id={`route-result-${index}`}
              data-result-index={index}
              key={item.to}
              type="button"
              role="option"
              aria-selected={index === selected}
              tabIndex={-1}
              onMouseMove={() => setSelected(index)}
              onClick={() => choose(index)}
              className={cn(
                "shell-search-result",
                index === selected && "shell-search-result-active",
              )}
            >
              <span className="shell-search-result-icon">
                <item.icon className="size-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{item.label}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {item.description}
                </span>
              </span>
              <ArrowUpRight className="size-4" aria-hidden />
            </button>
          ))}
          {matches.length === 0 && (
            <p role="status" className="shell-search-empty">
              No pages match “{query.trim()}”.
            </p>
          )}
        </div>
        <div className="shell-search-footer" aria-hidden>
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> to move
          </span>
          <span>
            <kbd>Enter</kbd> to open
          </span>
          <span>
            <kbd>Esc</kbd> to close
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AppShell({ children }: { children?: ReactNode }) {
  const inside = useContext(ShellContext);
  return inside ? (
    <>{children}</>
  ) : (
    <PageHeadingProvider>
      <Shell>{children}</Shell>
    </PageHeadingProvider>
  );
}

function Shell({ children }: { children?: ReactNode }) {
  const location = useLocation();
  const outlet = useOutlet();
  const [searchOpen, setSearchOpen] = useState(false);
  const [navigationHandle] = useState(() => Drawer.createHandle());
  const navigationActionsRef = useRef<Drawer.Root.Actions>(null);
  const phone = useFormFactor();
  const reducedMotion = useReducedMotion() ?? false;
  const sidebar = useShell((state) => state.sidebar);
  const toggleSidebar = useShell((state) => state.toggleSidebar);
  const defaultExpanded = useSidebarDefault();
  const expanded = sidebar ? sidebar === "expanded" : defaultExpanded;
  const openSettings = useOpenSettings();
  const currentRoute = items.find((item) =>
    isItemActive(item, location.pathname),
  );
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
        document.querySelector("[data-settings-dialog]") ||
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
          !dialog.matches(".shell-search-dialog, .shell-nav-drawer"),
      );
      if (businessDialog) return;
      if (event.key.toLowerCase() === "k") {
        event.preventDefault();
        navigationActionsRef.current?.close();
        setSearchOpen(true);
      }
      if (event.key === ",") {
        event.preventDefault();
        setSearchOpen(false);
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
      <Drawer.Provider>
        <div
          data-sidebar={expanded ? "expanded" : "rail"}
          className="app-shell-root"
        >
          <a href="#main-content" className="shell-skip-link">
            Skip to main content
          </a>
          <aside className="shell-sidebar">
            <div className="shell-brand-row" style={dragStyle}>
              <BrandMark />
              {expanded && (
                <div className="shell-brand-copy">
                  <p>Kataria Syntex</p>
                  <span>Stock workspace</span>
                </div>
              )}
            </div>
            <div className="shell-search-trigger-wrap">
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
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
                aria-label={expanded ? "Collapse sidebar" : "Expand sidebar"}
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
            <header className="shell-topbar" style={dragStyle}>
              <div className="shell-topbar-heading">
                <nav aria-label="Breadcrumb" className="shell-breadcrumb">
                  <span>Workspace</span>
                  <span className="shell-breadcrumb-separator" aria-hidden>
                    /
                  </span>
                  <span aria-current="page">
                    {currentRoute?.label ?? "Home"}
                  </span>
                </nav>
                <ScrolledPageTitle
                  active={!phone}
                  parentTitle={
                    currentRoute?.to !== location.pathname
                      ? currentRoute?.label
                      : undefined
                  }
                />
              </div>
              <div className="shell-topbar-company" style={noDragStyle}>
                <CompanySwitcher variant="header" />
              </div>
            </header>
            <OfflineBanner />
            <div ref={scrollRef} className="shell-scroll">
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
                  onClick={() => setSearchOpen(true)}
                >
                  <Search className="size-5" aria-hidden />
                </Button>
              </header>
              {import.meta.env.DEV && import.meta.env.MODE === "demo" && (
                <div className="shell-demo-notice" role="note">
                  <strong>UI demo</strong>
                  <span>
                    Sample records. Changes reset when the demo restarts.
                  </span>
                </div>
              )}
              <main id="main-content" tabIndex={-1} className="shell-main">
                <div className="shell-page-stage">
                  <AnimatePresence initial={false} mode="sync">
                    <ShellPageFrame
                      key={location.pathname}
                      scrollRef={scrollRef}
                      reducedMotion={reducedMotion}
                    >
                      <Suspense fallback={routeSkeleton(location.pathname)}>
                        {children ?? outlet}
                      </Suspense>
                    </ShellPageFrame>
                  </AnimatePresence>
                </div>
              </main>
            </div>
          </Drawer.Indent>
          {phone && (
            <Drawer.Root
              handle={navigationHandle}
              actionsRef={navigationActionsRef}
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
                  !window.matchMedia("(prefers-reduced-motion: reduce)").matches
                )
                  page.classList.add("drawer-moving");
                else page.classList.remove("drawer-moving");
              }}
            >
              <Drawer.SwipeArea
                className="shell-nav-swipe-area"
                aria-hidden="true"
              />
              <Drawer.Portal keepMounted>
                <Drawer.Viewport className="shell-nav-viewport">
                  <Drawer.Backdrop className="shell-drawer-scrim" />
                  <Drawer.Popup
                    id="mobile-navigation"
                    className="shell-nav-drawer"
                    finalFocus={() =>
                      document.querySelector("[data-settings-dialog]")
                        ? false
                        : menuRef.current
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
                        routes={items.filter((item) => item.to === "/settings")}
                        onNavigate={() => navigationActionsRef.current?.close()}
                      />
                    </div>
                  </Drawer.Popup>
                </Drawer.Viewport>
              </Drawer.Portal>
            </Drawer.Root>
          )}
          <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
        </div>
      </Drawer.Provider>
    </ShellContext.Provider>
  );
}
