import { useSyncExternalStore } from "react";
import {
  isCameraScanSupported,
  watchCameraScanSupported,
} from "@/lib/platform";

// One shared scan-support check. The first snapshot read answers
// synchronously from the platform so the initial render already knows the
// result; the watcher then keeps it current on viewport changes.
let scanSupported: boolean | null = null;
const scanListeners = new Set<() => void>();
let stopWatchingScan: (() => void) | null = null;

function getScanSupported(): boolean {
  scanSupported ??= isCameraScanSupported();
  return scanSupported;
}

function subscribeScan(onChange: () => void) {
  scanListeners.add(onChange);
  stopWatchingScan ??= watchCameraScanSupported((next) => {
    if (next === scanSupported) return;
    scanSupported = next;
    scanListeners.forEach((listener) => listener());
  });
  return () => {
    scanListeners.delete(onChange);
    if (scanListeners.size === 0) {
      stopWatchingScan?.();
      stopWatchingScan = null;
    }
  };
}

/** True when this host and viewport support camera scanning (phone only).
 *  False on Electron and wide web viewports at any camera hardware state. */
export function useCameraScanSupported(): boolean {
  return useSyncExternalStore(subscribeScan, getScanSupported, () => false);
}
