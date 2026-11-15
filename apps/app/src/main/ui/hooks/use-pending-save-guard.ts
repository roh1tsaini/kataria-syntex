import { useLayoutEffect } from "react";
import { releaseSaveGuard, retainSaveGuard } from "@/ui/lib/save-guard";

/**
 * Holds the browser-history trap and the depth counter exactly as long as
 * `active` is true (a pending or uncertain save). Retains on activation and
 * releases on unmount so a torn-down page never leaks a guard.
 */
export function usePendingSaveGuard(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    retainSaveGuard();
    return () => releaseSaveGuard();
  }, [active]);
}
