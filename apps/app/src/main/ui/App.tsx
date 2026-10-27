import { Suspense, useEffect, useRef, type ReactNode } from "react";
import { Routes, Route, useLocation, Navigate, Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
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
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/ui/components/ui/card";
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
      <nav aria-label="Home navigation" className="grid gap-6 md:grid-cols-2">
        {[...SECTIONS].reverse().map((section) => (
          <Card key={section.title} className="p-2">
            <CardHeader className="px-3 py-2">
              <CardTitle className="text-sm font-semibold tracking-tight text-foreground">
                {section.title}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1 p-1">
              {section.items
                .filter((item) => item.to !== "/")
                .map((item) => (
                  <Link
                    key={item.to}
                    to={item.to}
                    className="flex min-h-10 items-center justify-between gap-3 rounded-lg px-3 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted/80 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex size-7 items-center justify-center rounded-md bg-muted text-foreground">
                        <item.icon className="size-4" aria-hidden />
                      </div>
                      <span>{item.label}</span>
                    </div>
                    <ChevronRight
                      className="size-4 text-muted-foreground"
                      aria-hidden
                    />
                  </Link>
                ))}
            </CardContent>
          </Card>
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
    void bootstrap();
    initUpdateChecks();
  }, [bootstrap]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [location.pathname]);

  return (
    <ErrorBoundary key={location.pathname}>
      <ChromeDragStrip />
      <UpdateDialog />
      <div ref={scrollRef} className="app-scroll">
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<HomeOrDownload />} />
            <Route
              path="/downloads"
              element={
                <Suspense fallback={<DownloadSkeleton />}>
                  <DownloadOrAuth />
                </Suspense>
              }
            />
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
      <Toaster />
      <WindowControls />
    </ErrorBoundary>
  );
}
