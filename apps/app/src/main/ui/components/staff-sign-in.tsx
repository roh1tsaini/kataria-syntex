import { useRef, useState, type FormEvent } from "react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { StaffLoginRequest } from "@kataria-syntex/shared/staff-login";
import { Input } from "./ui/input";
import { CodeInput } from "./code-input";
import { Button } from "./ui/button";
import { LoadingButton } from "./loading-button";
import { Field, FieldError, FieldLabel } from "./ui/field";
import { AuthChallenge } from "./auth-challenge";
import { isPlainBrowser } from "@/lib/platform";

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

export function StaffSignIn({ siteKey }: { siteKey: string | null }) {
  const start = useAuth((s) => s.startStaffLogin);
  const claim = useAuth((s) => s.claimStaffLogin);
  const [identifier, setIdentifier] = useState("");
  const [otp, setOtp] = useState("");
  const [request, setRequest] = useState<StaffLoginRequest | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [reset, setReset] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const proof = useRef<ReturnType<typeof newProof> | null>(null);
  const inFlight = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      if (request) await claim(request, otp.trim());
      else {
        proof.current ??= newProof();
        setRequest(
          await start({
            ...proof.current,
            identifier: identifier.trim(),
            ...(token ? { turnstileToken: token } : {}),
          }),
        );
      }
    } catch (err) {
      setError(friendlyError(err));
      if (!request) {
        setToken(null);
        setReset((value) => value + 1);
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => void submit(event)}
    >
      {request ? (
        <>
          <div className="ui-surface auth-request">
            <p className="auth-request-lead">
              Ask the owner for your 8-digit sign-in code.
            </p>
            <p className="auth-request-meta">
              It works once and stops working after 5 minutes.
            </p>
            {/* The owner's Settings list labels each code with this request,
                so both sides can match the right device. */}
            <p className="auth-request-meta">
              Request{" "}
              <code className="auth-request-id">
                {request.requestId.slice(0, 8)}
              </code>
            </p>
          </div>
          <Field data-invalid={Boolean(error)} data-disabled={busy}>
            <FieldLabel htmlFor="staff-login-code">Sign-in code</FieldLabel>
            <CodeInput
              id="staff-login-code"
              value={otp}
              onChange={(event) => {
                setOtp(event.target.value.replace(/\D/g, "").slice(0, 8));
                if (error) setError("");
              }}
              pattern="[0-9]{8}"
              placeholder="12345678"
              disabled={busy}
              enterKeyHint="go"
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "staff-login-error" : undefined}
              required
              // eslint-disable-next-line jsx-a11y/no-autofocus -- Focus the code after the user requests sign-in.
              autoFocus
            />
          </Field>
          <LoadingButton
            type="submit"
            size="lg"
            loading={busy}
            disabled={busy || otp.trim().length !== 8}
          >
            Sign in
          </LoadingButton>
          {/* One clear primary action: Sign in above carries the fill and the
              large height, and Back is a quiet default-size ghost so the two
              never read as peers. */}
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setRequest(null);
              proof.current = null;
              setOtp("");
              setError("");
              setToken(null);
              setReset((value) => value + 1);
            }}
          >
            Back
          </Button>
        </>
      ) : (
        <>
          <Field data-invalid={Boolean(error)} data-disabled={busy}>
            <FieldLabel htmlFor="staff-login-identifier">
              Username, mobile or email
            </FieldLabel>
            <Input
              id="staff-login-identifier"
              value={identifier}
              onChange={(event) => {
                setIdentifier(event.target.value);
                proof.current = null;
                if (error) setError("");
              }}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              maxLength={200}
              disabled={busy}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "staff-login-error" : undefined}
              required
              // eslint-disable-next-line jsx-a11y/no-autofocus -- Restore focus to the identifier on the sign-in form.
              autoFocus
            />
          </Field>
          <AuthChallenge siteKey={siteKey} onToken={setToken} reset={reset} />
          <LoadingButton
            type="submit"
            size="lg"
            loading={busy}
            disabled={
              busy || !identifier.trim() || (isPlainBrowser() && !token)
            }
          >
            Continue
          </LoadingButton>
        </>
      )}
      {error && (
        <FieldError id="staff-login-error" className="break-words">
          {error}
        </FieldError>
      )}
    </form>
  );
}
