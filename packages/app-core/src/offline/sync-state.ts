/**
 * Network reachability state.
 *
 * Answers "can we reach the server right now?", so the sidebar indicator reads
 * `online`.
 *
 * The health probe and platform network events share this state.
 */
import { create } from "zustand";
import { api, ApiError } from "../api";

type SyncState = {
  /** Server reachable (last probe / API result). */
  online: boolean;
};

export const useSync = create<SyncState>()(() => ({
  online: true,
}));

let currentProbe: {
  controller: AbortController;
  result: Promise<boolean>;
} | null = null;

export function setOnline(online: boolean): void {
  useSync.setState((state) => (state.online === online ? state : { online }));
}

export function setPlatformOnline(online: boolean): void {
  if (!online && currentProbe) {
    // An older successful response must not undo a newer offline event.
    currentProbe.controller.abort();
    currentProbe = null;
  }
  setOnline(online);
}

/** Cheap reachability probe against the health endpoint. Goes through the
 * platform seam, because a raw fetch never reaches the server on Electron. */
export function probeServer(): Promise<boolean> {
  if (currentProbe) return currentProbe.result;
  const controller = new AbortController();
  const result = checkServer(controller.signal)
    .then((online) => {
      if (controller.signal.aborted) return useSync.getState().online;
      setOnline(online);
      return online;
    })
    .finally(() => {
      if (currentProbe?.controller === controller) currentProbe = null;
    });
  currentProbe = { controller, result };
  return result;
}

async function checkServer(signal: AbortSignal): Promise<boolean> {
  try {
    await api<unknown>("/health", { timeoutMs: 4000, signal });
    return true;
  } catch (err) {
    // An HTTP error still means "reachable": a 5xx on /health must not flip
    // us offline. Only network failures do.
    return !(err instanceof ApiError && err.isNetworkError);
  }
}
