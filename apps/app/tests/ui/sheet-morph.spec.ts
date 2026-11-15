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
      // Sample for the shared enter timing plus two frame-times of headroom.
      const end = performance.now() + durationMs + 100;
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        values.push(element.getBoundingClientRect().height);
      }
      return values;
    });
    const min = Math.min(...growing);
    const max = Math.max(...growing);
    expect(max - min).toBeGreaterThan(30);
    expect(
      growing.some((height) => height > min + 10 && height < max - 10),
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
