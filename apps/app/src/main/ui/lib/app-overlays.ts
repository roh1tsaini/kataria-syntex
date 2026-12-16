/**
 * Overlay surfaces the shell and the Desktop WhatsApp bridge have to see:
 * dialogs, menus, popups and the Calculator.
 *
 * This module imports nothing. A boot module (`page-primary-action` through
 * `page-skeletons`) asks only "is any overlay open?", and keeping the answer
 * here means that question never pulls the work-tab strip, its Base UI menu and
 * the rest of the shell closure into the preloaded sign-in chunk.
 */

/* The floating calculator is a panel beside the workspace, not a dialog: a wide
   layout keeps its tabs clickable while it is open, so it is the one dialog
   shape the work-tab guard steps around. The full-screen Calculator page is a
   page, so it answers every guard like the page it replaces. */
const CALCULATOR_FLOATING_SELECTOR = '[data-calculator-scope="floating"]';
const WORK_DIALOG_SELECTOR = `[role="dialog"]:not(${CALCULATOR_FLOATING_SELECTOR}), [role="alertdialog"]`;

// Native WhatsApp views draw above every app layer, so any visible menu,
// popup or dialog must hide them instead of being covered. Both calculator
// presentations count here: a native canvas must never paint over either.
export const APP_OVERLAY_SELECTOR = [
  WORK_DIALOG_SELECTOR,
  "[data-calculator-scope]:not([inert])",
  '[role="menu"]',
  '[role="listbox"]',
  '[data-slot="menu-content"]',
  '[data-slot="popover-content"]',
  '[data-slot="select-content"]',
  '[data-slot="combobox-content"]',
  // An opened docked notification stack reaches below the toolbar row.
  '.toast-region[data-docked] .toast-stack[data-expanded="true"]',
].join(", ");

function anyVisible(selector: string) {
  const first = document.querySelector<HTMLElement>(selector);
  if (!first) return false;
  if (
    !first.hidden &&
    !first.hasAttribute("inert") &&
    first.getClientRects().length > 0
  ) {
    const style = getComputedStyle(first);
    if (style.display !== "none" && style.visibility !== "hidden") return true;
  }
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    if (element === first || element.hidden || element.hasAttribute("inert"))
      continue;
    if (element.getClientRects().length === 0) continue;
    const style = getComputedStyle(element);
    if (style.display !== "none" && style.visibility !== "hidden") return true;
  }
  return false;
}

/** True while any app overlay is open, including the Calculator page, menus,
 * listboxes and popovers. */
export function hasOpenOverlay() {
  return appOverlayOpen();
}

export function appOverlayOpen() {
  return anyVisible(APP_OVERLAY_SELECTOR);
}
