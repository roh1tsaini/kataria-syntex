import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { safeNextPath } from "@kataria-syntex/shared/next-path";
import type { SignInRequest } from "@kataria-syntex/shared/auth";
import { StyledQrCode } from "@/ui/components/styled-qr";
import { Button } from "@/ui/components/ui/button";
import { LoadingButton } from "@/ui/components/loading-button";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { CodeInput } from "@/ui/components/code-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";

const approvalMethods = [
  { value: "telegram", label: "Telegram code" },
  { value: "device", label: "Existing owner device" },
] as const;

export function QrLoginPanel({
  request,
  onRestart,
}: {
  request: SignInRequest;
  onRestart: () => void;
}) {
  const poll = useAuth((s) => s.pollQrLogin);
  const prove = useAuth((s) => s.proveOwnerLogin);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [status, setStatus] = useState<
    "pending" | "expired" | "not_found" | "ok"
  >("pending");
  const [reason, setReason] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [otp, setOtp] = useState("");
  const [totp, setTotp] = useState("");
  const [method, setMethod] = useState<"telegram" | "device">("telegram");
  const [proved, setProved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [visible, setVisible] = useState(
    typeof IntersectionObserver === "undefined",
  );
  const [active, setActive] = useState(!document.hidden && navigator.onLine);
  const ref = useRef<HTMLDivElement>(null);
  const delay = useRef(4000);
  const inFlight = useRef(false);
  const verifyingRef = useRef(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) =>
      setVisible(entries.some((e) => e.isIntersecting)),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const update = () => setActive(!document.hidden && navigator.onLine);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  useEffect(() => {
    if (!visible || !active || status !== "pending") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (Date.now() >= Date.parse(request.expiresAt)) {
        setStatus("expired");
        return;
      }
      // A manual verification owns the request while it runs: this tick skips
      // its own poll so a background answer can never overwrite it.
      if (verifyingRef.current) {
        if (!cancelled) timer = setTimeout(() => void tick(), delay.current);
        return;
      }
      if (!inFlight.current) {
        inFlight.current = true;
        try {
          const result = await poll(request);
          if (cancelled) return;
          // A verification started while this poll was out. Its own answer
          // covers the request, so drop ours and keep the loop scheduled.
          if (!verifyingRef.current) {
            delay.current = 4000;
            if (result.status === "pending") setReason(result.reason);
            else {
              setStatus(result.status);
              if (result.status === "ok")
                navigate(safeNextPath(params.get("next")), { replace: true });
              return;
            }
          }
        } catch (err) {
          if (cancelled) return;
          if (!verifyingRef.current) {
            delay.current = Math.min(delay.current * 2, 60000);
            setError(friendlyError(err, "Could not check approval. Retrying."));
          }
        } finally {
          inFlight.current = false;
        }
      }
      if (!cancelled) timer = setTimeout(() => void tick(), delay.current);
    };
    timer = setTimeout(() => void tick(), delay.current);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [request, poll, visible, active, status, navigate, params]);
  const verify = async () => {
    if (verifyingRef.current) return;
    verifyingRef.current = true;
    setVerifying(true);
    setError(null);
    try {
      const result = await poll(request, otp);
      if (result.status === "pending") {
        setReason(result.reason);
        setError(
          result.reason === "otp_expired"
            ? "That code has expired. Request a new one."
            : "That code was not accepted. Check it and try again.",
        );
      } else {
        setStatus(result.status);
        if (result.status === "ok")
          navigate(safeNextPath(params.get("next")), { replace: true });
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      verifyingRef.current = false;
      setVerifying(false);
    }
  };
  return (
    <div ref={ref} className="flex flex-col gap-4">
      <p>
        Confirm your authenticator code, then complete the selected approval.
      </p>
      <div className="qr-code-frame bg-qr-canvas">
        <StyledQrCode data={request.payload} />
      </div>
      <div className="qr-code-details">
        <span>Login code</span>
        <code className="qr-login-code">{request.code}</code>
      </div>
      {status !== "pending" && (
        <div className="flex flex-col gap-3">
          <p role="status">
            {status === "not_found"
              ? "Request no longer exists."
              : status === "expired"
                ? "Request expired. Start again."
                : "Signed in."}
          </p>
          {(status === "expired" || status === "not_found") && (
            <Button type="button" variant="outline" onClick={onRestart}>
              Start a new sign-in
            </Button>
          )}
        </div>
      )}
      {status === "pending" && !proved && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return;
            setBusy(true);
            setError(null);
            void prove(request, totp, method)
              .then((result) => {
                setProved(true);
                setNotice(
                  result.delivery === "unavailable"
                    ? "Telegram delivery is unavailable."
                    : method === "telegram"
                      ? "Check the private Telegram chat for the code."
                      : "Approve this request on an existing owner device.",
                );
              })
              .catch((err: unknown) => setError(friendlyError(err)))
              .finally(() => setBusy(false));
          }}
        >
          <Field>
            <FieldLabel htmlFor="owner-totp">Authenticator code</FieldLabel>
            <CodeInput
              id="owner-totp"
              value={totp}
              onChange={(e) => setTotp(e.target.value)}
              enterKeyHint="next"
              required
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="owner-method">Approval method</FieldLabel>
            <Select
              items={approvalMethods}
              sheetTitle="Approval method"
              value={method}
              onValueChange={(next) => {
                if (next !== null) setMethod(next);
              }}
            >
              <SelectTrigger id="owner-method" layout="field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {approvalMethods.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <LoadingButton type="submit" size="lg" loading={busy}>
            Continue
          </LoadingButton>
        </form>
      )}
      {status === "pending" &&
        (reason === "otp_required" ||
          reason === "otp_expired" ||
          reason === "invalid_proof" ||
          (proved && method === "telegram")) && (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void verify();
            }}
          >
            <Field>
              <FieldLabel htmlFor="login-otp">Verification code</FieldLabel>
              <CodeInput
                id="login-otp"
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                enterKeyHint="go"
                required
              />
            </Field>
            <LoadingButton type="submit" size="lg" loading={verifying}>
              Verify code
            </LoadingButton>
          </form>
        )}
      {status === "pending" &&
        (proved ||
          reason === "otp_required" ||
          reason === "otp_expired" ||
          reason === "invalid_proof") && (
          <p role="status" className="auth-waiting">
            <span className="auth-waiting-dot" aria-hidden />
            Waiting for approval. Keep this page open.
          </p>
        )}
      {notice && <p role="status">{notice}</p>}
      <FieldError>{error}</FieldError>
    </div>
  );
}
