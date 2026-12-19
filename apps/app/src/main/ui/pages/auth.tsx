import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Download, QrCode } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { safeNextPath } from "@kataria-syntex/shared/next-path";
import type { AuthConfig } from "@kataria-syntex/shared/auth";
import { isPlainBrowser } from "@/lib/platform";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import { BrandLockup } from "@/ui/components/brand";
import { LoginForm } from "@/ui/components/login-form";
import { QrLoginPanel } from "@/ui/components/qr-login-panel";
import { AuthSkeleton } from "@/ui/components/public-skeletons";
import { Button } from "@/ui/components/ui/button";
import { FieldError } from "@/ui/components/ui/field";
import { Spinner } from "@/ui/components/ui/spinner";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/ui/components/ui/card";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import "@/ui/styles/signed-out.css";

/**
 * One sign-in screen for every role. Phone paints the identifier form with a
 * "Log in via QR" button that reveals the QR panel on demand; wide layouts
 * paint a split screen with the QR already running beside the form. No role
 * tabs, no setup links, no delivery-channel copy: the server derives everything
 * from the identifier and the approving session.
 */
export function AuthPage() {
  const configLoader = useAuth((s) => s.loadAuthConfig);
  const authLoading = useAuth((s) => s.status === "loading");
  const authed = useAuth((s) => s.status === "authed");
  // The server ended a live session, so this visit is not a first one and the
  // card says what happened. A cold visit, a sign-out and a fresh sign-in all
  // leave this null, and the store drops it as soon as a session lands.
  const sessionEnded = useAuth((s) => s.endedReason === "expired");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const isWide = useWideLayout();
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // Phone only: whether the QR panel replaces the identifier form.
  const [showQr, setShowQr] = useState(false);

  useEffect(() => {
    let current = true;
    setError(null);
    void configLoader()
      .then((value) => {
        if (current) setConfig(value);
      })
      .catch((err: unknown) => {
        if (current)
          setError(friendlyError(err, "Could not load sign-in settings."));
      });
    return () => {
      current = false;
    };
  }, [configLoader, attempt]);

  useEffect(() => {
    if (authed) navigate(safeNextPath(params.get("next")), { replace: true });
  }, [authed, navigate, params]);

  // The sample-data demo has no accounts to sign in with: a revoked sample
  // session is reopened with one button instead of an impossible code.
  const demo = import.meta.env.MODE === "demo";
  const [demoBusy, setDemoBusy] = useState(false);
  async function openSample() {
    if (demoBusy) return;
    setDemoBusy(true);
    setError(null);
    try {
      // The API client loads only when the sample workspace actually opens,
      // so the sign-in screen never parses it (or its schemas) to paint.
      const { openDemoSession } = await import("@/lib/business-api");
      await openDemoSession();
      await useAuth.getState().bootstrap();
      navigate(safeNextPath(params.get("next")), { replace: true });
    } catch (err) {
      setError(friendlyError(err, "Could not open the sample workspace."));
    } finally {
      setDemoBusy(false);
    }
  }

  // Auth still resolving: the shared sign-in skeleton is the page's own
  // first frame, so the boot mounts one skeleton tree, not the Suspense
  // fallback's tree beside a second one from the route guard.
  if (authLoading) return <AuthSkeleton />;

  const siteKey = config?.turnstileSiteKey ?? null;

  const loginCard = (
    <Card className="auth-card">
      <CardHeader>
        <CardTitle className="auth-title" role="heading" aria-level={1}>
          Sign in
        </CardTitle>
        {/* Phone QR mode replaces the form and paints its own scan
            instruction, so the identifier subtitle steps aside meanwhile. */}
        {(!showQr || isWide) && (
          <CardDescription>
            Use your username, email or phone to continue.
          </CardDescription>
        )}
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-4">
          {sessionEnded && (
            <p className="auth-session-notice" role="status">
              Your session ended. Sign in again. Anything you had not saved was
              not kept.
            </p>
          )}
          {!config ? (
            error ? (
              <div className="flex flex-col gap-3">
                <FieldError>{error}</FieldError>
                <Button
                  variant="outline"
                  onClick={() => setAttempt((value) => value + 1)}
                >
                  Try again
                </Button>
              </div>
            ) : (
              <div
                className="flex flex-col items-center justify-center gap-(--space-3) py-(--space-6) text-center text-muted-foreground"
                role="status"
              >
                <Spinner aria-hidden />
                <p className="text-(length:--text-body)">
                  Loading sign-in settings…
                </p>
              </div>
            )
          ) : isWide ? (
            <LoginForm siteKey={siteKey} />
          ) : showQr ? (
            <QrLoginPanel siteKey={siteKey} onBack={() => setShowQr(false)} />
          ) : (
            <>
              <LoginForm siteKey={siteKey} />
              <div className="flex flex-col gap-2 border-t border-border pt-4">
                <Button variant="outline" onClick={() => setShowQr(true)}>
                  <QrCode aria-hidden />
                  Log in via QR
                </Button>
              </div>
            </>
          )}
          {config && (isWide || !showQr) && <FieldError>{error}</FieldError>}
          {/* Demo mode has no accounts to sign in with, so the sample
              workspace button stays on every layout, like the skeleton. */}
          {demo && (
            <div className="flex flex-col gap-2 border-t border-border pt-4">
              <Button
                variant="outline"
                disabled={demoBusy}
                onClick={() => void openSample()}
              >
                Open the sample workspace
              </Button>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );

  const showSplit = isWide && config !== null;

  return (
    <main className="auth-page" data-layout={showSplit ? "split" : "single"}>
      <header className="public-page-header">
        <BrandLockup />
        <ThemeSelect variant="icon" />
      </header>
      <div className="auth-body">
        {showSplit ? (
          <div className="auth-split">
            <div className="auth-split-qr">
              <Card className="auth-card">
                <CardHeader>
                  <CardTitle
                    className="auth-title auth-title-section"
                    role="heading"
                    aria-level={2}
                  >
                    Log in via QR
                  </CardTitle>
                  <CardDescription>
                    Scan with a device that is already signed in.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <QrLoginPanel siteKey={siteKey} autoStart />
                </CardContent>
              </Card>
            </div>
            <div className="auth-split-form">{loginCard}</div>
          </div>
        ) : (
          <div className="auth-frame">{loginCard}</div>
        )}
      </div>
      {isPlainBrowser() && (
        <footer className="public-page-footer">
          <Button
            render={<Link to="/downloads" />}
            nativeButton={false}
            variant="ghost"
            size="sm"
          >
            <Download aria-hidden />
            Get the desktop or Android app
          </Button>
        </footer>
      )}
    </main>
  );
}
