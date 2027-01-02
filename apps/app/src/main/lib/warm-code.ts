/**
 * Code a first press will need, such as a dialog or a menu, loaded quietly once
 * the first page has settled. A popup whose code is already here opens in the
 * same frame as the press.
 */
const waiting = new Set<() => Promise<unknown>>();
let started = false;

const load = (task: () => Promise<unknown>) => task().catch(() => undefined);

/** Long enough for what a press opened to arrive and finish its movement. */
const QUIET_MS = 300;
const INPUT_EVENTS = ["pointerdown", "touchmove", "wheel", "keydown"] as const;
let lastInput = -Infinity;

/** Notes every press, key and scroll until the returned function is called. */
export function watchInput(): () => void {
  const noteInput = () => {
    lastInput = performance.now();
  };
  const options = { capture: true, passive: true };
  for (const type of INPUT_EVENTS)
    window.addEventListener(type, noteInput, options);
  return () => {
    for (const type of INPUT_EVENTS)
      window.removeEventListener(type, noteInput, options);
  };
}

/**
 * Resolves when nobody is pressing, typing or scrolling. A file that starts to
 * run in the middle of a press makes that press late, so each one waits here.
 */
export async function quietMoment(): Promise<void> {
  for (;;) {
    const rest = lastInput + QUIET_MS - performance.now();
    if (rest <= 0) return;
    await new Promise((resolve) => window.setTimeout(resolve, rest));
  }
}

/** Call beside the `lazyRoute` that owns the code. */
export function warmLater(task: () => Promise<unknown>) {
  if (started) void load(task);
  else waiting.add(task);
}

/** Loads everything waiting, one at a time. */
export async function startWarming() {
  started = true;
  for (const task of waiting) {
    waiting.delete(task);
    await quietMoment();
    await load(task);
  }
}
