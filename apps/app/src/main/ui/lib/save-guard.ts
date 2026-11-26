/** Keep unresolved saves mounted during browser/Android history travel. In-app navigation uses the same guard. No extra history entry is added. */

import { toastError } from "@kataria-syntex/app-core";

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
let protectedLocation: {
  href: string;
  state: unknown;
  index: number | null;
} | null = null;

function historyIndex(state: unknown): number | null {
  return state !== null &&
    typeof state === "object" &&
    "idx" in state &&
    typeof state.idx === "number" &&
    Number.isInteger(state.idx)
    ? state.idx
    : null;
}

function rememberLocation() {
  const state: unknown = window.history.state;
  protectedLocation = {
    href: window.location.href,
    state,
    index: historyIndex(state),
  };
}

function onPopState(event: PopStateEvent) {
  if (depth === 0 || !protectedLocation || !event.isTrusted) return;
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

/** Refresh the protected location after a confirmed in-app task transition. */
export function reestablishSaveTrap() {
  if (depth > 0 && typeof window !== "undefined") rememberLocation();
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

/** Dedicated work pages on screen; pages in hidden tabs or transition clones do not count. */
function visibleWorkPages() {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-work-page]"),
  ).filter(
    (element) =>
      element.getClientRects().length > 0 &&
      !element.closest('[inert], [aria-hidden="true"]'),
  );
}

/** True while a work page is visible anywhere (it must not be swapped away). */
function hasVisibleWorkPage() {
  return visibleWorkPages().length > 0;
}

/** Toast copy shown when in-app navigation is refused mid-save. */
export const PENDING_SAVE_BLOCK_COPY =
  "Finish or check the pending save before leaving.";

/** Toast copy shown when navigation is refused under an open work page. */
export const OPEN_WORK_PAGE_BLOCK_COPY = "Finish or close the open page first.";

/**
 * Refuses the navigation when a save is unresolved, or when a work page is
 * visible and the navigation would close it over an unfinished draft.
 * Returns true when the caller must stop (and the user was told why).
 * Dialog confirmations are handled silently by the callers' own checks.
 */
export function blockWorkNavigation() {
  if (hasPendingSave()) {
    toastError(PENDING_SAVE_BLOCK_COPY);
    return true;
  }
  if (hasVisibleWorkPage()) {
    toastError(OPEN_WORK_PAGE_BLOCK_COPY);
    return true;
  }
  return false;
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
  if (visibleWorkPages().some((page) => page.querySelector("form") !== null)) {
    toastError(OPEN_WORK_PAGE_BLOCK_COPY);
    return true;
  }
  return false;
}
