"use client";

import { useCallback, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

/** Tells every query-param hook to read the URL again. */
export function notifyQueryParamChange() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

/**
 * One URL query value as state for statically exported pages. The exported
 * HTML renders with no value; the browser value applies after hydration,
 * and updates replace the current history entry instead of adding one.
 *
 * Next client navigation changes the query string without a popstate event,
 * so `QueryParamSync` reports those changes too.
 */
export function useQueryParam(
  name: string,
): [string | null, (value: string | null) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => new URLSearchParams(window.location.search).get(name),
    () => null,
  );

  const setValue = useCallback(
    (next: string | null) => {
      const url = new URL(window.location.href);
      if (next === null) url.searchParams.delete(name);
      else url.searchParams.set(name, next);
      window.history.replaceState(null, "", url);
      notifyQueryParamChange();
    },
    [name],
  );

  return [value, setValue];
}
