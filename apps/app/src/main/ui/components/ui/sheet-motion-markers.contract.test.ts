import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";

/**
 * Contract for where a sheet marker's value comes from.
 *
 * `useFormFactor` holds its presentation swap while a save is pending, which
 * keeps the shell tree and its save controller mounted. A popup's travel
 * marker must not inherit that hold: `@media (width < 768px)` re-anchors the
 * same popup at the bottom edge on the first frame after a resize. These
 * checks keep the motion on the live layout (`useWideLayout`) and keep the
 * always-bottom field sheet marked at every width.
 */

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const read = (...segments: string[]) =>
  readFileSync(join(here, ...segments), "utf8");

test("a popup that only becomes an island on phone marks the live layout", () => {
  for (const component of ["dialog.tsx", "alert-dialog.tsx"]) {
    const source = read(component);
    // Both markers read the layout, never the held presentation: a held
    // marker would slide a centered wide dialog up from below, or drop the
    // travel from an island the CSS has already re-anchored.
    expect(source).toContain("sheetSurface(sheetMotion)");
    expect(source).toContain("sheetScrim(sheetMotion)");
    expect(source).toContain("useWideLayout");
    expect(source).not.toMatch(/sheet(?:Surface|Scrim)\((?:sheet|phone)\)/);
  }
});

test("the always-bottom field sheet marks itself at every width", () => {
  // The CSS keeps this surface at the bottom edge on wide layouts too, so its
  // travel must never switch off with the layout.
  const source = read("action-sheet.tsx");
  expect(source).toContain("sheetSurface(true)");
  expect(source).toContain("sheetScrim(true)");
});

test("the live layout hook reads the media query without the pending-save hold", () => {
  const hook = read("..", "..", "hooks", "use-form-factor.ts");
  const start = hook.indexOf("export function useWideLayout()");
  if (start < 0) throw new Error("Missing useWideLayout.");
  const body = hook.slice(start, hook.indexOf("function subscribeWide"));
  expect(body).toContain("mediaList(WIDE_QUERY).matches");
  expect(body).not.toContain("hasPendingSave");
});
