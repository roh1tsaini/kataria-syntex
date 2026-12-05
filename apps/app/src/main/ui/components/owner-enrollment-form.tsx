import { useEffect, useRef, useState } from "react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { OwnerEnrollment } from "@kataria-syntex/shared/auth";
import { StyledQrCode } from "@/ui/components/styled-qr";
import { LoadingButton } from "@/ui/components/loading-button";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { CodeInput } from "@/ui/components/code-input";
import { AuthChallenge } from "@/ui/components/auth-challenge";
import { isPlainBrowser } from "@/lib/platform";

function secret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
export function OwnerEnrollmentForm({
  siteKey,
  onBusyChange,
  onConfirmed,
}: {
  siteKey: string | null;
  onBusyChange?: (busy: boolean) => void;
  onConfirmed?: () => void;
}) {
  const begin = useAuth((s) => s.beginOwnerEnrollment);
  const confirm = useAuth((s) => s.confirmOwnerEnrollment);
  const [identifier, setIdentifier] = useState("");
  const [code, setCode] = useState("");
  const [totp, setTotp] = useState("");
  const [claim, setClaim] = useState(secret);
  const [enrollment, setEnrollment] = useState<OwnerEnrollment | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [reset, setReset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmationSent, setConfirmationSent] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    if (!enrollment) return;
    const timer = setTimeout(
      () => {
        setEnrollment(null);
        setClaim(secret());
        setTotp("");
        setCode("");
        setConfirmationSent(false);
        setError("Setup expired. Start again with a new Telegram code.");
      },
      Math.max(0, Date.parse(enrollment.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [enrollment]);
  return (
    <div className="flex flex-col gap-4">
      <p>
        In your private Telegram chat, send /setup MOBILE for first setup or
        /recover for recovery. Enter the code you receive.
      </p>
      {!enrollment ? (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (isPlainBrowser() && !token) {
              setError("Complete verification first.");
              return;
            }
            if (inFlight.current) return;
            inFlight.current = true;
            const claimSecret = claim;
            setBusy(true);
            onBusyChange?.(true);
            setError(null);
            void begin({
              identifier,
              code,
              claimSecret,
              ...(token ? { turnstileToken: token } : {}),
            })
              .then((result) => {
                setEnrollment(result);
                setConfirmationSent(false);
              })
              .catch((err: unknown) => {
                setError(friendlyError(err));
                setReset((n) => n + 1);
              })
              .finally(() => {
                inFlight.current = false;
                setBusy(false);
                onBusyChange?.(false);
              });
          }}
        >
          <Field>
            <FieldLabel htmlFor="setup-phone">Mobile number</FieldLabel>
            <Input
              id="setup-phone"
              type="tel"
              autoComplete="tel"
              enterKeyHint="next"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              required
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="setup-code">Telegram code</FieldLabel>
            <CodeInput
              id="setup-code"
              value={code}
              pattern="[0-9]{6}"
              maxLength={6}
              onChange={(e) => setCode(e.target.value)}
              enterKeyHint="next"
              required
            />
          </Field>
          <AuthChallenge siteKey={siteKey} onToken={setToken} reset={reset} />
          <LoadingButton
            type="submit"
            size="lg"
            loading={busy}
            disabled={isPlainBrowser() && !token}
          >
            Start setup
          </LoadingButton>
        </form>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (inFlight.current) return;
            inFlight.current = true;
            setBusy(true);
            onBusyChange?.(true);
            setError(null);
            // Once submitted, never keep an authenticator seed visible if the acknowledgement is lost.
            setConfirmationSent(true);
            void confirm({
              identifier,
              code,
              claimSecret: claim,
              requestId: enrollment.requestId,
              ticket: enrollment.ticket,
              totp,
            })
              .then(() => {
                setEnrollment(null);
                setClaim(secret());
                setCode("");
                setTotp("");
                onConfirmed?.();
              })
              .catch((err: unknown) => {
                setError(friendlyError(err));
                setEnrollment(null);
                setTotp("");
                setReset((value) => value + 1);
              })
              .finally(() => {
                inFlight.current = false;
                setBusy(false);
                onBusyChange?.(false);
              });
          }}
        >
          <p>
            Scan this QR code with your authenticator, or enter the setup key.
          </p>
          {!confirmationSent && (
            <div className="qr-code-frame bg-qr-canvas">
              <StyledQrCode data={enrollment.uri} />
            </div>
          )}
          {!confirmationSent && (
            <code className="qr-login-code">{enrollment.secret}</code>
          )}
          <Field>
            <FieldLabel htmlFor="setup-totp">Authenticator code</FieldLabel>
            <CodeInput
              id="setup-totp"
              value={totp}
              pattern="[0-9]{6}"
              maxLength={6}
              onChange={(e) => setTotp(e.target.value)}
              enterKeyHint="go"
              required
            />
          </Field>
          <LoadingButton type="submit" size="lg" loading={busy}>
            Confirm setup
          </LoadingButton>
        </form>
      )}
      <FieldError>{error}</FieldError>
    </div>
  );
}
