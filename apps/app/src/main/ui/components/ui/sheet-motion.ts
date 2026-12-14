/**
 * Markers for the shared phone action sheet motion.
 *
 * The field action sheet, a phone form island and a phone alert island are
 * three Base UI popups that read as one family. Each marks its surface and the
 * scrim behind it here, and `sheet-motion.css` owns their enter, exit and
 * glass; a new sheet family only has to spread these props instead of adding
 * another set of timing rules.
 *
 * A surface that sits at the bottom edge at every width (the field action
 * sheet) marks itself unconditionally. A popup that the CSS only turns into an
 * island below 768px marks itself from the live layout (`useWideLayout`), never
 * from the held presentation, so a resize across the breakpoint during a
 * pending save still travels from the edge the CSS put it on.
 *
 * The markers carry no numbers. The enter rides `--duration-navigation` on the
 * surface curve, the exit rides the sheet's own `--duration-sheet-exit` on the
 * exit curve, and the scrim switches with the surface in both directions, so
 * there is nothing here to keep in step by hand.
 */

const SURFACE_ATTRIBUTE = "data-sheet-surface";
const SCRIM_ATTRIBUTE = "data-sheet-scrim";

/** The popping surface: slid in from below its resting place and back out. */
export function sheetSurface(sheet: boolean): {
  "data-sheet-surface"?: "true";
} {
  return sheet ? { [SURFACE_ATTRIBUTE]: "true" } : {};
}

/** The scrim paired with the surface: faded on the surface's own timing. */
export function sheetScrim(sheet: boolean): { "data-sheet-scrim"?: "true" } {
  return sheet ? { [SCRIM_ATTRIBUTE]: "true" } : {};
}
