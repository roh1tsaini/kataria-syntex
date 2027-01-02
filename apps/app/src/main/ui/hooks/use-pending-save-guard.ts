import { useLayoutEffect } from "react";
import { releaseSaveGuard, retainSaveGuard } from "@/ui/lib/save-guard";

/**
 * Holds the browser-history trap and the depth counter exactly as long as
 * `active` is true (a pending or uncertain save). Retains on activation and
 * releases on unmount so a torn-down page never leaks a guard.
 *
 * The fields are off while a save runs, and the browser takes the focus from
 * one that goes off. A save that leaves the form open gives it back.
 */
export function usePendingSaveGuard(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    const held = document.activeElement;
    retainSaveGuard();
    return () => {
      releaseSaveGuard();
      requestAnimationFrame(() => {
        if (
          document.activeElement === document.body &&
          held instanceof HTMLElement &&
          held.isConnected
        )
          held.focus({ preventScroll: true });
      });
    };
  }, [active]);
}
