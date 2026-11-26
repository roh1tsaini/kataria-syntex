import { useRef, useState, type FormEvent } from "react";
import { friendlyError, useAuth, randomId } from "@kataria-syntex/app-core";
import type { StaffLoginRequest } from "@kataria-syntex/shared";
import { Input } from "./ui/input";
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
          <div className="ui-surface text-(length:--text-meta) text-muted-foreground">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="font-medium text-foreground">
                Sign-in request
              </span>
              <code className="rounded-(--shape-sm) bg-muted px-1.5 py-0.5 text-(length:--text-meta) font-semibold tracking-(--tracking-code) text-foreground break-all">
                {request.requestId.slice(0, 8)}
              </code>
            </div>
            <p className="mt-1.5 leading-normal">
              Ask the owner for your 8-digit sign-in code. Valid for 5 minutes.
            </p>
          </div>
          <Field data-invalid={Boolean(error)} data-disabled={busy}>
            <FieldLabel htmlFor="staff-login-code">Sign-in code</FieldLabel>
            <Input
              id="staff-login-code"
              value={otp}
              onChange={(event) => {
                setOtp(event.target.value.replace(/\D/g, "").slice(0, 8));
                if (error) setError("");
              }}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{8}"
              placeholder="12345678"
              className="text-center font-mono text-(length:--text-section) tracking-(--tracking-code)"
              disabled={busy}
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
          <Button
            type="button"
            variant="outline"
            size="lg"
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
