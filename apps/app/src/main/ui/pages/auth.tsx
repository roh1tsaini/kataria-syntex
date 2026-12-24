import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Download } from "lucide-react";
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
import { Spinner } from "@/ui/components/ui/spinner";
import { notifyFormErrors } from "@/ui/lib/form-errors";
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
 * One sign-in screen for everyone. Phone paints the single-box sign-in form;
 * wide layouts paint one unified card pairing the form with the QR companion
 * panel, which starts automatically. No extra tabs, no setup links, no
 * delivery-channel copy.
 */
export function AuthPage() {
  const configLoader = useAuth((s) => s.loadAuthConfig);
  const authLoading = useAuth((s) => s.status === "loading");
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

  useEffect(() => {
    let current = true;
    setError(null);
    void configLoader()
      .then((value) => {
        if (current) setConfig(value);
      })
      .catch((err: unknown) => {
        if (!current) return;
        const message = friendlyError(err, "Could not load sign-in settings.");
        setError(message);
        notifyFormErrors(message);
      });
    return () => {
      current = false;
    };
  }, [configLoader, attempt]);

  // Local Dev mode has no accounts to sign in with: a revoked local session
  // is reopened with one button instead of an impossible code.
  const devMode = import.meta.env.MODE === "dev-mode";
  const [devModeBusy, setDevModeBusy] = useState(false);
  async function openDevMode() {
    if (devModeBusy) return;
    setDevModeBusy(true);
    setError(null);
    try {
      // The API client loads only when Dev mode actually opens, so the
      // sign-in screen never parses it (or its schemas) to paint.
      const { openDevSession } = await import("@/lib/business-api");
      await openDevSession();
      await useAuth.getState().bootstrap();
      navigate(safeNextPath(params.get("next")), { replace: true });
    } catch (err) {
      const message = friendlyError(err, "Could not open dev mode.");
      setError(message);
      notifyFormErrors(message);
    } finally {
      setDevModeBusy(false);
    }
  }

  // Auth still resolving: the shared sign-in skeleton is the page's own
  // first frame, so the boot mounts one skeleton tree, not the Suspense
  // fallback's tree beside a second one from the route guard.
  if (authLoading) return <AuthSkeleton />;

  const siteKey = config?.turnstileSiteKey ?? null;
  const signInSubtitle = "Enter your email or phone to get a sign-in code.";

  const signInFields = (
    <div className="flex flex-col gap-4">
      {sessionEnded && (
        <p className="auth-session-notice" role="status">
          Your session ended. Sign in again. Anything you had not saved was not
          kept.
        </p>
      )}
      {!config ? (
        error ? (
          <div className="flex flex-col gap-3">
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
      ) : (
        <LoginForm siteKey={siteKey} />
      )}
      {/* Dev mode has no accounts to sign in with, so the Dev mode button
          stays on every layout, like the skeleton. */}
      {devMode && (
        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <Button
            variant="outline"
            disabled={devModeBusy}
            onClick={() => void openDevMode()}
          >
            Open dev mode
          </Button>
        </div>
      )}
    </div>
  );

  const loginCard = (
    <Card className="auth-card">
      <CardHeader>
        <CardTitle className="auth-title" role="heading" aria-level={1}>
          Sign in
        </CardTitle>
        <CardDescription>{signInSubtitle}</CardDescription>
      </CardHeader>
      <CardContent>{signInFields}</CardContent>
    </Card>
  );

  const showSplit = isWide;

  return (
    <main className="auth-page" data-layout={showSplit ? "split" : "single"}>
      <header className="public-page-header">
        <BrandLockup />
        <ThemeSelect variant="icon" />
      </header>
      <div className="auth-body">
        {showSplit ? (
          <Card className="auth-card auth-card-wide">
            <div className="auth-split">
              <section
                className="auth-split-form auth-pane"
                aria-labelledby="auth-signin-title"
              >
                <div className="auth-pane-inner">
                  <header className="auth-pane-head">
                    <h1 id="auth-signin-title" className="auth-title">
                      Sign in
                    </h1>
                    <p className="auth-subtitle">{signInSubtitle}</p>
                  </header>
                  {signInFields}
                </div>
              </section>
              <aside
                className="auth-split-qr auth-pane"
                aria-labelledby="auth-qr-title"
              >
                <div className="auth-pane-inner">
                  <header className="auth-pane-head">
                    <h2
                      id="auth-qr-title"
                      className="auth-title auth-title-section"
                    >
                      Log in via QR
                    </h2>
                    <p className="auth-subtitle">
                      Scan with a device that is already signed in.
                    </p>
                  </header>
                  {config ? (
                    <QrLoginPanel siteKey={siteKey} />
                  ) : error ? null : (
                    <div className="flex flex-col items-center justify-center gap-(--space-3) py-(--space-6) text-center text-muted-foreground">
                      <Spinner aria-hidden />
                      <p className="text-(length:--text-body)">Starting…</p>
                    </div>
                  )}
                </div>
              </aside>
            </div>
          </Card>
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
