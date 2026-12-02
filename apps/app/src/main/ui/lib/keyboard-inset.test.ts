import { afterAll, expect, test } from "bun:test";
import type { SheetKeyboardAdjustmentInput } from "./keyboard-inset";

// The module reads window while it loads — the resting visible viewport and
// the reduced-motion query — so a browser stand-in goes up first and the
// keyboard maths import into it.
const savedWindow = Reflect.get(globalThis, "window");
Object.assign(globalThis, {
  window: {
    innerHeight: 844,
    matchMedia: () => ({ matches: false }),
  },
});

const { computeSheetKeyboardAdjustment, isFloatingSearchField } =
  await import("./keyboard-inset");

afterAll(() => {
  if (savedWindow === undefined) Reflect.deleteProperty(globalThis, "window");
  else Reflect.set(globalThis, "window", savedWindow);
});

/** A resting phone sheet: an 844px layout viewport with a 300px keyboard. */
function resting(
  overrides: Partial<SheetKeyboardAdjustmentInput> = {},
): SheetKeyboardAdjustmentInput {
  return {
    // The field bottom sits 172px under the visible bottom minus clearance.
    fieldBottom: 700,
    visibleBottom: 544,
    clearance: 16,
    maxScrollable: 0,
    sheetTop: 300,
    minSheetTop: 16,
    currentLift: 0,
    ...overrides,
  };
}

test("a field already clear of the keyboard at rest moves nothing", () => {
  // The clear line is 544 - 16 = 528; the field bottom at 500 is above it.
  const result = computeSheetKeyboardAdjustment(resting({ fieldBottom: 500 }));
  expect(result).toEqual({ scrollDelta: 0, nextLift: 0 });
});

test("inner scroll absorbs the whole deficit before any lift", () => {
  // The deficit is 172 and the scroller can reveal 200, so nothing lifts.
  const result = computeSheetKeyboardAdjustment(
    resting({ maxScrollable: 200 }),
  );
  expect(result).toEqual({ scrollDelta: 172, nextLift: 0 });
});

test("inner scroll takes the room it has and the lift covers only the rest", () => {
  // The deficit is 172 and the scroller can reveal 60: scroll 60, lift 112.
  const result = computeSheetKeyboardAdjustment(resting({ maxScrollable: 60 }));
  expect(result).toEqual({ scrollDelta: 60, nextLift: 112 });
});

test("a short sheet with no scroll room lifts exactly the deficit, never the keyboard height", () => {
  const result = computeSheetKeyboardAdjustment(resting());
  expect(result).toEqual({ scrollDelta: 0, nextLift: 172 });
  // 172 < 300: the field needs well below the full keyboard occlusion.
  expect(result.nextLift).toBeLessThan(844 - 544);
});

test("the lift stops where the sheet's minimum top begins", () => {
  // A resting top of 120 leaves 104px above the 16px minimum top.
  const fromRest = computeSheetKeyboardAdjustment(resting({ sheetTop: 120 }));
  expect(fromRest).toEqual({ scrollDelta: 0, nextLift: 104 });

  // The same sheet already lifted 60 shows its top at 60: the cap it can
  // still reach is its resting room, 104px, and the deficit of 172 lifts to
  // that cap instead of crossing the minimum top.
  const lifted = computeSheetKeyboardAdjustment(
    resting({ sheetTop: 60, currentLift: 60 }),
  );
  expect(lifted).toEqual({ scrollDelta: 0, nextLift: 104 });
});

test("reapplying the same resting geometry settles on the same lift", () => {
  const input = resting({ maxScrollable: 60 });
  const first = computeSheetKeyboardAdjustment(input);
  expect(first).toEqual({ scrollDelta: 60, nextLift: 112 });

  // The scroll and the lift both move the field up, so the next pass sees
  // the applied state: the field sits on the clear line and the lift holds.
  const applied = computeSheetKeyboardAdjustment({
    ...input,
    fieldBottom: input.fieldBottom - first.scrollDelta - first.nextLift,
    sheetTop: input.sheetTop - first.nextLift,
    maxScrollable: 0,
    currentLift: first.nextLift,
  });
  expect(applied).toEqual({ scrollDelta: 0, nextLift: first.nextLift });

  // The pure call on unchanged resting coordinates is stable too.
  expect(computeSheetKeyboardAdjustment(input)).toEqual(first);
});

test("focus moving above the keyboard relaxes the lift by the headroom", () => {
  // Lifted 120 for a field now 30px clear: relax exactly those 30px.
  const partial = computeSheetKeyboardAdjustment(
    resting({ fieldBottom: 498, currentLift: 120 }),
  );
  expect(partial).toEqual({ scrollDelta: 0, nextLift: 90 });

  // A field well above the keyboard relaxes the lift all the way to rest.
  const full = computeSheetKeyboardAdjustment(
    resting({ fieldBottom: 300, currentLift: 120 }),
  );
  expect(full).toEqual({ scrollDelta: 0, nextLift: 0 });

  // A field sitting exactly on the clear line keeps the current lift.
  const held = computeSheetKeyboardAdjustment(
    resting({ fieldBottom: 528, currentLift: 120 }),
  );
  expect(held).toEqual({ scrollDelta: 0, nextLift: 120 });
});

test("a field inside a floating phone search bar never scrolls the page behind it", () => {
  // Both phone search bars are fixed to the bottom edge and lift themselves
  // above `--keyboard-inset`, so the page's own scroller must stay put while
  // the person types into one of them.
  const asked: string[] = [];
  const field = (inside: boolean) =>
    ({
      closest(selector: string) {
        asked.push(selector);
        return inside ? ({} as Element) : null;
      },
    }) as unknown as Element;

  expect(isFloatingSearchField(field(true))).toBe(true);
  expect(isFloatingSearchField(field(false))).toBe(false);
  const selector = asked[0] ?? "";
  expect(selector).toContain(".phone-search-bar");
  expect(selector).toContain(".phone-page-search-bar");
});

test("degenerate and fractional inputs stay on the safe side", () => {
  // A scroller reporting negative room scrolls nothing.
  expect(
    computeSheetKeyboardAdjustment(resting({ maxScrollable: -40 })),
  ).toEqual({ scrollDelta: 0, nextLift: 172 });

  // A sheet whose top already sits above its minimum cannot lift at all.
  expect(
    computeSheetKeyboardAdjustment(resting({ sheetTop: 10, minSheetTop: 16 })),
  ).toEqual({ scrollDelta: 0, nextLift: 0 });

  // A field exactly on the clear line is not covered.
  expect(computeSheetKeyboardAdjustment(resting({ fieldBottom: 528 }))).toEqual(
    { scrollDelta: 0, nextLift: 0 },
  );

  // Fractional geometry rounds once: the deficit to 172 and the scroll
  // room to 60, so the lift carries the remaining 112.
  expect(
    computeSheetKeyboardAdjustment(
      resting({
        fieldBottom: 700.6,
        visibleBottom: 544.4,
        maxScrollable: 60.4,
      }),
    ),
  ).toEqual({ scrollDelta: 60, nextLift: 112 });
});
