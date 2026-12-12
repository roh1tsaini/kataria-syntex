import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";

/**
 * Contract for the shared action sheet motion.
 *
 * The field action sheet, the phone form island and the phone alert island are
 * one motion family. These checks keep that family in one stylesheet, keep its
 * numbers in the shared tokens and keep the travel measured against the same
 * gap and safe area the layout uses, so a future sheet cannot grow a second
 * copy of the timings.
 */

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const read = (...segments: string[]) =>
  readFileSync(join(here, ...segments), "utf8");

/** Comments describe the rules; only the declarations below them are checked. */
function withoutComments(css: string): string {
  return css.replaceAll(/\/\*[\s\S]*?\*\//g, "");
}

const sheetCss = read("sheet-motion.css");
const declarations = withoutComments(sheetCss);
const primitivesCss = read("primitives.css");
const globalsCss = readFileSync(join(here, "..", "..", "globals.css"), "utf8");

test("every sheet family loads the one sheet stylesheet", () => {
  // The dialog primitives own the sheet, dialog and alert popups, and every
  // sheet component imports them, so this import is the single load point.
  expect(primitivesCss).toContain('@import "./sheet-motion.css";');
  for (const component of [
    "dialog.tsx",
    "alert-dialog.tsx",
    "action-sheet.tsx",
  ]) {
    const source = read(component);
    expect(source).toContain("sheetSurface(");
    expect(source).toContain("sheetScrim(");
  }
});

test("the surface travels its own height plus the island's bottom offset", () => {
  const travel = /--sheet-travel:\s*calc\(([\s\S]*?)\);/.exec(declarations);
  if (!travel) throw new Error("Missing --sheet-travel.");
  const expression = travel[1].replaceAll(/\s+/g, " ");
  // 100% is the surface's own height, and the same max() the island's resting
  // inset uses keeps the gap and the bottom safe area out of sight.
  expect(expression).toContain("100% +");
  expect(expression).toContain("--sheet-island-gap");
  expect(expression).toContain("--safe-area-inset-bottom");
  // A lifted island starts from a higher resting place, so its travel covers
  // the same lift instead of revealing a strip at the start of a close.
  expect(expression).toContain("--sheet-keyboard-lift");
});

test("sheet timing stays in the shared tokens", () => {
  expect(declarations).not.toMatch(/\b\d+(?:\.\d+)?(?:ms|s)\b/);
  expect(declarations).not.toContain("cubic-bezier(");
  expect(declarations).toContain("--duration-navigation");
  expect(declarations).toContain("--duration-morph-exit");
  expect(declarations).toContain("--ease-drawer");
  // The global reduced-motion rule removes the travel; the sheet stylesheet
  // must not restate it.
  expect(declarations).not.toContain("prefers-reduced-motion");
});

test("the surface and scrim share one enter and exit duration", () => {
  const enter =
    /\[data-sheet-surface\]\[data-slot\],\s*\[data-sheet-scrim\]\[data-slot\]\s*\{([\s\S]*?)\}/.exec(
      declarations,
    );
  if (!enter) throw new Error("Missing the shared enter rule.");
  expect(enter[1]).toContain(
    "transition-duration: var(--duration-navigation);",
  );
  expect(enter[1]).toContain("transition-timing-function: var(--ease-drawer);");

  const exit =
    /\[data-sheet-surface\]\[data-slot\]\[data-ending-style\],\s*\[data-sheet-scrim\]\[data-slot\]\[data-ending-style\]\s*\{([\s\S]*?)\}/.exec(
      declarations,
    );
  if (!exit) throw new Error("Missing the shared exit rule.");
  expect(exit[1]).toContain("transition-duration: var(--duration-morph-exit);");
});

test("the old per-slot travel and timing have one owner", () => {
  // The travel used to be copied beside one slot and missed the safe area.
  expect(globalsCss).not.toContain(
    "translateY(calc(100% + var(--sheet-island-gap)))",
  );
  expect(primitivesCss).not.toContain(
    "translateY(calc(100% + var(--sheet-island-gap)))",
  );
  // The field sheet keeps no private enter timing in the global stylesheet.
  expect(globalsCss).not.toContain(
    '[data-slot="field-action-sheet-content"] {\n  transition-duration',
  );
});

test("a scrim keeps its glass until the exit ends", () => {
  // `data-closed` is the closed state from the first exit frame, so the blur
  // has to keep applying while `data-ending-style` is still present.
  expect(globalsCss).toContain(
    "):is(:not([data-closed]), [data-ending-style]) {",
  );
  expect(globalsCss).toContain(
    "-webkit-backdrop-filter: var(--overlay-backdrop-filter);",
  );
  expect(globalsCss).toContain(
    "backdrop-filter: var(--overlay-backdrop-filter);",
  );
});
