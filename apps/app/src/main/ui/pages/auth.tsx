import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { safeNextPath } from "@kataria-syntex/shared/next-path";
import type { AuthConfig } from "@kataria-syntex/shared/auth";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import { BrandLockup } from "@/ui/components/brand";
import { LoginForm } from "@/ui/components/login-form";
import { QrLoginPanel } from "@/ui/components/qr-login-panel";
import {
  AuthIdentifierSkeleton,
  AuthSkeleton,
} from "@/ui/components/public-skeletons";
import { Button } from "@/ui/components/ui/button";
import { Spinner } from "@/ui/components/ui/spinner";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { Card } from "@/ui/components/ui/card";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import "@/ui/styles/auth.css";

/**
 * One sign-in screen for everyone. Phone paints the single-box sign-in form on
 * the page itself, with its buttons at the bottom of the screen;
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
  const [step, setStep] = useState<"identifier" | "code">("identifier");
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
  const signInSubtitle =
    step === "code"
      ? "Type your 8-character code to finish."
      : "Enter your email or phone to get a sign-in code.";

  // Dev mode has no accounts to sign in with, so its button stays on every
  // layout, like the skeleton.
  const devModeButton = devMode ? (
    <Button
      variant="outline"
      size="lg"
      disabled={devModeBusy}
      onClick={() => void openDevMode()}
    >
      Open dev mode
    </Button>
  ) : null;

  const signInFields = (
    <>
      {sessionEnded && (
        <p className="auth-session-notice" role="status">
          Your session ended. Sign in again. Anything you had not saved was not
          kept.
        </p>
      )}
      {config ? (
        <LoginForm
          siteKey={siteKey}
          footer={devModeButton}
          onStepChange={setStep}
        />
      ) : (
        <div className="auth-form">
          {!error && (
            <>
              <AuthIdentifierSkeleton />
              <div className="auth-loading" role="status">
                <Spinner aria-hidden />
                <p>Loading sign-in settings…</p>
              </div>
            </>
          )}
          <div className="auth-actions">
            {error ? (
              <Button
                size="lg"
                onClick={() => setAttempt((value) => value + 1)}
              >
                Try again
              </Button>
            ) : (
              <Button size="lg" className="auth-primary-action" disabled>
                Continue
              </Button>
            )}
            {devModeButton}
          </div>
        </div>
      )}
    </>
  );

  const signInHead = (
    <header className="auth-pane-head">
      <h1 id="auth-signin-title" className="auth-title">
        Sign in
      </h1>
      <p className="auth-subtitle">{signInSubtitle}</p>
    </header>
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
                  {signInHead}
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
                      Sign in with QR code
                    </h2>
                    <p className="auth-subtitle">
                      Scan with a device that is already signed in.
                    </p>
                  </header>
                  {config ? (
                    <QrLoginPanel siteKey={siteKey} />
                  ) : error ? null : (
                    <div className="auth-loading">
                      <Spinner aria-hidden />
                      <p>Starting…</p>
                    </div>
                  )}
                </div>
              </aside>
            </div>
          </Card>
        ) : (
          <section className="auth-single" aria-labelledby="auth-signin-title">
            {signInHead}
            {signInFields}
          </section>
        )}
      </div>
    </main>
  );
}
