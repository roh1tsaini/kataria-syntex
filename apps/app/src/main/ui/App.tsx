import { Suspense, useEffect, useMemo, useRef, type ReactNode } from "react";
import {
  Routes,
  Route,
  useLocation,
  Navigate,
  NavLink,
} from "react-router-dom";
import { useAuth } from "@kataria-syntex/app-core";
import { initUpdateChecks } from "@/store/updates";
import { lazyRoute } from "@/lib/lazy-route";
import { isNative } from "@/lib/platform";
import { GuestRoute, ProtectedRoute } from "@/ui/components/protected-route";
import { AppShell } from "@/ui/components/app-shell";
import { Toaster } from "@/ui/components/toast";
import { UpdateDialog } from "@/ui/components/update-dialog";
import { ErrorBoundary } from "@/ui/components/error-boundary";
import { ChromeDragStrip, WindowControls } from "@/ui/components/title-bar";
import { PageHeader } from "@/ui/components/page-header";
import { SECTIONS } from "@/ui/components/nav-config";
import { cn } from "@/ui/lib/cn";
import {
  BackgroundLocationProvider,
  settingsBackground,
} from "@/ui/lib/modal-route";
import {
  AuthSkeleton,
  DownloadSkeleton,
  ScanApproveSkeleton,
  SettingsWindowSkeleton,
  type ShellRoute,
} from "@/ui/components/page-skeletons";
import { NotFoundPage } from "@/ui/pages/not-found";

const AuthPage = lazyRoute(() =>
  import("@/ui/pages/auth").then((m) => ({ default: m.AuthPage })),
);
const DownloadPage = lazyRoute(() =>
  import("@/ui/pages/download").then((m) => ({ default: m.DownloadPage })),
);
const ScanApprovePage = lazyRoute(() =>
  import("@/ui/pages/scan-approve").then((m) => ({
    default: m.ScanApprovePage,
  })),
);
const DevicesPage = lazyRoute(() =>
  import("@/ui/pages/devices").then((m) => ({ default: m.DevicesPage })),
);
const SettingsRoute = lazyRoute(() =>
  import("@/ui/components/settings-window").then((m) => ({
    default: m.SettingsRoute,
  })),
);
const RawMaterialPage = lazyRoute(() =>
  import("@/ui/pages/raw-material").then((m) => ({
    default: m.RawMaterialPage,
  })),
);
const RecycleBinPage = lazyRoute(() =>
  import("@/ui/pages/recycle-bin").then((m) => ({
    default: m.RecycleBinPage,
  })),
);

/** The shell's screens, keyed by the same union as the skeleton map
 * (page-skeletons.tsx): a route that isn't a `ShellRoute` cannot be declared
 * here, and every `ShellRoute` needs a skeleton there. "/" has its own
 * top-level route — HomeOrDownload picks the shell or the download page.
 * `/settings` is a modal route (below), never a shell screen. */
const SHELL_SCREENS: Record<Exclude<ShellRoute, "/">, ReactNode> = {
  "/devices": <DevicesPage />,
  "/raw-material": <RawMaterialPage />,
  "/recycle-bin": <RecycleBinPage />,
};

function Home() {
  const location = useLocation();
  const items = useMemo(
    () => SECTIONS.flatMap((s) => s.items).filter((item) => item.to !== "/"),
    [],
  );

  return (
    <>
      <PageHeader
        title="Home"
        description="Yarn inventory and account management."
      />
      <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4">
        {items.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            state={item.modal ? { background: location } : undefined}
            className={({ isActive }) =>
              cn(
                "flex min-h-24 flex-col items-center justify-center gap-2 rounded-4xl bg-card p-4 text-center ring-1 ring-foreground/10 transition-colors [@media(hover:hover)]:hover:bg-muted active:bg-muted",
                isActive
                  ? "bg-accent text-accent-foreground ring-primary/30"
                  : "text-foreground",
              )
            }
          >
            <item.icon className="size-4 shrink-0" aria-hidden />
            <span className="text-sm font-medium">{item.label}</span>
          </NavLink>
        ))}
      </div>
    </>
  );
}

/** Signed-out browsers open the canonical download page. Native shells go
 * straight to sign-in; signed-in users get the full app shell. */
function HomeOrDownload() {
  const status = useAuth((s) => s.status);
  if (status === "guest") {
    return <Navigate to={isNative() ? "/auth" : "/downloads"} replace />;
  }
  return (
    <ProtectedRoute>
      <AppShell>
        <Home />
      </AppShell>
    </ProtectedRoute>
  );
}

/** Native shells ARE the installed app — /downloads has nothing to offer
 * them, so it sends them to sign-in instead. Browsers keep the page. */
function DownloadOrAuth() {
  if (isNative()) return <Navigate to="/auth" replace />;
  return <DownloadPage />;
}

export function App() {
  const bootstrap = useAuth((s) => s.bootstrap);
  const status = useAuth((s) => s.status);
  const scrollRef = useRef<HTMLDivElement>(null);
  const location = useLocation();

  // Modal route: while `/settings` is open the shell keeps rendering the
  // screen it was opened from (`state.background`) and the overlay sits above
  // it. Closing returns to that screen; a direct load opens over Home.
  const background = settingsBackground(location);
  const viewPathname = background?.pathname ?? location.pathname;

  useEffect(() => {
    // Bootstrap is fully self-contained: catches network errors, 401s, and
    // falls back to cached session or guest status (no unhandled rejections).
    void bootstrap();
    // Start update checks for Android and Electron. Web deploys apply on the
    // next navigation; only a live server 426 can require one.
    initUpdateChecks();
  }, [bootstrap]);

  // The desktop shell scrolls the routed view in .app-scroll (the document
  // itself never scrolls there) — reset it on navigation. On web this div
  // has no own scroll, so this is a no-op and AppShell's window.scrollTo
  // stays the one that matters. The view pathname is the background's while
  // the settings overlay is open — opening or closing it is not navigation.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [viewPathname]);

  return (
    <>
      <ErrorBoundary>
        {/* FIRST element in the app root, always: the window's only drag rect
            (title-bar.tsx explains why that position is the fix). */}
        <ChromeDragStrip />
        <UpdateDialog />
        <BackgroundLocationProvider value={background}>
          <div ref={scrollRef} className="app-scroll">
            {/* Shell routes never reach this boundary — AppShell's inner
                 Suspense (page-skeletons.tsx routeSkeleton) sits closer to the
                 lazy page and shows a page-shaped fallback inside the chrome.
                 Only standalone routes below carry their own fallbacks. */}
            <Suspense fallback={null}>
              <Routes location={background ?? location}>
                <Route
                  path="/auth"
                  element={
                    <Suspense fallback={<AuthSkeleton />}>
                      <GuestRoute>
                        <AuthPage />
                      </GuestRoute>
                    </Suspense>
                  }
                />
                <Route
                  path="/login/scan/:id"
                  element={
                    <Suspense fallback={<ScanApproveSkeleton />}>
                      <ScanApprovePage />
                    </Suspense>
                  }
                />
                <Route
                  path="/downloads"
                  element={
                    <Suspense fallback={<DownloadSkeleton />}>
                      <DownloadOrAuth />
                    </Suspense>
                  }
                />
                <Route
                  path="/"
                  element={
                    <Suspense fallback={null}>
                      <HomeOrDownload />
                    </Suspense>
                  }
                />

                {/* Persistent In-App Layout */}
                <Route
                  element={
                    <ProtectedRoute>
                      <AppShell />
                    </ProtectedRoute>
                  }
                >
                  {Object.entries(SHELL_SCREENS).map(([path, element]) => (
                    <Route key={path} path={path} element={element} />
                  ))}
                </Route>

                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </Suspense>
          </div>
        </BackgroundLocationProvider>

        {/* The settings overlay (design.md Section 3), above the shell it
            opened from. Guests never reach it: a direct load is either
            redirected by HomeOrDownload or waiting on the auth splash. */}
        {background && status === "authed" && (
          <Suspense fallback={<SettingsWindowSkeleton />}>
            <SettingsRoute />
          </Suspense>
        )}

        {/* Mounted last: a fixed overlay above every route, so its no-drag
            rect is collected after whatever it covers. */}
        <WindowControls />
      </ErrorBoundary>
      <Toaster />
    </>
  );
}
