type Window = { start: number; count: number };
const windows = new Map<string, Window>();
const MAX_KEYS = 2048;

/** Best-effort isolate shield, never authentication or a substitute for durable send/guess limits. */
export function consumeFastBudget(
  key: string,
  max: number,
  windowMs: number,
  now = Date.now(),
): boolean {
  if (
    key.length > 200 ||
    !Number.isSafeInteger(max) ||
    max < 1 ||
    !Number.isSafeInteger(windowMs) ||
    windowMs < 1
  )
    return false;
  const previous = windows.get(key);
  if (previous && now >= previous.start && now - previous.start < windowMs) {
    if (previous.count >= max) return false;
    previous.count++;
    return true;
  }
  if (!previous && windows.size >= MAX_KEYS) {
    const oldest = windows.keys().next().value;
    if (oldest !== undefined) windows.delete(oldest);
  }
  windows.set(key, { start: now, count: 1 });
  return true;
}
