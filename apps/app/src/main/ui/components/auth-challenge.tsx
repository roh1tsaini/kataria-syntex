import { useEffect, useRef, useState, type ReactNode } from "react";
import { isPlainBrowser } from "@/lib/platform";
import { cn } from "@/ui/lib/cn";
import { notifyFormErrors } from "@/ui/lib/form-errors";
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

/** The narrowest frame the provider's one-line widget fits in. */
const LINE_WIDGET_WIDTH = 300;

/**
 * The browser check behind sign-in. It runs unseen and takes no room; the
 * provider's widget appears only when a visitor has to act on it.
 */
export function AuthChallenge({
  siteKey,
  onToken,
  reset,
  waiting,
}: {
  siteKey: string | null;
  onToken: (token: string | null) => void;
  reset: number;
  /** Shown while the check runs unseen. */
  waiting?: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const callback = useRef(onToken);
  callback.current = onToken;
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [interactive, setInteractive] = useState(false);
  const [passed, setPassed] = useState(false);
  useEffect(() => {
    if (!isPlainBrowser()) return;
    const fail = (message: string) => {
      setError(message);
      notifyFormErrors(message);
    };
    callback.current(null);
    setInteractive(false);
    setPassed(false);
    if (!siteKey) {
      fail("Verification is unavailable. Try again later.");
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
          appearance: "interaction-only",
          theme: document.documentElement.classList.contains("dark")
            ? "dark"
            : "light",
          size:
            (frame.current?.parentElement?.clientWidth ?? 0) >=
            LINE_WIDGET_WIDTH
              ? "flexible"
              : "compact",
          "before-interactive-callback": () => setInteractive(true),
          callback: (token: string) => {
            setInteractive(false);
            setPassed(true);
            callback.current(token);
          },
          "expired-callback": () => callback.current(null),
          "error-callback": () => {
            callback.current(null);
            fail("Verification failed. Try again.");
          },
        });
      } catch {
        callback.current(null);
        fail("Verification could not start. Try again.");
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
        fail(
          "Verification could not load. Check your connection and try again.",
        );
      document.head.appendChild(script);
      timeout = setTimeout(() => {
        if (!cancelled && !window.turnstile)
          fail(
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
    <>
      {!interactive && !error && !passed && waiting}
      <div
        ref={frame}
        className={cn(
          "auth-challenge min-w-0",
          // Out of flow while unseen, so the form keeps its ordinary spacing.
          !interactive && !error && "absolute size-0 overflow-hidden",
        )}
      >
        <div
          ref={container}
          className={cn(
            "auth-challenge-widget min-h-0",
            interactive
              ? "flex justify-center text-center *:w-full"
              : "h-0 overflow-hidden",
          )}
        />
        {error && siteKey && (
          <div className="mt-2 flex flex-col items-center gap-2 text-center">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAttempt((value) => value + 1)}
            >
              Try again
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
