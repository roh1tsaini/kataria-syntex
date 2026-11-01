import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowDownToLine } from "lucide-react";
import { friendlyError, useAuth } from "@kataria-syntex/app-core";
import {
  safeNextPath,
  type AuthConfig,
  type SignInRequest,
} from "@kataria-syntex/shared";
import { isPlainBrowser } from "@/lib/platform";
import { AuthChallenge } from "@/ui/components/auth-challenge";
import { OwnerEnrollmentForm } from "@/ui/components/owner-enrollment-form";
import { QrLoginPanel } from "@/ui/components/qr-login-panel";
import { BrandLockup } from "@/ui/components/brand";
import { Button } from "@/ui/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/ui/components/ui/card";
import { Input } from "@/ui/components/ui/input";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import "@/ui/styles/signed-out.css";

type Page = "signin" | "create" | "setup";
export function AuthPage() {
  const configLoader = useAuth((s) => s.loadAuthConfig);
  const start = useAuth((s) => s.startQrLogin);
  const signup = useAuth((s) => s.signup);
  const user = useAuth((s) => s.user);
  const authed = useAuth((s) => s.status === "authed");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [configAttempt, setConfigAttempt] = useState(0);
  const [page, setPage] = useState<Page>(() =>
    params.get("mode") === "owner-setup" ? "setup" : "signin",
  );
  const [method, setMethod] = useState<"mobile" | "qr">("mobile");
  const [purpose, setPurpose] = useState<"staff" | "owner">("staff");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [request, setRequest] = useState<SignInRequest | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [reset, setReset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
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
  }, [configLoader, configAttempt]);
  useEffect(() => {
    if (authed && !(page === "setup" && user?.role === "super_admin"))
      navigate(safeNextPath(params.get("next")), { replace: true });
  }, [authed, page, user?.role, navigate, params]);
  const changePage = (next: Page) => {
    if (busy) return;
    setPage(next);
    setRequest(null);
    setError(null);
    setToken(null);
    setReset((value) => value + 1);
  };
  const beginRequest = async (useMobile: boolean) => {
    if (inFlight.current || !config) return;
    if (isPlainBrowser() && !token) {
      setError("Complete the browser verification first.");
      return;
    }
    if (page === "create" && !config.registrationEnabled) {
      setError(
        "Account requests are closed. Ask Super Admin to add your account.",
      );
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const challenge = token ? { turnstileToken: token } : {};
      const result =
        page === "create"
          ? await signup({
              identifier: phone.trim(),
              name: name.trim(),
              ...challenge,
            })
          : await start({
              ...(useMobile ? { identifier: phone.trim() } : {}),
              purpose,
              ...challenge,
            });
      if (alive.current) setRequest(result);
    } catch (err) {
      if (alive.current) {
        setError(friendlyError(err));
        setToken(null);
        setReset((value) => value + 1);
      }
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const closed = page === "create" && config && !config.registrationEnabled;
  return (
    <main className="auth-page">
      <header className="public-page-header">
        <BrandLockup />
        <ThemeSelect variant="icon" />
      </header>
      <div className="auth-body">
        <div
          className="auth-frame"
          data-step={!request && page === "signin" ? "home" : page}
        >
          <Card className="auth-card">
            <CardHeader>
              <CardTitle className="auth-title" role="heading" aria-level={1}>
                {page === "signin"
                  ? "Sign in"
                  : page === "create"
                    ? "Create account"
                    : "Super Admin setup or recovery"}
              </CardTitle>
              <CardDescription>
                {request
                  ? "Keep this screen open while waiting for approval."
                  : "Super Admin approves each new staff sign-in."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-4">
                {request ? (
                  <>
                    <QrLoginPanel
                      request={request}
                      purpose={page === "create" ? "staff" : purpose}
                    />
                    <Button
                      variant="outline"
                      onClick={() => {
                        setRequest(null);
                        setToken(null);
                        setReset((value) => value + 1);
                      }}
                    >
                      Back
                    </Button>
                  </>
                ) : page === "setup" ? (
                  <>
                    {config ? (
                      <OwnerEnrollmentForm
                        siteKey={config.turnstileSiteKey}
                        onBusyChange={setBusy}
                        onConfirmed={() =>
                          navigate(safeNextPath(params.get("next")), {
                            replace: true,
                          })
                        }
                      />
                    ) : (
                      <p role="status">Loading sign-in settings…</p>
                    )}
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => changePage("signin")}
                    >
                      Back to sign in
                    </Button>
                  </>
                ) : (
                  <>
                    {page === "signin" && (
                      <>
                        <label htmlFor="sign-in-purpose">Sign in as</label>
                        <select
                          id="sign-in-purpose"
                          className="auth-select"
                          value={purpose}
                          disabled={busy}
                          onChange={(event) =>
                            setPurpose(
                              event.target.value === "owner"
                                ? "owner"
                                : "staff",
                            )
                          }
                        >
                          <option value="staff">Staff</option>
                          <option value="owner">Super Admin</option>
                        </select>
                        <SlidingChoiceGroup
                          className="auth-methods"
                          role="group"
                          aria-label="Sign-in method"
                        >
                          <label data-choice-item="">
                            <SlidingChoiceIndicator
                              active={method === "mobile"}
                            />
                            <input
                              className="sr-only"
                              type="radio"
                              name="sign-in-method"
                              value="mobile"
                              checked={method === "mobile"}
                              disabled={busy}
                              onChange={() => setMethod("mobile")}
                            />
                            <span>Mobile</span>
                          </label>
                          <label data-choice-item="">
                            <SlidingChoiceIndicator active={method === "qr"} />
                            <input
                              className="sr-only"
                              type="radio"
                              name="sign-in-method"
                              value="qr"
                              checked={method === "qr"}
                              disabled={busy}
                              onChange={() => setMethod("qr")}
                            />
                            <span>QR or code</span>
                          </label>
                        </SlidingChoiceGroup>
                      </>
                    )}
                    {!config && <p role="status">Loading sign-in settings…</p>}
                    {config && !closed && (
                      <AuthChallenge
                        siteKey={config.turnstileSiteKey}
                        onToken={setToken}
                        reset={reset}
                      />
                    )}
                    <div
                      className={page === "signin" ? "auth-options" : undefined}
                      data-phone-method={method}
                    >
                      <div className="auth-mobile-option">
                        {closed ? (
                          <p role="status">
                            Public account registration is currently closed. Ask
                            Super Admin to add your account.
                          </p>
                        ) : (
                          <form
                            className="flex flex-col gap-4"
                            onSubmit={(event) => {
                              event.preventDefault();
                              void beginRequest(true);
                            }}
                          >
                            {page === "signin" && (
                              <h2 className="auth-method-label">
                                Use your mobile number
                              </h2>
                            )}
                            {page === "create" && (
                              <>
                                <label htmlFor="auth-name">Name</label>
                                <Input
                                  id="auth-name"
                                  autoComplete="name"
                                  maxLength={60}
                                  value={name}
                                  onChange={(event) =>
                                    setName(event.target.value)
                                  }
                                  disabled={busy}
                                  required
                                />
                              </>
                            )}
                            <label htmlFor="auth-phone">Mobile number</label>
                            <Input
                              id="auth-phone"
                              type="tel"
                              autoComplete="tel"
                              maxLength={24}
                              value={phone}
                              onChange={(event) => setPhone(event.target.value)}
                              disabled={busy}
                              required
                            />
                            {page === "create" && (
                              <p className="text-sm text-muted-foreground">
                                Super Admin must add your account and approve
                                this device before you can sign in.
                              </p>
                            )}
                            <Button type="submit" disabled={busy || !config}>
                              {page === "create"
                                ? "Create account"
                                : "Continue"}
                            </Button>
                          </form>
                        )}
                      </div>
                      {page === "signin" && (
                        <>
                          <div className="auth-divider" aria-hidden="true" />
                          <section
                            className="auth-qr-option"
                            aria-labelledby="qr-method-heading"
                          >
                            <h2
                              id="qr-method-heading"
                              className="auth-method-label"
                            >
                              Use a QR or device code
                            </h2>
                            <p className="text-sm text-muted-foreground">
                              Show this device's request to Super Admin. They
                              select the account and approve its sign-in.
                            </p>
                            <Button
                              type="button"
                              variant="outline"
                              disabled={busy || !config}
                              onClick={() => void beginRequest(false)}
                            >
                              Show sign-in QR
                            </Button>
                          </section>
                        </>
                      )}
                    </div>
                    {page === "signin" ? (
                      <>
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => changePage("create")}
                        >
                          Create account
                        </Button>
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => changePage("setup")}
                        >
                          Super Admin setup or recovery
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() => changePage("signin")}
                      >
                        Back to sign in
                      </Button>
                    )}
                  </>
                )}
                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                )}
                {!config && error && (
                  <Button
                    variant="outline"
                    onClick={() => setConfigAttempt((value) => value + 1)}
                  >
                    Retry sign-in settings
                  </Button>
                )}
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
            <ArrowDownToLine className="size-4" aria-hidden />
            Get the desktop or Android app
          </Button>
        </footer>
      )}
    </main>
  );
}
