import { useEffect, useState } from "react";

/**
 * Presents an `open` that is already true on mount as closed for one painted
 * frame, then opens it.
 *
 * Base UI only plays a popup's enter transition when `open` changes from false
 * to true after its root has mounted; a dialog or sheet whose root mounts
 * already open appears at rest with no `data-starting-style` frame. Lazy
 * sheets and always-open form dialogs mount that way, so this hook gives them
 * the closed frame Base UI needs. A normal closed-then-open change passes
 * through unchanged.
 */
export function useDeferredOpen(open: boolean): boolean {
  const [ready, setReady] = useState(!open);
  useEffect(() => {
    if (ready) return;
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, [ready]);
  return ready ? open : false;
}
