import { expect, test } from "@playwright/test";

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
      button.click();
      const deadline = performance.now() + duration + 160;
      while (performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        boxes.push(island.getBoundingClientRect());
        for (const animation of island.getAnimations()) {
          const effect = animation.effect;
          if (!(effect instanceof KeyframeEffect)) continue;
          if (
            !effect.getKeyframes().some((frame) => frame.height !== undefined)
          )
            continue;
          const timing = effect.getTiming().duration;
          if (typeof timing === "number") durations.add(timing);
        }
      }
      return {
        duration,
        durations: [...durations],
        heights: boxes.map((box) => box.height),
        bottoms: boxes.map((box) => box.bottom),
      };
    }, selector);
    const start = change.heights[0] ?? 0;
    const end = change.heights.at(-1) ?? 0;
    const low = Math.min(start, end);
    const high = Math.max(start, end);
    expect(high - low).toBeGreaterThan(20);
    expect(change.durations).toEqual([change.duration]);
    expect(
      change.heights.some((height) => height > low + 4 && height < high - 4),
    ).toBe(true);
    const direction = Math.sign(end - start);
    for (const [index, height] of change.heights.entries()) {
      const previous = change.heights[index - 1] ?? height;
      expect((height - previous) * direction).toBeGreaterThanOrEqual(-2);
    }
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
