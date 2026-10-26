import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { QrCode, Smartphone } from "lucide-react";
import { isPlainBrowser } from "@/lib/platform";
import { ApiError, useAuth, friendlyError } from "@kataria-syntex/app-core";
import { QrLoginPanel } from "@/ui/components/qr-login-panel";
import { BrandLockup } from "@/ui/components/brand";
import { Button } from "@/ui/components/ui/button";
import { DialogIconButton } from "@/ui/components/icon-button";
import { LoadingButton } from "@/ui/components/loading-button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/ui/components/ui/card";
import { Input } from "@/ui/components/ui/input";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/ui/components/ui/input-otp";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/ui/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import { cn } from "@/ui/lib/cn";
import { EASE_OUT, MORPH, MORPH_EXIT } from "@/ui/lib/motion";
import { maskIdentifier } from "@/ui/lib/text";
import { safeNextPath } from "@kataria-syntex/shared";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";

type Step = "home" | "otp" | "password" | "create";

type Draft = {
  identifier: string;
  name?: string;
  password?: string;
  code?: string;
};

function IdentifierStep({
  busy,
  error,
  autoFocus,
  onNext,
}: {
  busy: boolean;
  error: string | null;
  autoFocus: boolean;
  onNext: (identifier: string) => void;
}) {
  const [identifier, setIdentifier] = useState("");

  const filled = identifier.trim().length >= 5;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onNext(identifier.trim());
      }}
      className="flex flex-col gap-4"
    >
      <FieldGroup>
        <Field data-invalid={!!error}>
          <FieldLabel htmlFor="identifier">Phone number or email</FieldLabel>
          <Input
            id="identifier"
            type="text"
            inputMode="email"
            autoComplete="username"
            placeholder="+91 98765 43210 or you@gmail.com"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            aria-invalid={!!error}
            aria-describedby={error ? "identifier-error" : undefined}
            required
            autoFocus={autoFocus}
          />
          {error && <FieldError id="identifier-error">{error}</FieldError>}
        </Field>
      </FieldGroup>
      <LoadingButton
        type="submit"
        size="lg"
        disabled={!filled}
        loading={busy}
        className="touch-44"
      >
        Continue
      </LoadingButton>
    </form>
  );
}

function OtpStep({
  identifier,
  draft,
  hasPassword,
  startWithQrFallback,
  onVerified,
  onNeedsSignup,
  onUsePassword,
  onRegistrationClosed,
  onBack,
}: {
  identifier: string;
  draft: Draft | null;
  hasPassword: boolean;
  startWithQrFallback: boolean;
  onVerified: () => void;
  onNeedsSignup: (code: string) => void;
  onUsePassword: () => void;
  onRegistrationClosed: () => void;
  onBack: () => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [sending, setSending] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);
  const [showQrFallback, setShowQrFallback] = useState(startWithQrFallback);
  const verifyOtp = useAuth((s) => s.verifyOtp);
  const requestOtp = useAuth((s) => s.requestOtp);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const masked = maskIdentifier(identifier);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResendError(null);
    setBusy(true);
    try {
      const res = await verifyOtp(identifier, code);
      if (res.outcome === "ok") {
        onVerified();
        return;
      }
      if (!draft?.name || !draft.password) {
        // Verified but no account and no collected profile yet — go collect.
        onNeedsSignup(code);
        return;
      }
      // Complete the pending signup now (the create step collected these
      // fields before the code was sent).
      await useAuth.getState().signup({
        identifier,
        name: draft.name,
        password: draft.password,
        code,
      });
      onVerified();
    } catch (err) {
      if (err instanceof ApiError && err.code === "registration_closed") {
        onRegistrationClosed();
        return;
      }
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (sending || cooldown > 0) return;
    setError(null);
    setResendError(null);
    setSending(true);
    try {
      await requestOtp(identifier);
      // Only a sent code starts the wait; a failed request must not burn it.
      setCooldown(30);
    } catch (err) {
      if (err instanceof ApiError && err.code === "registration_closed") {
        onRegistrationClosed();
        return;
      }
      if (err instanceof ApiError && err.code === "otp_resend_cooldown") {
        // A code went out moments ago — mirror the server's wait locally.
        setCooldown(30);
        setResendError(friendlyError(err));
        return;
      }
      // Quota/sender trouble — offer the QR scan fallback instead.
      setShowQrFallback(true);
      setResendError(friendlyError(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <FieldGroup>
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="otp">Verification code</FieldLabel>
            <InputOTP
              id="otp"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={setCode}
              aria-invalid={!!error}
              containerClassName="justify-center"
            >
              <InputOTPGroup>
                {Array.from({ length: 6 }).map((_, i) => (
                  <InputOTPSlot
                    key={i}
                    index={i}
                    data-invalid={error ? true : undefined}
                  />
                ))}
              </InputOTPGroup>
            </InputOTP>
            <FieldDescription>
              Sent to {masked}, expires in 5 minutes.
            </FieldDescription>
          </Field>
          {error && <FieldError>{error}</FieldError>}
        </FieldGroup>
        <LoadingButton
          type="submit"
          size="lg"
          disabled={code.length !== 6}
          loading={busy}
          className="touch-44"
        >
          Verify
        </LoadingButton>
        <div className="flex gap-2">
          <LoadingButton
            type="button"
            variant="outline"
            size="lg"
            onClick={() => void resend()}
            disabled={cooldown > 0}
            loading={sending}
            className="flex-1 touch-44"
          >
            {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
          </LoadingButton>
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={onBack}
            className="flex-1 touch-44"
          >
            Back
          </Button>
        </div>
        {resendError && <FieldError>{resendError}</FieldError>}
        {hasPassword && (
          <Button
            variant="link"
            onClick={onUsePassword}
            className="w-full text-muted-foreground underline"
          >
            Use password instead
          </Button>
        )}
      </form>
      {showQrFallback && (
        <div className="rounded-2xl border border-border bg-muted p-4">
          <p className="text-sm font-medium">Can't receive the code?</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Show this QR to a signed-in device — scanning it logs this device in
            without any SMS.
          </p>
          <div className="mt-3">
            <QrLoginPanel identifier={identifier} />
          </div>
        </div>
      )}
    </div>
  );
}

function CreateStep({
  identifier,
  verifiedCode,
  onReady,
  onComplete,
  onRegistrationClosed,
  onBack,
}: {
  identifier: string;
  verifiedCode?: string;
  onReady: (draft: Draft) => void;
  onComplete: () => void;
  onRegistrationClosed: () => void;
  onBack: () => void;
}) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestOtp = useAuth((s) => s.requestOtp);
  const signup = useAuth((s) => s.signup);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (verifiedCode) {
        await signup({
          identifier,
          name: name.trim(),
          password,
          code: verifiedCode,
        });
        onComplete();
        return;
      }
      await requestOtp(identifier);
      onReady({
        identifier,
        name: name.trim(),
        password,
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === "registration_closed") {
        onRegistrationClosed();
        return;
      }
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <FieldGroup>
        <Field data-invalid={!!error}>
          <FieldLabel htmlFor="create-name">Your name</FieldLabel>
          <Input
            id="create-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            aria-invalid={!!error}
            aria-describedby={error ? "create-error" : undefined}
          />
        </Field>
        <Field data-invalid={!!error}>
          <FieldLabel htmlFor="create-pw">Password</FieldLabel>
          <Input
            id="create-pw"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={10}
            maxLength={200}
            aria-invalid={!!error}
            aria-describedby={error ? "create-error" : undefined}
          />
          <FieldDescription>Minimum 10 characters.</FieldDescription>
        </Field>
        {error && <FieldError id="create-error">{error}</FieldError>}
      </FieldGroup>
      <LoadingButton
        type="submit"
        size="lg"
        disabled={!name.trim() || password.length < 10}
        loading={busy}
        className="touch-44"
      >
        Send verification code
      </LoadingButton>
      <Button
        type="button"
        variant="outline"
        size="lg"
        onClick={onBack}
        disabled={busy}
        className="touch-44"
      >
        Back
      </Button>
    </form>
  );
}

function PasswordStep({
  identifier,
  onDone,
  onBack,
}: {
  identifier: string;
  onDone: () => void;
  onBack: () => void;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loginPassword = useAuth((s) => s.loginPassword);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await loginPassword(identifier, password);
      onDone();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <FieldGroup>
        <Field data-invalid={!!error}>
          <FieldLabel htmlFor="pw-password">Password</FieldLabel>
          <Input
            id="pw-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={!!error}
            required
            maxLength={200}
          />
        </Field>
        {error && <FieldError>{error}</FieldError>}
      </FieldGroup>
      <LoadingButton
        type="submit"
        size="lg"
        disabled={!password}
        loading={busy}
        className="touch-44"
      >
        Sign in
      </LoadingButton>
      <Button
        type="button"
        variant="outline"
        size="lg"
        onClick={onBack}
        className="touch-44"
      >
        Use a verification code instead
      </Button>
    </form>
  );
}

function stepTitle(step: Step): string {
  if (step === "home") return "Sign in";
  if (step === "create") return "Set up account";
  if (step === "password") return "Enter password";
  return "Verification";
}

export function AuthPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // A QR deep link sends signed-out users here with the approve page as the
  // destination, so approving resumes after sign-in.
  const next = safeNextPath(params.get("next"));
  const requestOtp = useAuth((s) => s.requestOtp);
  const lookupIdentifier = useAuth((s) => s.lookupIdentifier);
  const reduceMotion = useReducedMotion();
  const [step, setStep] = useState<Step>("home");
  const [authMethod, setAuthMethod] = useState<"phone" | "qr">("phone");
  const [identifier, setIdentifier] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [accountExists, setAccountExists] = useState(false);
  const [hasPassword, setHasPassword] = useState(false);
  const [otpFallback, setOtpFallback] = useState(false);
  const [homeBusy, setHomeBusy] = useState(false);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [registrationClosed, setRegistrationClosed] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [homeAutoFocus, setHomeAutoFocus] = useState(true);
  const stepRef = useRef(step);

  const done = () => navigate(next, { replace: true });

  const changeStep = (nextStep: Step) => {
    if (nextStep === step) return;
    setStep(nextStep);
    setAnnouncement(stepTitle(nextStep));
    setHomeAutoFocus(false);
  };

  const showRegistrationClosed = () => {
    setDraft(null);
    // Route through changeStep so the step change is announced; the dialog
    // owns focus while open, and closes onto the home title (below).
    changeStep("home");
    setRegistrationClosed(true);
  };

  const handleIdentifier = async (value: string) => {
    if (homeBusy) return;
    setHomeBusy(true);
    setHomeError(null);
    setOtpFallback(false);
    try {
      const result = await lookupIdentifier(value);
      setIdentifier(value);
      setAccountExists(result.exists);
      setHasPassword(result.hasPassword);
      if (result.registrationClosed) {
        showRegistrationClosed();
        return;
      }
      if (result.exists) {
        setDraft(null);
        try {
          await requestOtp(value);
          changeStep("otp");
        } catch (err) {
          if (err instanceof ApiError && err.code === "registration_closed") {
            showRegistrationClosed();
            return;
          }
          // The registration switch can change after lookup. The OTP endpoint
          // enforces it again; other delivery errors keep the QR fallback.
          setOtpFallback(true);
          changeStep("otp");
        }
      } else {
        changeStep("create");
      }
    } catch (err) {
      setHomeError(friendlyError(err));
    } finally {
      setHomeBusy(false);
    }
  };

  const title = stepTitle(step);

  const description =
    step === "home"
      ? "Enter your phone number or email, or scan the QR code."
      : step === "create"
        ? "Enter your profile details."
        : step === "password"
          ? "Enter your account password."
          : null;

  useEffect(() => {
    if (stepRef.current === step) return;
    stepRef.current = step;
    if (!registrationClosed) {
      document.getElementById("auth-step-title")?.focus();
    }
  }, [registrationClosed, step]);

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-(--gutter) pt-[calc(var(--gutter)+var(--safe-area-inset-top))] pb-[calc(var(--gutter)+var(--safe-area-inset-bottom))]">
      <Dialog open={registrationClosed} onOpenChange={setRegistrationClosed}>
        <DialogContent
          showCloseButton={false}
          finalFocus={() => {
            // The trigger (an OTP/create form) unmounts as the step returns
            // home, so restore focus to the home title instead.
            return document.getElementById("auth-step-title");
          }}
        >
          <DialogIconButton />
          <DialogHeader className="pr-16">
            <DialogTitle>Registration closed</DialogTitle>
            <DialogDescription>
              New account registration is currently closed.
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
      <BrandLockup />
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      {isPlainBrowser() && (
        <Button
          render={<Link to="/downloads" />}
          nativeButton={false}
          variant="link"
          size="lg"
          className="text-muted-foreground"
        >
          Get the app for desktop or Android
        </Button>
      )}
      <motion.div
        initial={{
          opacity: 0,
          y: reduceMotion ? 0 : 6,
          scale: reduceMotion ? 1 : 0.99,
        }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: reduceMotion ? 0.15 : 0.24, ease: EASE_OUT }}
        className="w-full max-w-md md:max-w-[40rem]"
      >
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle
              id="auth-step-title"
              tabIndex={-1}
              className="outline-none"
            >
              {title}
            </CardTitle>
            {description && <CardDescription>{description}</CardDescription>}
          </CardHeader>

          <CardContent>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={
                  step === "home"
                    ? `home-${authMethod}`
                    : `${step}-${identifier}`
                }
                className="ring-clip grid"
                initial={
                  reduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, gridTemplateRows: "0fr" }
                }
                animate={{ opacity: 1, gridTemplateRows: "1fr" }}
                exit={
                  reduceMotion
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        gridTemplateRows: "0fr",
                        transition: MORPH_EXIT,
                      }
                }
                transition={reduceMotion ? { duration: 0 } : MORPH}
              >
                <div className="ring-clip min-h-0">
                  {step === "home" && (
                    <div className="flex flex-col gap-4">
                      {/* Phones: one method at a time from the picker */}
                      <Select
                        sheetTitle="Choose sign-in method"
                        items={[
                          { value: "phone", label: "Phone or email" },
                          { value: "qr", label: "QR login" },
                        ]}
                        value={authMethod}
                        onValueChange={(next) => {
                          if (next) setAuthMethod(next);
                        }}
                      >
                        <SelectTrigger
                          className="w-full md:hidden"
                          aria-label={`Sign-in method: ${
                            authMethod === "qr" ? "QR login" : "Phone or email"
                          }`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="phone">
                            <Smartphone className="size-4" aria-hidden />
                            Phone or email
                          </SelectItem>
                          <SelectItem value="qr">
                            <QrCode className="size-4" aria-hidden />
                            QR login
                          </SelectItem>
                        </SelectContent>
                      </Select>
                      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-start">
                        <div
                          className={cn(
                            "min-w-0",
                            authMethod === "qr" && "max-md:hidden",
                          )}
                        >
                          <IdentifierStep
                            busy={homeBusy}
                            error={homeError}
                            autoFocus={homeAutoFocus}
                            onNext={(value) => void handleIdentifier(value)}
                          />
                        </div>
                        <div
                          aria-hidden
                          className="hidden w-px self-stretch bg-border md:block"
                        />
                        <div
                          className={cn(
                            "min-w-0",
                            authMethod === "phone" && "max-md:hidden",
                          )}
                        >
                          <div className="flex flex-col items-center justify-center max-md:py-2">
                            <QrLoginPanel />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {step === "otp" && (
                    <OtpStep
                      identifier={identifier}
                      draft={draft}
                      hasPassword={accountExists && hasPassword}
                      startWithQrFallback={otpFallback}
                      onVerified={done}
                      onNeedsSignup={(code) => {
                        setDraft({ identifier, code });
                        changeStep("create");
                      }}
                      onUsePassword={() => changeStep("password")}
                      onRegistrationClosed={showRegistrationClosed}
                      onBack={() => {
                        setDraft(null);
                        changeStep("home");
                      }}
                    />
                  )}

                  {step === "create" && (
                    <CreateStep
                      identifier={identifier}
                      verifiedCode={draft?.code}
                      onReady={(d) => {
                        setDraft(d);
                        changeStep("otp");
                      }}
                      onComplete={done}
                      onRegistrationClosed={showRegistrationClosed}
                      onBack={() => changeStep("home")}
                    />
                  )}

                  {step === "password" && (
                    <PasswordStep
                      identifier={identifier}
                      onDone={done}
                      onBack={() => changeStep("otp")}
                    />
                  )}
                </div>
              </motion.div>
            </AnimatePresence>
          </CardContent>
        </Card>
      </motion.div>
    </div>
  );
}
