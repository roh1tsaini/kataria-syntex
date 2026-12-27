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
    await page.locator(`.skin-option:has(input[value="${skin}"])`).click();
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

test("mode previews show both palettes of the chosen skin", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/settings?section=appearance");
  const choices = page.locator(
    '.mode-options:has(input[name="appearance-mode"])',
  );
  await expect(choices.locator(".mode-option")).toHaveCount(3);

  const lightScene = choices.locator(
    '.mode-preview[data-mode="system"] [data-mode-preview="light"]',
  );
  const darkScene = choices.locator(
    '.mode-preview[data-mode="system"] [data-mode-preview="dark"]',
  );
  const background = async (scene: typeof lightScene) =>
    scene.evaluate((element) => getComputedStyle(element).backgroundColor);
  const originalLight = await background(lightScene);
  const originalDark = await background(darkScene);
  expect(originalLight).not.toBe(originalDark);

  await choices.locator('label:has(input[value="light"])').click();
  await expect(choices.locator('input[value="light"]')).toBeChecked();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await expect.poll(() => background(lightScene)).toBe(originalLight);
  await expect.poll(() => background(darkScene)).toBe(originalDark);

  await page.locator('.skin-option:has(input[value="matcha"])').click();
  await expect.poll(() => background(lightScene)).not.toBe(originalLight);
  await expect.poll(() => background(darkScene)).not.toBe(originalDark);
});
