import { expect, test } from "@playwright/test";

test.use({ reducedMotion: "no-preference" });

test("Light and Dark smoothly change real surface colors without a page dissolve", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings?section=appearance");
  const modes = page.locator(
    '.mode-options:has(input[name="appearance-mode"])',
  );
  await modes.locator('label:has(input[value="light"])').click();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);

  const samples = await modes.evaluate(async (group) => {
    const root = document.documentElement;
    const pageSurface = document.querySelector<HTMLElement>(".app-shell-root");
    const preview = document.querySelector<HTMLElement>(
      '.skin-preview[data-skin="matcha"]',
    );
    const dark = group.querySelector<HTMLLabelElement>(
      'label:has(input[value="dark"])',
    );
    if (!pageSurface || !dark || !preview)
      throw new Error("Expected a live app, skin preview and Dark option");
    const sample = () => ({
      background: getComputedStyle(pageSurface).backgroundColor,
      foreground: getComputedStyle(pageSurface).color,
      token: getComputedStyle(root).getPropertyValue("--background").trim(),
      preview: getComputedStyle(preview).getPropertyValue("--card").trim(),
    });
    const before = sample();
    dark.click();
    const active = root.hasAttribute("data-mode-transition");
    const frames: ReturnType<typeof sample>[] = [];
    for (let i = 0; i < 20; i++) {
      await new Promise(requestAnimationFrame);
      frames.push(sample());
    }
    return { before, frames, active };
  });
  expect(samples.active).toBe(true);
  expect(
    samples.frames.some(
      (frame) =>
        frame.background !== samples.before.background &&
        frame.background !== samples.frames.at(-1)?.background,
    ),
  ).toBe(true);
  expect(
    new Set(samples.frames.map((frame) => frame.background)).size,
  ).toBeGreaterThan(5);
  expect(
    new Set(samples.frames.map((frame) => frame.preview)).size,
  ).toBeGreaterThan(5);
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-mode-transition",
    "",
  );
  expect(
    await page.evaluate(
      () =>
        getComputedStyle(
          document.documentElement,
          "::view-transition-new(root)",
        ).animationName,
    ),
  ).toBe("none");
});

test("controls and labels follow the live palette without delayed color transitions", async ({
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

  const frames = await modes.evaluate(async (group) => {
    const dark = group.querySelector<HTMLLabelElement>(
      'label:has(input[value="dark"])',
    );
    const outline = document.querySelector<HTMLElement>(
      ".text-size-step-button",
    );
    if (!dark || !outline) throw new Error("Appearance controls missing");

    // A transition-free element using the same tokens gives the live color of
    // each frame, so any trailing button or label color is measurable.
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;pointer-events:none;background:var(--card);border:1px solid var(--input);color:var(--foreground)";
    document.body.append(probe);

    dark.click();
    const result = [];
    for (let i = 0; i < 18; i++) {
      await new Promise(requestAnimationFrame);
      const expected = getComputedStyle(probe);
      const button = getComputedStyle(outline);
      const label = getComputedStyle(dark);
      result.push({
        card: expected.backgroundColor,
        button: button.backgroundColor,
        input: expected.borderTopColor,
        buttonBorder: button.borderTopColor,
        foreground: expected.color,
        label: label.color,
      });
    }
    probe.remove();
    return result;
  });

  expect(new Set(frames.map((frame) => frame.card)).size).toBeGreaterThan(5);
  for (const frame of frames) {
    expect(frame.button).toBe(frame.card);
    expect(frame.buttonBorder).toBe(frame.input);
    expect(frame.label).toBe(frame.foreground);
  }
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

test("rapid mode reversals continue from their current surface color", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings?section=appearance");
  const modes = page.locator(
    '.mode-options:has(input[name="appearance-mode"])',
  );
  await modes.locator('label:has(input[value="light"])').click();

  const samples = await modes.evaluate(async (group) => {
    const light = group.querySelector<HTMLLabelElement>(
      'label:has(input[value="light"])',
    );
    const dark = group.querySelector<HTMLLabelElement>(
      'label:has(input[value="dark"])',
    );
    if (!light || !dark) throw new Error("Expected Light and Dark options");
    const surface = document.querySelector<HTMLElement>(".app-shell-root");
    if (!surface) throw new Error("App surface missing");
    const color = () => getComputedStyle(surface).backgroundColor;
    const before = color();
    dark.click();
    for (let index = 0; index < 7; index++)
      await new Promise(requestAnimationFrame);
    const atReversal = color();
    light.click();
    const immediatelyAfterReversal = color();
    await new Promise(requestAnimationFrame);
    const afterReversal = color();
    for (let index = 0; index < 25; index++)
      await new Promise(requestAnimationFrame);
    return {
      before,
      atReversal,
      immediatelyAfterReversal,
      afterReversal,
      end: color(),
    };
  });
  expect(samples.atReversal).not.toBe(samples.before);
  expect(samples.afterReversal).not.toBe(samples.before);
  // Continuity is measured immediately after reversing. The next frame may
  // advance more than 16ms on a busy device; it should still move homeward.
  expect(samples.immediatelyAfterReversal).toBe(samples.atReversal);
  const channelValues = (color: string) =>
    (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const distanceToLight = (color: string) =>
    Math.hypot(
      ...channelValues(color).map(
        (value, index) => value - channelValues(samples.before)[index],
      ),
    );
  expect(distanceToLight(samples.afterReversal)).toBeLessThan(
    distanceToLight(samples.atReversal),
  );
  await expect(modes.locator('input[value="light"]')).toBeChecked();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-mode-transition",
    "",
  );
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

test("Settings shows the current section in its path", async ({
  page,
  isMobile,
}) => {
  await page.goto("/settings?section=appearance");
  if (isMobile) {
    const path = page.getByRole("navigation", { name: "Settings location" });
    await expect(path).toContainText("Settings");
    await expect(path).toContainText("Appearance");
    await path.getByRole("button", { name: "Back to Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    return;
  }

  const title = page.locator(".settings-header [data-slot='dialog-title']");
  await expect(title).toHaveText("Settings/Appearance");
  await page
    .locator(".settings-navigation")
    .getByRole("button", { name: "Updates" })
    .click();
  await expect(title).toHaveText("Settings/Updates");
  await page
    .locator(".settings-navigation")
    .getByRole("button", { name: "Security" })
    .click();
  await expect(title).toHaveText("Settings/Security");
});
