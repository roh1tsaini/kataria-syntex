import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { safeNextPath } from "@kataria-syntex/shared/next-path";
import type { QrLoginStartResult } from "@kataria-syntex/shared/auth";
import { isPlainBrowser } from "@/lib/platform";
import { AuthChallenge } from "@/ui/components/auth-challenge";
import { CodeText } from "@/ui/components/code-input";
import { StyledQrCode } from "@/ui/components/styled-qr";
import { Button } from "@/ui/components/ui/button";
import { QrStarting } from "@/ui/components/public-skeletons";
import { notifyFormErrors } from "@/ui/lib/form-errors";

type QrStatus = "idle" | "starting" | "pending" | "ended" | "failed";

/**
 * QR sign-in for the wide split screen. In a plain browser the
 * unseen Turnstile check runs first and the request starts automatically once
 * it supplies a token; native, Electron and Dev mode shells start at once.
 * A failed start waits for a tap, and each restart asks for a fresh token. Polling pauses while the tab is hidden or offline and backs
 * off on failure. Copy stays neutral: no delivery-channel names.
 */
export function QrLoginPanel({ siteKey }: { siteKey: string | null }) {
  const startQrLogin = useAuth((s) => s.startQrLogin);
  const pollQrLogin = useAuth((s) => s.pollQrLogin);
  const navigate = useNavigate();
  const devMode = import.meta.env.MODE === "dev-mode";
  const needsChallenge = isPlainBrowser() && !devMode;
  const [params] = useSearchParams();
  const [status, setStatus] = useState<QrStatus>("idle");
  const [result, setResult] = useState<QrLoginStartResult | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [reset, setReset] = useState(0);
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
    const usedToken = token;
    startFlight.current = true;
    setStatus("starting");
    try {
      const next = await startQrLogin({
        ...(usedToken ? { turnstileToken: usedToken } : {}),
      });
      setResult(next);
      setStatus("pending");
      delay.current = 4000;
    } catch (err) {
      // Never back to "idle", which starts again by itself: a PC without a
      // connection would ask without end.
      setStatus("failed");
      notifyFormErrors(friendlyError(err, "Could not start QR sign-in."));
    } finally {
      startFlight.current = false;
    }
  }

  // Start automatically once a Turnstile token arrives in a plain browser,
  // or immediately in shells that need no browser challenge.
  useEffect(() => {
    if (status !== "idle") return;
    if (needsChallenge && !token) return;
    void begin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, token, needsChallenge]);

  // Poll while waiting for approval.
  useEffect(() => {
    if (!result || !visible || !active || status !== "pending") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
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
            // The server judges the end, because a PC's own clock may be wrong.
            setStatus("ended");
            return;
          }
        } catch (err) {
          if (cancelled) return;
          delay.current = Math.min(delay.current * 2, 60000);
          notifyFormErrors(
            friendlyError(err, "Could not check approval. Retrying."),
          );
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
    setToken(null);
    setReset((value) => value + 1);
  }

  return (
    <div ref={ref} className="auth-qr-panel">
      {needsChallenge && (
        <AuthChallenge
          siteKey={siteKey}
          onToken={setToken}
          reset={reset}
          waiting={<QrStarting />}
        />
      )}

      {status === "starting" && <QrStarting />}

      {status === "pending" && result && (
        <div className="auth-qr">
          <div className="qr-code-frame">
            <StyledQrCode data={result.payload} />
          </div>
          <div className="qr-code-details">
            <span>Login code</span>
            <CodeText code={result.code} />
          </div>
          <p role="status" className="auth-waiting">
            <span className="auth-waiting-dot" aria-hidden />
            Waiting for approval. Keep this page open
          </p>
        </div>
      )}

      {(status === "ended" || status === "failed") && (
        <div className="auth-qr">
          <p role="status">
            {status === "ended"
              ? "This code has ended."
              : "No code yet. Check your connection."}
          </p>
          <Button type="button" variant="outline" onClick={restart}>
            {status === "ended" ? "Show a new code" : "Try again"}
          </Button>
        </div>
      )}
    </div>
  );
}
