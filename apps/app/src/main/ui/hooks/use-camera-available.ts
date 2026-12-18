import { useSyncExternalStore } from "react";
import {
  isCameraScanSupported,
  watchCameraAvailability,
  watchCameraScanSupported,
} from "@/lib/platform";

// One shared check for every weight field on screen; null until known.
let available: boolean | null = null;
const listeners = new Set<() => void>();
let stopWatching: (() => void) | null = null;

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  stopWatching ??= watchCameraAvailability((next) => {
    if (next === available) return;
    available = next;
    listeners.forEach((listener) => listener());
  });
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0) {
      stopWatching?.();
      stopWatching = null;
    }
  };
}

/** Camera availability: null while pending, true if usable, false if absent. */
export function useCameraAvailability(): boolean | null {
  return useSyncExternalStore(
    subscribe,
    () => available,
    () => null,
  );
}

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
