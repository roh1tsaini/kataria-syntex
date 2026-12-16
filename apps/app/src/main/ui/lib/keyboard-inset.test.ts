import { afterAll, expect, test } from "bun:test";
import type { SheetKeyboardAdjustmentInput } from "./keyboard-inset";

// The module reads window while it loads (the resting visible viewport and
// the reduced-motion query), so a browser stand-in goes up first and the
// keyboard maths import into it.
const savedWindow = Reflect.get(globalThis, "window");
Object.assign(globalThis, {
  window: {
    innerHeight: 844,
    matchMedia: () => ({ matches: false }),
  },
});

const {
  computeSheetKeyboardAdjustment,
  isFloatingSearchField,
  keyboardRootEffect,
} = await import("./keyboard-inset");
// The adapter's two readers are pure, so the layout-resize and double-subtraction
// rules are tested without a real keyboard or a DOM.
const {
  resolveAndroidKeyboard,
  resolveWebKeyboard,
  trackAndroidKeyboardBaseline,
  trackWebKeyboardBaseline,
} = await import("@/lib/platform");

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
  // The phone Search page's bar is fixed to the bottom edge and lifts itself
  // above `--keyboard-inset`, so the page's own scroller must stay put while
  // the person types into it.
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
  expect(selector).toBe(".phone-search-bar");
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

test("a visual-viewport keyboard lifts by the probe's bottom edge", () => {
  // `resizes-visual`: the layout (and the fixed probe) stays at 844 while the
  // visual viewport shrinks to 544, so 300px are covered.
  expect(
    resolveWebKeyboard({
      viewport: { height: 544, offsetTop: 0, scale: 1 },
      fixedBottom: 844,
      baselineFixedBottom: 844,
      baselineWidth: 390,
      innerWidth: 390,
      editableFocused: true,
      touchOrPhone: true,
    }),
  ).toEqual({
    inset: 300,
    visibleBottom: 544,
    keyboardOpen: true,
    layoutResized: false,
  });

  // A panned visual viewport counts from its own bottom, not its height.
  expect(
    resolveWebKeyboard({
      viewport: { height: 544, offsetTop: 100, scale: 1 },
      fixedBottom: 844,
      baselineFixedBottom: 844,
      baselineWidth: 390,
      innerWidth: 390,
      editableFocused: true,
      touchOrPhone: true,
    }),
  ).toEqual({
    inset: 200,
    visibleBottom: 644,
    keyboardOpen: true,
    layoutResized: false,
  });

  // Pinch zoom shrinks the visual viewport too, so it reads as no keyboard.
  expect(
    resolveWebKeyboard({
      viewport: { height: 400, offsetTop: 0, scale: 2 },
      fixedBottom: 844,
      baselineFixedBottom: 844,
      baselineWidth: 390,
      innerWidth: 390,
      editableFocused: true,
      touchOrPhone: true,
    }),
  ).toEqual({
    inset: 0,
    visibleBottom: 844,
    keyboardOpen: false,
    layoutResized: false,
  });
});

test("a keyboard that resized the layout reports open with a zero inset", () => {
  // `resizes-content`: the fixed bottom edge already sits on the keyboard.
  expect(
    resolveWebKeyboard({
      viewport: { height: 544, offsetTop: 0, scale: 1 },
      fixedBottom: 544,
      baselineFixedBottom: 844,
      baselineWidth: 390,
      innerWidth: 390,
      editableFocused: true,
      touchOrPhone: true,
    }),
  ).toEqual({
    inset: 0,
    visibleBottom: 544,
    keyboardOpen: true,
    layoutResized: true,
  });

  // Brave hides its bottom toolbar under the keyboard (bug 60074) and its
  // visual viewport subtracts it as well: the layout edge is still the answer.
  expect(
    resolveWebKeyboard({
      viewport: { height: 496, offsetTop: 0, scale: 1 },
      fixedBottom: 544,
      baselineFixedBottom: 844,
      baselineWidth: 390,
      innerWidth: 390,
      editableFocused: true,
      touchOrPhone: true,
    }),
  ).toEqual({
    inset: 0,
    visibleBottom: 544,
    keyboardOpen: true,
    layoutResized: true,
  });

  // Browser chrome alone never reaches the keyboard's minimum shrink.
  expect(
    resolveWebKeyboard({
      viewport: { height: 790, offsetTop: 0, scale: 1 },
      fixedBottom: 790,
      baselineFixedBottom: 844,
      baselineWidth: 390,
      innerWidth: 390,
      editableFocused: true,
      touchOrPhone: true,
    }).layoutResized,
  ).toBe(false);
});

test("a width change resets the layout baseline", () => {
  // Rotated: the old 390px baseline says nothing about the 844px layout.
  const rotated = resolveWebKeyboard({
    viewport: { height: 544, offsetTop: 0, scale: 1 },
    fixedBottom: 544,
    baselineFixedBottom: 844,
    baselineWidth: 390,
    innerWidth: 844,
    editableFocused: true,
    touchOrPhone: true,
  });
  expect(rotated.layoutResized).toBe(false);
  // Without the layout signal the visual viewport answers, and it was panned
  // to sit on the same edge, so no phantom lift is added.
  expect(rotated.inset).toBe(0);
});

test("an Android WebView that resized under the IME never subtracts it twice", () => {
  // API 30+ (`animated`): the plugin hands the WebView zeroed insets, so the
  // layout stays full height and the reported inset is exact.
  expect(
    resolveAndroidKeyboard({
      reportedInset: 300,
      fixedBottom: 844,
      baselineFixedBottom: 844,
      baselineWidth: 390,
      innerWidth: 390,
      animated: true,
    }),
  ).toEqual({ inset: 300, visibleBottom: 544, keyboardOpen: true });

  // API 24-29: the WebView resized by the same 300 while the plugin still
  // reports it, so the layout shrink is removed once.
  expect(
    resolveAndroidKeyboard({
      reportedInset: 300,
      fixedBottom: 544,
      baselineFixedBottom: 844,
      baselineWidth: 390,
      innerWidth: 390,
    }),
  ).toEqual({ inset: 0, visibleBottom: 544, keyboardOpen: true });

  // A partial resize removes only what the layout really took.
  expect(
    resolveAndroidKeyboard({
      reportedInset: 300,
      fixedBottom: 644,
      baselineFixedBottom: 844,
      baselineWidth: 390,
      innerWidth: 390,
    }),
  ).toEqual({ inset: 100, visibleBottom: 544, keyboardOpen: true });

  // A width change drops the stale baseline instead of subtracting it.
  expect(
    resolveAndroidKeyboard({
      reportedInset: 300,
      fixedBottom: 544,
      baselineFixedBottom: 844,
      baselineWidth: 390,
      innerWidth: 844,
    }),
  ).toEqual({ inset: 300, visibleBottom: 244, keyboardOpen: true });
});

test("an open keyboard zeroes the bottom safe area even at a zero inset", () => {
  expect(
    keyboardRootEffect({
      inset: 0,
      animated: false,
      visibleBottom: 544,
      fixedBottom: 544,
      keyboardOpen: true,
    }),
  ).toEqual({
    keyboardOpen: true,
    keyboardAttribute: "true",
    bottomSafeArea: 0,
  });

  expect(
    keyboardRootEffect({
      inset: 300,
      animated: false,
      visibleBottom: 544,
      fixedBottom: 844,
    }),
  ).toEqual({
    keyboardOpen: true,
    keyboardAttribute: "true",
    bottomSafeArea: 0,
  });

  // Closed: the flag goes and env(safe-area-inset-bottom) resumes.
  expect(
    keyboardRootEffect({
      inset: 0,
      animated: false,
      visibleBottom: 844,
      fixedBottom: 844,
    }),
  ).toEqual({
    keyboardOpen: false,
    keyboardAttribute: null,
    bottomSafeArea: null,
  });

  // Android reports native safe areas: they stay untouched.
  expect(
    keyboardRootEffect({
      inset: 300,
      animated: true,
      visibleBottom: 544,
      fixedBottom: 844,
      keyboardOpen: true,
      safeInsets: { top: 24, right: 0, bottom: 16, left: 0 },
    }),
  ).toEqual({
    keyboardOpen: true,
    keyboardAttribute: "true",
    bottomSafeArea: undefined,
  });
});

test("a focused field in a wide desktop window never reads as a keyboard", () => {
  // Dragging the window shorter under a focused field shrinks the fixed
  // bottom, but a fine pointer has no soft keyboard: never report one.
  expect(
    resolveWebKeyboard({
      viewport: { height: 644, offsetTop: 0, scale: 1 },
      fixedBottom: 644,
      baselineFixedBottom: 844,
      baselineWidth: 1280,
      innerWidth: 1280,
      editableFocused: true,
      touchOrPhone: false,
    }),
  ).toEqual({
    inset: 0,
    visibleBottom: 644,
    keyboardOpen: false,
    layoutResized: false,
  });
});

test("combined browser chrome stays under the keyboard's minimum shrink", () => {
  // Brave's URL bar plus bottom toolbar reach about 104px: below the 120px
  // floor even on a phone, so a layout shrink that small is chrome, not a
  // keyboard.
  const reading = resolveWebKeyboard({
    viewport: { height: 740, offsetTop: 0, scale: 1 },
    fixedBottom: 740,
    baselineFixedBottom: 844,
    baselineWidth: 390,
    innerWidth: 390,
    editableFocused: true,
    touchOrPhone: true,
  });
  expect(reading.layoutResized).toBe(false);
  expect(reading.keyboardOpen).toBe(false);
});

test("a width change under an open keyboard latches it open without poisoning the baseline", () => {
  // Rotated while typing: the shrunken bottom must not become the baseline,
  // or the next sample would read the still-open keyboard as closed.
  const rotated = trackWebKeyboardBaseline({
    fixedBottom: 544,
    innerWidth: 844,
    editableFocused: true,
    keyboardWasOpen: true,
    baselineFixedBottom: 844,
    baselineWidth: 390,
    latchedFixedBottom: null,
  });
  expect(rotated).toEqual({
    baselineFixedBottom: 844,
    baselineWidth: 844,
    latchedFixedBottom: 544,
  });
  expect(
    resolveWebKeyboard({
      viewport: { height: 544, offsetTop: 0, scale: 1 },
      fixedBottom: 544,
      baselineFixedBottom: rotated.baselineFixedBottom,
      baselineWidth: rotated.baselineWidth,
      innerWidth: 844,
      editableFocused: true,
      touchOrPhone: true,
      layoutKeyboardLatch: rotated.latchedFixedBottom !== null,
    }).keyboardOpen,
  ).toBe(true);

  // The keyboard closes: the layout grows back and the latch releases onto
  // the real bottom.
  expect(
    trackWebKeyboardBaseline({
      fixedBottom: 844,
      innerWidth: 844,
      editableFocused: true,
      keyboardWasOpen: true,
      baselineFixedBottom: rotated.baselineFixedBottom,
      baselineWidth: rotated.baselineWidth,
      latchedFixedBottom: rotated.latchedFixedBottom,
    }),
  ).toEqual({
    baselineFixedBottom: 844,
    baselineWidth: 844,
    latchedFixedBottom: null,
  });
});

test("an idle window follows its own height in both directions", () => {
  // A shrunken desktop window is the new full bottom; a stale tall baseline
  // would make the next keyboard-sized shrink check start from the wrong value.
  const shrunk = trackWebKeyboardBaseline({
    fixedBottom: 600,
    innerWidth: 1280,
    editableFocused: false,
    keyboardWasOpen: false,
    baselineFixedBottom: 844,
    baselineWidth: 1280,
    latchedFixedBottom: null,
  });
  expect(shrunk.baselineFixedBottom).toBe(600);
  const grown = trackWebKeyboardBaseline({
    fixedBottom: 900,
    innerWidth: 1280,
    editableFocused: false,
    keyboardWasOpen: false,
    baselineFixedBottom: shrunk.baselineFixedBottom,
    baselineWidth: shrunk.baselineWidth,
    latchedFixedBottom: shrunk.latchedFixedBottom,
  });
  expect(grown.baselineFixedBottom).toBe(900);
});

test("an Android width change under an open IME keeps the tall baseline", () => {
  // Rotated while the IME is open: the layout height is the keyboard's, not
  // the window's, so the baseline keeps both its full height and its old
  // width. The mismatched width skips the guard instead of comparing a
  // portrait height against a landscape one.
  const baseline = trackAndroidKeyboardBaseline({
    fixedBottom: 90,
    baselineFixedBottom: 844,
    baselineWidth: 390,
    innerWidth: 844,
    reportedInset: 300,
  });
  expect(baseline).toEqual({ baselineFixedBottom: 844, baselineWidth: 390 });
  // No bogus 844 - 390 subtraction: the reported IME stays whole.
  expect(
    resolveAndroidKeyboard({
      reportedInset: 300,
      fixedBottom: 90,
      baselineFixedBottom: baseline.baselineFixedBottom,
      baselineWidth: baseline.baselineWidth,
      innerWidth: 844,
    }),
  ).toEqual({ inset: 300, visibleBottom: 0, keyboardOpen: true });

  // Closed: height and width both follow the window again.
  expect(
    trackAndroidKeyboardBaseline({
      fixedBottom: 390,
      baselineFixedBottom: baseline.baselineFixedBottom,
      baselineWidth: baseline.baselineWidth,
      innerWidth: 844,
      reportedInset: 0,
    }),
  ).toEqual({ baselineFixedBottom: 390, baselineWidth: 844 });
});

test("an API 30+ rotation under the IME keeps the exact inset", () => {
  // Portrait 390x844 with the IME open: the plugin animates padding, so the
  // WebView stays full height and reports the whole 200px keyboard.
  const portrait = trackAndroidKeyboardBaseline({
    fixedBottom: 844,
    baselineFixedBottom: 844,
    baselineWidth: 390,
    innerWidth: 390,
    reportedInset: 200,
  });
  expect(portrait).toEqual({ baselineFixedBottom: 844, baselineWidth: 390 });
  expect(
    resolveAndroidKeyboard({
      reportedInset: 200,
      fixedBottom: 844,
      baselineFixedBottom: portrait.baselineFixedBottom,
      baselineWidth: portrait.baselineWidth,
      innerWidth: 390,
      animated: true,
    }),
  ).toEqual({ inset: 200, visibleBottom: 644, keyboardOpen: true });

  // Rotated to landscape 844x390 while the IME is open: the WebView is now
  // 390 tall, but that is the window, not a keyboard resize. The inset stays
  // exactly 200 instead of subtracting 844 - 390 = 454 down to zero.
  const landscape = trackAndroidKeyboardBaseline({
    fixedBottom: 390,
    baselineFixedBottom: portrait.baselineFixedBottom,
    baselineWidth: portrait.baselineWidth,
    innerWidth: 844,
    reportedInset: 200,
  });
  expect(landscape).toEqual({ baselineFixedBottom: 844, baselineWidth: 390 });
  expect(
    resolveAndroidKeyboard({
      reportedInset: 200,
      fixedBottom: 390,
      baselineFixedBottom: landscape.baselineFixedBottom,
      baselineWidth: landscape.baselineWidth,
      innerWidth: 844,
      animated: true,
    }),
  ).toEqual({ inset: 200, visibleBottom: 190, keyboardOpen: true });
});
