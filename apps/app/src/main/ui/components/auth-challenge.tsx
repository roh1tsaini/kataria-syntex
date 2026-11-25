import { useEffect, useRef, useState } from "react";
import { isPlainBrowser } from "@/lib/platform";
import { Button } from "./ui/button";

type Widget = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: Widget;
  }
}

export function AuthChallenge({
  siteKey,
  onToken,
  reset,
}: {
  siteKey: string | null;
  onToken: (token: string | null) => void;
  reset: number;
}) {
  const container = useRef<HTMLDivElement>(null);
  const callback = useRef(onToken);
  callback.current = onToken;
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!isPlainBrowser()) return;
    callback.current(null);
    if (!siteKey) {
      setError("Verification is unavailable. Please try again later.");
      return;
    }
    let cancelled = false;
    let widget: string | undefined;
    let script: HTMLScriptElement | undefined;
    let timeout: ReturnType<typeof setTimeout>;
    const render = () => {
      if (cancelled || !container.current || !window.turnstile) return;
      clearTimeout(timeout);
      setError(null);
      try {
        widget = window.turnstile.render(container.current, {
          sitekey: siteKey,
          action: "app_login",
          size: "compact",
          callback: (token: string) => callback.current(token),
          "expired-callback": () => callback.current(null),
          "error-callback": () => {
            callback.current(null);
            setError("Verification failed. Please try again.");
          },
        });
      } catch {
        callback.current(null);
        setError("Verification could not start. Please try again.");
      }
    };
    if (window.turnstile) render();
    else {
      script = document.createElement("script");
      script.src =
        "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onload = render;
      script.onerror = () =>
        setError(
          "Verification could not load. Check your connection and try again.",
        );
      document.head.appendChild(script);
      timeout = setTimeout(() => {
        if (!cancelled && !window.turnstile)
          setError(
            "Verification could not load. Check your connection and try again.",
          );
      }, 10000);
    }
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      if (widget && window.turnstile) {
        try {
          window.turnstile.remove(widget);
        } catch {
          /* The provider may already have removed the widget. */
        }
      }
      script?.remove();
      callback.current(null);
    };
  }, [siteKey, reset, attempt]);
  if (!isPlainBrowser()) return null;
  return (
    <div className="auth-challenge min-w-0">
      <div
        ref={container}
        className="auth-challenge-widget flex min-h-0 justify-center"
      />
      {error && (
        <div className="mt-2 flex flex-col items-center gap-2 text-center">
          <p
            role="alert"
            className="text-(length:--text-meta) text-destructive break-words"
          >
            {error}
          </p>
          {siteKey && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAttempt((value) => value + 1)}
            >
              Retry verification
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
