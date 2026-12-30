/**
 * Code a first press will need, such as a dialog or a menu, loaded quietly once
 * the first page has settled. A popup whose code is already here opens in the
 * same frame as the press.
 */
const waiting = new Set<() => Promise<unknown>>();
let started = false;

const load = (task: () => Promise<unknown>) => task().catch(() => undefined);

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
    await load(task);
  }
}
