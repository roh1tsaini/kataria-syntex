/**
 * Document-viewer motion. Durations and easing come from the CSS tokens in
 * globals.css (`--duration-enter`, `--duration-exit`, `--ease-out`), read at
 * call time, so CSS transitions and WAAPI share one timing. Reduced motion
 * skips every animation and the end state applies at once.
 */
const FALLBACK = {
  enter: 180,
  exit: 120,
  /** The viewer's own curve (`--docs-ease-out` in globals.css). */
  ease: "cubic-bezier(0.16, 1, 0.3, 1)",
};

function token(name: string): string {
  if (typeof window === "undefined") return "";
  return getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
}

function ms(name: string, fallback: number): number {
  const value = token(name);
  const number = Number.parseFloat(value);
  if (!Number.isFinite(number)) return fallback;
  return value.endsWith("ms")
    ? number
    : value.endsWith("s")
      ? number * 1000
      : fallback;
}

export function motionTiming() {
  const ease = token("--ease-out");
  return {
    enter: ms("--duration-enter", FALLBACK.enter),
    exit: ms("--duration-exit", FALLBACK.exit),
    // `--ease-out` may be an alias such as var(--docs-ease-out); computed
    // custom properties resolve it, but keep the fallback for an empty value.
    ease: ease && !ease.startsWith("var(") ? ease : FALLBACK.ease,
  };
}

function reducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Runs a WAAPI animation unless reduced motion is on; resolves when it ends. */
export function play(
  element: Element | null | undefined,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
): Promise<void> {
  if (!element || reducedMotion() || typeof element.animate !== "function") {
    return Promise.resolve();
  }
  try {
    const animation = element.animate(keyframes, options);
    return animation.finished.then(
      () => undefined,
      () => undefined,
    );
  } catch {
    // A browser without `pseudoElement` support skips the effect.
    return Promise.resolve();
  }
}

/** A panel or sheet content arriving: fade up a few pixels. */
export function enter(element: Element | null | undefined, rise = 8) {
  const { enter: duration, ease } = motionTiming();
  return play(
    element,
    [
      { opacity: 0, transform: `translateY(${rise}px)` },
      { opacity: 1, transform: "none" },
    ],
    { duration, easing: ease },
  );
}
