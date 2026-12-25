import { useContext, useLayoutEffect, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { WorkTabIdContext } from "./tab-work-state";

type LabelEntry = { href: string; label: string };

const labels = new Map<string, LabelEntry>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version += 1;
  for (const listener of listeners) listener();
}

/** Sets the label one tab shows for its current page. */
export function setWorkTabLabel(
  tabId: string,
  href: string,
  label: string | null,
) {
  const current = labels.get(tabId);
  if (label === null) {
    if (!current) return;
    labels.delete(tabId);
    emit();
    return;
  }
  if (current?.href === href && current.label === label) return;
  labels.set(tabId, { href, label });
  emit();
}

/** Drops a closed tab's label. */
export function clearWorkTabLabel(tabId: string) {
  if (labels.delete(tabId)) emit();
}

/** Drops every label when the workspace resets. */
export function clearWorkTabLabels() {
  if (labels.size === 0) return;
  labels.clear();
  emit();
}

/** The label registered for this tab's current address, if any. */
export function workTabLabelFor(tabId: string, href: string): string | null {
  const entry = labels.get(tabId);
  return entry && entry.href === href ? entry.label : null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Re-renders the tab strip when a page registers or changes its label. */
export function useWorkTabLabelsVersion() {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
}

/**
 * Registers the label the active work tab shows while this page is open.
 * Hidden tabs keep their label because the entry is keyed by the tab's
 * address; navigating the tab to another page leaves the old entry unused.
 */
export function useWorkTabLabel(label: string | null) {
  const tabId = useContext(WorkTabIdContext);
  const location = useLocation();
  const href = `${location.pathname}${location.search}${location.hash}`;
  useLayoutEffect(() => {
    if (!tabId) return;
    setWorkTabLabel(tabId, href, label);
  }, [tabId, href, label]);
}
