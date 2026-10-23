import { useEffect, useState } from "react";

import { Button } from "@/ui/components/ui/button";
import { LoadingButton } from "@/ui/components/loading-button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/ui/components/ui/input-otp";
import { maskIdentifier } from "@/ui/lib/text";
import {
  ApiError,
  friendlyError,
  toastError,
  toastSuccess,
  useAuth,
} from "@kataria-syntex/app-core";

type Mode = "password" | "code";

/** OTP failures that belong to the verification-code field, not the form. */
const CODE_FIELD_ERRORS: ReadonlySet<string> = new Set([
  "invalid_code",
  "otp_expired",
  "otp_attempts_exhausted",
  "otp_not_found",
]);

/** Settings → Security. Change the password by proving either the current
 *  password or a code sent to the account. One surface for all shells. Renders
 *  the form only — the settings window owns the pane around it. */
export function SecurityPanel() {
  const user = useAuth((s) => s.user);
  const requestOtp = useAuth((s) => s.requestOtp);
  const changePassword = useAuth((s) => s.changePassword);

  const [mode, setMode] = useState<Mode>("password");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [fieldError, setFieldError] = useState<{
    field: "current" | "code";
    message: string;
  } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const identifier = user ? (user.phone ?? user.email) : null;

  const reset = () => {
    setMode("password");
    setCurrentPassword("");
    setNewPassword("");
    setCode("");
    setCodeSent(false);
    setFieldError(null);
    setFormError(null);
  };

  const sendCode = async () => {
    if (!identifier || cooldown > 0) return;
    setFieldError(null);
    setFormError(null);
    setSending(true);
    try {
      await requestOtp(identifier);
      setCodeSent(true);
      setCooldown(30);
    } catch (err) {
      // A code was requested moments ago on this account (e.g. from a login
      // screen) — mirror the wait locally instead of just failing.
      if (err instanceof ApiError && err.code === "otp_resend_cooldown")
        setCooldown(30);
      toastError("Could not send the code", friendlyError(err));
    } finally {
      setSending(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldError(null);
    setFormError(null);
    setBusy(true);
    try {
      await changePassword(
        mode === "password"
          ? { currentPassword, newPassword }
          : { code, newPassword },
      );
      toastSuccess("Password updated.");
      reset();
    } catch (err) {
      if (
        err instanceof ApiError &&
        mode === "password" &&
        err.code === "wrong_password"
      ) {
        setFieldError({ field: "current", message: friendlyError(err) });
      } else if (
        err instanceof ApiError &&
        mode === "code" &&
        CODE_FIELD_ERRORS.has(err.code)
      ) {
        setFieldError({ field: "code", message: friendlyError(err) });
      } else {
        setFormError(friendlyError(err));
      }
    } finally {
      setBusy(false);
    }
  };

  // Every account carries at least one identifier; guard so a broken session
  // can never send a code into nowhere.
  if (!identifier) return null;

  const ready =
    newPassword.length >= 10 &&
    (mode === "password"
      ? currentPassword.length > 0
      : codeSent && code.length === 6);

  const currentPasswordError =
    fieldError?.field === "current" ? fieldError.message : null;
  const codeError = fieldError?.field === "code" ? fieldError.message : null;

  const masked = maskIdentifier(identifier);

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 pt-4">
      <FieldGroup className="gap-4">
        {mode === "password" ? (
          <Field data-invalid={!!currentPasswordError}>
            <FieldLabel htmlFor="sec-current">Current password</FieldLabel>
            <Input
              id="sec-current"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              maxLength={200}
              aria-invalid={!!currentPasswordError}
              aria-describedby={
                currentPasswordError ? "sec-current-error" : undefined
              }
              autoFocus
            />
            {currentPasswordError && (
              <FieldError id="sec-current-error">
                {currentPasswordError}
              </FieldError>
            )}
          </Field>
        ) : codeSent ? (
          <Field data-invalid={!!codeError}>
            <FieldLabel htmlFor="sec-code">Verification code</FieldLabel>
            <InputOTP
              id="sec-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={setCode}
              aria-invalid={!!codeError}
              aria-describedby={codeError ? "sec-code-error" : undefined}
            >
              <InputOTPGroup>
                {Array.from({ length: 6 }).map((_, i) => (
                  <InputOTPSlot
                    key={i}
                    index={i}
                    data-invalid={codeError ? true : undefined}
                  />
                ))}
              </InputOTPGroup>
            </InputOTP>
            <FieldDescription>
              Sent to {masked}, expires in 5 minutes.
            </FieldDescription>
            {codeError && (
              <FieldError id="sec-code-error">{codeError}</FieldError>
            )}
          </Field>
        ) : (
          <p className="text-sm leading-relaxed text-muted-foreground">
            We'll send a code to {masked} to confirm the change.
          </p>
        )}

        <Field>
          <FieldLabel htmlFor="sec-new">New password</FieldLabel>
          <Input
            id="sec-new"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            minLength={10}
            maxLength={200}
          />
          <FieldDescription>Minimum 10 characters.</FieldDescription>
        </Field>
      </FieldGroup>

      {formError && <FieldError id="sec-form-error">{formError}</FieldError>}

      {mode === "password" ? (
        <LoadingButton
          type="submit"
          disabled={!ready}
          loading={busy}
          className="touch-44"
        >
          Change password
        </LoadingButton>
      ) : (
        <div className="flex gap-2">
          <LoadingButton
            type="submit"
            disabled={!ready}
            loading={busy}
            className="flex-1 touch-44"
          >
            Change password
          </LoadingButton>
          <LoadingButton
            type="button"
            variant="outline"
            onClick={() => void sendCode()}
            disabled={cooldown > 0}
            loading={sending}
            className="flex-1 touch-44"
          >
            {cooldown > 0
              ? `Resend code in ${cooldown}s`
              : codeSent
                ? "Resend code"
                : "Send code"}
          </LoadingButton>
        </div>
      )}

      <Button
        type="button"
        variant="link"
        disabled={busy || sending}
        onClick={() => {
          setMode(mode === "password" ? "code" : "password");
          setFieldError(null);
          setFormError(null);
        }}
        className="h-auto w-full whitespace-normal py-1.5 text-left text-muted-foreground underline"
      >
        {mode === "password"
          ? "Forgot the current password? Use a code instead"
          : "Use the current password instead"}
      </Button>
    </form>
  );
}
