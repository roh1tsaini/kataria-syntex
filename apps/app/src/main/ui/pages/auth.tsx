import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Download } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { safeNextPath } from "@kataria-syntex/shared/next-path";
import type { AuthConfig, SignInRequest } from "@kataria-syntex/shared/auth";
import { isPlainBrowser } from "@/lib/platform";
import { AuthChallenge } from "@/ui/components/auth-challenge";
import { StaffSignIn } from "@/ui/components/staff-sign-in";
// The owner steps paint only after the staff step hands over, so their
// chunks (the QR panel's select, the enrollment form) stay off the staff
// sign-in's first paint; the step buttons below warm them on hover/focus.
const loadOwnerEnrollmentForm = () =>
  import("@/ui/components/owner-enrollment-form").then((m) => ({
    default: m.OwnerEnrollmentForm,
  }));
const OwnerEnrollmentForm = lazy(loadOwnerEnrollmentForm);
const loadQrLoginPanel = () =>
  import("@/ui/components/qr-login-panel").then((m) => ({
    default: m.QrLoginPanel,
  }));
const QrLoginPanel = lazy(loadQrLoginPanel);
const preloadOwnerSteps = () => {
  void loadOwnerEnrollmentForm().catch(() => {});
  void loadQrLoginPanel().catch(() => {});
};
import { BrandLockup } from "@/ui/components/brand";
import { Button } from "@/ui/components/ui/button";
import { LoadingButton } from "@/ui/components/loading-button";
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
import {
  AuthSkeleton,
  STEP_COPY,
  type AuthStep,
} from "@/ui/components/public-skeletons";
import "@/ui/styles/signed-out.css";

export function AuthPage() {
  const configLoader = useAuth((s) => s.loadAuthConfig);
  const start = useAuth((s) => s.startQrLogin);
  const user = useAuth((s) => s.user);
  const authLoading = useAuth((s) => s.status === "loading");
  const authed = useAuth((s) => s.status === "authed");
  // The server ended a live session, so this visit is not a first one and the
  // card says what happened. A cold visit, a sign-out and a fresh sign-in all
  // leave this null, and the store drops it as soon as a session lands.
  const sessionEnded = useAuth((s) => s.endedReason === "expired");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState<AuthStep>(() =>
    params.get("mode") === "owner-setup" ? "setup" : "staff",
  );
  const [request, setRequest] = useState<SignInRequest | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [reset, setReset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const titleRef = useRef<HTMLDivElement>(null);
  const firstStep = useRef(true);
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
    if (authed && !(page === "setup" && user?.role === "super_admin"))
      navigate(safeNextPath(params.get("next")), { replace: true });
  }, [authed, page, user?.role, navigate, params]);
  // Switching steps replaces the control the person just pressed, so the new
  // heading takes focus and announces where they landed. The staff step opens
  // on its own identifier field instead.
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    if (page === "staff") return;
    titleRef.current?.focus();
  }, [page]);
  function changePage(next: AuthStep) {
    if (busy) return;
    setPage(next);
    setRequest(null);
    setError(null);
    setToken(null);
    setReset((value) => value + 1);
  }
  // The sample-data demo has no accounts to sign in with: a revoked sample
  // session is reopened with one button instead of an impossible OTP.
  const demo = import.meta.env.MODE === "demo";
  async function openSample() {
    if (busy) return;
    setBusy(true);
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
      setBusy(false);
    }
  }
  async function beginOwner() {
    if (inFlight.current || !config) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      setRequest(
        await start({
          purpose: "owner",
          ...(token ? { turnstileToken: token } : {}),
        }),
      );
    } catch (err) {
      setError(friendlyError(err));
      setToken(null);
      setReset((value) => value + 1);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const copy = STEP_COPY[page];
  // The lazy owner steps borrow the settings row's shape while their chunk
  // loads, so the keyed step keeps a body (and its entrance) instead of
  // animating an empty box and jumping height when the panel lands.
  const stepLoading = (
    <div
      className="flex flex-col items-center justify-center gap-(--space-3) py-(--space-6) text-center text-muted-foreground"
      role="status"
    >
      <Spinner aria-hidden />
      <p className="text-(length:--text-body)">Loading…</p>
    </div>
  );
  // Auth still resolving: the shared sign-in skeleton is the page's own
  // first frame, so the boot mounts one skeleton tree, not the Suspense
  // fallback's tree beside a second one from the route guard.
  if (authLoading) return <AuthSkeleton />;
  return (
    <main className="auth-page">
      <header className="public-page-header">
        <BrandLockup />
        <ThemeSelect variant="icon" />
      </header>
      <div className="auth-body">
        <div className="auth-frame">
          <Card className="auth-card">
            <CardHeader>
              <CardTitle
                ref={titleRef}
                tabIndex={-1}
                className="auth-title"
                role="heading"
                aria-level={1}
              >
                {copy.title}
              </CardTitle>
              <CardDescription>{copy.description}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-4">
                {sessionEnded && (
                  <p className="auth-session-notice" role="status">
                    Your session ended. Sign in again. Anything you had not
                    saved was not kept.
                  </p>
                )}
                <div className="auth-step" key={page}>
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
                  ) : page === "staff" ? (
                    <StaffSignIn siteKey={config.turnstileSiteKey} />
                  ) : page === "setup" ? (
                    <Suspense fallback={stepLoading}>
                      <OwnerEnrollmentForm
                        siteKey={config.turnstileSiteKey}
                        onBusyChange={setBusy}
                        onConfirmed={() =>
                          navigate(safeNextPath(params.get("next")), {
                            replace: true,
                          })
                        }
                      />
                    </Suspense>
                  ) : request ? (
                    <Suspense fallback={stepLoading}>
                      <QrLoginPanel
                        request={request}
                        onRestart={() => changePage("owner")}
                      />
                    </Suspense>
                  ) : (
                    <>
                      <AuthChallenge
                        siteKey={config.turnstileSiteKey}
                        onToken={setToken}
                        reset={reset}
                      />
                      <LoadingButton
                        size="lg"
                        loading={busy}
                        disabled={busy || (isPlainBrowser() && !token)}
                        onClick={() => void beginOwner()}
                      >
                        Continue as owner
                      </LoadingButton>
                    </>
                  )}
                </div>
                {config && <FieldError>{error}</FieldError>}
                <div className="flex flex-col gap-2 border-t border-border pt-4">
                  {demo && (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => void openSample()}
                    >
                      Open the sample workspace
                    </Button>
                  )}
                  {page === "staff" ? (
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onPointerEnter={preloadOwnerSteps}
                      onFocus={preloadOwnerSteps}
                      onClick={() => changePage("owner")}
                    >
                      Owner sign in
                    </Button>
                  ) : page === "owner" ? (
                    <>
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() => changePage("staff")}
                      >
                        Back to staff sign in
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onPointerEnter={preloadOwnerSteps}
                        onFocus={preloadOwnerSteps}
                        onClick={() => changePage("setup")}
                      >
                        Owner setup or recovery
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() => changePage("owner")}
                      >
                        Back to owner sign in
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => changePage("staff")}
                      >
                        Staff sign in
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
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
