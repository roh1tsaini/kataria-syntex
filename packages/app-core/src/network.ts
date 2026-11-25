/**
 * Network reachability hook.
 *
 * Tracks whether the server is reachable so the offline indicator stays
 * accurate.
 *
 * No polling and no queue — the platform network event (`core().onNetworkChange`,
 * Capacitor `@capacitor/network` on Android, the browser otherwise) is the
 * signal, backed by a health probe on mount and reconnect.
 *
 * Mount once in the app shell.
 */
import { useEffect } from "react";

import { core } from "./adapter";
import { probeServer, setPlatformOnline } from "./offline/sync-state";

export function useNetworkState(): void {
  useEffect(() => {
    void probeServer();
    const unsub = core().onNetworkChange((online) => {
      setPlatformOnline(online);
      // The network can return while the server is still unreachable.
      if (online) void probeServer();
    });
    return () => {
      unsub();
    };
  }, []);
}
