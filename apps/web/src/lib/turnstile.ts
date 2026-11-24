/**
 * Turnstile script loading for the requirement slip.
 *
 * One script request is shared by every mount. A failed request is discarded,
 * so a retry starts a fresh call instead of subscribing to a tag that has
 * already failed; successful loads are remembered.
 */

export type TurnstileWidgetOptions = {
  sitekey: string;
  action: string;
  size?: "normal" | "compact";
  callback: (token: string) => void;
  "expired-callback": () => void;
  "error-callback": () => void;
};

export type TurnstileApi = {
  render: (target: HTMLElement, options: TurnstileWidgetOptions) => string;
  remove: (id: string) => void;
  reset: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export const TURNSTILE_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/** Where the script comes from; a test supplies a stand-in. */
export type TurnstileScriptSource = {
  /** True when the API object is already on the page. */
  isReady: () => boolean;
  /** Starts one script request and reports whether it loaded. */
  request: () => Promise<boolean>;
  /** Drops a failed script tag so the next request is a fresh call. */
  discard: () => void;
};

export type TurnstileLoader = {
  /** Loads the API once; a failure clears the result so the next call retries. */
  load: () => Promise<boolean>;
};

export function createTurnstileLoader(
  source: TurnstileScriptSource,
): TurnstileLoader {
  let pending: Promise<boolean> | null = null;
  return {
    load: () => {
      if (source.isReady()) return Promise.resolve(true);
      pending ??= source.request().then((loaded) => {
        if (!loaded) {
          source.discard();
          pending = null;
        }
        return loaded;
      });
      return pending;
    },
  };
}

/**
 * The real page: one script tag in the document head. Handlers are set as
 * properties, so a removed tag cannot leave a listener behind. A tag that
 * neither loads nor fails is treated as a failure after this wait.
 */
const SCRIPT_TIMEOUT_MS = 10000;

export function browserTurnstileSource(
  doc: Document = document,
  win: Window = window,
): TurnstileScriptSource {
  const tag = () =>
    doc.querySelector<HTMLScriptElement>(`script[src="${TURNSTILE_SRC}"]`);
  return {
    isReady: () => Boolean(win.turnstile),
    request: () =>
      new Promise<boolean>((resolve) => {
        const existing = tag();
        if (existing && win.turnstile) {
          resolve(true);
          return;
        }
        const script = existing ?? doc.createElement("script");
        const timer = setTimeout(() => settle(false), SCRIPT_TIMEOUT_MS);
        function settle(loaded: boolean) {
          clearTimeout(timer);
          resolve(loaded);
        }
        script.onload = () => settle(Boolean(win.turnstile));
        script.onerror = () => settle(false);
        if (!existing) {
          script.src = TURNSTILE_SRC;
          script.async = true;
          doc.head.appendChild(script);
        }
      }),
    discard: () => {
      const script = tag();
      if (!script) return;
      script.onload = null;
      script.onerror = null;
      script.remove();
    },
  };
}
