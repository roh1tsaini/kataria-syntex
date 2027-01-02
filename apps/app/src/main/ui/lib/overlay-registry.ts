import { createContext, useCallback, useRef, type RefObject } from "react";

/**
 * Live shell overlays, registered by the components that mount them.
 *
 * The shell asks two questions on interaction paths: "is a work page open?"
 * on every navigation click and "is a dialog open?" on every shell shortcut.
 * Both answer from registered elements instead of querying the document and
 * measuring client rects on every tap and keystroke.
 *
 * "Visible" means the element and its ancestors carry none of the attributes
 * the app hides surfaces with (a hidden tab pane, an inert work layer, an
 * `aria-hidden` host), and none sits inside the ghost clone of a page that is
 * leaving.
 */

/**
 * An element, or any ancestor, hidden with an attribute the app sets or inside
 * the ghost clone a page leaves behind during a transition. Both markers take
 * the contents out of the answer.
 */
const HIDDEN = "[hidden], [inert], [aria-hidden='true'], .shell-page-exit";

/** The search surfaces: the wide launcher and the phone search page. */
const SEARCH_SURFACES = ".page-launcher, .phone-search-overlay";

/** Entries are owned by the mounting component, so one unmount removes one. */
const workPages = new Map<object, HTMLElement>();
const dialogs = new Map<object, HTMLElement>();

function isLive(element: HTMLElement): boolean {
  return element.isConnected && element.closest(HIDDEN) === null;
}

/** True while the element is on screen outside a hidden tab or inert layer. */
export function isLiveElement(element: HTMLElement): boolean {
  return isLive(element);
}

/**
 * True while no other page or tab covers the element. A popup over a form, such
 * as a picker or the discard question, puts only `aria-hidden` on the page
 * below it, and that form still owns Back.
 */
export function isUncovered(element: HTMLElement): boolean {
  return (
    element.isConnected &&
    element.closest("[hidden], [inert], .shell-page-exit") === null
  );
}

/**
 * The nearest enclosing work page root, for hooks that must tell whether
 * their own page is the visible one. WorkPage provides its root element's
 * ref; pages without a WorkPage ancestor leave it null.
 */
export const WorkPageElementRefContext =
  createContext<RefObject<HTMLElement | null> | null>(null);

function anyLive(
  registry: Map<object, HTMLElement>,
  match: (element: HTMLElement) => boolean = () => true,
): boolean {
  for (const [owner, element] of registry) {
    // A detached entry never answers, and the walk drops it on the way past.
    if (!element.isConnected) registry.delete(owner);
    else if (isLive(element) && match(element)) return true;
  }
  return false;
}

/** The registry key of one mounted overlay; stable for its lifetime. */
export function useOverlayOwner(): object {
  const owner = useRef<object | null>(null);
  owner.current ??= {};
  return owner.current;
}

/** The work page a component renders; `null` unregisters on unmount. */
function setWorkPageElement(owner: object, element: HTMLElement | null): void {
  if (element) workPages.set(owner, element);
  else workPages.delete(owner);
}

/** True while a work page is on screen outside a hidden tab or inert layer. */
export function hasVisibleWorkPage(): boolean {
  return visibleWorkPages().length > 0;
}

/**
 * The work pages currently on screen. Hidden tab panes, inert layers and the
 * ghost clone of a page that is leaving are skipped, so callers that need the
 * elements themselves (the tab guard asks whether one holds an entry form)
 * read the same answer as `hasVisibleWorkPage()`.
 */
function visibleWorkPages(): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (const [owner, element] of workPages) {
    // A detached entry never answers, and the walk drops it on the way past.
    if (!element.isConnected) workPages.delete(owner);
    else if (isLive(element)) found.push(element);
  }
  return found;
}

/**
 * An open app dialog; `null` unregisters on unmount. Only popups that own
 * `role="dialog"` register, so the shell's own navigation drawer (which does
 * not block a shortcut) never does.
 */
function setDialogElement(owner: object, element: HTMLElement | null): void {
  if (element) dialogs.set(owner, element);
  else dialogs.delete(owner);
}

/**
 * True while an app dialog is open. `ignoreLauncher` skips the search surfaces
 * themselves, which the search shortcut reopens instead of refusing.
 */
export function hasOpenDialog(ignoreLauncher = false): boolean {
  return anyLive(
    dialogs,
    ignoreLauncher ? (element) => !element.matches(SEARCH_SURFACES) : undefined,
  );
}

/** Windows the address itself opens again: Settings, and a record or form,
 *  whose unsaved changes hold a restart on their own. */
const ADDRESSED_DIALOG = ".settings-dialog, .work-window";

/** True while a dialog is open that a restart could not bring back. */
export function hasDialogToLose(): boolean {
  return anyLive(dialogs, (element) => !element.matches(ADDRESSED_DIALOG));
}

/**
 * True while a dialog blocks work in the shell: every form, sheet and
 * confirmation that registers, plus the search surfaces. The attached
 * calculator column and the navigation drawer never register, so they stay open
 * to shortcuts and tab changes.
 */
export function hasOpenWorkDialog(): boolean {
  return hasOpenDialog();
}

/** A stable ref that keeps this instance's work page registered. */
export function useWorkPageRef(): (element: HTMLElement | null) => void {
  const owner = useOverlayOwner();
  return useCallback(
    (element: HTMLElement | null) => setWorkPageElement(owner, element),
    [owner],
  );
}

/** A stable ref that keeps this instance's dialog registered. */
export function useDialogRef(): (element: HTMLElement | null) => void {
  const owner = useOverlayOwner();
  return useCallback(
    (element: HTMLElement | null) => setDialogElement(owner, element),
    [owner],
  );
}
