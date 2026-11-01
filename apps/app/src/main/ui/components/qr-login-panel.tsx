import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { friendlyError, useAuth } from "@kataria-syntex/app-core";
import { safeNextPath, type SignInRequest } from "@kataria-syntex/shared";
import { StyledQrCode } from "@/ui/components/styled-qr";
import { Button } from "@/ui/components/ui/button";
import { Input } from "@/ui/components/ui/input";

export function QrLoginPanel({
  request,
  purpose,
}: {
  request: SignInRequest;
  purpose: "staff" | "owner";
}) {
  const poll = useAuth((s) => s.pollQrLogin);
  const prove = useAuth((s) => s.proveOwnerLogin);
  const sms = useAuth((s) => s.requestStaffSms);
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
  const [visible, setVisible] = useState(
    typeof IntersectionObserver === "undefined",
  );
  const [active, setActive] = useState(!document.hidden && navigator.onLine);
  const ref = useRef<HTMLDivElement>(null);
  const delay = useRef(4000);
  const inFlight = useRef(false);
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
      if (!inFlight.current) {
        inFlight.current = true;
        try {
          const result = await poll(request);
          if (cancelled) return;
          delay.current = 4000;
          if (result.status === "pending") setReason(result.reason);
          else {
            setStatus(result.status);
            if (result.status === "ok")
              navigate(safeNextPath(params.get("next")), { replace: true });
            return;
          }
        } catch (err) {
          if (cancelled) return;
          delay.current = Math.min(delay.current * 2, 60000);
          setError(friendlyError(err, "Could not check approval. Retrying."));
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
    if (busy || inFlight.current) return;
    setBusy(true);
    inFlight.current = true;
    setError(null);
    try {
      const result = await poll(request, otp);
      if (result.status === "pending") {
        setReason(result.reason);
        setError(
          result.reason === "otp_expired"
            ? "Code expired."
            : "Code was not accepted. Check it and try again.",
        );
      } else {
        setStatus(result.status);
        if (result.status === "ok")
          navigate(safeNextPath(params.get("next")), { replace: true });
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return (
    <div ref={ref} className="flex flex-col gap-4">
      <p>
        {purpose === "staff"
          ? "Ask the Super Admin to select your account and approve this request."
          : "Confirm your authenticator code, then complete the selected approval."}
      </p>
      <div className="qr-code-frame bg-qr-canvas">
        <StyledQrCode data={request.payload} />
      </div>
      <div className="qr-code-details">
        <span>Login code</span>
        <code className="qr-login-code">{request.code}</code>
      </div>
      {status !== "pending" && (
        <p role="status">
          {status === "not_found"
            ? "Request no longer exists."
            : status === "expired"
              ? "Request expired. Start again."
              : "Signed in."}
        </p>
      )}
      {status === "pending" && purpose === "owner" && !proved && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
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
          <label htmlFor="owner-totp">Authenticator code</label>
          <Input
            id="owner-totp"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={totp}
            onChange={(e) => setTotp(e.target.value)}
            required
          />
          <label htmlFor="owner-method">Approval method</label>
          <select
            id="owner-method"
            className="border rounded-md p-2 bg-background"
            value={method}
            onChange={(e) =>
              setMethod(e.target.value === "device" ? "device" : "telegram")
            }
          >
            <option value="telegram">Telegram code</option>
            <option value="device">Existing owner device</option>
          </select>
          <Button disabled={busy} type="submit">
            Continue
          </Button>
        </form>
      )}
      {status === "pending" &&
        (reason === "otp_required" ||
          reason === "otp_expired" ||
          reason === "invalid_proof" ||
          (purpose === "owner" && proved && method === "telegram")) && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void verify();
            }}
          >
            <label htmlFor="login-otp">Verification code</label>
            <Input
              id="login-otp"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              required
            />
            <Button disabled={busy} type="submit">
              Verify code
            </Button>
            {purpose === "staff" && reason === "otp_required" && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  setError(null);
                  void sms(request)
                    .then((result) =>
                      setNotice(
                        result.sms === "accepted"
                          ? "SMS requested. The owner also receives the code in Telegram."
                          : "SMS was not delivered. Ask the owner for the Telegram code.",
                      ),
                    )
                    .catch((err: unknown) => setError(friendlyError(err)))
                    .finally(() => setBusy(false));
                }}
              >
                Request SMS
              </Button>
            )}
          </form>
        )}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
