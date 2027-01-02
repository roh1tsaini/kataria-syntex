import { workTabPath } from "@/lib/work-route";
import {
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
import { SECTIONS, firstWorkPath } from "@/ui/components/nav-config";
import { expectedCompanyId, useMasters } from "@/store/masters";
import { canEdit } from "@kataria-syntex/shared/access";
import { MASTER_LISTS } from "@kataria-syntex/shared/master-kinds";
import { todayIso } from "@/ui/lib/date-iso";
import { lazyRoute } from "@/lib/lazy-route";
import { quietMoment, startWarming, watchInput } from "@/lib/warm-code";
import { NoAccessPage } from "@/ui/pages/no-access";
import { NotFoundPage } from "@/ui/pages/not-found";
import { phoneLayoutNow } from "@/ui/hooks/use-form-factor";
import { loadDrawerModule } from "@/ui/lib/phone-drawer-loader";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { hasCachedSession } from "@/ui/lib/session-hint";
import { isPlainBrowser } from "@/lib/platform";
import { supportsWhatsAppTab } from "@/lib/platform-whatsapp";
import { canOpenHref, canOpenPath } from "@/ui/lib/route-access";
import { useDevicePermissionsSetupState } from "@/lib/device-permissions";
import {
  WHATSAPP_TAB_PATH,
  isWhatsAppTab,
  useWorkTabs,
} from "@/store/work-tabs";
import { GuestRoute, ProtectedRoute } from "@/ui/components/protected-route";
import { Toaster } from "@/ui/components/toast";
const AppShell = lazyRoute(() =>
  Promise.all([
    import("@/ui/components/app-shell"),
    phoneLayoutNow() ? loadDrawerModule().catch(() => null) : null,
  ]).then(([m]) => ({ default: m.AppShell })),
);
const PermissionsSetupPage = lazyRoute(() =>
  import("@/ui/components/android-permissions").then((m) => ({
    default: m.PermissionsSetupPage,
  })),
);
const UpdateDialog = lazyRoute(() =>
  import("@/ui/components/update-dialog").then((m) => ({
    default: m.UpdateDialog,
  })),
);
import { ErrorBoundary } from "@/ui/components/error-boundary";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { ChromeDragStrip, WindowControls } from "@/ui/components/title-bar";
import {
  AuthSkeleton,
  ConnectAiSkeleton,
  ScanApproveSkeleton,
} from "@/ui/components/public-skeletons";
import { ShellBootSkeleton } from "@/ui/components/shell-boot-skeleton";
import { CompanyGate } from "@/ui/components/company-gate";
import { TaskSkeleton, type ShellRoute } from "@/ui/components/page-skeletons";
// Register styles stay eager: the boot frame's route skeletons wear them
// before the shell chunk exists (see skeleton-first-paint.test.ts).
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
const ConnectAiPage = lazyRoute(() =>
  import("@/ui/pages/connect-ai").then((m) => ({ default: m.ConnectAiPage })),
);
const SettingsRoute = lazyRoute(() =>
  import("@/ui/components/settings-page").then((m) => ({
    default: m.SettingsRoute,
  })),
);
const ChallansPage = lazyRoute(() =>
  import("@/ui/pages/challans").then((m) => ({ default: m.ChallansPage })),
);
const JobWorkPage = lazyRoute(() =>
  import("@/ui/pages/job-work").then((m) => ({ default: m.JobWorkPage })),
);
const ColorRecipesPage = lazyRoute(() =>
  import("@/ui/pages/color-recipes").then((m) => ({
    default: m.ColorRecipesPage,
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
const HistoryPage = lazyRoute(() =>
  import("@/ui/pages/history").then((m) => ({ default: m.HistoryPage })),
);
const UsersPage = lazyRoute(() =>
  import("@/ui/pages/users").then((m) => ({ default: m.UsersPage })),
);
const routePreloaders: Record<string, () => Promise<unknown>> = {
  "/": HomePage.preload,
  "/orders": OrdersPage.preload,
  "/auth": AuthPage.preload,
  "/downloads": DownloadPage.preload,
  "/challans": ChallansPage.preload,
  "/job-work": JobWorkPage.preload,
  "/color-recipes": ColorRecipesPage.preload,
  "/masters": MastersPage.preload,
  "/recycle-bin": RecycleBinPage.preload,
  "/logs": HistoryPage.preload,
  "/users": UsersPage.preload,
  "/settings": SettingsRoute.preload,
  "/login/scan/": ScanApprovePage.preload,
};

/** Every shell nav item by its path, built once for `prefetchRoute` and
 * `WorkScreen`. */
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
function seedRouteQuery(href: string, account: string) {
  const [pathname = "", search = ""] = href.split(/[?#]/);
  const key = routeKey(pathname);
  const params = new URLSearchParams(search);
  const company = expectedCompanyId();
  // The chunk load is async: an account switch or company change in between
  // wipes the cache, and a stale prefetch must never write into the new one.
  const stillCurrent = () =>
    registerAccountKey(useAuth.getState().user) === account;
  const companyCurrent = () =>
    stillCurrent() && expectedCompanyId() === company;
  switch (key) {
    case "/":
      // Prefetch Home's three urgent order-row lanes directly. They are
      // orders, so only for someone who may open Orders.
      if (!company || !canOpenPath(useAuth.getState().user, "/orders")) return;
      void import("@/lib/job-work-flow-queries")
        .then(({ homeLaneQuery }) => {
          if (!companyCurrent()) return;
          return Promise.all(
            (["to_send", "at_worker", "ready"] as const).map((need) =>
              appQueryClient.prefetchInfiniteQuery(
                homeLaneQuery(account, company, need),
              ),
            ),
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
              status: "open",
              sort: "date",
              direction: "desc",
            }),
          );
        })
        .catch(() => {});
      return;
    case "/challans":
      if (!company) return;
      void Promise.all([
        import("@/lib/challan-types"),
        import("@/lib/operation-queries"),
        import("@/ui/components/challan-chips"),
      ])
        .then(
          async ([
            { challanTypesQuery },
            { challanRegisterQueryOptions, challanDraftsQuery },
            { openingChallanType },
          ]) => {
            if (!companyCurrent()) return;
            const user = useAuth.getState().user;
            if (
              user &&
              (canEdit(user, "challans") || canEdit(user, "job_work"))
            )
              void appQueryClient.prefetchQuery(
                challanDraftsQuery(account, company),
              );
            const { types } = await appQueryClient.fetchQuery(
              challanTypesQuery(account, company, todayIso()),
            );
            const typeId = openingChallanType(types);
            if (!typeId || !companyCurrent()) return;
            return appQueryClient.prefetchInfiniteQuery(
              challanRegisterQueryOptions(account, {
                company,
                typeId,
                sort: "date",
                direction: "desc",
              }),
            );
          },
        )
        .catch(() => {});
      return;
    case "/job-work":
      if (!company) return;
      void import("@/lib/job-work-flow-queries")
        .then(
          ({ jobWorkLotsQuery, jobWorkRejectsQuery, jobWorkWorkersQuery }) => {
            if (!companyCurrent()) return;
            const worker = params.get("worker")?.trim() || "";
            return Promise.all([
              appQueryClient.prefetchQuery(
                jobWorkWorkersQuery(account, company),
              ),
              appQueryClient.prefetchQuery(
                jobWorkRejectsQuery(account, company),
              ),
              appQueryClient.prefetchInfiniteQuery(
                jobWorkLotsQuery(account, {
                  company,
                  state: "returned",
                  unassigned: false,
                }),
              ),
              ...(worker
                ? [
                    appQueryClient.prefetchInfiniteQuery(
                      jobWorkLotsQuery(account, {
                        company,
                        worker,
                        state: "out",
                        unassigned: false,
                      }),
                    ),
                  ]
                : []),
            ]);
          },
        )
        .catch(() => {});
      return;
    case "/color-recipes":
      // Each recipe pairs a denier with a color from the Colors list, so the register
      // seeds its own list query.
      void import("@/lib/color-recipes-api")
        .then(({ colorRecipesQueryOptions }) => {
          if (!stillCurrent()) return;
          return appQueryClient.prefetchQuery(
            colorRecipesQueryOptions(account),
          );
        })
        .catch(() => {});
      return;
    case "/recycle-bin":
      if (!company) return;
      void import("@/lib/recycle-bin-queries")
        .then(({ recycleBinPageQuery }) => {
          if (!companyCurrent()) return;
          return appQueryClient.prefetchInfiniteQuery(
            recycleBinPageQuery(account, {
              company,
              deadline: "all",
              sort: "deletedAt",
              direction: "desc",
            }),
          );
        })
        .catch(() => {});
      return;
    case "/logs":
      void import("@/lib/history-queries")
        .then(({ historyPageQuery }) => {
          if (!stillCurrent()) return;
          return appQueryClient.prefetchInfiniteQuery(
            historyPageQuery(account, {}),
          );
        })
        .catch(() => {});
      return;
    case "/users":
      void import("@/lib/users-queries")
        .then(({ usersQuery }) => {
          if (!stillCurrent()) return;
          return appQueryClient.prefetchQuery(usersQuery(account));
        })
        .catch(() => {});
      return;
    case "/masters": {
      const wanted = params.get("list");
      const list =
        MASTER_LISTS.find(({ kind }) => kind === wanted)?.kind ?? "company";
      void import("@/lib/master-register-queries")
        .then(({ masterRegisterPageQuery }) => {
          if (!stillCurrent()) return;
          return appQueryClient.prefetchInfiniteQuery(
            masterRegisterPageQuery(account, list),
          );
        })
        .catch(() => {});
      return;
    }
    default:
      return;
  }
}

/** The key a pathname prefetches as: a scan approval shares one chunk. */
function routeKey(pathname: string): string {
  return pathname.startsWith("/login/scan/") ? "/login/scan/" : pathname;
}

export function prefetchRoute(pathname: string): void {
  const key = routeKey(pathname);
  if (key === "/downloads" && !isPlainBrowser()) return;
  const { status } = useAuth.getState();
  const guestRoute = key === "/auth" || key === "/login/scan/";
  // A known guest, or a boot still resolving auth with no cached session,
  // never mounts a shell route, so its chunk is not worth downloading either.
  // Only a cached session promises the workspace after a cold boot.
  if (
    !guestRoute &&
    (status === "guest" || (status === "loading" && !hasCachedSession()))
  )
    return;
  // Only a signed-in route mounts the workspace shell. A guest landing on
  // /auth would otherwise download the whole shell chunk for a screen it can
  // never render, and a boot still resolving auth earns the preload only when
  // a cached session promises one, which is the cold-boot call from main.tsx,
  // which runs before bootstrap() hydrates the store.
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
const ROUTE_DATA_DWELL_MS = 80;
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
 * Seeds the first query of the page an address lands on, list and view included. Boot calls this once
 * `bootstrap()` has hydrated the cached profile, and sign-in calls it with the
 * landing route's chunk preload; hover intent reaches it only through the
 * dwell in `prefetchRouteDataSoon`.
 */
export function prefetchRouteData(href: string): void {
  const { user } = useAuth.getState();
  const account = registerAccountKey(user);
  if (!account) return;
  const key = routeKey(href.split(/[?#]/, 1)[0] ?? "/");
  if (!NAV_ITEMS_BY_PATH.has(workTabPath(key))) return;
  // A read the server would refuse is never worth sending.
  if (!canOpenPath(user, workTabPath(key))) return;
  seedRouteQuery(href, account);
}

const WARM_START_MS = 600;
const WARM_STEP_MS = 120;
/** A page that never settles, such as one waiting offline, stops holding the
 *  others back after this long. */
const WARM_WAIT_MS = 8_000;

/** Resolves when nothing is being read, or at the latest after `WARM_WAIT_MS`. */
function readsSettled(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const cache = appQueryClient.getQueryCache();
    const done = () => {
      window.clearTimeout(limit);
      unsubscribe();
      resolve();
    };
    const limit = window.setTimeout(done, WARM_WAIT_MS);
    const unsubscribe = cache.subscribe(() => {
      if (appQueryClient.isFetching() === 0) done();
    });
    signal.addEventListener("abort", done, { once: true });
    if (appQueryClient.isFetching() === 0) done();
  });
}

const pause = (ms: number) =>
  new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/**
 * Loads every page this person may open, one at a time, once the page on
 * screen has settled, with its first rows. It is one read per page for each app
 * start or company switch, and a person saving mobile data gets none of it.
 */
function useWarmWorkspace() {
  const status = useAuth((state) => state.status);
  const user = useAuth((state) => state.user);
  const company = useMasters((state) => state.activeCompanyId);
  useEffect(() => {
    if (status !== "authed" || !company) return;
    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection;
    if (connection?.saveData) return;
    const paths = [...NAV_ITEMS_BY_PATH.keys()].filter(
      (path) =>
        (path !== "/downloads" || isPlainBrowser()) && canOpenPath(user, path),
    );
    const controller = new AbortController();
    const { signal } = controller;
    const stopWatching = watchInput();
    void (async () => {
      // The page on screen first: on a slow line every other file would only
      // take room from the ones it is still waiting for.
      await Promise.all([
        AppShell.preload(),
        routePreloaders[routeKey(window.location.pathname)]?.(),
      ]).catch(() => undefined);
      if (signal.aborted) return;
      // The loading frames of forms and records come next: a press on one
      // before its page is here would have nothing to show.
      void TaskSkeleton.preload().catch(() => undefined);
      await pause(WARM_START_MS);
      await readsSettled(signal);
      for (const path of paths) {
        await quietMoment();
        if (signal.aborted) return;
        // One page at a time, so a press never waits behind several.
        prefetchRoute(path);
        prefetchRouteData(path);
        await routePreloaders[path]?.().catch(() => undefined);
        await pause(WARM_STEP_MS);
      }
      // Every page is here: now the popups they open.
      if (!signal.aborted) await startWarming();
    })().finally(stopWatching);
    return () => controller.abort();
  }, [status, user, company]);
}

/** The shell's screens, keyed by the same union as the skeleton map
 * (page-skeletons.tsx): a route that isn't a `ShellRoute` cannot be declared
 * here, and every `ShellRoute` needs a skeleton there. */
const SHELL_SCREENS: Record<ShellRoute, ReactNode> = {
  "/": (
    <CompanyGate title="Home">
      <HomePage />
    </CompanyGate>
  ),
  "/orders": (
    <CompanyGate title="Orders">
      <OrdersPage />
    </CompanyGate>
  ),
  "/challans": (
    <CompanyGate title="Challans">
      <ChallansPage />
    </CompanyGate>
  ),
  "/job-work": (
    <CompanyGate title="Job work">
      <JobWorkPage />
    </CompanyGate>
  ),
  "/color-recipes": <ColorRecipesPage />,
  "/recycle-bin": (
    <CompanyGate title="Recycle bin">
      <RecycleBinPage />
    </CompanyGate>
  ),
  "/logs": <HistoryPage />,
  "/users": <UsersPage />,
  "/downloads": <DownloadRoute />,
  "/settings": <SettingsRoute />,
  "/masters": <MastersPage />,
};

/** Desktop: the work-tab pane hosts WhatsApp itself, so this route renders
 *  nothing while its tab is open. Without the tab (after a reload or a phone
 *  layout) it opens the first work page; other shells have no such page. */
function WhatsAppRoute() {
  const open = useWorkTabs((state) => state.tabs.some(isWhatsAppTab));
  if (!supportsWhatsAppTab()) return <NotFoundPage />;
  if (open) return null;
  return <Navigate to={firstWorkPath()} replace />;
}

/** A page or page task this person may not open answers with a plain note
 *  instead of the page, for a direct link and for a change that lands while the
 *  page is open. */
function AccessGate({ children }: { children: ReactNode }) {
  const location = useLocation();
  const allowed = useAuth((state) =>
    canOpenHref(state.user, `${location.pathname}${location.search}`),
  );
  return allowed ? children : <NoAccessPage />;
}

const WorkRoutes = memo(function WorkRoutes({ href }: { href: string }) {
  return (
    <Routes location={href}>
      {Object.entries(SHELL_SCREENS).map(([path, element]) => (
        <Route
          key={path}
          path={path}
          element={
            <ErrorBoundary key={path}>
              <AccessGate>{element}</AccessGate>
            </ErrorBoundary>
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
 * access is missing. It stays open until staff press Continue, even after every
 * permission is granted, so the page never closes under a finger. Statuses
 * that fail to load never block work.
 */
function usePermissionsSetup(authed: boolean) {
  const { supported, isLoading, needsGuidedSetup, setupCompleted } =
    useDevicePermissionsSetupState();
  // Latched once guided setup is needed: staff leave it on its own
  // page, and a permission granted mid-flow must not close that page under
  // them. The latch is monotone and written during render on purpose: a
  // state write here re-rendered the whole shell access branch to reach the
  // same answer.
  const guided = useRef(false);
  if (authed && needsGuidedSetup) guided.current = true;
  if (!supported || !authed) return null;
  if (setupCompleted) return null;
  if (guided.current) return "needed";
  return isLoading ? "checking" : null;
}

function ShellAccess() {
  const renderPage = useCallback(
    (href: string) => <WorkRoutes href={href} />,
    [],
  );
  const status = useAuth((s) => s.status);
  const location = useLocation();
  const permissionsSetup = usePermissionsSetup(status === "authed");
  if (status === "guest" && location.pathname === "/") {
    return <Navigate to="/auth" replace />;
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
        <PermissionsSetupPage />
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

/** Installed desktop and Android apps have nothing to download, so opening
 *  /downloads there returns to the home page. Plain browsers keep the page. */
function DownloadRoute() {
  if (!isPlainBrowser()) return <Navigate to="/" replace />;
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
    <LazyLoadBoundary fallback={null}>
      <Suspense fallback={null}>
        <UpdateDialog />
      </Suspense>
    </LazyLoadBoundary>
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
    // Reconcile on return to the tab; the store throttles it to once a minute
    // and shares any in-flight call.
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

  // An access change wipes the data caches, so the shared lists load again
  // for the new profile, not only on sign-in.
  const authVersion = useAuth((s) => s.user?.authVersion);
  const access = useAuth((s) => s.user?.access);
  useEffect(() => {
    if (status === "authed")
      void useMasters
        .getState()
        .load()
        .catch(() => undefined);
  }, [status, authVersion, access]);

  // Signing in on a device with no cached session is the first moment the
  // workspace shell can mount. Start its chunk and the landing route's data
  // here, so the shell's own suspense does not wait for a download that could
  // have started one render earlier.
  useWarmWorkspace();
  const signedInPrefetch = useRef(false);
  useEffect(() => {
    if (status !== "authed") {
      // The next sign-in on this device prefetches again.
      signedInPrefetch.current = false;
      return;
    }
    if (signedInPrefetch.current) return;
    signedInPrefetch.current = true;
    prefetchRoute(window.location.pathname);
    prefetchRouteData(window.location.pathname + window.location.search);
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
            {/* Where an AI app sends a person; its code is the permission. */}
            <Route
              path="/connect-ai"
              element={
                <Suspense fallback={<ConnectAiSkeleton />}>
                  <ConnectAiPage />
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
