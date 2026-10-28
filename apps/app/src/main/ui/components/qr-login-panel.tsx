import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle, RefreshCw } from "lucide-react";
import { StyledQrCode } from "@/ui/components/styled-qr";
import {
  ApiError,
  useAuth,
  type QrLoginCode,
  friendlyError,
} from "@kataria-syntex/app-core";
import { safeNextPath } from "@kataria-syntex/shared";
import { useCountdown } from "@/ui/hooks/use-countdown";
import { LoadingButton } from "@/ui/components/loading-button";
import { Skeleton } from "@/ui/components/motion";
import { cn } from "@/ui/lib/cn";
import "@/ui/styles/signed-out.css";

const POLL_INTERVAL_MS = 4000;
/** Cadence after the server's polling budgets trip (429). */
const SLOW_POLL_INTERVAL_MS = 15_000;

export function QrLoginPanel({ identifier }: { identifier?: string }) {
  const startQrLogin = useAuth((s) => s.startQrLogin);
  const pollQrLogin = useAuth((s) => s.pollQrLogin);
  const authed = useAuth((s) => s.status === "authed");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const [pairing, setPairing] = useState<QrLoginCode | null>(null);
  const [polling, setPolling] = useState<
    "pending" | "expired" | "not_found" | null
  >(null);
  const [error, setError] = useState<{
    message: string;
    network: boolean;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [throttled, setThrottled] = useState(false);
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  const slowRef = useRef(false);
  const startedRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const { mm, ss } = useCountdown(pairing?.expiresAt ?? null);
  const secondsLeft = mm * 60 + ss;
  const identRef = useRef(identifier);
  identRef.current = identifier;

  useEffect(() => {
    if (authed) navigate(next, { replace: true });
  }, [authed, navigate, next]);

  useEffect(() => {
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries.some((entry) => entry.isIntersecting)),
      { threshold: 0 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const start = useCallback(async () => {
    setError(null);
    setPolling(null);
    setPairing(null);
    try {
      const res = await startQrLogin(identRef.current || undefined);
      // A fresh code has its own fresh server-side budget — start at pace.
      slowRef.current = false;
      setThrottled(false);
      setPairing(res);
    } catch (err) {
      setError({
        message: friendlyError(err, "Could not start QR login. Try again."),
        network:
          err instanceof TypeError ||
          (err instanceof ApiError && err.code === "network_error"),
      });
    }
  }, [startQrLogin]);

  useEffect(() => {
    if (!visible || startedRef.current) return;
    startedRef.current = true;
    void start();
  }, [start, visible]);

  useEffect(() => {
    if (!pairing || !visible) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const schedule = () => {
      if (cancelled) return;
      timer = setTimeout(
        () => {
          void tick();
        },
        slowRef.current ? SLOW_POLL_INTERVAL_MS : POLL_INTERVAL_MS,
      );
    };

    const tick = async () => {
      if (cancelled) return;
      // Stop once the code has really lapsed — don't keep polling a code the
      // UI already shows as expired.
      if (Date.now() >= new Date(pairing.expiresAt).getTime()) {
        setPolling("expired");
        return;
      }
      try {
        const status = await pollQrLogin(pairing.code, pairing.claimSecret);
        if (cancelled) return;
        if (status === "ok") {
          // Session applied to store; stop polling immediately.
          return;
        }
        if (status === "pending") {
          schedule();
        } else {
          setPolling(status);
        }
      } catch (err) {
        if (cancelled) return;
        // 429 means the server's polling budgets tripped: keep waiting, but
        // slower, and say so. Anything else is transient — retry at pace.
        if (err instanceof ApiError && err.code === "qr_rate_limited") {
          slowRef.current = true;
          setThrottled(true);
        }
        schedule();
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [pairing, pollQrLogin, visible]);

  const expired = pairing !== null && secondsLeft <= 0;
  const inactive = expired || polling === "expired" || polling === "not_found";

  const refresh = async () => {
    setRefreshing(true);
    try {
      await start();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div ref={containerRef} className="qr-login-panel">
      <p className="qr-instruction">
        {error
          ? error.network
            ? "No connection. Try again."
            : null
          : inactive
            ? "Refresh the code to continue."
            : "Scan with a signed-in device."}
      </p>
      <div
        className={cn(
          "qr-code-frame",
          error || !pairing ? "bg-card" : "bg-qr-canvas",
        )}
      >
        {error ? (
          <div className="flex size-full flex-col items-center justify-center gap-2.5 p-2 text-center">
            <AlertCircle className="size-5 text-destructive" aria-hidden />
            <p className="line-clamp-3 text-xs leading-tight text-destructive">
              {error.message}
            </p>
            <LoadingButton
              variant="outline"
              size="sm"
              onClick={() => void refresh()}
              loading={refreshing}
            >
              <RefreshCw className="size-3.5" aria-hidden />
              Try again
            </LoadingButton>
          </div>
        ) : pairing ? (
          <>
            <StyledQrCode data={pairing.payload} />
            {inactive && (
              <div className="qr-code-expired" role="status">
                <p className="text-sm font-semibold text-foreground">
                  {polling === "not_found"
                    ? "Code no longer valid"
                    : "Code expired"}
                </p>
                <LoadingButton
                  variant="outline"
                  size="sm"
                  onClick={() => void refresh()}
                  loading={refreshing}
                >
                  <RefreshCw className="size-3.5" aria-hidden />
                  Refresh code
                </LoadingButton>
              </div>
            )}
          </>
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-2">
            <Skeleton className="size-full rounded-(--radius-qr-inner)" />
          </div>
        )}
      </div>

      {!error && (
        <div className="qr-code-details">
          <span className="text-xs text-muted-foreground">Login code</span>
          {pairing ? (
            <code className="qr-login-code">{pairing.code}</code>
          ) : (
            <Skeleton className="h-8 w-36 rounded-lg" />
          )}

          <p
            aria-label={
              inactive
                ? "Code expired"
                : `Code expires in ${mm} minutes ${ss} seconds`
            }
            className="text-xs tabular-nums text-muted-foreground"
          >
            {inactive
              ? "Code expired"
              : secondsLeft > 0
                ? `Expires in ${mm}:${String(ss).padStart(2, "0")}`
                : "Loading pairing…"}
          </p>
          {throttled && !inactive && !polling && (
            <p className="text-xs text-muted-foreground">Still checking…</p>
          )}
        </div>
      )}
    </div>
  );
}
