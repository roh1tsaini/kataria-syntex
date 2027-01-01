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
import {
  createElement,
  lazy,
  type ComponentProps,
  type ComponentType,
} from "react";
import { hasUnsavedWork } from "@/ui/lib/update-hold";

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
 *  spent its reload, or when a reload would throw away a half-filled form, so
 *  the caller shows the error instead. */
export function reloadOnStaleChunk(error?: unknown): boolean {
  if (reloadPending || hasUnsavedWork()) return false;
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

type RouteModule<T> = { default: T };
type RouteCacheEntry<T> = {
  loaded: T | null;
  pending: Promise<RouteModule<T>> | null;
};

const routeCache = new WeakMap<
  () => Promise<RouteModule<unknown>>,
  RouteCacheEntry<unknown>
>();

function cacheFor<T extends LazyRouteComponent>(
  load: () => Promise<RouteModule<T>>,
): RouteCacheEntry<T> {
  const key = load as () => Promise<RouteModule<unknown>>;
  let entry = routeCache.get(key) as RouteCacheEntry<T> | undefined;
  if (!entry) {
    entry = { loaded: null, pending: null };
    routeCache.set(key, entry as RouteCacheEntry<unknown>);
  }
  return entry;
}

/**
 * A route component that renders synchronously once its chunk has loaded.
 *
 * `React.lazy` always suspends on the first render of a component instance,
 * even when its chunk was preloaded, so a preloaded menu or dialog still paid
 * a Suspense retry before it painted. This wrapper keeps the loaded component
 * in a cache shared by every `lazyRoute` call for the same loader, so a
 * preload warms the render instance too. A failed load clears the pending
 * promise, so a fresh `lazyRoute` call retries the import.
 */
export function lazyRoute<T extends LazyRouteComponent>(
  load: () => Promise<RouteModule<T>>,
): ComponentType<ComponentProps<T>> & {
  preload: () => Promise<RouteModule<T>>;
} {
  const entry = cacheFor(load);
  const preload = () => {
    if (entry.loaded) return Promise.resolve({ default: entry.loaded });
    entry.pending ??= load()
      .then((module) => {
        entry.loaded = module.default;
        return module;
      })
      .catch((error: unknown) => {
        entry.pending = null;
        if (!reloadOnStaleChunk(error)) throw error;
        // Never resolves: the reload owns the document from here.
        return new Promise<RouteModule<T>>(() => {});
      });
    return entry.pending;
  };
  function LazyRoute(props: ComponentProps<T>) {
    if (entry.loaded) return createElement(entry.loaded, props);
    throw preload();
  }
  return Object.assign(LazyRoute, { preload });
}
