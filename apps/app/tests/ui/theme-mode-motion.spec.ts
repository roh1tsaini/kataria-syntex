import { expect, test, type Page } from "@playwright/test";

test.use({ reducedMotion: "no-preference" });

test("each skin keeps its own palette while smoothly switching appearance", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings?section=appearance");
  const modes = page.locator(
    '.mode-options:has(input[name="appearance-mode"])',
  );
  const appSurface = page.locator(".app-shell-root");
  for (const skin of ["tokyo", "solar-blue", "matcha", "nord", "graphite"]) {
    await page
      .locator(`.color-disc-option:has(input[value="${skin}"])`)
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-skin", skin);
    await modes.locator('label:has(input[value="light"])').click();
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-mode-transition",
      "",
    );
    const light = await appSurface.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    await modes.locator('label:has(input[value="dark"])').click();
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-mode-transition",
      "",
    );
    const dark = await appSurface.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    expect(dark).not.toBe(light);
  }
});

test("rapid mode reversals settle on the final theme without a stuck transition", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings?section=appearance");
  const modes = page.locator(
    '.mode-options:has(input[name="appearance-mode"])',
  );
  await modes.locator('label:has(input[value="light"])').click();
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-mode-transition",
    "",
  );
  const surface = page.locator(".app-shell-root");
  const light = await surface.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  const samples = await modes.evaluate(async (group) => {
    const light = group.querySelector<HTMLLabelElement>(
      'label:has(input[value="light"])',
    );
    const dark = group.querySelector<HTMLLabelElement>(
      'label:has(input[value="dark"])',
    );
    if (!light || !dark) throw new Error("Expected Light and Dark options");
    dark.click();
    await new Promise(requestAnimationFrame);
    light.click();
    return {
      dark: document.documentElement.classList.contains("dark"),
      transitioning: document.documentElement.hasAttribute(
        "data-mode-transition",
      ),
    };
  });
  expect(samples.dark).toBe(false);
  await expect(modes.locator('input[value="light"]')).toBeChecked();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-mode-transition",
    "",
  );
  expect(
    await surface.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    ),
  ).toBe(light);
});

test("System mode follows device appearance changes with the same motion", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings?section=appearance");
  const modes = page.locator(
    '.mode-options:has(input[name="appearance-mode"])',
  );
  await modes.locator('label:has(input[value="system"])').click();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-mode-transition",
    "",
  );
  await expect(modes.locator('input[value="system"]')).toBeChecked();
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
});

test("reduced motion and initial appearance load skip color animation", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/settings?section=appearance");
  const modes = page.locator(
    '.mode-options:has(input[name="appearance-mode"])',
  );
  await modes.locator('label:has(input[value="dark"])').click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-mode-transition",
    "",
  );
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-mode-transition",
    "",
  );
});

test("each theme disc shows its own color in light and dark", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings?section=appearance");
  const discs = page.locator(".color-disc[data-skin]");
  await expect(discs).toHaveCount(5);
  const colors = () =>
    discs.evaluateAll((elements) =>
      elements.map((element) => getComputedStyle(element).backgroundColor),
    );
  const light = await colors();
  expect(new Set(light).size).toBe(5);
  await page.locator('.mode-option:has(input[value="dark"])').click();
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-mode-transition",
    "",
  );
  const dark = await colors();
  expect(new Set(dark).size).toBe(5);
  expect(dark).not.toEqual(light);
});
