import { Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { lazyRoute } from "@/lib/lazy-route";
import { ErrorBoundary } from "@/ui/components/error-boundary";
import { GuestRoute } from "@/ui/components/protected-route";
import { AuthSkeleton } from "@/ui/components/public-skeletons";
import { ChromeDragStrip, WindowControls } from "@/ui/components/title-bar";
import { Toaster } from "@/ui/components/toast";
import { Button } from "@/ui/components/ui/button";
import "@/ui/styles/screens.css";

const AuthPage = lazyRoute(() =>
  import("@/ui/pages/auth").then((m) => ({ default: m.AuthPage })),
);
const ScanApprovePage = lazyRoute(() =>
  import("@/ui/pages/scan-approve").then((m) => ({
    default: m.ScanApprovePage,
  })),
);

/** The empty page after sign-in. Screens are added here one by one. */
function BlankPage() {
  const status = useAuth((s) => s.status);
  const logout = useAuth((s) => s.logout);
  if (status === "loading") return null;
  if (status === "guest") return <Navigate to="/auth" replace />;
  return (
    <main className="flex min-h-dvh items-start justify-end p-(--space-4)">
      <h1 className="sr-only">Kataria Syntex</h1>
      <Button variant="outline" size="sm" onClick={() => void logout()}>
        Sign out
      </Button>
    </main>
  );
}

/** Sign-in, then a blank page: the starting point of the new business app. */
export function BlankApp() {
  const location = useLocation();
  useEffect(() => {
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
  return (
    <ErrorBoundary resetOn={location.pathname}>
      <ChromeDragStrip />
      <div className="app-scroll">
        <Suspense fallback={<AuthSkeleton />}>
          <Routes location={location}>
            <Route
              path="/auth"
              element={
                <GuestRoute>
                  <AuthPage />
                </GuestRoute>
              }
            />
            <Route path="/login/scan/:id" element={<ScanApprovePage />} />
            <Route path="/" element={<BlankPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </div>
      <Toaster />
      <WindowControls />
    </ErrorBoundary>
  );
}
