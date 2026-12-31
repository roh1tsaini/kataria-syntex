import { useSyncExternalStore } from "react";

type LabelEntry = { href: string; label: string };

const labels = new Map<string, LabelEntry>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version += 1;
  for (const listener of listeners) listener();
}

/** Sets the label one tab shows for its current address. Hidden tabs keep
 *  theirs, and moving the tab to another address leaves the old one unused. */
export function setWorkTabLabel(tabId: string, href: string, label: string) {
  const current = labels.get(tabId);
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
