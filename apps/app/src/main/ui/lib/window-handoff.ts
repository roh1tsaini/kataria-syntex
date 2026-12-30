import { useLayoutEffect, useState } from "react";

/**
 * One window giving way to another: a loading window to the real one, or a
 * window to the one opened from it. The scrim and the frame are already on
 * screen, so the window that takes over shows itself at once, with no second
 * entrance and no gap in the dimming.
 */
let loading = 0;
let windows = 0;
let loadingLeftAt = -Infinity;
let windowLeftAt = -Infinity;
const HANDOFF_MS = 100;

/** `return` is a window that work opened from it had covered. */
export type WindowRole = "loading" | "window" | "return" | "popup";

/**
 * Registers a window and says whether it takes over from one on screen. A plain
 * popup, such as a confirmation, takes over only from a loading window: over a
 * window it opens with its own motion.
 */
export function useWindowHandoff(role: WindowRole): boolean {
  const [takesOver] = useState(() => {
    const now = performance.now();
    const fromLoading = loading > 0 || now - loadingLeftAt < HANDOFF_MS;
    if (role === "return") return true;
    if (role === "popup") return fromLoading;
    return fromLoading || windows > 0 || now - windowLeftAt < HANDOFF_MS;
  });
  useLayoutEffect(() => {
    if (role === "popup") return;
    if (role === "loading") loading += 1;
    else windows += 1;
    return () => {
      const now = performance.now();
      if (role === "loading") {
        loading -= 1;
        loadingLeftAt = now;
      } else {
        windows -= 1;
        windowLeftAt = now;
      }
    };
  }, [role]);
  return takesOver;
}
