import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { getLoadingSkeletonDelay } from "@/ui/lib/motion";

/**
 * Tracks whether a boot or route skeleton is currently on screen (or just left
 * on this frame) so a handoff skeleton replaces it immediately instead of
 * flashing blank for `--delay-loading-skeleton`.
 */
let activeSkeletons = 0;
let lastSkeletonHiddenAt = -Infinity;
const HANDOFF_WINDOW_MS = 100;

/** True while a skeleton is on screen, or in the handoff window after one left. */
export function hasOnScreenSkeleton(): boolean {
  if (activeSkeletons > 0) return true;
  if (typeof performance === "undefined") return false;
  return performance.now() - lastSkeletonHiddenAt < HANDOFF_WINDOW_MS;
}

/** Registers an already-visible skeleton (such as `ShellBootSkeleton`). */
export function useSkeletonPresence(visible = true) {
  useLayoutEffect(() => {
    if (!visible) return;
    activeSkeletons += 1;
    return () => {
      activeSkeletons = Math.max(0, activeSkeletons - 1);
      if (typeof performance !== "undefined") {
        lastSkeletonHiddenAt = performance.now();
      }
    };
  }, [visible]);
}

export function useLoadingDelay(pending: boolean, immediate = false) {
  const [elapsed, setElapsed] = useState(
    () => pending && (immediate || hasOnScreenSkeleton()),
  );
  useEffect(() => {
    if (!pending) {
      setElapsed(false);
      return;
    }
    if (immediate || hasOnScreenSkeleton()) {
      setElapsed(true);
      return;
    }
    const timer = window.setTimeout(
      () => setElapsed(true),
      getLoadingSkeletonDelay(),
    );
    return () => window.clearTimeout(timer);
  }, [pending, immediate]);
  const visible = pending && elapsed;
  useSkeletonPresence(visible);
  return visible;
}

export function DelayedSkeleton({
  children,
  immediate = false,
  reserve = null,
}: {
  children: ReactNode;
  immediate?: boolean;
  /**
   * Rendered during the delay instead of nothing, so a bordered card keeps
   * its geometry instead of collapsing into a sliver while no skeleton is
   * shown yet. Not a skeleton: it must carry no `role="status"` and no
   * `.register-loading` class, or cached navigations would count a visible
   * skeleton again.
   */
  reserve?: ReactNode;
}) {
  return useLoadingDelay(true, immediate) ? children : reserve;
}
