import {
  createContext,
  Suspense,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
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
import { Button } from "@/ui/components/ui/button";
import { DialogIconButton } from "@/ui/components/icon-button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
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
      <div className="min-w-0 flex-1 md:hidden xl:block">
        <p className="truncate text-xs font-semibold tracking-tight text-foreground">
          {user?.name}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {user?.email ?? user?.phone}
        </p>
      </div>
      <ThemeSelect variant="icon" />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={() => void signOut()}
        disabled={busy}
        aria-label="Log out"
        title="Log out"
        className="size-8 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <LogOut className="size-4" aria-hidden />
      </Button>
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
          "group flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
          compact && "flex-col justify-center gap-1 px-1 py-2 text-[10px]",
          isActive
            ? "bg-accent font-semibold text-accent-foreground shadow-xs ring-1 ring-foreground/5"
            : "text-muted-foreground hover:bg-muted/80 hover:text-foreground",
        )
      }
    >
      <item.icon className="size-4 shrink-0" aria-hidden />
      {compact ? (
        <span className="hidden text-center group-focus-visible:block">
          {item.label}
        </span>
      ) : (
        <span className="truncate">{item.label}</span>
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
        className="max-w-md gap-3 p-4"
      >
        <DialogIconButton />
        <DialogHeader className="pr-12">
          <DialogTitle>Search navigation</DialogTitle>
        </DialogHeader>
        <InputGroup className="h-9">
          <InputGroupAddon align="inline-start">
            <Search className="size-4 text-muted-foreground" aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(0);
            }}
            placeholder="Search routes..."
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
          />
        </InputGroup>
        <div
          id="route-results"
          role="listbox"
          aria-label="Routes"
          className="mt-1 max-h-60 overflow-y-auto rounded-lg border border-border p-1"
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
                "flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-xs font-medium transition-colors outline-hidden",
                index === selected
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <item.icon className="size-4 shrink-0" aria-hidden />
              <span>{item.label}</span>
            </button>
          ))}
          {matches.length === 0 && (
            <p className="p-3 text-center text-xs text-muted-foreground">
              No matching routes.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="fixed inset-x-0 bottom-0 top-auto translate-y-0 max-h-[85dvh] max-w-none overflow-y-auto rounded-t-xl rounded-b-none border-t border-border bg-popover p-4 text-popover-foreground shadow-2xl ring-1 ring-foreground/10"
      >
        <DialogIconButton />
        <DialogHeader className="pr-12">
          <DialogTitle>More</DialogTitle>
        </DialogHeader>
        <nav aria-label="More navigation" className="my-2 flex flex-col gap-1">
          <RouteLinks
            routes={moreItems}
            onNavigate={() => onOpenChange(false)}
          />
        </nav>
        <UserActions />
      </DialogContent>
    </Dialog>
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
      <div className="app-shell-root min-h-dvh w-full bg-background text-foreground">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:p-3 focus:text-primary-foreground focus:ring-2 focus:ring-ring"
        >
          Skip to main content
        </a>
        <aside className="fixed inset-y-0 left-0 z-40 hidden w-[var(--nav-rail-w)] flex-col border-r border-border bg-sidebar pt-[var(--tl-inset)] text-sidebar-foreground md:flex xl:w-[var(--sidebar-w)]">
          <div
            className="flex h-[var(--app-bar-h)] shrink-0 items-center justify-center border-b border-border xl:justify-start xl:px-4"
            style={dragStyle}
          >
            <BrandMark />
            <span className="ml-2.5 hidden text-sm font-semibold tracking-tight xl:inline">
              KS Biz App
            </span>
          </div>
          <nav
            aria-label="Main navigation"
            className="flex-1 overflow-y-auto p-2"
          >
            <div className="flex flex-col gap-1 xl:hidden">
              <RouteLinks routes={items} compact />
            </div>
            <div className="hidden flex-col gap-1 xl:flex">
              <RouteLinks routes={items} />
            </div>
          </nav>
          <UserActions />
        </aside>
        <div className="app-shell-col flex min-h-dvh flex-col md:pl-[var(--nav-rail-w)] xl:pl-[var(--sidebar-w)]">
          <header
            className="sticky top-0 z-30 flex min-h-[calc(var(--app-bar-h)+var(--safe-area-inset-top))] items-center gap-2 border-b border-border bg-card/80 px-[var(--gutter)] pt-[var(--safe-area-inset-top)] pr-[calc(var(--gutter)+var(--wc-w))] backdrop-blur-xs"
            style={dragStyle}
          >
            <span className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">
              Stock
            </span>
            <div
              className="flex min-w-0 items-center gap-2"
              style={noDragStyle}
            >
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Search navigation"
                title="Search navigation (Ctrl or Cmd + K)"
                onClick={() => setSearchOpen(true)}
                className="size-8 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Search className="size-4" aria-hidden />
              </Button>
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
            className="flex h-(--tab-bar-h) min-w-0 flex-1 items-center rounded-full border border-border bg-popover/90 p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10 backdrop-blur-md"
          >
            {primary.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    "flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[10px] font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                    isActive
                      ? "bg-accent font-semibold text-accent-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )
                }
              >
                <item.icon className="size-4" aria-hidden />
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
              "flex size-(--nav-action-size) shrink-0 flex-col items-center justify-center gap-0.5 rounded-full border border-border bg-popover/90 text-[10px] font-medium shadow-lg ring-1 ring-foreground/10 backdrop-blur-md transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
              moreItems.some((item) => isItemActive(item, location.pathname))
                ? "font-semibold text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Ellipsis className="size-4" aria-hidden />
            More
          </button>
        </div>
        <MoreSheet open={moreOpen} onOpenChange={setMoreOpen} />
        <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
      </div>
    </ShellContext.Provider>
  );
}
