/**
 * Overlay surfaces the shell and the Desktop WhatsApp bridge have to see:
 * dialogs, menus, popups and the Calculator.
 *
 * This module imports nothing. A boot module (`page-primary-action` through
 * `page-skeletons`) asks only "is any overlay open?", and keeping the answer
 * here means that question never pulls the work-tab strip, its Base UI menu and
 * the rest of the shell closure into the preloaded sign-in chunk.
 */

/* The full-screen Calculator page covers the workspace, so it answers every
   guard like the page it replaces. The attached calculator column sits beside
   the workspace on either side and covers nothing, so it is no overlay. */
const CALCULATOR_PAGE_SELECTOR = '[data-calculator-scope="page"]:not([inert])';
const WORK_DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';

// Native WhatsApp views draw above the app's own layers, so an overlay that
// overlaps the WhatsApp canvas hides it instead of being covered. Menus over
// the WhatsApp tab draw on the transparent overlay view above WhatsApp and
// never reach this list; dialogs, the full-screen Calculator page and the
// expanded notification stack still hide the canvas when they cover it.
export const APP_OVERLAY_SELECTOR = [
  WORK_DIALOG_SELECTOR,
  CALCULATOR_PAGE_SELECTOR,
  '[role="menu"]',
  '[role="listbox"]',
  '[data-slot="menu-content"]',
  '[data-slot="popover-content"]',
  '[data-slot="select-content"]',
  '[data-slot="combobox-content"]',
  // An opened docked notification stack reaches below the toolbar row.
  '.toast-region[data-docked] .toast-stack[data-expanded="true"]',
].join(", ");

/** Dialogs carry a full-window scrim and the full-screen Calculator page covers
 *  the workspace, so both hide WhatsApp wherever their own box is. */
const FULL_COVER_SELECTOR = `${WORK_DIALOG_SELECTOR}, ${CALCULATOR_PAGE_SELECTOR}`;

function isVisible(element: HTMLElement) {
  if (element.hidden || element.hasAttribute("inert")) return false;
  if (element.getClientRects().length === 0) return false;
  const style = getComputedStyle(element);
  return style.display !== "none" && style.visibility !== "hidden";
}

function visibleOverlays(): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (const element of document.querySelectorAll<HTMLElement>(
    APP_OVERLAY_SELECTOR,
  )) {
    if (isVisible(element)) found.push(element);
  }
  return found;
}

/** True while any app overlay is open, including the Calculator page, menus,
 * listboxes and popovers. */
export function hasOpenOverlay() {
  return appOverlayOpen();
}

export function appOverlayOpen() {
  return visibleOverlays().length > 0;
}

/** True while a visible app overlay covers the given canvas. Menus, popovers,
 * selects and the expanded notification stack count only when their own box
 * intersects the canvas; dialogs and the calculator panel always count. */
export function appOverlayCovers(canvas: Element) {
  const overlays = visibleOverlays();
  if (overlays.length === 0) return false;
  for (const overlay of overlays) {
    if (overlay.matches(FULL_COVER_SELECTOR)) return true;
  }
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  for (const overlay of overlays) {
    const box = overlay.getBoundingClientRect();
    if (
      box.width > 0 &&
      box.height > 0 &&
      box.left < rect.right &&
      box.right > rect.left &&
      box.top < rect.bottom &&
      box.bottom > rect.top
    )
      return true;
  }
  return false;
}
