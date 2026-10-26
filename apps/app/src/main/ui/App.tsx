import { Suspense, useEffect, useRef, type ReactNode } from "react";
import { Routes, Route, useLocation, Navigate, Link } from "react-router-dom";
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
import { Skeleton } from "@/ui/components/motion";
import { PageHeader } from "@/ui/components/page-header";
import { SECTIONS } from "@/ui/components/nav-config";
import {
  AuthSkeleton,
  DownloadSkeleton,
  ScanApproveSkeleton,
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
 * `/settings` is a separate shell route. */
const SHELL_SCREENS: Record<Exclude<ShellRoute, "/">, ReactNode> = {
  "/devices": <DevicesPage />,
  "/raw-material": <RawMaterialPage />,
  "/recycle-bin": <RecycleBinPage />,
};

function Home() {
  return (
    <div className="page-constrained page-stack">
      <PageHeader title="Home" description="Choose where to work." />
      <nav
        aria-label="Home navigation"
        className="grid gap-(--space-section) md:grid-cols-2"
      >
        {[...SECTIONS].reverse().map((section) => (
          <section key={section.title}>
            <h2 className="mb-3 text-(length:--text-section) font-semibold">
              {section.title}
            </h2>
            <div className="divide-y divide-border">
              {section.items
                .filter((item) => item.to !== "/")
                .map((item) => (
                  <Link
                    key={item.to}
                    to={item.to}
                    className="flex min-h-(--row-h-data) items-center gap-(--space-inline) rounded-(--radius-control) px-3 py-3 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <item.icon className="size-(--icon-size)" aria-hidden />
                    {item.label}
                  </Link>
                ))}
            </div>
          </section>
        ))}
      </nav>
    </div>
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
  const scrollRef = useRef<HTMLDivElement>(null);
  const location = useLocation();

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
  // stays the one that matters.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [location.pathname]);

  return (
    <>
      <ErrorBoundary>
        {/* FIRST element in the app root, always: the window's only drag rect
            (title-bar.tsx explains why that position is the fix). */}
        <ChromeDragStrip />
        <UpdateDialog />
        <div ref={scrollRef} className="app-scroll">
          {/* Shell routes never reach this boundary — AppShell's inner
                 Suspense (page-skeletons.tsx routeSkeleton) sits closer to the
                 lazy page and shows a page-shaped fallback inside the chrome.
                 Only standalone routes below carry their own fallbacks. */}
          <Suspense fallback={null}>
            <Routes>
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
                <Route
                  path="/settings"
                  element={
                    <Suspense
                      fallback={
                        <div
                          aria-label="Loading settings"
                          className="max-w-[var(--content-max)] space-y-4"
                        >
                          <Skeleton className="h-6 w-32" />
                          <Skeleton className="h-12 w-full" />
                          <Skeleton className="h-12 w-full" />
                          <Skeleton className="h-12 w-full" />
                        </div>
                      }
                    >
                      <SettingsRoute />
                    </Suspense>
                  }
                />
                {Object.entries(SHELL_SCREENS).map(([path, element]) => (
                  <Route key={path} path={path} element={element} />
                ))}
              </Route>

              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </div>

        {/* Mounted last: a fixed overlay above every route, so its no-drag
            rect is collected after whatever it covers. */}
        <WindowControls />
      </ErrorBoundary>
      <Toaster />
    </>
  );
}
