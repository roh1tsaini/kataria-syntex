import { useRef, useState, type FormEvent } from "react";
import { friendlyError, useAuth } from "@kataria-syntex/app-core";
import type { StaffLoginRequest } from "@kataria-syntex/shared";
import { Input } from "./ui/input";
import { Button } from "./ui/button";
import { Field, FieldError, FieldLabel } from "./ui/field";
import { AuthChallenge } from "./auth-challenge";
import { isPlainBrowser } from "@/lib/platform";

function newProof() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return {
    requestId: crypto.randomUUID(),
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
          <p className="text-sm text-muted-foreground">
            Ask the owner for your sign-in code. It is valid for 5 minutes.
          </p>
          <p className="text-sm text-muted-foreground">
            Request: {request.requestId.slice(0, 8)}
          </p>
          <Field>
            <FieldLabel htmlFor="staff-login-code">Sign-in code</FieldLabel>
            <Input
              id="staff-login-code"
              value={otp}
              onChange={(event) => setOtp(event.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{8}"
              maxLength={8}
              disabled={busy}
              required
            />
          </Field>
          <Button type="submit" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </Button>
          <Button
            type="button"
            variant="outline"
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
          <Field>
            <FieldLabel htmlFor="staff-login-identifier">
              Username, mobile or email
            </FieldLabel>
            <Input
              id="staff-login-identifier"
              value={identifier}
              onChange={(event) => {
                setIdentifier(event.target.value);
                proof.current = null;
              }}
              autoComplete="username"
              maxLength={200}
              disabled={busy}
              required
            />
          </Field>
          <AuthChallenge siteKey={siteKey} onToken={setToken} reset={reset} />
          <Button type="submit" disabled={busy || (isPlainBrowser() && !token)}>
            {busy ? "Continuing…" : "Continue"}
          </Button>
        </>
      )}
      {error && <FieldError>{error}</FieldError>}
    </form>
  );
}
