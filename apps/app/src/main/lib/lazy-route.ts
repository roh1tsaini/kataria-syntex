/**
 * Route-level code splitting with a stale-deploy guard.
 *
 * Every deploy replaces every content-hashed chunk, so a tab left open across
 * one can ask for a chunk URL that no longer exists on the edge, which is the
 * classic "Failed to fetch dynamically imported module" crash. Reloading once
 * brings back the shell for the current deploy, so the retry resolves. The
 * guard is keyed by the failed asset URL: the same missing chunk never reloads
 * twice, while a second deploy in the same tab gets its own single reload. An
 * error with no asset URL falls back to one reload per tab session. Vite's
 * `vite:preloadError` path (main.tsx) uses this same guard.
 */
import { lazy, type LazyExoticComponent } from "react";

/** Per-tab-session marker: survives the reload, dies with the tab. */
const RELOAD_KEY = "routes.chunkReloadFor";
/** Key for an error with no asset URL: one reload per tab session, never a
 *  window that keeps granting fresh reloads to the same broken route. */
const FALLBACK_KEY = "fallback";
/** A blocked reload never replaces the document, so the pending flag needs a
 *  reset or the guard stays shut for the rest of the session. On a successful
 *  reload the timer dies with the old document. */
const RELOAD_RESET_MS = 5_000;

/** True from the moment a reload is requested until the document goes away. */
let reloadPending = false;

/** Pull the failed asset URL out of Vite's import/preload error message. */
function failedAssetUrl(error: unknown): string | null {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  const match = message.match(/https?:\/\/\S+?\.(?:js|mjs|css)(?:\?\S*)?/i);
  return match ? match[0] : null;
}

/** Reload once for a failed chunk. Returns false when this failure already
 *  spent its reload, so the caller can surface the error instead of looping. */
export function reloadOnStaleChunk(error?: unknown): boolean {
  if (reloadPending) return false;
  const url = failedAssetUrl(error);
  const key = url ?? FALLBACK_KEY;
  try {
    if (sessionStorage.getItem(RELOAD_KEY) === key) return false;
    sessionStorage.setItem(RELOAD_KEY, key);
  } catch {
    // Storage unavailable, so a single reload cannot be guaranteed: surface
    // the error rather than risking a loop.
    return false;
  }
  reloadPending = true;
  window.setTimeout(() => {
    reloadPending = false;
  }, RELOAD_RESET_MS);
  window.location.reload();
  return true;
}

/**
 * The component constraint React's own `lazy` accepts, read from its
 * signature so this file restates no `any`. `ComponentType<never>` cannot
 * stand in for it: under strict function types a never-props component type
 * is not assignable to the any-props one `lazy` and `LazyExoticComponent`
 * demand, which `tsc --noEmit` confirms.
 */
type LazyRouteComponent = Parameters<typeof lazy>[0] extends () => Promise<{
  default: infer C;
}>
  ? C
  : never;

export function lazyRoute<T extends LazyRouteComponent>(
  load: () => Promise<{ default: T }>,
): LazyExoticComponent<T> & { preload: () => Promise<{ default: T }> } {
  let pending: Promise<{ default: T }> | undefined;
  const preload = () =>
    (pending ??= load().catch((error: unknown) => {
      pending = undefined;
      throw error;
    }));
  return Object.assign(
    lazy(() =>
      preload().catch((error: unknown) => {
        if (!reloadOnStaleChunk(error)) throw error;
        // Never resolves: the reload owns the document from here.
        return new Promise<{ default: T }>(() => {});
      }),
    ),
    { preload },
  );
}
