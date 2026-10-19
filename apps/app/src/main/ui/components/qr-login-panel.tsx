import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertCircle, RefreshCw } from "lucide-react";
import { StyledQrCode } from "@/ui/components/styled-qr";
import {
  ApiError,
  useAuth,
  type QrLoginCode,
  friendlyError,
} from "@kataria-syntex/app-core";
import { useCountdown } from "@/ui/hooks/use-countdown";
import { Button } from "@/ui/components/ui/button";
import { Skeleton } from "@/ui/components/motion";
import { cn } from "@/ui/lib/cn";

const POLL_INTERVAL_MS = 4000;
/** Cadence after the server's polling budgets trip (429). */
const SLOW_POLL_INTERVAL_MS = 15_000;

export function QrLoginPanel({ identifier }: { identifier?: string }) {
  const startQrLogin = useAuth((s) => s.startQrLogin);
  const pollQrLogin = useAuth((s) => s.pollQrLogin);
  const authed = useAuth((s) => s.status === "authed");
  const navigate = useNavigate();
  const [pairing, setPairing] = useState<QrLoginCode | null>(null);
  const [polling, setPolling] = useState<
    "pending" | "expired" | "not_found" | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [throttled, setThrottled] = useState(false);
  const slowRef = useRef(false);
  const { mm, ss } = useCountdown(pairing?.expiresAt ?? null);
  const secondsLeft = mm * 60 + ss;
  const identRef = useRef(identifier);
  identRef.current = identifier;

  useEffect(() => {
    if (authed) navigate("/", { replace: true });
  }, [authed, navigate]);

  const start = useCallback(async () => {
    setError(null);
    setPolling(null);
    setPairing(null);
    try {
      const res = await startQrLogin(identRef.current || undefined);
      setPairing(res);
    } catch (err) {
      setError(friendlyError(err, "Could not start QR login. Try again."));
    }
  }, [startQrLogin]);

  useEffect(() => {
    void start();
  }, [start]);

  useEffect(() => {
    if (!pairing) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // A fresh code has its own fresh server-side budget — start at pace.
    slowRef.current = false;
    setThrottled(false);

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
  }, [pairing, pollQrLogin]);

  const expired = pairing !== null && secondsLeft <= 0;

  const refresh = async () => {
    setRefreshing(true);
    try {
      await start();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="flex w-full flex-col items-center gap-4">
      {/* Hint — short, plain words */}
      <p className="max-w-[260px] text-center text-xs leading-relaxed text-muted-foreground">
        {error
          ? "No connection. Try again."
          : expired
            ? "Code expired. Refresh for a new one."
            : polling === "not_found" || polling === "expired"
              ? "Code no longer valid. Refresh."
              : "Scan with a signed-in device."}
      </p>
      {/* The white interior only exists for the drawing's own white canvas, so
          the quiet zone reads as one surface. Any other state uses the card
          surface, or the panel's controls fight it for contrast. */}
      <div
        className={cn(
          "relative flex size-48 items-center justify-center rounded-lg border border-border p-2",
          error || !pairing ? "bg-card" : "bg-white",
        )}
      >
        {error ? (
          <div className="flex size-full flex-col items-center justify-center gap-2.5 p-2 text-center">
            <AlertCircle className="size-5 text-destructive" aria-hidden />
            <p className="line-clamp-3 text-xs leading-tight text-destructive">
              {error}
            </p>
            <Button
              variant="outline"
              onClick={() => void refresh()}
              disabled={refreshing}
            >
              <RefreshCw className="size-4" aria-hidden />
              Try again
            </Button>
          </div>
        ) : pairing ? (
          <>
            <StyledQrCode data={pairing.payload} />
            {expired && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 rounded-lg bg-card/95 p-4 text-center">
                <p className="text-xs font-semibold text-foreground">
                  QR code expired
                </p>
                <Button
                  variant="outline"
                  onClick={() => void refresh()}
                  loading={refreshing}
                >
                  <RefreshCw className="size-4" aria-hidden />
                  Refresh
                </Button>
              </div>
            )}
          </>
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-2">
            <Skeleton className="size-full rounded-sm" />
          </div>
        )}
      </div>

      {/* Alphanumeric Pairing Code & Countdown */}
      {!error && (
        <div className="flex flex-col items-center gap-1">
          {pairing ? (
            <code className="rounded-md border border-border bg-muted/70 px-3.5 py-1.5 font-mono text-[15px] font-bold tracking-[0.18em] text-primary">
              {pairing.code}
            </code>
          ) : (
            <Skeleton className="h-9 w-44 rounded-md" />
          )}

          <p
            role="status"
            aria-live="polite"
            aria-label={
              expired
                ? "Code expired"
                : `Code expires in ${mm} minutes ${ss} seconds`
            }
            className="text-[13px] tabular-nums text-muted-foreground"
          >
            {expired
              ? "Code expired"
              : secondsLeft > 0
                ? `Expires in ${mm}:${String(ss).padStart(2, "0")}`
                : "Loading pairing…"}
          </p>
          {throttled && !expired && !polling && (
            <p className="text-xs text-muted-foreground">
              Network is busy — still checking.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
