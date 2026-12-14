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
        .getPropertyValue("--duration-morph-open")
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
      // Sample for the shared enter timing plus two frame-times of headroom.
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
    await expect(sheet.getByText("Current: Kilograms")).toBeVisible();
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

  for (const open of [true, false]) {
    const trigger = open
      ? sheet.getByRole("combobox", { name: "Sender", exact: true })
      : sheet.getByRole("button", { name: "Back to Filter and sort" });
    const change = await trigger.evaluate(async (button, selector) => {
      const island = button.closest(selector);
      if (!island || !(button instanceof HTMLElement))
        throw new Error("Missing island or option control");
      const style = getComputedStyle(document.documentElement);
      const token = style.getPropertyValue("--duration-morph-open").trim();
      const duration = parseFloat(token) * (token.endsWith("ms") ? 1 : 1000);
      const boxes = [island.getBoundingClientRect()];
      const durations = new Set<number>();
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
          if (keyframes.some((frame) => frame.height !== undefined))
            heightFrames.add(keyframes.length.toString());
          if (
            clipped.length === 0 &&
            !keyframes.some((f) => f.height !== undefined)
          )
            continue;
          const timing = effect.getTiming().duration;
          if (typeof timing === "number") durations.add(timing);
        }
      }
      return {
        duration,
        durations: [...durations],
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
    // A structural change this large lands its box at once and reveals only
    // the top edge from a mask: `height` never animates, so no field under the
    // island re-lays out for the length of the run.
    expect(
      change.heights.filter((height) => Math.abs(height - end) > 1).length,
      "the island takes its new height at once",
    ).toBeLessThanOrEqual(1);
    expect(change.heightFrames, "nothing animates the island's height").toEqual(
      [],
    );
    expect(change.durations, "one compositor run on the enter timing").toEqual([
      change.duration,
    ]);
    expect(change.masks.length, "the morph animates one clip mask").toBe(1);
    const masked = (change.masks[0] ?? "").split(" | ");
    expect(masked.length, "the mask states a start and an end").toBe(2);
    for (const frame of masked) {
      // The other three edges stay on the island's own box, and the mask keeps
      // its rounded corners.
      // A computed inset drops whichever zero sides it can, so the shorthand
      // arrives as `inset(266px 0px 0px round 28px)` or, once every side is
      // zero, as `inset(0px round 28px)`.
      expect(frame, "the mask only moves the top edge").toMatch(
        /^inset\(\d+px(?: 0px){0,2} round .+\)$/,
      );
    }
    expect(masked[0], "the mask starts fully hidden").not.toMatch(
      /^inset\(0px /,
    );
    expect(masked[1], "the mask ends fully open").toMatch(/^inset\(0px /);
    // Bottom-anchored: the mask hides the top edge, so the island's bottom
    // never moves.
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
