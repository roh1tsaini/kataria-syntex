import { expect, test, type Page } from "@playwright/test";

test.use({ reducedMotion: "no-preference" });

const themeMotionMs = (page: Page) =>
  page.evaluate(() => {
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue("--duration-theme")
      .trim();
    return raw.endsWith("ms") ? parseFloat(raw) : parseFloat(raw) * 1000;
  });

test("Light and Dark crossfade the page between themes", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings?section=appearance");
  const modes = page.locator(
    '.mode-options:has(input[name="appearance-mode"])',
  );
  await modes.locator('label:has(input[value="light"])').click();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-mode-transition",
    "",
  );

  const themeMs = await themeMotionMs(page);
  const result = await modes.evaluate(async (group, durationMs) => {
    const root = document.documentElement;
    const pageSurface = document.querySelector<HTMLElement>(".app-shell-root");
    const dark = group.querySelector<HTMLLabelElement>(
      'label:has(input[value="dark"])',
    );
    if (!pageSurface || !dark)
      throw new Error("Expected a live app and Dark option");
    const before = getComputedStyle(pageSurface).backgroundColor;
    dark.click();
    const active = root.hasAttribute("data-mode-transition");
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const animations = document
      .getAnimations()
      .filter(
        (animation) =>
          animation.effect instanceof KeyframeEffect &&
          animation.effect.pseudoElement,
      );
    const fade = (pseudo: string) =>
      animations.some(
        (animation) =>
          animation.effect instanceof KeyframeEffect &&
          animation.effect.pseudoElement === pseudo &&
          animation.effect.getComputedTiming().duration === durationMs,
      );
    return {
      before,
      active,
      oldFade: fade("::view-transition-old(root)"),
      newFade: fade("::view-transition-new(root)"),
      after: getComputedStyle(pageSurface).backgroundColor,
    };
  }, themeMs);
  expect(result.active).toBe(true);
  expect(result.oldFade).toBe(true);
  expect(result.newFade).toBe(true);
  expect(result.after).not.toBe(result.before);
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-mode-transition",
    "",
  );
});

test("controls and labels land on the destination palette with the crossfade", async ({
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

  const result = await modes.evaluate(async (group) => {
    const dark = group.querySelector<HTMLLabelElement>(
      'label:has(input[value="dark"])',
    );
    const outline = document.querySelector<HTMLElement>(
      ".text-size-step-button",
    );
    if (!dark || !outline) throw new Error("Appearance controls missing");
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;pointer-events:none;background:var(--card);border:1px solid var(--input);color:var(--foreground)";
    document.body.append(probe);
    dark.click();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const expected = getComputedStyle(probe);
    const button = getComputedStyle(outline);
    const label = getComputedStyle(dark);
    const viewTransition = document
      .getAnimations()
      .some(
        (animation) =>
          animation.effect instanceof KeyframeEffect &&
          animation.effect.pseudoElement === "::view-transition-new(root)",
      );
    const result = {
      card: expected.backgroundColor,
      button: button.backgroundColor,
      input: expected.borderTopColor,
      buttonBorder: button.borderTopColor,
      foreground: expected.color,
      label: label.color,
      viewTransition,
    };
    probe.remove();
    return result;
  });
  expect(result.viewTransition).toBe(true);
  expect(result.button).toBe(result.card);
  expect(result.buttonBorder).toBe(result.input);
  expect(result.label).toBe(result.foreground);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-mode-transition",
    "",
  );
});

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

test("mode previews show both palettes of the chosen skin in desktop or phone shapes", async ({
  page,
  isMobile,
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

  const preview = choices.locator('.mode-preview[data-mode="system"]');
  const size = await preview.boundingBox();
  expect(size).not.toBeNull();
  if (size) {
    if (isMobile) expect(size.height).toBeGreaterThan(size.width);
    else expect(size.width).toBeGreaterThan(size.height);
  }

  await choices.locator('label:has(input[value="light"])').click();
  await expect(choices.locator('input[value="light"]')).toBeChecked();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await expect.poll(() => background(lightScene)).toBe(originalLight);
  await expect.poll(() => background(darkScene)).toBe(originalDark);

  await page.locator('.skin-option:has(input[value="matcha"])').click();
  await expect.poll(() => background(lightScene)).not.toBe(originalLight);
  await expect.poll(() => background(darkScene)).not.toBe(originalDark);
});

test("Settings uses one section heading and section history", async ({
  page,
  isMobile,
}) => {
  await page.goto("/settings?section=appearance");
  if (!isMobile) {
    const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
    await expect(
      dialog.getByRole("heading", {
        name: "Appearance",
        exact: true,
        level: 1,
      }),
    ).toHaveCount(1);
    await expect(
      dialog.getByRole("navigation", { name: "Settings location" }),
    ).toHaveCount(0);
    await dialog.getByRole("link", { name: "Updates", exact: true }).click();
    await expect(page).toHaveURL(/section=updates/);
    await page.goBack();
    await expect(page).toHaveURL(/section=appearance/);
    return;
  }
  await expect(
    page.getByRole("navigation", { name: "Settings location" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Appearance", exact: true, level: 1 }),
  ).toHaveCount(1);
  await page
    .getByRole("button", { name: "Back to Settings", exact: true })
    .click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByRole("link", { name: /^Appearance/ }).click();
  await expect(page).toHaveURL(/section=appearance/);
  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
});
