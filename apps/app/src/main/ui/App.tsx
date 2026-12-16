import { workTabPath } from "@/lib/work-route";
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
import { Routes, Route, useLocation, Navigate } from "react-router-dom";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  WORK_ROLE_PERMISSION_CATALOG,
  canWork,
} from "@kataria-syntex/shared/work-role-core";
import {
  SECTIONS,
  canOpenNavItem,
  firstWorkPath,
} from "@/ui/components/nav-config";
import { useMasters } from "@/store/masters";
import { lazyRoute } from "@/lib/lazy-route";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { hasCachedSession } from "@/ui/lib/session-hint";
import { isNative } from "@/lib/platform";
import { supportsWhatsAppTab } from "@/lib/platform-whatsapp";
import {
  PERMISSIONS_SETUP_PATH,
  useDevicePermissionsSetupState,
} from "@/lib/device-permissions";
import {
  WHATSAPP_TAB_PATH,
  isWhatsAppTab,
  useWorkTabs,
} from "@/store/work-tabs";
import { GuestRoute, ProtectedRoute } from "@/ui/components/protected-route";
import { Toaster } from "@/ui/components/toast";
const AppShell = lazyRoute(() =>
  import("@/ui/components/app-shell").then((m) => ({ default: m.AppShell })),
);
const AccountAccess = lazy(() =>
  import("@/ui/components/account-access").then((m) => ({
    default: m.AccountAccess,
  })),
);
const NotFoundPage = lazyRoute(() =>
  import("@/ui/pages/not-found").then((m) => ({ default: m.NotFoundPage })),
);
const PermissionsSetupPage = lazy(() =>
  import("@/ui/components/android-permissions").then((m) => ({
    default: m.PermissionsSetupPage,
  })),
);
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
} from "@/ui/components/public-skeletons";
import { ShellBootSkeleton } from "@/ui/components/shell-boot-skeleton";
import { routeSkeleton, type ShellRoute } from "@/ui/components/page-skeletons";
// Register styles stay eager: the boot frame's route skeletons wear them
// before the shell chunk exists (see skeleton-styles.contract.test.ts).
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
const ColourProgramPage = lazyRoute(() =>
  import("@/ui/pages/colour-program").then((m) => ({
    default: m.ColourProgramPage,
  })),
);
const JobReconciliationPage = lazyRoute(() =>
  import("@/ui/pages/job-reconciliation").then((m) => ({ default: m.default })),
);
const PackingPage = lazyRoute(() =>
  import("@/ui/pages/packing").then((m) => ({ default: m.PackingPage })),
);
const ChallansPage = lazyRoute(() =>
  import("@/ui/pages/challans").then((m) => ({ default: m.ChallansPage })),
);
const ColorRecipesPage = lazyRoute(() =>
  import("@/ui/pages/color-recipes").then((m) => ({
    default: m.ColorRecipesPage,
  })),
);
const PvcTubesPage = lazyRoute(() =>
  import("@/ui/pages/pvc-tubes").then((m) => ({ default: m.PvcTubesPage })),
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
  "/job-work": JobWorkPage.preload,
  "/job-work/received": WorkerArrivalsPage.preload,
  "/job-work/color-program": ColourProgramPage.preload,
  "/job-work/reconciliation": JobReconciliationPage.preload,
  "/packing": PackingPage.preload,
  "/challans": ChallansPage.preload,
  "/color-recipes": ColorRecipesPage.preload,
  "/pvc-tubes": PvcTubesPage.preload,
  "/masters": MastersPage.preload,
  "/recycle-bin": RecycleBinPage.preload,
  "/settings": SettingsRoute.preload,
  "/login/scan/": ScanApprovePage.preload,
};

/** Every shell nav item by its path, built once: `prefetchRoute` and every
 * `WorkScreen` render used to flatten and scan the same section list. */
const NAV_ITEMS_BY_PATH = new Map(
  SECTIONS.flatMap((section) => section.items).map((item) => [item.to, item]),
);

/**
 * The data every workspace register opens with, fetched straight into the
 * query cache so the page's own `useQuery` joins it instead of starting a
 * second request. Each entry mirrors its page's default criteria exactly; a
 * key that drifted from the page would buy a wasted request, never a wrong
 * one. Query modules are imported per route so none of them enters the eager
 * `App` chunk.
 */
function seedRouteQuery(key: string, account: string) {
  const company = useMasters.getState().activeCompanyId;
  // The chunk load is async: an account switch or company change in between
  // wipes the cache, and a stale prefetch must never write into the new one.
  const stillCurrent = () =>
    registerAccountKey(useAuth.getState().user) === account;
  const companyCurrent = () =>
    stillCurrent() && useMasters.getState().activeCompanyId === company;
  switch (key) {
    case "/":
      // The overview's first query needs nothing but the account and company;
      // its lanes seed themselves from the same response.
      if (!company) return;
      void import("@/lib/overview-queries")
        .then(({ overviewInitialQuery }) => {
          if (!companyCurrent()) return;
          return appQueryClient.prefetchQuery(
            overviewInitialQuery(account, company, ""),
          );
        })
        .catch(() => {});
      return;
    case "/orders":
      if (!company) return;
      void import("@/lib/orders-queries")
        .then(({ ordersPageQuery }) => {
          if (!companyCurrent()) return;
          return appQueryClient.prefetchInfiniteQuery(
            ordersPageQuery(account, {
              companyId: company,
              sort: "date",
              direction: "desc",
            }),
          );
        })
        .catch(() => {});
      return;
    case "/job-work":
      if (!company) return;
      void import("@/lib/job-sends-queries")
        .then(({ jobSendsPageQuery }) => {
          if (!companyCurrent()) return;
          return appQueryClient.prefetchInfiniteQuery(
            jobSendsPageQuery(account, {
              company,
              status: "all",
              sort: "date",
              direction: "desc",
            }),
          );
        })
        .catch(() => {});
      return;
    case "/job-work/received":
      if (!company) return;
      void import("@/lib/worker-arrivals-queries")
        .then(({ workerArrivalsPageQuery }) => {
          if (!companyCurrent()) return;
          return appQueryClient.prefetchInfiniteQuery(
            workerArrivalsPageQuery(account, company, {
              sort: "date",
              direction: "desc",
            }),
          );
        })
        .catch(() => {});
      return;
    case "/packing":
    case "/challans":
      if (!company) return;
      void import("@/lib/operation-queries")
        .then(({ operationRegisterQueryOptions }) => {
          if (!companyCurrent()) return;
          return appQueryClient.prefetchInfiniteQuery(
            operationRegisterQueryOptions(
              account,
              key === "/packing" ? "packing" : "challan",
              { company, sort: "date", direction: "desc" },
            ),
          );
        })
        .catch(() => {});
      return;
    case "/color-recipes":
      // The register's own rows are shades; the rest of its filters read the
      // master list the boot already started.
      void import("@/lib/masters-api")
        .then(({ masterListQuery }) => {
          if (!stillCurrent()) return;
          return appQueryClient.prefetchQuery(
            masterListQuery(account, "color"),
          );
        })
        .catch(() => {});
      return;
    case "/pvc-tubes":
      void import("@/lib/pvc-tubes-api")
        .then(({ pvcTubeItemsQuery }) => {
          if (!stillCurrent()) return;
          return appQueryClient.prefetchQuery(pvcTubeItemsQuery(account));
        })
        .catch(() => {});
      return;
    case "/recycle-bin":
      void import("@/lib/recycle-bin-queries")
        .then(({ recycleBinPageQuery }) => {
          if (!stillCurrent()) return;
          return appQueryClient.prefetchInfiniteQuery(
            recycleBinPageQuery(account, {
              deadline: "all",
              sort: "deletedAt",
              direction: "desc",
            }),
          );
        })
        .catch(() => {});
      return;
    case "/masters":
      void import("@/lib/master-register-queries")
        .then(({ masterRegisterPageQuery }) => {
          if (!stillCurrent()) return;
          return appQueryClient.prefetchInfiniteQuery(
            masterRegisterPageQuery(account, "company"),
          );
        })
        .catch(() => {});
      return;
    case "/job-work/color-program":
      if (!company) return;
      void import("@/lib/job-sends-queries")
        .then(({ colourProgramListQuery }) => {
          if (!companyCurrent()) return;
          return appQueryClient.prefetchQuery(
            colourProgramListQuery(account, { company, status: "all" }),
          );
        })
        .catch(() => {});
      return;
    case "/job-work/reconciliation":
      if (!company) return;
      void Promise.all([
        import("@/lib/job-sends-queries"),
        import("@kataria-syntex/shared/worker-reconciliation-core"),
      ])
        .then(([{ workerReconciliationQuery }, { currentYearMonth }]) => {
          if (!companyCurrent()) return;
          return appQueryClient.prefetchQuery(
            workerReconciliationQuery(account, company, currentYearMonth()),
          );
        })
        .catch(() => {});
      return;
    case "/raw-material":
      if (!company) return;
      void import("@/lib/raw-register-queries")
        .then(({ rawRegisterPageQuery }) => {
          if (!companyCurrent()) return;
          return appQueryClient.prefetchInfiniteQuery(
            rawRegisterPageQuery(account, company),
          );
        })
        .catch(() => {});
      return;
    default:
      return;
  }
}

/** The key a pathname prefetches as: a scan approval shares one chunk, and a
 *  legacy job link folds into the address that replaced it. */
function routeKey(pathname: string): string {
  return pathname.startsWith("/login/scan/")
    ? "/login/scan/"
    : (legacyJobPath(pathname) ?? pathname);
}

export function prefetchRoute(pathname: string): void {
  const key = routeKey(pathname);
  const { status } = useAuth.getState();
  const guestRoute =
    key === "/auth" || key === "/downloads" || key === "/login/scan/";
  // A known guest, or a boot still resolving auth with no cached session,
  // never mounts a shell route, so its chunk is not worth downloading either.
  // Only a cached session promises the workspace after a cold boot.
  if (
    !guestRoute &&
    (status === "guest" || (status === "loading" && !hasCachedSession()))
  )
    return;
  // Only a signed-in route mounts the workspace shell. A guest landing on
  // /downloads or /auth would otherwise download the whole shell chunk for a
  // screen it can never render, and a boot still resolving auth earns the
  // preload only when a cached session promises one, which is the cold-boot
  // call from main.tsx, which runs before bootstrap() hydrates the store.
  if (
    !guestRoute &&
    (status === "authed" || (status === "loading" && hasCachedSession()))
  ) {
    void AppShell.preload().catch(() => {});
  }
  void routePreloaders[key]?.().catch(() => {});
  // Chunk preload only. Data seeding waits for a dwell or an activation
  // (`prefetchRouteDataSoon` below; boot and sign-in call
  // `prefetchRouteData` directly), so sweeping across the sidebar does not
  // fire a register request per row passed over.
}

/** How long a hover or focus must rest on a route before its data seeds. */
const ROUTE_DATA_DWELL_MS = 250;
const routeDataTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Starts the chunk preload now, and the data seed after a short dwell. */
export function prefetchRouteDataSoon(pathname: string): void {
  const key = routeKey(pathname);
  cancelRouteDataPrefetch(pathname);
  const timer = setTimeout(() => {
    routeDataTimers.delete(key);
    prefetchRouteData(pathname);
  }, ROUTE_DATA_DWELL_MS);
  routeDataTimers.set(key, timer);
}

/** Cancels a dwell that pointer-leave or blur stopped before it fired. */
export function cancelRouteDataPrefetch(pathname: string): void {
  const key = routeKey(pathname);
  const timer = routeDataTimers.get(key);
  if (!timer) return;
  clearTimeout(timer);
  routeDataTimers.delete(key);
}

/**
 * Seeds the first query of the route a pathname lands on. Boot calls this once
 * `bootstrap()` has hydrated the cached profile, and sign-in calls it with the
 * landing route's chunk preload; hover intent reaches it only through the
 * dwell in `prefetchRouteDataSoon`.
 */
export function prefetchRouteData(pathname: string): void {
  const { user } = useAuth.getState();
  const account = registerAccountKey(user);
  if (!account) return;
  const key = routeKey(pathname);
  // Job work's own registers share one nav entry and one permission.
  const item = NAV_ITEMS_BY_PATH.get(workTabPath(key));
  if (!item || !canOpenNavItem(user, item)) return;
  seedRouteQuery(key, account);
}

/** The shell's screens, keyed by the same union as the skeleton map
 * (page-skeletons.tsx): a route that isn't a `ShellRoute` cannot be declared
 * here, and every `ShellRoute` needs a skeleton there. */
const SHELL_SCREENS: Record<ShellRoute, ReactNode> = {
  "/": <HomePage />,
  "/devices": <DevicesPage />,
  "/orders": <OrdersPage />,
  "/raw-material": <RawMaterialPage />,
  "/job-work": <JobWorkPage />,
  "/job-work/received": <WorkerArrivalsPage />,
  "/job-work/color-program": <ColourProgramPage />,
  "/job-work/reconciliation": <JobReconciliationPage />,
  "/packing": <PackingPage />,
  "/challans": <ChallansPage />,
  "/color-recipes": <ColorRecipesPage />,
  "/pvc-tubes": <PvcTubesPage />,
  "/recycle-bin": <RecycleBinPage />,
  "/settings": <SettingsRoute />,
  "/masters": <MastersPage />,
};

function WorkScreen({ path, children }: { path: string; children: ReactNode }) {
  const user = useAuth((state) => state.user);
  const item = NAV_ITEMS_BY_PATH.get(workTabPath(path));
  if (item && !canOpenNavItem(user, item))
    return <Navigate to={firstWorkPath(user)} replace />;
  return children;
}

/** Desktop: the work-tab pane hosts WhatsApp itself, so this route renders
 *  nothing while its tab is open. Without the tab (after a reload or a phone
 *  layout) it opens the first work page; other shells have no such page. */
function WhatsAppRoute() {
  const user = useAuth((state) => state.user);
  const open = useWorkTabs((state) => state.tabs.some(isWhatsAppTab));
  if (!supportsWhatsAppTab()) return <NotFoundPage />;
  if (open) return null;
  return <Navigate to={firstWorkPath(user)} replace />;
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
      <Route path={WHATSAPP_TAB_PATH} element={<WhatsAppRoute />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
});

/**
 * Android: the guided permission setup runs once after sign-in while required
 * access is missing, and again whenever Settings opens it. It stays open
 * until staff finish or skip, even after every permission is granted, so the
 * summary step is not cut short. Statuses that fail to load never block work.
 */
function usePermissionsSetup(authed: boolean, pathname: string) {
  const { supported, isLoading, needsGuidedSetup, setupCompleted } =
    useDevicePermissionsSetupState();
  // Latched once guided setup is needed: staff finish or skip it on its own
  // page, and a permission granted mid-flow must not close that page under
  // them. The latch is monotone and written during render on purpose: a
  // state write here re-rendered the whole shell access branch to reach the
  // same answer.
  const guided = useRef(false);
  if (authed && needsGuidedSetup) guided.current = true;
  if (!supported || !authed) return null;
  if (pathname === PERMISSIONS_SETUP_PATH) return "manual";
  if (setupCompleted) return null;
  if (guided.current) return "first-run";
  return isLoading ? "checking" : null;
}

function legacyJobPath(pathname: string) {
  switch (pathname.replace(/\/+$/, "")) {
    case "/send-to-job-worker":
      return "/job-work";
    case "/receive-from-job-worker":
      return "/job-work/received";
    case "/colour-program":
      return "/job-work/color-program";
    case "/reconciliation":
    case "/job-hisab":
    case "/hisab":
      return "/job-work/reconciliation";
    default:
      return null;
  }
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
  const permissionsSetup = usePermissionsSetup(
    status === "authed",
    location.pathname,
  );
  const jobPath = legacyJobPath(location.pathname);
  if (jobPath) {
    return (
      <Navigate
        to={{ pathname: jobPath, search: location.search, hash: location.hash }}
        state={location.state}
        replace
      />
    );
  }
  if (status === "guest" && location.pathname === "/") {
    return <Navigate to={isNative() ? "/auth" : "/downloads"} replace />;
  }
  // Auth loading and the native permission check share one mounted skeleton
  // branch, so moving from one boot phase to the next reuses the same element
  // instead of remounting a fresh skeleton that restarts its pulse.
  if (status === "loading" || permissionsSetup === "checking") {
    return <ShellBootSkeleton />;
  }
  if (permissionsSetup) {
    return (
      <Suspense fallback={<ShellBootSkeleton />}>
        <PermissionsSetupPage manual={permissionsSetup === "manual"} />
      </Suspense>
    );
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
          <Suspense fallback={<ShellBootSkeleton />}>
            <AccountAccess />
          </Suspense>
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
      <Suspense fallback={<ShellBootSkeleton />}>
        <AccountAccess />
      </Suspense>
    );
  }
  return (
    <ProtectedRoute>
      <Suspense fallback={<ShellBootSkeleton />}>
        <AppShell renderPage={renderPage}>
          <WorkRoutes
            href={`${location.pathname}${location.search}${location.hash}`}
          />
        </AppShell>
      </Suspense>
    </ProtectedRoute>
  );
}

/** Native shells ARE the installed app, so /downloads has nothing to offer
 * them, so it sends them to sign-in instead. Browsers keep the page. */
function DownloadOrAuth() {
  if (isNative()) return <Navigate to="/auth" replace />;
  return <DownloadPage />;
}

function RequiredUpdate() {
  // The updates store loads after mount: its check runs from an effect, so
  // parsing it before first paint only delayed the shell. Until it lands the
  // force-update dialog simply has not been triggered yet.
  const [required, setRequired] = useState(false);
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void import("@/store/updates")
      .then((mod) => {
        if (!active) return;
        setRequired(mod.useUpdates.getState().requiredMinVersion !== null);
        unsubscribe = mod.useUpdates.subscribe((state) => {
          if (active) setRequired(state.requiredMinVersion !== null);
        });
      })
      .catch(() => {});
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);
  if (!required) return null;
  return (
    <Suspense fallback={null}>
      <UpdateDialog />
    </Suspense>
  );
}

export function App() {
  const status = useAuth((s) => s.status);
  const scrollRef = useRef<HTMLDivElement>(null);
  const location = useLocation();

  useEffect(() => {
    void import("@/store/updates")
      .then((mod) => mod.initUpdateChecks())
      .catch(() => {});
    // Every return to the tab used to run a full bootstrap. The store
    // throttles it to once a minute and shares the in-flight call instead.
    const refresh = () => {
      if (
        document.visibilityState === "visible" &&
        useAuth.getState().status === "authed"
      )
        void useAuth.getState().reconcileForeground();
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  useEffect(() => {
    if (status === "authed")
      void useMasters
        .getState()
        .load()
        .catch(() => undefined);
  }, [status]);

  // Signing in on a device with no cached session is the first moment the
  // workspace shell can mount. Start its chunk and the landing route's data
  // here, so the shell's own suspense does not wait for a download that could
  // have started one render earlier.
  const signedInPrefetch = useRef(false);
  useEffect(() => {
    if (status !== "authed" || signedInPrefetch.current) return;
    signedInPrefetch.current = true;
    prefetchRoute(window.location.pathname);
    prefetchRouteData(window.location.pathname);
  }, [status]);

  // An unknown URL lands on the lazy NotFoundPage inside the shell. Its
  // chunk shares nothing with first paint, so it is not part of boot, but
  // once the session is live, idle-preload it so a stale bookmark or typo
  // paints the 404 screen instead of flashing the boot skeleton behind it.
  useEffect(() => {
    if (status !== "authed") return;
    const preloadNotFound = () => void NotFoundPage.preload().catch(() => {});
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(preloadNotFound);
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(preloadNotFound, 1000);
    return () => window.clearTimeout(timer);
  }, [status]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [location.pathname]);

  return (
    <ErrorBoundary resetOn={location.pathname}>
      <ChromeDragStrip />
      <RequiredUpdate />
      <div ref={scrollRef} className="app-scroll">
        {/* Defensive guard: every route owns its own fallback, so this
            boundary only catches a suspension nothing below it claimed, where
            a blank viewport there would instead hold the shell frame. */}
        <Suspense fallback={<ShellBootSkeleton />}>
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
