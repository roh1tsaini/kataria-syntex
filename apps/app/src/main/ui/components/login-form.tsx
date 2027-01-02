import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { safeNextPath } from "@kataria-syntex/shared/next-path";
import { isLoginCode, type LoginChallenge } from "@kataria-syntex/shared/auth";
import { toPhone } from "@kataria-syntex/shared/phone";
import { isPlainBrowser } from "@/lib/platform";
import { AuthChallenge } from "@/ui/components/auth-challenge";
import { CodeInput } from "@/ui/components/code-input";
import { LoadingButton } from "@/ui/components/loading-button";
import { PhoneInput } from "@/ui/components/phone-field";
import { Button } from "@/ui/components/ui/button";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import {
  readLoginMode,
  writeLoginMode,
  type LoginMode,
} from "@/ui/lib/login-mode";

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

const LOGIN_MODES: readonly { value: LoginMode; label: string }[] = [
  { value: "phone", label: "Phone number" },
  { value: "email", label: "Email" },
];

/**
 * The one sign-in form for everyone: a sliding switch between Phone number
 * (with the locked `+91` box) and Email, then an 8-character code entry. The
 * start response is identical for known and unknown identifiers, so the form
 * never reveals whether an account exists. Copy stays neutral: the delivery
 * channel is a server-side detail the signed-out screen never names. The fields
 * lead and the buttons close the pane, so they sit under the thumb on a phone.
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
  const [mode, setMode] = useState<LoginMode>(() => readLoginMode());
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [challenge, setChallenge] = useState<LoginChallenge | null>(null);
  const [code, setCode] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [reset, setReset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const proof = useRef<ReturnType<typeof newProof> | null>(null);
  const inFlight = useRef(false);
  const phoneRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const focusPending = useRef(false);
  // Local Dev mode has no Turnstile site key and accepts sign-in starts
  // without a browser challenge, exactly like its QR panel.
  const devMode = import.meta.env.MODE === "dev-mode";
  const needsChallenge = isPlainBrowser() && !devMode;

  const isPhone = mode === "phone";
  const phoneValue = toPhone(phone);
  const ready = isPhone ? phoneValue !== null : Boolean(email.trim());

  useEffect(() => {
    if (!focusPending.current || challenge || busy) return;
    focusPending.current = false;
    const input = isPhone ? phoneRef.current : emailRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    if (isPhone) {
      const end = input.value.length;
      try {
        input.setSelectionRange(end, end);
      } catch {
        // Ignore selection errors on unsupported input types.
      }
    }
  }, [isPhone, challenge, busy]);

  function switchMode(next: LoginMode) {
    if (next === mode || busy) return;
    setMode(next);
    writeLoginMode(next);
    proof.current = null;
    if (error) setError(null);
    focusPending.current = true;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || (!challenge && !ready)) return;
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
          identifier: isPhone ? (phoneValue ?? "") : email.trim(),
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
        // A refused request stays refused, such as one whose answer was lost
        // and has expired since, so the next try is a new one.
        if (err instanceof ApiError && !err.isNetworkError)
          proof.current = null;
        // The field was off while it was sent, and takes the keyboard back.
        focusPending.current = true;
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
        <Field data-invalid={Boolean(error)}>
          <FieldLabel htmlFor="login-code">Code</FieldLabel>
          <CodeInput
            id="login-code"
            value={code}
            onCode={(next) => {
              setCode(next);
              if (error) setError(null);
            }}
            readOnly={busy}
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
    <form
      className="auth-form"
      noValidate
      onSubmit={(event) => void submit(event)}
    >
      <SlidingChoiceGroup
        role="group"
        aria-label="Sign in with"
        className="segmented-choice auth-identifier-switch"
      >
        {LOGIN_MODES.map((option) => (
          <Button
            key={option.value}
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={mode === option.value}
            data-choice-item=""
            disabled={busy}
            onClick={() => switchMode(option.value)}
          >
            <SlidingChoiceIndicator active={mode === option.value} />
            {option.label}
          </Button>
        ))}
      </SlidingChoiceGroup>
      {isPhone ? (
        <Field data-invalid={Boolean(error)} data-disabled={busy}>
          <FieldLabel htmlFor="login-phone">Phone number</FieldLabel>
          <PhoneInput
            ref={phoneRef}
            id="login-phone"
            value={phone}
            onValueChange={(next) => {
              setPhone(next);
              proof.current = null;
              if (error) setError(null);
            }}
            enterKeyHint="go"
            disabled={busy}
            aria-invalid={Boolean(error)}
            required
            // eslint-disable-next-line jsx-a11y/no-autofocus -- Restore focus to the sign-in field on the form.
            autoFocus
          />
        </Field>
      ) : (
        <Field data-invalid={Boolean(error)} data-disabled={busy}>
          <FieldLabel htmlFor="login-email">Email</FieldLabel>
          <Input
            ref={emailRef}
            id="login-email"
            type="email"
            inputMode="email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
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
      )}
      {needsChallenge && (
        <AuthChallenge siteKey={siteKey} onToken={setToken} reset={reset} />
      )}
      <div className="auth-actions">
        <LoadingButton
          type="submit"
          size="lg"
          className="auth-primary-action"
          loading={busy}
          disabled={busy || !ready || (needsChallenge && !token)}
        >
          Continue
        </LoadingButton>
        {footer}
      </div>
    </form>
  );
}
