import { expect, test, type Page } from "@playwright/test";
import {
  closeSoftKeyboard,
  keyboardInset,
  openSoftKeyboard,
  sheetKeyboardState,
} from "./fixtures/sheet-tap";

/** The keyboard maths' room between the focused field and the covered edge. */
const FIELD_CLEARANCE = 16;

/**
 * Opens the fixture row sheet that docks a Scan button and takes a `rows`
 * count of extra fields: a short resting island by default, a tall one pinned
 * at its maximum height with enough rows.
 */
async function openScanSheet(page: Page, rows = 0) {
  await page.addInitScript(() => {
    const devices = navigator.mediaDevices;
    if (!devices) return;
    devices.enumerateDevices = async () => [
      {
        deviceId: "test-camera",
        groupId: "test",
        kind: "videoinput",
        label: "",
        toJSON: () => ({}),
      } as MediaDeviceInfo,
    ];
  });
  await page.goto(
    rows > 0
      ? `/tests/ui/fixtures/overlays.html?kind=scan&rows=${rows}`
      : "/tests/ui/fixtures/overlays.html?kind=scan",
  );
  await page.getByTestId("toggle").click();
  const sheet = page.locator('[data-slot="dialog-content"]');
  await expect(sheet).toBeVisible();
  return sheet;
}

const liftOf = (page: Page) =>
  sheetKeyboardState(page).then((state) => state.lift);

for (const theme of ["light", "dark"] as const) {
  test(`${theme} phone sheets float, morph between content sizes and reuse the surface for choices`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Phone sheet presentation");
    await page.emulateMedia({
      colorScheme: theme,
      reducedMotion: "no-preference",
    });
    await page.goto("/tests/ui/fixtures/overlays.html?kind=morph");
    await page.getByTestId("toggle").click();
    const sheet = page.locator('[data-slot="dialog-content"]');
    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByRole("heading", { name: "Sheet motion" }),
    ).toBeVisible();
    await expect
      .poll(() =>
        sheet.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return Math.min(
            box.left,
            window.innerWidth - box.right,
            window.innerHeight - box.bottom,
          );
        }),
      )
      .toBeGreaterThan(5);
    expect(
      await sheet.evaluate((element) =>
        parseFloat(getComputedStyle(element).borderBottomLeftRadius),
      ),
    ).toBeGreaterThan(0);
    await expect
      .poll(() => sheet.evaluate((element) => element.getAnimations().length))
      .toBe(0);

    const growing = await sheet.evaluate(async (element) => {
      const durationRaw = getComputedStyle(document.documentElement)
        .getPropertyValue("--duration-navigation")
        .trim();
      const durationMs = durationRaw.endsWith("ms")
        ? parseFloat(durationRaw)
        : parseFloat(durationRaw) * 1000;
      const button = document.querySelector<HTMLButtonElement>(
        '[data-testid="resize"]',
      );
      if (!button) throw new Error("Missing resize control");
      const values = [element.getBoundingClientRect().height];
      button.click();
      // A slow CI machine can skip every frame of the morph, so also note
      // whether the sheet started a height animation at all.
      const running = () =>
        element
          .getAnimations()
          .some((animation) => animation.playState === "running");
      await Promise.resolve();
      let animated = running();
      // Sample for the shared navigation timing plus two frame-times of
      // headroom.
      const end = performance.now() + durationMs + 100;
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        animated ||= running();
        values.push(element.getBoundingClientRect().height);
      }
      return { values, animated };
    });
    const min = Math.min(...growing.values);
    const max = Math.max(...growing.values);
    expect(max - min).toBeGreaterThan(30);
    expect(
      growing.animated ||
        growing.values.some((height) => height > min + 10 && height < max - 10),
    ).toBe(true);

    await sheet.getByRole("combobox", { name: "Weight unit" }).click();
    await expect(sheet).toHaveAttribute("data-choosing", "true");
    await expect(
      page.getByRole("dialog", { name: "Weight unit" }),
    ).toBeVisible();
    await expect(sheet.getByText(/^Current:/)).toHaveCount(0);
    await expect(
      sheet.getByRole("option", { name: "Kilograms", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      page.locator('[data-slot="field-action-sheet-content"]:visible'),
    ).toHaveCount(0);
    await expect
      .poll(() =>
        sheet.evaluate((element) =>
          Boolean(
            element
              .querySelector(".ui-form-sheet-choice-scroll")
              ?.contains(document.activeElement),
          ),
        ),
      )
      .toBe(true);
    await sheet.getByRole("option", { name: "Grams", exact: true }).click();
    await expect(sheet).not.toHaveAttribute("data-choosing", "true");
    await expect(
      page.getByRole("dialog", { name: "Sheet motion" }),
    ).toBeVisible();
    await expect(
      sheet.getByRole("combobox", { name: "Weight unit" }),
    ).toContainText("Grams");

    await sheet.getByRole("combobox", { name: "Weight unit" }).click();
    await expect(sheet).toHaveAttribute("data-choosing", "true");
    await expect(
      page.getByRole("dialog", { name: "Weight unit" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog", { name: "Sheet motion" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });
}

test("reduced motion avoids sheet resizing animations", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet presentation");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/ui/fixtures/overlays.html?kind=morph");
  await page.getByTestId("toggle").click();
  const sheet = page.locator('[data-slot="dialog-content"]');
  await expect(sheet).toBeVisible();
  await sheet.getByTestId("resize").click();
  await expect(sheet.getByTestId("extra-details")).toBeVisible();
  expect(
    await sheet.evaluate((element) => element.getAnimations().length),
  ).toBe(0);
});

test("nested filter options resize the same island in both directions", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone filter sheet");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/raw-material");
  await page
    .getByRole("button", { name: "Filter and sort", exact: true })
    .click();
  const selector = '[data-slot="field-action-sheet-content"]';
  const sheet = page.locator(`${selector}:visible`);
  await expect(sheet).toBeVisible();
  await expect(
    sheet.getByRole("button", { name: "Close", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => sheet.evaluate((element) => element.getAnimations().length))
    .toBe(0);

  const grew: boolean[] = [];
  for (const open of [true, false]) {
    const trigger = open
      ? sheet.getByRole("combobox", { name: "Sender", exact: true })
      : sheet.getByRole("button", { name: "Back to Filter and sort" });
    const change = await trigger.evaluate(async (button, selector) => {
      const island = button.closest(selector);
      if (!island || !(button instanceof HTMLElement))
        throw new Error("Missing island or option control");
      const rootStyle = getComputedStyle(document.documentElement);
      const token = rootStyle.getPropertyValue("--duration-navigation").trim();
      const duration = parseFloat(token) * (token.endsWith("ms") ? 1 : 1000);
      const probe = document.createElement("div");
      probe.style.transitionTimingFunction = "var(--ease-surface)";
      document.body.append(probe);
      const easing = getComputedStyle(probe).transitionTimingFunction;
      probe.remove();
      const boxes = [island.getBoundingClientRect()];
      const durations = new Set<number>();
      const easings = new Set<string>();
      const masks = new Set<string>();
      const heightFrames = new Set<string>();
      button.click();
      const deadline = performance.now() + duration + 160;
      while (performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        boxes.push(island.getBoundingClientRect());
        for (const animation of island.getAnimations()) {
          const effect = animation.effect;
          if (!(effect instanceof KeyframeEffect)) continue;
          const keyframes = effect.getKeyframes();
          const clipped = keyframes
            .map((frame) => String(frame.clipPath ?? ""))
            .filter(Boolean);
          if (clipped.length > 0) masks.add(clipped.join(" | "));
          const heights = keyframes
            .map((frame) => frame.height)
            .filter((height) => height != null)
            .map((height) => parseFloat(String(height)));
          if (heights.length === 0) continue;
          heightFrames.add(`${heights[0]} -> ${heights[heights.length - 1]}`);
          const timing = effect.getTiming();
          if (typeof timing.duration === "number")
            durations.add(timing.duration);
          if (timing.easing) easings.add(timing.easing);
        }
      }
      return {
        duration,
        easing,
        durations: [...durations],
        easings: [...easings],
        masks: [...masks],
        heightFrames: [...heightFrames],
        heights: boxes.map((box) => box.height),
        bottoms: boxes.map((box) => box.bottom),
      };
    }, selector);
    const start = change.heights[0] ?? 0;
    const end = change.heights.at(-1) ?? 0;
    expect(
      Math.abs(end - start),
      "the nested view really changes the island's size",
    ).toBeGreaterThan(20);
    grew.push(end > start);
    // The real box glides: the top bar stays painted, so no clip mask ever
    // slices it off, and one height animation runs from the live box to the
    // live box in the direction the view actually changes.
    expect(change.masks, "no clip mask slices the top bar").toEqual([]);
    expect(
      change.heightFrames,
      "one height animation carries the resize",
    ).toHaveLength(1);
    const [frameFrom, frameTo] = (change.heightFrames[0] ?? "")
      .split(" -> ")
      .map(Number);
    if (end > start) {
      expect(frameFrom, "expanding runs from short to tall").toBeLessThan(
        frameTo,
      );
    } else {
      expect(frameFrom, "contracting runs from tall to short").toBeGreaterThan(
        frameTo,
      );
    }
    expect(
      Math.abs(frameFrom - start),
      "the run starts at the live box",
    ).toBeLessThan(2);
    expect(
      Math.abs(frameTo - end),
      "the run ends at the live box",
    ).toBeLessThan(2);
    expect(change.durations, "one run on the navigation timing").toEqual([
      change.duration,
    ]);
    expect(change.easings, "the navigation surface curve").toEqual([
      change.easing,
    ]);
    // Bottom-anchored: the height animates under a fixed bottom edge, so the
    // island's bottom never moves.
    expect(
      Math.max(...change.bottoms) - Math.min(...change.bottoms),
    ).toBeLessThan(2);
    await expect(
      sheet.getByRole("heading", {
        name: open ? "Sender" : "Filter and sort",
        exact: true,
      }),
    ).toBeVisible();
  }
  expect(grew, "one view grows and the other shrinks").toContain(true);
  expect(grew, "one view grows and the other shrinks").toContain(false);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await sheet.getByRole("combobox", { name: "Sender", exact: true }).click();
  await expect(sheet.getByRole("heading", { name: "Sender" })).toBeVisible();
  expect(
    await sheet.evaluate((element) => element.getAnimations().length),
  ).toBe(0);
});

test("a field already clear of the keyboard lifts nothing", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet presentation");
  const sheet = await openScanSheet(page);
  await sheet.getByRole("textbox", { name: "First weight" }).tap();
  const before = await sheet.boundingBox();

  await openSoftKeyboard(page, 220);
  await expect.poll(() => keyboardInset(page)).toBe("220px");
  // The controller ran and settled on zero lift for the clear field.
  await expect.poll(() => liftOf(page)).toBe("0px");

  const after = await sheet.boundingBox();
  if (!before || !after) throw new Error("Missing sheet geometry");
  expect(after.y).toBe(before.y);
  expect(after.height).toBe(before.height);
});

test("a covered field on a short sheet lifts only the covered pixels", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet presentation");
  const sheet = await openScanSheet(page);
  const field = sheet.getByRole("textbox", { name: "Second weight" });
  await field.tap();
  const before = await sheet.boundingBox();

  // Resting geometry, read while the island still sits at lift 0: the
  // same rects measured after the lift lands would already include it and
  // collapse the deficit the lift is predicted from. The island's own
  // tokens give the minimum top the controller clamps against.
  const resting = await page.evaluate(() => {
    const viewport = window.visualViewport;
    const island = document.querySelector('[data-slot="dialog-content"]');
    const slot = island?.querySelector('[data-slot="sheet-scan-slot"]');
    const focused = document.activeElement;
    if (
      !viewport ||
      !(island instanceof HTMLElement) ||
      !(focused instanceof HTMLElement)
    )
      throw new Error("Missing keyboard lift geometry");
    const token = (name: string, fallback: number) => {
      const value = Number.parseFloat(
        getComputedStyle(island).getPropertyValue(name),
      );
      return Number.isFinite(value) ? value : fallback;
    };
    return {
      fieldBottom: focused.getBoundingClientRect().bottom,
      sheetTop: island.getBoundingClientRect().top,
      minSheetTop:
        token("--sheet-top-gap", 16) + token("--safe-area-inset-top", 0),
      scanBarHeight: slot instanceof HTMLElement ? slot.offsetHeight : 0,
      viewportBottom: viewport.offsetTop + viewport.height,
    };
  });
  // The lift the controller should write from those resting numbers: the
  // field's deficit under the covered edge, capped by the sheet's minimum top.
  const expectedLift = Math.min(
    Math.max(0, Math.round(resting.sheetTop - resting.minSheetTop)),
    Math.max(
      0,
      Math.round(
        resting.fieldBottom -
          (resting.viewportBottom -
            320 -
            resting.scanBarHeight -
            FIELD_CLEARANCE),
      ),
    ),
  );

  await openSoftKeyboard(page, 320);
  await expect.poll(() => keyboardInset(page)).toBe("320px");
  await expect.poll(() => liftOf(page)).toMatch(/^[1-9]\d*px$/);
  const lift = Number.parseFloat((await sheetKeyboardState(page)).lift);
  expect(Number.isFinite(lift)).toBe(true);
  expect(Math.abs(lift - expectedLift)).toBeLessThanOrEqual(2);
  // The minimum is well below the full keyboard height.
  expect(lift).toBeGreaterThan(0);
  expect(lift).toBeLessThan(320);

  // A short resting island never grows by the keyboard height.
  await expect
    .poll(() => sheetKeyboardState(page).then((state) => state.pad))
    .toBe("");
  const after = await sheet.boundingBox();
  if (!before || !after) throw new Error("Missing sheet geometry");
  expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);

  // The live focused field itself now clears the scan strip's edge, not
  // just the keyboard.
  await expect(field).toBeFocused();
  const clear = await page.evaluate(() => {
    const viewport = window.visualViewport;
    const island = document.querySelector('[data-slot="dialog-content"]');
    const slot = island?.querySelector('[data-slot="sheet-scan-slot"]');
    const focused = document.activeElement;
    if (
      !viewport ||
      !(slot instanceof HTMLElement) ||
      !(focused instanceof HTMLElement)
    )
      throw new Error("Missing keyboard clear geometry");
    return {
      fieldBottom: focused.getBoundingClientRect().bottom,
      scanBarHeight: slot.offsetHeight,
      visibleBottom: viewport.offsetTop + viewport.height,
    };
  });
  expect(clear.fieldBottom).toBeLessThanOrEqual(
    clear.visibleBottom - clear.scanBarHeight,
  );
});

test("a tall pinned sheet scrolls its body instead of lifting", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet presentation");
  const sheet = await openScanSheet(page, 30);
  await sheet.getByRole("textbox", { name: "Cones", exact: true }).tap();

  await openSoftKeyboard(page, 300);
  await expect.poll(() => keyboardInset(page)).toBe("300px");
  // The island is pinned at its maximum height, so it never lifts.
  await expect.poll(() => liftOf(page)).toBe("0px");
  // The body scroller carries the keyboard's scroll room and reveals the
  // focused field itself.
  await expect
    .poll(() =>
      sheet.evaluate(
        (element) => element.querySelector(".row-sheet-body")?.scrollTop ?? 0,
      ),
    )
    .toBeGreaterThan(0);
  // A pinned island pads its scroller with the pixels its resting bottom
  // edge sits behind the keyboard plus the scan strip that rides the
  // keys, so read the exact value the controller derives from live
  // geometry instead of assuming the raw keyboard inset.
  const expectedPad = await page.evaluate(() => {
    const viewport = window.visualViewport;
    const island = document.querySelector('[data-slot="dialog-content"]');
    const slot = island?.querySelector('[data-slot="sheet-scan-slot"]');
    if (!viewport || !(island instanceof HTMLElement))
      throw new Error("Missing pinned pad geometry");
    const token = (name: string, fallback: number) => {
      const value = Number.parseFloat(
        getComputedStyle(island).getPropertyValue(name),
      );
      return Number.isFinite(value) ? value : fallback;
    };
    const baseBottom = Math.max(
      token("--sheet-island-gap", 12),
      token("--safe-area-inset-bottom", 0),
    );
    const rawCovered = Math.max(
      0,
      Math.round(
        window.innerHeight -
          baseBottom -
          (viewport.offsetTop + viewport.height),
      ),
    );
    return `${
      rawCovered + (slot instanceof HTMLElement ? slot.offsetHeight : 0)
    }px`;
  });
  await expect
    .poll(() => sheetKeyboardState(page).then((state) => state.pad))
    .toBe(expectedPad);

  const geo = await page.evaluate(() => {
    const viewport = window.visualViewport;
    const sheetBox = document
      .querySelector('[data-slot="dialog-content"]')
      ?.getBoundingClientRect();
    const field = document.activeElement;
    if (!viewport || !sheetBox || !(field instanceof HTMLElement))
      throw new Error("Missing pinned sheet geometry");
    return {
      sheetTop: sheetBox.top,
      fieldBottom: field.getBoundingClientRect().bottom,
      visibleBottom: viewport.offsetTop + viewport.height,
    };
  });
  expect(geo.fieldBottom).toBeLessThanOrEqual(geo.visibleBottom + 1);
  // The pinned top stays at the sheet's minimum top gap (16px, within a
  // pixel of layout rounding) instead of lifting off-screen.
  expect(geo.sheetTop).toBeGreaterThanOrEqual(15);
});

test("closing the keyboard clears every sheet keyboard adjustment", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet presentation");
  const sheet = await openScanSheet(page);
  await sheet.getByRole("textbox", { name: "Second weight" }).tap();
  const before = await sheet.boundingBox();

  await openSoftKeyboard(page, 320);
  await expect.poll(() => liftOf(page)).not.toBe("0px");
  await expect
    .poll(() => sheetKeyboardState(page).then((state) => state.covered))
    .not.toBe("0px");

  await closeSoftKeyboard(page);
  await expect.poll(() => keyboardInset(page)).toBe("0px");
  // Lift, pad and covered all return to cleared.
  await expect
    .poll(() =>
      sheetKeyboardState(page).then(
        (state) => `${state.lift}|${state.pad}|${state.covered}`,
      ),
    )
    .toBe("||");

  const after = await sheet.boundingBox();
  if (!before || !after) throw new Error("Missing sheet geometry");
  expect(after.y).toBe(before.y);
  expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);
});
