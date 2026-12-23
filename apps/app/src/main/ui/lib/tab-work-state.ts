import { createContext } from "react";

/**
 * The work tab a page belongs to, or null outside the tabbed workspace.
 *
 * The registry below lives outside React effects because a hidden
 * `Activity` removes effects while its tab is still open. An element ref
 * stays connected through that hide, so the tab's unsaved state survives a
 * switch and can be checked before closing a tab or leaving the workspace.
 */
export const WorkTabIdContext = createContext<string | null>(null);

type DirtyEntry = { owner: object; element: HTMLElement };
const dirtyByTab = new Map<string, Map<object, DirtyEntry>>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function liveEntries(tabId: string): Map<object, DirtyEntry> {
  const entries = dirtyByTab.get(tabId);
  if (!entries) return new Map();
  for (const [owner, entry] of entries) {
    if (!entry.element.isConnected) entries.delete(owner);
  }
  if (entries.size === 0) dirtyByTab.delete(tabId);
  return entries;
}

/** Marks one form owner in a work tab as dirty (or clean). */
export function setWorkTabDirty(
  tabId: string,
  owner: object,
  element: HTMLElement,
  dirty: boolean,
): void {
  const current = dirtyByTab.get(tabId) ?? new Map<object, DirtyEntry>();
  const existing = current.get(owner);
  if (!dirty) {
    if (!existing) return;
    current.delete(owner);
    if (current.size === 0) dirtyByTab.delete(tabId);
    else dirtyByTab.set(tabId, current);
    notify();
    return;
  }
  if (existing?.element === element) return;
  current.set(owner, { owner, element });
  dirtyByTab.set(tabId, current);
  notify();
}

/** Removes one owner's dirty claim when its form closes or unmounts. */
export function clearWorkTabDirty(tabId: string, owner: object): void {
  const entries = dirtyByTab.get(tabId);
  if (!entries?.delete(owner)) return;
  if (entries.size === 0) dirtyByTab.delete(tabId);
  notify();
}

/** Drops every dirty claim once a tab is closed. */
export function clearWorkTabDirtyForTab(tabId: string): void {
  if (!dirtyByTab.delete(tabId)) return;
  notify();
}

/** True while the tab has any dirty editor, including a hidden layer. */
export function tabHasUnsavedWork(tabId: string): boolean {
  return liveEntries(tabId).size > 0;
}

/** True while any retained work tab has unsaved editor changes. */
export function anyTabHasUnsavedWork(): boolean {
  let dirty = false;
  for (const tabId of [...dirtyByTab.keys()]) {
    if (liveEntries(tabId).size > 0) dirty = true;
  }
  return dirty;
}

/** Lets shell form-factor holding re-check when tab dirty state changes. */
export function subscribeWorkTabDirty(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
