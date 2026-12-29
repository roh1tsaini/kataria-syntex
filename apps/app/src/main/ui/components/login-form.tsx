import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { safeNextPath } from "@kataria-syntex/shared/next-path";
import { isLoginCode, type LoginChallenge } from "@kataria-syntex/shared/auth";
import { isPlainBrowser } from "@/lib/platform";
import { AuthChallenge } from "@/ui/components/auth-challenge";
import { CodeInput } from "@/ui/components/code-input";
import { LoadingButton } from "@/ui/components/loading-button";
import { Button } from "@/ui/components/ui/button";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { notifyFormErrors } from "@/ui/lib/form-errors";

/** A fresh request id and claim secret for one sign-in attempt. The claim
 * secret never leaves the device; the server returns it inside the challenge
 * so the claim call can present it without the caller persisting it. */
function newProof() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return {
    requestId: randomId(),
    claimSecret: btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, ""),
  };
}

/**
 * The one sign-in form for everyone: a single Email or phone box, then an
 * 8-character code entry. The start response is identical for known and unknown
 * identifiers, so the form never reveals whether an account exists. Copy stays
 * neutral: the delivery channel is a server-side detail the signed-out screen
 * never names. The fields lead and the buttons close the pane, so they sit
 * under the thumb on a phone.
 */
export function LoginForm({
  siteKey,
  footer,
  onStepChange,
}: {
  siteKey: string | null;
  /** Extra actions below the form's own, such as Open dev mode. */
  footer?: ReactNode;
  /** Tells the page which step its heading introduces. */
  onStepChange?: (step: "identifier" | "code") => void;
}) {
  const startLogin = useAuth((s) => s.startLogin);
  const claimLogin = useAuth((s) => s.claimLogin);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [identifier, setIdentifier] = useState("");
  const [challenge, setChallenge] = useState<LoginChallenge | null>(null);
  const [code, setCode] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [reset, setReset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const proof = useRef<ReturnType<typeof newProof> | null>(null);
  const inFlight = useRef(false);
  // Local Dev mode has no Turnstile site key and accepts sign-in starts
  // without a browser challenge, exactly like its QR panel.
  const devMode = import.meta.env.MODE === "dev-mode";
  const needsChallenge = isPlainBrowser() && !devMode;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      if (challenge) {
        await claimLogin(challenge, code);
        navigate(safeNextPath(params.get("next")), { replace: true });
      } else {
        proof.current ??= newProof();
        const next = await startLogin({
          ...proof.current,
          identifier: identifier.trim(),
          ...(token ? { turnstileToken: token } : {}),
        });
        setChallenge(next);
        onStepChange?.("code");
        setCode("");
      }
    } catch (err) {
      const message = friendlyError(err);
      setError(message);
      notifyFormErrors(message);
      if (!challenge) {
        // A failed start invalidates the Turnstile token, so the widget
        // re-renders before the next attempt.
        setToken(null);
        setReset((value) => value + 1);
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function startOver() {
    setChallenge(null);
    onStepChange?.("identifier");
    setCode("");
    setError(null);
    setToken(null);
    proof.current = null;
    setReset((value) => value + 1);
  }

  if (challenge) {
    return (
      <form className="auth-form" onSubmit={(event) => void submit(event)}>
        <Field data-invalid={Boolean(error)} data-disabled={busy}>
          <FieldLabel htmlFor="login-code">Code</FieldLabel>
          <CodeInput
            id="login-code"
            value={code}
            onCode={(next) => {
              setCode(next);
              if (error) setError(null);
            }}
            disabled={busy}
            enterKeyHint="go"
            aria-invalid={Boolean(error)}
            required
            // eslint-disable-next-line jsx-a11y/no-autofocus -- Focus the code after the user requests sign-in.
            autoFocus
          />
        </Field>
        <div className="auth-actions">
          <p className="auth-note">
            If no code arrives, a trusted person can give you one.
          </p>
          <LoadingButton
            type="submit"
            size="lg"
            className="auth-primary-action"
            loading={busy}
            disabled={busy || !isLoginCode(code)}
          >
            Sign in
          </LoadingButton>
          <Button
            type="button"
            variant="ghost"
            size="lg"
            disabled={busy}
            onClick={startOver}
          >
            Start over
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form className="auth-form" onSubmit={(event) => void submit(event)}>
      <Field data-invalid={Boolean(error)} data-disabled={busy}>
        <FieldLabel htmlFor="login-identifier">Email or phone</FieldLabel>
        <Input
          id="login-identifier"
          value={identifier}
          onChange={(event) => {
            setIdentifier(event.target.value);
            proof.current = null;
            if (error) setError(null);
          }}
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          maxLength={200}
          disabled={busy}
          aria-invalid={Boolean(error)}
          required
          // eslint-disable-next-line jsx-a11y/no-autofocus -- Restore focus to the sign-in field on the form.
          autoFocus
        />
      </Field>
      {needsChallenge && (
        <AuthChallenge siteKey={siteKey} onToken={setToken} reset={reset} />
      )}
      <div className="auth-actions">
        <LoadingButton
          type="submit"
          size="lg"
          className="auth-primary-action"
          loading={busy}
          disabled={busy || !identifier.trim() || (needsChallenge && !token)}
        >
          Continue
        </LoadingButton>
        {footer}
      </div>
    </form>
  );
}
