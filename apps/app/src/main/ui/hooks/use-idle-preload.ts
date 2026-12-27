import { useEffect } from "react";

type Preloadable = { preload: () => Promise<unknown> };

/**
 * Loads a page's own forms and details once the page is idle, so the first one
 * opens straight into its content instead of waiting on a download behind a
 * placeholder. Pass a module-level list, so the effect runs once.
 */
export function useIdlePreload(layers: readonly Preloadable[]) {
  useEffect(() => {
    const warm = () => {
      for (const layer of layers) void layer.preload().catch(() => {});
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warm, { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(warm, 200);
    return () => window.clearTimeout(timer);
  }, [layers]);
}
