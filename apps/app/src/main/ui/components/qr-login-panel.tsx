import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { safeNextPath } from "@kataria-syntex/shared/next-path";
import type { QrLoginStartResult } from "@kataria-syntex/shared/auth";
import { isPlainBrowser } from "@/lib/platform";
import { AuthChallenge } from "@/ui/components/auth-challenge";
import { LoadingButton } from "@/ui/components/loading-button";
import { StyledQrCode } from "@/ui/components/styled-qr";
import { Button } from "@/ui/components/ui/button";
import { FieldError } from "@/ui/components/ui/field";
import { Spinner } from "@/ui/components/ui/spinner";

type QrStatus = "idle" | "starting" | "pending" | "expired" | "not_found";

/**
 * QR sign-in, one flow for every role. The client never chooses a purpose;
 * the server derives it from the approving session. The panel either starts
 * on mount (`autoStart`, the wide split-screen) or waits for a tap
 * (`Log in via QR`, the phone layout). Polling pauses while the tab is hidden
 * or offline and backs off on failure, so a locked phone does not drain
 * battery and a flaky connection does not hammer the server. Copy stays
 * neutral: no delivery channel, no second-factor names, no role names.
 */
export function QrLoginPanel({
  siteKey,
  autoStart = false,
  onBack,
}: {
  siteKey: string | null;
  /** Start the QR request on mount instead of waiting for a button tap. */
  autoStart?: boolean;
  /** Phone only: a way back to the identifier form. */
  onBack?: () => void;
}) {
  const startQrLogin = useAuth((s) => s.startQrLogin);
  const pollQrLogin = useAuth((s) => s.pollQrLogin);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [status, setStatus] = useState<QrStatus>("idle");
  const [result, setResult] = useState<QrLoginStartResult | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [reset, setReset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [visible, setVisible] = useState(
    typeof IntersectionObserver === "undefined",
  );
  const [active, setActive] = useState(!document.hidden && navigator.onLine);
  const ref = useRef<HTMLDivElement>(null);
  const delay = useRef(4000);
  const inFlight = useRef(false);
  const startFlight = useRef(false);

  // Pause polling while the panel is scrolled out of view.
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) =>
      setVisible(entries.some((e) => e.isIntersecting)),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Pause polling while the tab is hidden or the device is offline.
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

  async function begin() {
    if (startFlight.current) return;
    startFlight.current = true;
    setStatus("starting");
    setError(null);
    try {
      const next = await startQrLogin({
        ...(token ? { turnstileToken: token } : {}),
      });
      setResult(next);
      setStatus("pending");
      delay.current = 4000;
    } catch (err) {
      setStatus("idle");
      setError(friendlyError(err, "Could not start QR sign-in."));
      setToken(null);
      setReset((value) => value + 1);
    } finally {
      startFlight.current = false;
    }
  }

  // Auto-start on mount for the wide split-screen.
  useEffect(() => {
    if (autoStart && status === "idle") void begin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  // Poll while waiting for approval.
  useEffect(() => {
    if (!result || !visible || !active || status !== "pending") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (Date.now() >= Date.parse(result.expiresAt)) {
        setStatus("expired");
        return;
      }
      if (!inFlight.current) {
        inFlight.current = true;
        try {
          const res = await pollQrLogin({
            code: result.code,
            claimSecret: result.claimSecret,
            ticket: result.ticket,
          });
          if (cancelled) return;
          delay.current = 4000;
          if (res.status === "pending") {
            // Still waiting; the only pending reason is "invalid_proof",
            // which the server resolves on its own. Keep polling.
          } else if (res.status === "ok") {
            navigate(safeNextPath(params.get("next")), { replace: true });
            return;
          } else {
            setStatus(res.status);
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
  }, [result, pollQrLogin, visible, active, status, navigate, params]);

  function restart() {
    setResult(null);
    setStatus("idle");
    setError(null);
    setToken(null);
    setReset((value) => value + 1);
    if (autoStart) void begin();
  }

  return (
    <div ref={ref} className="flex flex-col gap-4">
      {(status === "idle" || status === "starting") && !autoStart && (
        <>
          {status === "idle" && (
            <>
              <p className="text-(length:--text-body) text-muted-foreground">
                Scan a QR code with a device that is already signed in.
              </p>
              <AuthChallenge
                siteKey={siteKey}
                onToken={setToken}
                reset={reset}
              />
            </>
          )}
          <LoadingButton
            type="button"
            size="lg"
            loading={status === "starting"}
            disabled={status === "starting" || (isPlainBrowser() && !token)}
            onClick={() => void begin()}
          >
            Log in via QR
          </LoadingButton>
        </>
      )}

      {status === "starting" && autoStart && (
        <div
          className="flex flex-col items-center justify-center gap-(--space-3) py-(--space-6) text-center text-muted-foreground"
          role="status"
        >
          <Spinner aria-hidden />
          <p className="text-(length:--text-body)">Starting…</p>
        </div>
      )}

      {(status === "pending" ||
        status === "expired" ||
        status === "not_found") &&
        result && (
          <>
            <div className="qr-code-frame bg-qr-canvas">
              <StyledQrCode data={result.payload} />
            </div>
            <div className="qr-code-details">
              <span>Login code</span>
              <code className="qr-login-code">{result.code}</code>
            </div>
            {status === "pending" && (
              <p role="status" className="auth-waiting">
                <span className="auth-waiting-dot" aria-hidden />
                Waiting for approval. Keep this page open.
              </p>
            )}
            {(status === "expired" || status === "not_found") && (
              <div className="flex flex-col gap-3">
                <p role="status">
                  {status === "not_found"
                    ? "Request no longer exists."
                    : "Request expired. Start again."}
                </p>
                <Button type="button" variant="outline" onClick={restart}>
                  Start a new sign-in
                </Button>
              </div>
            )}
          </>
        )}

      {onBack && status !== "starting" && (
        <Button type="button" variant="ghost" onClick={onBack}>
          Back
        </Button>
      )}

      <FieldError>{error}</FieldError>
    </div>
  );
}
