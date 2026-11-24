"use client";

import { useSyncExternalStore } from "react";
import { openStatus, type OpenStatus } from "@/lib/hours";

const REFRESH_MS = 30_000;

let current: OpenStatus | null = null;

function update(): boolean {
  const next = openStatus();
  if (current && current.open === next.open && current.label === next.label)
    return false;
  current = next;
  return true;
}

function subscribe(onChange: () => void) {
  const refresh = () => {
    if (update()) onChange();
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") refresh();
  };
  refresh();
  const timer = window.setInterval(refresh, REFRESH_MS);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("focus", refresh);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("focus", refresh);
  };
}

function getSnapshot(): OpenStatus {
  if (!current) update();
  return current ?? openStatus();
}

const getServerSnapshot = () => null;

/**
 * Live desk status. The server render and hydration pass see null (a
 * neutral "checking" state); afterwards it refreshes every 30 seconds, when
 * the tab becomes visible again and when the window regains focus.
 */
export function useOpenStatus(): OpenStatus | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
