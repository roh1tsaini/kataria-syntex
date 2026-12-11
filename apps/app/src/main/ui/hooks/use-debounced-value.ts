import { useEffect, useState } from "react";

/**
 * Holds `value` still until it has been unchanged for `delay` ms, so a
 * keystroke in a register search box never starts a server read on its own.
 * The visible field stays bound to the live value; only the settled value
 * reaches a query key. Emptying the field settles at once: Clear and Reset
 * return to the unfiltered list without leaving the old term on screen.
 *
 * `active` freezes the settled value while false, so a caller that only
 * settles an open surface does not queue a timer behind a closed one.
 */
export function useDebouncedValue<T>(value: T, delay = 250, active = true): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [active, value, delay]);
  return typeof value === "string" && value === "" ? value : settled;
}
