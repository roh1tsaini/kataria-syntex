import { expect, test } from "@playwright/test";

test.use({ reducedMotion: "no-preference" });

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: appearance cards mark selection without checkmarks or a traveling border`, async ({
    page,
  }) => {
    await page.goto("/settings?section=appearance");
    const choices = page.locator(
      '.mode-options:has(input[name="appearance-mode"])',
    );
    await expect(choices).toBeVisible();
    await expect(choices.locator(".mode-option")).toHaveCount(3);
    await expect(
      choices.locator('[data-slot="sliding-choice-indicator"]'),
    ).toHaveCount(0);
    await expect(choices.locator(".mode-option-check")).toHaveCount(0);

    await choices.locator('label:has(input[value="system"])').click();
    await choices.locator('label:has(input[value="dark"])').click();
    await expect(choices.locator('input[value="dark"]')).toBeChecked();

    const selected = choices.locator('label:has(input[value="dark"])');
    await expect(selected).toHaveCSS("transition-duration", "0s");
    const unselected = choices.locator('label:has(input[value="system"])');
    await expect
      .poll(async () => {
        const borderColors = await Promise.all([
          selected.evaluate(
            (element) => getComputedStyle(element).borderTopColor,
          ),
          unselected.evaluate(
            (element) => getComputedStyle(element).borderTopColor,
          ),
        ]);
        return borderColors[0] !== borderColors[1];
      })
      .toBe(true);

    await choices.locator(`label:has(input[value="${theme}"])`).click();
    await expect(choices.locator(`input[value="${theme}"]`)).toBeChecked();
    await expect(page.locator(".skin-option-check")).toHaveCount(0);
    await page.locator('.skin-option:has(input[value="matcha"])').click();
    await expect(
      page.locator('.skin-option input[value="matcha"]'),
    ).toBeChecked();
  });
}

test("settings index links keep keyboard access at every width", async ({
  page,
  isMobile,
}) => {
  await page.goto("/settings?section=appearance");
  // The section page links back to the index; browser history follows.
  await expect(
    page.getByRole("heading", { name: "Appearance", exact: true }),
  ).toBeVisible();
  if (isMobile) {
    await page.getByRole("button", { name: "Back to Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
  }
  const index = page.locator(
    isMobile
      ? ".settings-page-navigation .settings-nav-list"
      : ".settings-dialog-navigation .settings-nav-list",
  );
  await expect(index).toBeVisible();
  await expect(
    index.locator('[data-slot="sliding-choice-indicator"]'),
  ).toHaveCount(0);

  if (!isMobile) {
    const appearance = index.getByRole("link", { name: /^Appearance/ });
    const navigation = page.getByRole("navigation", {
      name: "Settings sections",
    });
    const paneFill = await navigation.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    const selectedFill = await appearance.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    expect(selectedFill).not.toBe("rgba(0, 0, 0, 0)");
    expect(selectedFill).not.toBe(paneFill);
    await appearance.hover();
    await expect(appearance).toHaveCSS("background-color", selectedFill);
  }

  const security = index.getByRole("link", { name: /^Security/ });
  await security.click();
  await expect(page).toHaveURL(/section=security/);
  await expect(
    page.getByRole("heading", { name: "Security", exact: true }),
  ).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(isMobile ? /\/settings$/ : /section=appearance/);
  const updates = index.getByRole("link", { name: /^Updates/ });
  await updates.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/section=updates/);
  await expect(
    page.getByRole("heading", { name: "Updates", exact: true }),
  ).toBeVisible();
});

test("Masters choice indicator travels between category links, including wrapped rows", async ({
  page,
}) => {
  await page.goto("/masters?list=color");
  const choices = page.locator(".master-list-nav");
  await expect(choices).toBeVisible();
  const travel = await choices.evaluate(async (element) => {
    const items = Array.from(element.querySelectorAll<HTMLAnchorElement>("a"));
    const current = items.find(
      (item) => item.getAttribute("aria-current") === "page",
    );
    const target = items.at(-1);
    if (!current || !target || current === target)
      throw new Error("Expected distinct selected and last Master categories");
    const startRect = current.getBoundingClientRect();
    const endRect = target.getBoundingClientRect();
    const start = { x: startRect.left, y: startRect.top };
    const end = { x: endRect.left, y: endRect.top };
    const positions: { x: number; y: number }[] = [];
    target.click();
    for (let index = 0; index < 18; index++) {
      await new Promise(requestAnimationFrame);
      const indicator = element.querySelector(
        '[data-slot="sliding-choice-indicator"]',
      );
      if (indicator) {
        const rect = indicator.getBoundingClientRect();
        positions.push({ x: rect.left, y: rect.top });
      }
    }
    return { start, end, positions, destination: target.href };
  });
  const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y);
  expect(distance(travel.start, travel.end)).toBeGreaterThan(40);
  expect(
    travel.positions.some(
      (position) =>
        distance(position, travel.start) > 10 &&
        distance(position, travel.end) > 10,
    ),
  ).toBe(true);
  await expect(page).toHaveURL(travel.destination);
  const selected = choices.locator('a[aria-current="page"]');
  await expect(selected).toHaveCount(1);
  await expect(
    choices.locator('[data-slot="sliding-choice-indicator"]'),
  ).toHaveCount(1);
  await expect
    .poll(async () => {
      const pill = await selected.boundingBox();
      const indicator = await selected
        .locator('[data-slot="sliding-choice-indicator"]')
        .boundingBox();
      return pill && indicator
        ? Math.hypot(pill.x - indicator.x, pill.y - indicator.y)
        : Infinity;
    })
    .toBeLessThan(3);
});
