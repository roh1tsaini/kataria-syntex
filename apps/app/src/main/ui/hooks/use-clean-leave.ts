import { useCallback, useEffect, useRef } from "react";

/**
 * Leaves a form once nothing holds it. Unsaved changes and a running save each
 * hold a history trap, and stepping back in history while one stands would only
 * reach the trap. So the form is marked clean first, and `leave` runs after the
 * traps have gone.
 */
export function useCleanLeave(held: boolean, markClean: () => void) {
  const pending = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (held) return;
    const leave = pending.current;
    pending.current = null;
    leave?.();
  }, [held]);
  return useCallback(
    (leave: () => void) => {
      if (!held) {
        leave();
        return;
      }
      pending.current = leave;
      markClean();
    },
    [held, markClean],
  );
}
