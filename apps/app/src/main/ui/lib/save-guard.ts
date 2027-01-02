/** Keep unresolved saves and dirty drafts mounted during browser/Android history travel. In-app navigation uses the same guard. No extra history entry is added. */

import { toastError } from "@kataria-syntex/app-core/toast";

import { hasVisibleWorkPage, isUncovered } from "@/ui/lib/overlay-registry";
import {
  anyTabHasUnsavedWork,
  tabHasUnsavedWork,
} from "@/ui/lib/tab-work-state";

let depth = 0;
const listeners = new Set<() => void>();

export function subscribePendingSave(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyPendingSave() {
  for (const listener of listeners) listener();
}
type GuardedLocation = {
  href: string;
  state: unknown;
  index: number | null;
};

let protectedLocation: GuardedLocation | null = null;

/**
 * Browser/Android Back traps for dirty entry forms. The most recently armed
 * trap whose page is on screen owns Back; a trap from a page hidden under a
 * newer layer or in another tab never answers, and an untracked page (no
 * WorkPage ancestor) only answers when no tracked page is visible.
 */
type DiscardTrap = {
  ask: () => Promise<boolean>;
  element: HTMLElement | null;
  location: GuardedLocation;
};

const discardTraps = new Map<object, DiscardTrap>();
let restoringDiscard = false;
let askingOwner: object | null = null;

function historyIndex(state: unknown): number | null {
  return state !== null &&
    typeof state === "object" &&
    "idx" in state &&
    typeof state.idx === "number" &&
    Number.isInteger(state.idx)
    ? state.idx
    : null;
}

function currentLocation(): GuardedLocation {
  const state: unknown = window.history.state;
  return {
    href: window.location.href,
    state,
    index: historyIndex(state),
  };
}

function rememberLocation() {
  protectedLocation = currentLocation();
}

/**
 * Every armed trap tracks the current entry, so a trap armed under a child
 * page measures its next Back from the parent page it returns to.
 */
function refreshDiscardLocations() {
  if (discardTraps.size === 0 || typeof window === "undefined") return;
  const location = currentLocation();
  for (const trap of discardTraps.values()) trap.location = location;
}

function pickDiscardTrap(): { owner: object; trap: DiscardTrap } | null {
  const entries = [...discardTraps.entries()];
  // A trap rooted at a work page answers only while that page is on screen:
  // a clean child page above a dirty parent must pop back to the parent
  // without asking, and a dirty child answers for itself.
  for (let position = entries.length - 1; position >= 0; position -= 1) {
    const picked = entries[position];
    const element = picked?.[1].element;
    if (
      picked &&
      element?.hasAttribute("data-work-page") &&
      isUncovered(element)
    )
      return { owner: picked[0], trap: picked[1] };
  }
  // An untracked form (no WorkPage ancestor; its marker stands in for the
  // page) answers only while no tracked work page is visible above it.
  if (!hasVisibleWorkPage()) {
    for (let position = entries.length - 1; position >= 0; position -= 1) {
      const picked = entries[position];
      const element = picked?.[1].element;
      if (
        picked &&
        element &&
        !element.hasAttribute("data-work-page") &&
        isUncovered(element)
      )
        return { owner: picked[0], trap: picked[1] };
    }
  }
  // A trap that captured no element at all (its dialog never rendered) is
  // the last resort, most recently armed first.
  for (let position = entries.length - 1; position >= 0; position -= 1) {
    const picked = entries[position];
    if (picked && !picked[1].element)
      return { owner: picked[0], trap: picked[1] };
  }
  return null;
}

function onPopState(event: PopStateEvent) {
  if (!event.isTrusted) return;
  if (restoringDiscard) {
    // Our own correction returning to the guarded entry; let it through.
    restoringDiscard = false;
    refreshDiscardLocations();
    return;
  }
  if (depth > 0) {
    if (!protectedLocation) return;
    // Prevent even a brief router render of the popped page: it would dispose
    // the original save controller before the history correction returns.
    event.stopImmediatePropagation();
    const index = historyIndex(window.history.state);
    if (index !== null && protectedLocation.index !== null) {
      const delta = protectedLocation.index - index;
      if (delta !== 0) window.history.go(delta);
      return;
    }
    window.history.replaceState(
      protectedLocation.state,
      "",
      protectedLocation.href,
    );
    return;
  }
  const picked = pickDiscardTrap();
  if (!picked) {
    refreshDiscardLocations();
    return;
  }
  const { owner, trap } = picked;
  // Forward to Settings beside work tabs opens it over the form, which stays.
  if (
    window.location.pathname === "/settings" &&
    new URL(trap.location.href).pathname !== "/settings" &&
    document.documentElement.hasAttribute("data-tabbed")
  ) {
    refreshDiscardLocations();
    return;
  }
  // Returning through an identical URL entry (for example after opening and
  // closing a wide Settings overlay) does not leave the form, so it must not
  // ask to discard the draft the person still has.
  if (trap.location.href === window.location.href) {
    refreshDiscardLocations();
    return;
  }
  const index = historyIndex(window.history.state);
  const delta =
    trap.location.index !== null && index !== null
      ? trap.location.index - index
      : null;
  if (delta === 0) {
    refreshDiscardLocations();
    return;
  }
  // Hold the form URL while the discard question is open, exactly as the
  // pending-save trap above holds it: the router must not render the popped
  // page and unmount the draft before the person answers.
  event.stopImmediatePropagation();
  if (delta !== null) {
    restoringDiscard = true;
    window.history.go(delta);
  } else {
    window.history.replaceState(trap.location.state, "", trap.location.href);
    refreshDiscardLocations();
  }
  // A second Back while the question stands only re-holds the URL above.
  if (askingOwner !== null) return;
  askingOwner = owner;
  void trap.ask().then(
    (discard) => {
      if (askingOwner === owner) askingOwner = null;
      if (!discard) return;
      // The trap was released while the question stood (the form closed
      // some other way), so the navigation it asked about already happened.
      if (discardTraps.get(owner) !== trap) return;
      discardTraps.delete(owner);
      // Complete the Back the person asked for, from the restored entry
      // back to the one they popped to.
      if (delta !== null) window.history.go(-delta);
      else window.history.back();
    },
    () => {
      if (askingOwner === owner) askingOwner = null;
    },
  );
}

// Register before BrowserRouter mounts. Window history listeners can otherwise
// run in registration order and unmount the page before its guard sees Back.
if (typeof window !== "undefined")
  window.addEventListener("popstate", onPopState, true);

export function retainSaveGuard() {
  depth += 1;
  if (depth !== 1 || typeof window === "undefined") return;
  rememberLocation();
  notifyPendingSave();
}

/**
 * Arms the browser/Android Back trap for one dirty form: Back restores the
 * form URL and asks through `ask`, which resolves true only when the person
 * confirms discarding. `element` is the form's work page root when it has
 * one, so a trap hidden under a newer layer stays silent.
 */
export function retainDiscardTrap(
  owner: object,
  ask: () => Promise<boolean>,
  element: HTMLElement | null,
): () => void {
  if (typeof window !== "undefined") {
    discardTraps.delete(owner);
    discardTraps.set(owner, { ask, element, location: currentLocation() });
  }
  return () => {
    if (discardTraps.get(owner)?.ask !== ask) return;
    discardTraps.delete(owner);
    if (askingOwner === owner) askingOwner = null;
  };
}

/** Refresh the protected locations after a confirmed in-app task transition. */
export function reestablishSaveTrap() {
  if (typeof window === "undefined") return;
  if (depth > 0) rememberLocation();
  refreshDiscardLocations();
}

export function releaseSaveGuard() {
  if (depth === 0) return;
  depth -= 1;
  if (depth === 0) {
    protectedLocation = null;
    notifyPendingSave();
  }
}

/** True while any work page holds a pending or uncertain save. */
export function hasPendingSave() {
  return depth > 0;
}

/** Toast copy shown when in-app navigation is refused mid-save. */
export const PENDING_SAVE_BLOCK_COPY =
  "A save is not finished. Wait for it or check it first.";

/** Toast copy shown when navigation is refused under an open work page. */
export const OPEN_WORK_PAGE_BLOCK_COPY = "Close the open page first.";

/** Toast copy shown when changing the firm would drop another tab's work. */
const UNSAVED_TAB_BLOCK_COPY =
  "Another tab has unsaved changes. Save or discard them first.";

/**
 * Refuses the navigation when a save is unresolved, or when a work page is
 * visible and the navigation would close it over an unfinished draft.
 * Returns true when the caller must stop (and the user was told why).
 * Dialog confirmations are handled silently by the callers' own checks.
 *
 * `tabId` is for a move that changes only the tab in front, such as a sidebar
 * link. Only unsaved work in that tab stops it: a page with nothing to lose
 * closes, and every other tab keeps its page and its draft. Changing the firm
 * resets every tab and never passes it.
 */
export function blockWorkNavigation(options?: {
  allowTabbedTask?: boolean;
  tabId?: string | null;
}) {
  if (hasPendingSave()) {
    toastError(PENDING_SAVE_BLOCK_COPY);
    return true;
  }
  if (options?.allowTabbedTask) return false;
  if (options?.tabId) {
    if (!tabHasUnsavedWork(options.tabId)) return false;
    toastError(OPEN_WORK_PAGE_BLOCK_COPY);
    return true;
  }
  if (hasVisibleWorkPage()) {
    toastError(OPEN_WORK_PAGE_BLOCK_COPY);
    return true;
  }
  return blockUnsavedTabs();
}

/** Refuses what would reset every tab while one of them has unsaved work. */
export function blockUnsavedTabs() {
  if (!anyTabHasUnsavedWork()) return false;
  toastError(UNSAVED_TAB_BLOCK_COPY);
  return true;
}

/**
 * The work-tab strip's guard. Selecting, opening, reordering or closing tabs
 * never replaces the visible page, so a read-only work page (such as send
 * details) allows them. An unresolved save, or an entry form open on the
 * visible page, still refuses them until it is finished or closed.
 * Returns true when the caller must stop (and the user was told why).
 */
export function blockTabNavigation() {
  if (hasPendingSave()) {
    toastError(PENDING_SAVE_BLOCK_COPY);
    return true;
  }
  return false;
}
