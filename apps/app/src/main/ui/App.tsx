import {
  lazy,
  memo,
  useCallback,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Routes, Route, useLocation, Navigate, Link } from "react-router-dom";
import { friendlyError, toastError, useAuth } from "@kataria-syntex/app-core";
import { Button } from "@/ui/components/ui/button";
import { LoadingButton } from "@/ui/components/loading-button";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { WORK_ROLE_PERMISSION_CATALOG, canWork } from "@kataria-syntex/shared";
import {
  SECTIONS,
  canOpenNavItem,
  firstWorkPath,
} from "@/ui/components/nav-config";
import { initUpdateChecks } from "@/store/updates";
import { useMasters } from "@/store/masters";
import { lazyRoute } from "@/lib/lazy-route";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { masterListQuery, rawRegisterQuery } from "@/lib/register-queries";
import { isNative } from "@/lib/platform";
import { GuestRoute, ProtectedRoute } from "@/ui/components/protected-route";
import { AppShell } from "@/ui/components/app-shell";
import { Toaster } from "@/ui/components/toast";
const UpdateDialog = lazy(() =>
  import("@/ui/components/update-dialog").then((m) => ({
    default: m.UpdateDialog,
  })),
);
import { ErrorBoundary } from "@/ui/components/error-boundary";
import { ChromeDragStrip, WindowControls } from "@/ui/components/title-bar";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import {
  AuthSkeleton,
  DownloadSkeleton,
  ScanApproveSkeleton,
  routeSkeleton,
  type ShellRoute,
} from "@/ui/components/page-skeletons";
import { NotFoundPage } from "@/ui/pages/not-found";
import "@/ui/styles/screens.css";

const HomePage = lazyRoute(() =>
  import("@/ui/pages/home").then((m) => ({ default: m.HomePage })),
);

const OrdersPage = lazyRoute(() =>
  import("@/ui/pages/orders").then((m) => ({ default: m.OrdersPage })),
);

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
  import("@/ui/components/settings-page").then((m) => ({
    default: m.SettingsRoute,
  })),
);
const RawMaterialPage = lazyRoute(() =>
  import("@/ui/pages/raw-material").then((m) => ({
    default: m.RawMaterialPage,
  })),
);
const JobWorkPage = lazyRoute(() =>
  import("@/ui/pages/job-work").then((m) => ({ default: m.JobWorkPage })),
);
const WorkerArrivalsPage = lazyRoute(() =>
  import("@/ui/pages/worker-arrivals").then((m) => ({
    default: m.WorkerArrivalsPage,
  })),
);
const MastersPage = lazyRoute(() =>
  import("@/ui/pages/masters").then((m) => ({ default: m.MastersPage })),
);
const RecycleBinPage = lazyRoute(() =>
  import("@/ui/pages/recycle-bin").then((m) => ({
    default: m.RecycleBinPage,
  })),
);

const routePreloaders: Record<string, () => Promise<unknown>> = {
  "/": HomePage.preload,
  "/orders": OrdersPage.preload,
  "/auth": AuthPage.preload,
  "/downloads": DownloadPage.preload,
  "/devices": DevicesPage.preload,
  "/raw-material": RawMaterialPage.preload,
  "/send-to-job-worker": JobWorkPage.preload,
  "/receive-from-job-worker": WorkerArrivalsPage.preload,
  "/masters": MastersPage.preload,
  "/recycle-bin": RecycleBinPage.preload,
  "/settings": SettingsRoute.preload,
  "/login/scan/": ScanApprovePage.preload,
};

export function prefetchRoute(pathname: string) {
  const key = pathname.startsWith("/login/scan/") ? "/login/scan/" : pathname;
  void routePreloaders[key]?.().catch(() => {});
  const user = useAuth.getState().user;
  const account = registerAccountKey(user);
  if (!account) return;
  if (key !== "/masters" && key !== "/raw-material") return;
  const item = SECTIONS.flatMap((section) => section.items).find(
    (entry) => entry.to === key,
  );
  if (!item || !canOpenNavItem(user, item)) return;
  if (key === "/masters") {
    void appQueryClient.prefetchQuery(masterListQuery(account, "company"));
  } else {
    const company = useMasters.getState().activeCompanyId;
    if (company)
      void appQueryClient.prefetchQuery(rawRegisterQuery(account, company));
  }
}

/** The shell's screens, keyed by the same union as the skeleton map
 * (page-skeletons.tsx): a route that isn't a `ShellRoute` cannot be declared
 * here, and every `ShellRoute` needs a skeleton there. */
const SHELL_SCREENS: Record<ShellRoute, ReactNode> = {
  "/": <HomePage />,
  "/devices": <DevicesPage />,
  "/orders": <OrdersPage />,
  "/raw-material": <RawMaterialPage />,
  "/send-to-job-worker": <JobWorkPage />,
  "/receive-from-job-worker": <WorkerArrivalsPage />,
  "/recycle-bin": <RecycleBinPage />,
  "/settings": <SettingsRoute />,
  "/masters": <MastersPage />,
};

function WorkScreen({ path, children }: { path: string; children: ReactNode }) {
  const user = useAuth((state) => state.user);
  const item = SECTIONS.flatMap((section) => section.items).find(
    (entry) => entry.to === path,
  );
  if (item && !canOpenNavItem(user, item))
    return <Navigate to={firstWorkPath(user)} replace />;
  return children;
}

const WorkRoutes = memo(function WorkRoutes({ href }: { href: string }) {
  return (
    <Routes location={href}>
      {Object.entries(SHELL_SCREENS).map(([path, element]) => (
        <Route
          key={path}
          path={path}
          element={
            <WorkScreen path={path}>
              <ErrorBoundary key={path}>{element}</ErrorBoundary>
            </WorkScreen>
          }
        />
      ))}
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
});

/** Keep account actions usable while the owner has not assigned work access. */
function AccountAccess() {
  const logout = useAuth((state) => state.logout);
  const [leaving, setLeaving] = useState(false);
  async function signOut() {
    if (leaving) return;
    setLeaving(true);
    try {
      await logout();
    } catch (error) {
      toastError("Could not sign out", friendlyError(error));
    } finally {
      setLeaving(false);
    }
  }
  return (
    <main className="min-h-dvh px-(--gutter) py-(--space-section)">
      <PageLayout width="compact">
        <PageHeader
          title="Account access"
          description="No work access is assigned. Ask the owner to choose a work role for your account."
        />
        <div className="flex flex-wrap gap-3">
          <Button
            variant="outline"
            render={<Link to="/devices" />}
            nativeButton={false}
          >
            Devices
          </Button>
          <Button
            variant="outline"
            render={<Link to="/settings" />}
            nativeButton={false}
          >
            Settings
          </Button>
          <LoadingButton
            variant="outline"
            loading={leaving}
            onClick={() => void signOut()}
          >
            Sign out
          </LoadingButton>
        </div>
      </PageLayout>
    </main>
  );
}

function ShellAccess() {
  const renderPage = useCallback(
    (href: string) => <WorkRoutes href={href} />,
    [],
  );
  const status = useAuth((s) => s.status);
  const user = useAuth((s) => s.user);
  const location = useLocation();
  const phone = useFormFactor();
  if (status === "guest" && location.pathname === "/") {
    return <Navigate to={isNative() ? "/auth" : "/downloads"} replace />;
  }
  if (
    status === "authed" &&
    !WORK_ROLE_PERMISSION_CATALOG.some((permission) =>
      canWork(user, permission),
    )
  ) {
    if (!phone && location.pathname !== "/devices") {
      return (
        <>
          <AccountAccess />
          {location.pathname === "/settings" && (
            <Suspense fallback={routeSkeleton("/settings")}>
              <SettingsRoute />
            </Suspense>
          )}
        </>
      );
    }
    return location.pathname === "/devices" ||
      location.pathname === "/settings" ? (
      <Suspense
        fallback={routeSkeleton(
          location.pathname === "/devices" ? "/devices" : "/settings",
        )}
      >
        {location.pathname === "/devices" ? <DevicesPage /> : <SettingsRoute />}
      </Suspense>
    ) : (
      <AccountAccess />
    );
  }
  return (
    <ProtectedRoute>
      <AppShell renderPage={renderPage}>
        <WorkRoutes
          href={`${location.pathname}${location.search}${location.hash}`}
        />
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

  useEffect(() => {
    initUpdateChecks();
    const refresh = () => {
      if (
        document.visibilityState === "visible" &&
        useAuth.getState().status === "authed"
      )
        void bootstrap();
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [bootstrap]);

  useEffect(() => {
    if (status === "authed")
      void useMasters
        .getState()
        .load()
        .catch(() => undefined);
  }, [status]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [location.pathname]);

  return (
    <ErrorBoundary resetOn={location.pathname}>
      <ChromeDragStrip />
      {isNative() && (
        <Suspense fallback={null}>
          <UpdateDialog />
        </Suspense>
      )}
      <div ref={scrollRef} className="app-scroll">
        <Suspense fallback={null}>
          <Routes location={location}>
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
            <Route path="/*" element={<ShellAccess />} />
          </Routes>
        </Suspense>
      </div>
      <Toaster />
      <WindowControls />
    </ErrorBoundary>
  );
}
