import {
  createContext,
  Suspense,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Dialog } from "@base-ui/react/dialog";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Ellipsis, LogOut, Search, X } from "lucide-react";
import { useAuth, useNetworkState } from "@kataria-syntex/app-core";
import { useMasters } from "@/store/masters";
import { BrandMark } from "@/ui/components/brand";
import { CompanySwitcher } from "@/ui/components/company-switcher";
import { OfflineBanner } from "@/ui/components/offline-banner";
import { routeSkeleton } from "@/ui/components/page-skeletons";
import { SECTIONS, isItemActive } from "@/ui/components/nav-config";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import { dragStyle, noDragStyle } from "@/ui/components/title-bar";
import { cn } from "@/ui/lib/cn";

const items = SECTIONS.flatMap((section) => section.items);
const primaryPaths = ["/", "/raw-material", "/devices"];
const primary = primaryPaths.flatMap((path) =>
  items.filter((item) => item.to === path),
);
const moreItems = items.filter((item) => !primaryPaths.includes(item.to));
const ShellContext = createContext(false);

function UserActions() {
  const user = useAuth((state) => state.user);
  const logout = useAuth((state) => state.logout);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    try {
      await logout();
      navigate("/auth", { replace: true });
    } catch {
      // The auth store clears the local session even if the request fails.
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex min-w-0 items-center gap-2 border-t border-border p-3 md:flex-col xl:flex-row">
      <div className="min-w-0 flex-1 xl:block md:hidden">
        <p className="truncate font-medium">{user?.name}</p>
        <p className="truncate text-[length:var(--text-meta)] text-muted-foreground">
          {user?.email ?? user?.phone}
        </p>
      </div>
      <ThemeSelect variant="icon" />
      <button
        type="button"
        onClick={() => void signOut()}
        disabled={busy}
        aria-label="Log out"
        title="Log out"
        className="grid min-h-[var(--touch-min)] min-w-[var(--touch-min)] place-items-center rounded-[var(--radius-control)] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      >
        <LogOut className="size-[var(--icon-size)]" aria-hidden />
      </button>
    </div>
  );
}

function RouteLinks({
  routes,
  onNavigate,
  compact = false,
}: {
  routes: typeof items;
  onNavigate?: () => void;
  compact?: boolean;
}) {
  return routes.map((item) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      title={compact ? item.label : undefined}
      aria-label={compact ? item.label : undefined}
      className={({ isActive }) =>
        cn(
          "group flex min-h-[var(--nav-item-h)] items-center gap-[var(--space-inline)] rounded-[var(--radius-control)] px-3 focus-visible:ring-2 focus-visible:ring-ring",
          compact && "flex-col justify-center gap-0 px-0",
          isActive
            ? "bg-accent font-medium text-accent-foreground"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )
      }
    >
      <item.icon className="size-[var(--icon-size)] shrink-0" aria-hidden />
      {compact ? (
        <span className="hidden text-center text-[length:var(--text-xs)] group-focus-visible:block">
          {item.label}
        </span>
      ) : (
        <span>{item.label}</span>
      )}
    </NavLink>
  ));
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
  const inputRef = useRef<HTMLInputElement>(null);
  const matches = items.filter((item) =>
    item.label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  function choose(index: number) {
    const item = matches[index];
    if (!item) return;
    onOpenChange(false);
    navigate(item.to);
  }
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setQuery("");
          setSelected(0);
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Popup
          initialFocus={inputRef}
          className="fixed left-1/2 top-[calc(var(--app-bar-h)+var(--safe-area-inset-top))] z-50 w-[calc(100%-2*var(--gutter))] max-w-[var(--confirm-max)] -translate-x-1/2 rounded-[var(--radius-overlay)] border border-border bg-popover p-4 text-popover-foreground shadow-[var(--shadow-float)] outline-none"
        >
          <div className="flex items-center justify-between gap-3">
            <Dialog.Title className="font-semibold">
              Search navigation
            </Dialog.Title>
            <Dialog.Close
              aria-label="Close search"
              className="grid min-h-(--touch-min) min-w-(--touch-min) place-items-center rounded-full hover:bg-muted"
            >
              <X className="size-(--icon-size)" aria-hidden />
            </Dialog.Close>
          </div>
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(0);
            }}
            placeholder="Search routes"
            aria-label="Search routes"
            aria-controls="route-results"
            aria-activedescendant={
              matches[selected] ? `route-result-${selected}` : undefined
            }
            role="combobox"
            aria-expanded="true"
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
            className="mt-3 h-[var(--control-h)] w-full rounded-[var(--radius-control)] border border-input bg-background px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <div
            id="route-results"
            role="listbox"
            aria-label="Routes"
            className="mt-2 max-h-[50dvh] overflow-y-auto"
          >
            {matches.map((item, index) => (
              <button
                id={`route-result-${index}`}
                key={item.to}
                type="button"
                role="option"
                aria-selected={index === selected}
                onMouseMove={() => setSelected(index)}
                onClick={() => choose(index)}
                className={cn(
                  "flex min-h-[var(--touch-min)] w-full items-center gap-2 rounded-[var(--radius-control)] px-3 text-left",
                  index === selected && "bg-accent text-accent-foreground",
                )}
              >
                <item.icon className="size-[var(--icon-size)]" aria-hidden />
                {item.label}
              </button>
            ))}
            {matches.length === 0 && (
              <p className="p-3 text-muted-foreground">No matching routes.</p>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function MoreSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Popup className="fixed inset-x-0 bottom-0 z-50 max-h-[100dvh] overflow-y-auto rounded-t-[var(--radius-overlay)] border border-border bg-popover px-[var(--gutter)] pt-4 pb-[calc(var(--gutter)+var(--safe-area-inset-bottom))] text-popover-foreground shadow-[var(--shadow-float)] outline-none">
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-[length:var(--text-title)] font-semibold">
              More
            </Dialog.Title>
            <Dialog.Close
              aria-label="Close navigation"
              className="grid min-h-[var(--touch-min)] min-w-[var(--touch-min)] place-items-center rounded-[var(--radius-control)] focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden />
            </Dialog.Close>
          </div>
          <nav aria-label="More navigation" className="my-2">
            <RouteLinks
              routes={moreItems}
              onNavigate={() => onOpenChange(false)}
            />
          </nav>
          <UserActions />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function AppShell({ children }: { children?: ReactNode }) {
  const inside = useContext(ShellContext);
  return inside ? <>{children}</> : <Shell>{children}</Shell>;
}

function Shell({ children }: { children?: ReactNode }) {
  const location = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  useNetworkState();
  useEffect(() => {
    void useMasters
      .getState()
      .load()
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    setMoreOpen(false);
    window.scrollTo({ top: 0, behavior: "instant" });
    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [location.pathname]);
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  return (
    <ShellContext.Provider value={true}>
      <div className="app-shell-root min-h-dvh w-full bg-background">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-primary focus:p-3 focus:text-primary-foreground"
        >
          Skip to main content
        </a>
        <aside className="fixed inset-y-0 left-0 z-40 hidden w-[var(--nav-rail-w)] flex-col border-r border-border bg-sidebar pt-[var(--tl-inset)] text-sidebar-foreground md:flex xl:w-[var(--sidebar-w)]">
          <div
            className="flex h-[var(--app-bar-h)] shrink-0 items-center justify-center border-b border-border xl:justify-start xl:px-4"
            style={dragStyle}
          >
            <BrandMark />
            <span className="ml-2 hidden font-semibold xl:inline">
              KS Biz App
            </span>
          </div>
          <nav
            aria-label="Main navigation"
            className="flex-1 overflow-y-auto p-2"
          >
            <div className="xl:hidden">
              <RouteLinks routes={items} compact />
            </div>
            <div className="hidden xl:block">
              <RouteLinks routes={items} />
            </div>
          </nav>
          <UserActions />
        </aside>
        <div className="app-shell-col flex min-h-dvh flex-col md:pl-[var(--nav-rail-w)] xl:pl-[var(--sidebar-w)]">
          <header
            className="sticky top-0 z-30 flex min-h-[calc(var(--app-bar-h)+var(--safe-area-inset-top))] items-center gap-2 border-b border-border bg-card px-[var(--gutter)] pt-[var(--safe-area-inset-top)] pr-[calc(var(--gutter)+var(--wc-w))]"
            style={dragStyle}
          >
            <span className="min-w-0 flex-1 truncate font-semibold">Stock</span>
            <div
              className="flex min-w-0 items-center gap-2"
              style={noDragStyle}
            >
              <button
                type="button"
                aria-label="Search navigation"
                title="Search navigation (Ctrl or Cmd + K)"
                onClick={() => setSearchOpen(true)}
                className="grid min-h-[var(--touch-min)] min-w-[var(--touch-min)] place-items-center rounded-[var(--radius-control)] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Search className="size-[var(--icon-size)]" aria-hidden />
              </button>
              <CompanySwitcher variant="header" />
            </div>
          </header>
          <OfflineBanner />
          <div ref={scrollRef} className="shell-scroll">
            <main
              id="main-content"
              tabIndex={-1}
              className="min-w-0 px-[max(var(--gutter),var(--safe-area-inset-left))] pt-[var(--space-section)] pb-[calc(var(--tab-bar-h)+var(--safe-area-inset-bottom)+var(--space-section))] md:pb-[var(--space-section)]"
            >
              <Suspense fallback={routeSkeleton(location.pathname)}>
                {children ?? <Outlet />}
              </Suspense>
            </main>
          </div>
        </div>
        <div className="fixed inset-x-(--gutter) bottom-[calc(var(--safe-area-inset-bottom)+var(--space-inline))] z-40 flex items-center gap-(--nav-gap) md:hidden">
          <nav
            aria-label="Main navigation"
            className="flex h-(--tab-bar-h) min-w-0 flex-1 items-center rounded-full border border-border bg-popover p-1 text-popover-foreground shadow-(--shadow-float)"
          >
            {primary.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    "flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-full text-(length:--text-xs) transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                    isActive
                      ? "bg-accent font-medium text-accent-foreground"
                      : "text-muted-foreground",
                  )
                }
              >
                <item.icon className="size-(--icon-size)" aria-hidden />
                <span className="max-w-full truncate px-1">
                  {item.label === "Connected Devices" ? "Devices" : item.label}
                </span>
              </NavLink>
            ))}
          </nav>
          <button
            type="button"
            aria-label="More navigation"
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen(true)}
            className={cn(
              "flex size-(--nav-action-size) shrink-0 flex-col items-center justify-center gap-1 rounded-full border border-border bg-popover text-(length:--text-xs) shadow-(--shadow-float) transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              moreItems.some((item) => isItemActive(item, location.pathname))
                ? "font-medium text-foreground"
                : "text-muted-foreground",
            )}
          >
            <Ellipsis className="size-(--icon-size)" aria-hidden />
            More
          </button>
        </div>
        <MoreSheet open={moreOpen} onOpenChange={setMoreOpen} />
        <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
      </div>
    </ShellContext.Provider>
  );
}
