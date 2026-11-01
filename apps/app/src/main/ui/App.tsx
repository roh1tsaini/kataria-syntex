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
import { settingsBackground } from "@/ui/hooks/use-settings-navigation";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import {
  AuthSkeleton,
  DownloadSkeleton,
  ScanApproveSkeleton,
  type ShellRoute,
} from "@/ui/components/page-skeletons";
import { NotFoundPage } from "@/ui/pages/not-found";
import "@/ui/styles/screens.css";

const HomePage = lazyRoute(() =>
  import("@/ui/pages/home").then((m) => ({ default: m.HomePage })),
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
  import("@/ui/components/settings-window").then((m) => ({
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
const MastersPage = lazyRoute(() =>
  import("@/ui/pages/masters").then((m) => ({ default: m.MastersPage })),
);
const RecycleBinPage = lazyRoute(() =>
  import("@/ui/pages/recycle-bin").then((m) => ({
    default: m.RecycleBinPage,
  })),
);

/** The shell's screens, keyed by the same union as the skeleton map
 * (page-skeletons.tsx): a route that isn't a `ShellRoute` cannot be declared
 * here, and every `ShellRoute` needs a skeleton there.
 * `/settings` is a shell page on phone and overlays the current route on wide layouts. */
const SHELL_SCREENS: Record<ShellRoute, ReactNode> = {
  "/": <HomePage />,
  "/devices": <DevicesPage />,
  "/raw-material": <RawMaterialPage />,
  "/send-to-job-worker": <JobWorkPage key="send" mode="send" />,
  "/receive-from-job-worker": <JobWorkPage key="receive" mode="receive" />,
  "/recycle-bin": <RecycleBinPage />,
  "/settings": <SettingsRoute />,
  "/masters": <MastersPage />,
};

/** Signed-out browsers open the canonical download page. Native shells go
 * straight to sign-in; signed-in users get the full app shell. */
function ShellAccess() {
  const status = useAuth((s) => s.status);
  const role = useAuth((s) => s.user?.role);
  const logout = useAuth((s) => s.logout);
  const location = useLocation();
  if (status === "guest" && location.pathname === "/") {
    return <Navigate to={isNative() ? "/auth" : "/downloads"} replace />;
  }
  if (status === "authed" && role === "packer") {
    return location.pathname === "/devices" ? (
      <Suspense fallback={null}>
        <DevicesPage />
      </Suspense>
    ) : (
      <main className="p-6">
        <h1 className="text-xl font-semibold">Account access</h1>
        <p className="mt-3">Packing is not available in this app yet.</p>
        <div className="mt-4 flex gap-4">
          <Link to="/devices">Devices</Link>
          <button type="button" onClick={() => void logout()}>
            Sign out
          </button>
        </div>
      </main>
    );
  }
  return (
    <ProtectedRoute>
      <AppShell />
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
  const role = useAuth((s) => s.user?.role);
  const scrollRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const phone = useFormFactor();
  const settingsOverlay = location.pathname === "/settings" && !phone;
  const background = settingsOverlay
    ? settingsBackground(location.state)
    : null;
  const renderedLocation = settingsOverlay ? (background ?? "/") : location;
  const renderedPath = settingsOverlay
    ? (background?.split(/[?#]/)[0] ?? "/")
    : location.pathname;

  useEffect(() => {
    void bootstrap();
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
    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [renderedPath]);

  return (
    <ErrorBoundary resetOn={renderedPath}>
      <ChromeDragStrip />
      <UpdateDialog />
      <div ref={scrollRef} className="app-scroll">
        <Suspense fallback={null}>
          <Routes location={renderedLocation}>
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
            <Route element={<ShellAccess />}>
              {Object.entries(SHELL_SCREENS).map(([path, element]) => (
                <Route
                  key={path}
                  path={path}
                  element={<ErrorBoundary key={path}>{element}</ErrorBoundary>}
                />
              ))}
            </Route>
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </div>
      {settingsOverlay && role !== "packer" && (
        <ProtectedRoute>
          <Suspense fallback={null}>
            <SettingsRoute />
          </Suspense>
        </ProtectedRoute>
      )}
      <Toaster />
      <WindowControls />
    </ErrorBoundary>
  );
}
