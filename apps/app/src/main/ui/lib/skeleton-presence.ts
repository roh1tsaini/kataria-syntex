import { useLayoutEffect, useState } from "react";

/**
 * Whether loading bars are on screen now, or left it a moment ago. A loading
 * frame that takes over from another one draws its bars at once, and a page
 * that takes over from its loading frame plays no entrance.
 */
let bars = 0;
let lastLeftAt = -Infinity;
const HANDOFF_MS = 100;

export function hasOnScreenSkeleton(): boolean {
  return bars > 0 || performance.now() - lastLeftAt < HANDOFF_MS;
}

/** Counts one bar while it is mounted. */
export function useSkeletonPresence(): { continues: boolean } {
  // Read before this commit's own bars are counted, so every bar of one frame
  // gives the same answer.
  const [continues] = useState(hasOnScreenSkeleton);
  useLayoutEffect(() => {
    bars += 1;
    return () => {
      bars -= 1;
      lastLeftAt = performance.now();
    };
  }, []);
  return { continues };
}
