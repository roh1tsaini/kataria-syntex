import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Download } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { safeNextPath } from "@kataria-syntex/shared/next-path";
import type { AuthConfig, SignInRequest } from "@kataria-syntex/shared/auth";
import { openDemoSession } from "@/lib/business-api";
import { isPlainBrowser } from "@/lib/platform";
import { AuthChallenge } from "@/ui/components/auth-challenge";
import { OwnerEnrollmentForm } from "@/ui/components/owner-enrollment-form";
import { QrLoginPanel } from "@/ui/components/qr-login-panel";
import { StaffSignIn } from "@/ui/components/staff-sign-in";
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
import "@/ui/styles/signed-out.css";

type AuthStep = "staff" | "owner" | "setup";

/** One line of context per step, so a first visit explains itself. */
const STEP_COPY: Record<AuthStep, { title: string; description: string }> = {
  staff: {
    title: "Sign in",
    description: "Use the account your owner set up for you.",
  },
  owner: {
    title: "Owner sign in",
    description: "Only the owner can approve a new device.",
  },
  setup: {
    title: "Owner setup or recovery",
    description:
      "Set up or recover the owner account from the private Telegram chat.",
  },
};

export function AuthPage() {
  const configLoader = useAuth((s) => s.loadAuthConfig);
  const start = useAuth((s) => s.startQrLogin);
  const user = useAuth((s) => s.user);
  const authed = useAuth((s) => s.status === "authed");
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
                        className="flex flex-col items-center justify-center gap-3 py-6 text-center text-muted-foreground"
                        role="status"
                      >
                        <Spinner className="size-5" aria-hidden />
                        <p className="text-(length:--text-body)">
                          Loading sign-in settings…
                        </p>
                      </div>
                    )
                  ) : page === "staff" ? (
                    <StaffSignIn siteKey={config.turnstileSiteKey} />
                  ) : page === "setup" ? (
                    <OwnerEnrollmentForm
                      siteKey={config.turnstileSiteKey}
                      onBusyChange={setBusy}
                      onConfirmed={() =>
                        navigate(safeNextPath(params.get("next")), {
                          replace: true,
                        })
                      }
                    />
                  ) : request ? (
                    <QrLoginPanel
                      request={request}
                      onRestart={() => changePage("owner")}
                    />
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
