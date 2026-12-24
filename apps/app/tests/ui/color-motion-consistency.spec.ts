import { expect, test, type Page } from "@playwright/test";

const SKINS = ["tokyo", "solar-blue", "matcha", "nord", "graphite"] as const;
const MODES = ["light", "dark"] as const;

// Colors are read from computed styles on live elements. No hex values are
// hardcoded here: every pair under test comes from the skin's own tokens.
const NORMAL_TEXT_MIN = 4.5;
const NON_TEXT_MIN = 3;

type Rgb = [number, number, number];
type ResolvedColor = { rgb: Rgb; alpha: number };

function relativeLuminance([r, g, b]: Rgb): number {
  const channel = (component: number) => {
    const value = component / 255;
    return value <= 0.03928
      ? value / 12.92
      : Math.pow((value + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(a: ResolvedColor, b: ResolvedColor): number {
  const [first, second] = [a.rgb, b.rgb].map(relativeLuminance);
  const [lighter, darker] = [first, second].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

// Resolve a computed color to sRGB bytes through a 1px canvas. This is the
// only reliable route: color-mix() and lab() results serialize in many
// formats, but the canvas parser accepts them all.
async function computedColors(page: Page, tokens: readonly string[]) {
  return page.evaluate(
    (names) => {
      const probe = document.createElement("div");
      probe.style.display = "none";
      document.body.append(probe);
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("2D canvas is unavailable");
      const resolve = (cssColor: string) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = cssColor;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
        return { rgb: [r, g, b] as [number, number, number], alpha: a / 255 };
      };
      const read = (token: string, property: "color" | "background-color") => {
        probe.style.setProperty(
          property === "color" ? "color" : "background-color",
          `var(${token})`,
        );
        const value =
          getComputedStyle(probe)[
            property === "color" ? "color" : "backgroundColor"
          ];
        probe.style.removeProperty("color");
        probe.style.removeProperty("background-color");
        return resolve(value);
      };
      const result: Record<string, ResolvedColor> = {};
      for (const token of names) {
        const lower = token.toLowerCase();
        // Foreground tokens read as ink; surface tokens read as fills.
        result[token] = read(
          token,
          lower.includes("foreground") || lower.includes("ink")
            ? "color"
            : "background-color",
        );
      }
      probe.remove();
      return result;
    },
    [...tokens],
  );
}

function appearance(page: Page) {
  const root = page.locator('.mode-options:has(input[name="appearance-mode"])');
  return {
    modes: root,
    skins: page.locator(".skin-options"),
    skin: (name: string) =>
      page.locator(`.skin-option:has(input[value="${name}"])`),
    mode: (name: string) => root.locator(`label:has(input[value="${name}"])`),
  };
}

test("all five skins keep readable normal, muted, action and status colors in light and dark", async ({
  page,
}) => {
  await page.goto("/settings?section=appearance");
  const view = appearance(page);
  const tokens = [
    "--background",
    "--card",
    "--muted",
    "--sidebar",
    "--foreground",
    "--secondary-foreground",
    "--muted-foreground",
    "--accent",
    "--accent-foreground",
    "--primary",
    "--primary-foreground",
    "--destructive",
    "--destructive-soft",
    "--success",
    "--success-soft",
    "--warning",
    "--warning-soft",
  ] as const;

  for (const skin of SKINS) {
    await view.skin(skin).click();
    await expect(page.locator("html")).toHaveAttribute("data-skin", skin);
    for (const mode of MODES) {
      await view.mode(mode).click();
      const scheme = await page.evaluate(() =>
        document.documentElement.classList.contains("dark"),
      );
      expect(scheme).toBe(mode === "dark");
      const colors = await computedColors(page, tokens);
      const label = `${skin} ${mode}`;
      const expectContrast = (
        a: ResolvedColor,
        b: ResolvedColor,
        min: number,
      ) =>
        expect(
          contrastRatio(a, b),
          `${label}: contrast below ${min}`,
        ).toBeGreaterThanOrEqual(min);

      // Normal and muted reading text on the app background, card and muted fill.
      for (const surface of ["--background", "--card", "--muted"] as const) {
        expectContrast(
          colors["--foreground"],
          colors[surface],
          NORMAL_TEXT_MIN,
        );
        expectContrast(
          colors["--secondary-foreground"],
          colors[surface],
          NORMAL_TEXT_MIN,
        );
        expectContrast(
          colors["--muted-foreground"],
          colors[surface],
          NORMAL_TEXT_MIN,
        );
      }
      expectContrast(
        colors["--secondary-foreground"],
        colors["--sidebar"],
        NORMAL_TEXT_MIN,
      );

      // Action button copy and the selected-state accent pair.
      expectContrast(
        colors["--primary-foreground"],
        colors["--primary"],
        NORMAL_TEXT_MIN,
      );
      expectContrast(
        colors["--accent-foreground"],
        colors["--accent"],
        NORMAL_TEXT_MIN,
      );

      // Status ink stays readable on the card and its own soft fill, which is
      // what the badges and inline banners actually render.
      for (const [ink, soft] of [
        ["--destructive", "--destructive-soft"],
        ["--success", "--success-soft"],
        ["--warning", "--warning-soft"],
      ] as const) {
        expectContrast(colors[ink], colors["--card"], NORMAL_TEXT_MIN);
        expectContrast(colors[ink], colors[soft], NORMAL_TEXT_MIN);
        expect(
          colors[soft].alpha,
          `${label}: ${ink} soft fill is translucent`,
        ).toBe(1);
      }
    }
  }
});

test("selected appearance choices are distinct from unselected ones and keyboard focus is visible", async ({
  page,
}) => {
  await page.goto("/settings?section=appearance");
  const view = appearance(page);

  await view.mode("light").click();
  const selectedBorder = await view
    .mode("light")
    .evaluate((element) => getComputedStyle(element).borderColor);
  const unselectedBorder = await view
    .mode("dark")
    .evaluate((element) => getComputedStyle(element).borderColor);
  expect(selectedBorder).not.toBe(unselectedBorder);

  const selectedSkinBorder = await view
    .skin("tokyo")
    .evaluate((element) => getComputedStyle(element).borderColor);
  const unselectedSkinBorder = await view
    .skin("matcha")
    .evaluate((element) => getComputedStyle(element).borderColor);
  expect(selectedSkinBorder).not.toBe(unselectedSkinBorder);

  // The focus ring (the skin's primary action color) must be discernible on
  // the card surface it sits on.
  const ringContrast = await computedColors(page, ["--ring", "--card"]).then(
    (colors) => contrastRatio(colors["--ring"], colors["--card"]),
  );
  expect(ringContrast).toBeGreaterThanOrEqual(NON_TEXT_MIN);

  // Tab establishes keyboard modality; modifier keys alone do not.
  const textSize = page.getByRole("combobox", {
    name: "Text size",
    exact: true,
  });
  await page.keyboard.press("Tab");
  await textSize.focus();
  const outline = await textSize.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      style: style.outlineStyle,
      width: parseFloat(style.outlineWidth),
    };
  });
  expect(outline.style).not.toBe("none");
  expect(outline.width).toBeGreaterThanOrEqual(2);

  const skinInput = page
    .locator('.skin-option:has(input[value="matcha"]) input')
    .first();
  await skinInput.focus();
  const skinOutline = await skinInput.evaluate((element) => {
    const label = element.closest(".skin-option");
    if (!label) throw new Error("Skin option label missing");
    const style = getComputedStyle(label);
    return {
      style: style.outlineStyle,
      width: parseFloat(style.outlineWidth),
    };
  });
  expect(skinOutline.style).not.toBe("none");
  expect(skinOutline.width).toBeGreaterThanOrEqual(2);
});

test("shared motion tokens are the single authority for timing and easing", async ({
  page,
}) => {
  await page.goto("/settings?section=appearance");
  const tokens = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    const ms = (name: string) => {
      const raw = style.getPropertyValue(name).trim();
      return raw.endsWith("ms") ? parseFloat(raw) : parseFloat(raw) * 1000;
    };
    return {
      durations: Object.fromEntries(
        [
          "--duration-fast",
          "--duration-morph-open",
          "--duration-morph-exit",
          "--duration-navigation",
          "--duration-theme",
          "--duration-loading",
          "--duration-skeleton",
        ].map((name) => [name, ms(name)]),
      ),
      easings: Object.fromEntries(
        [
          "--ease-feedback",
          "--ease-surface",
          "--ease-exit",
          "--ease-spring",
          "--ease-out",
          "--ease-drawer",
          "--ease-morph",
          "--ease-theme",
        ].map((name) => [name, style.getPropertyValue(name).trim()]),
      ),
    };
  });
  expect(tokens.durations).toEqual({
    "--duration-fast": 100,
    "--duration-morph-open": 180,
    "--duration-morph-exit": 120,
    "--duration-navigation": 220,
    "--duration-theme": 200,
    "--duration-loading": 1000,
    "--duration-skeleton": 2000,
  });
  for (const [name, value] of Object.entries(tokens.easings))
    expect(value, `${name} is missing or malformed`).toMatch(
      /^cubic-bezier\([\d.,\s-]+\)$/,
    );
  // Four motion categories, each stated once: feedback is the snappy curve for
  // presses, hovers and small reveals; surface is the fluid deceleration a
  // sheet, drawer, sidebar or page push travels on; exit accelerates away so a
  // closing layer never lingers; theme keeps its own symmetrical cross-fade.
  expect(tokens.easings["--ease-out"]).toBe(tokens.easings["--ease-feedback"]);
  expect(tokens.easings["--ease-morph"]).toBe(tokens.easings["--ease-drawer"]);
  expect(tokens.easings["--ease-drawer"]).toBe(
    tokens.easings["--ease-surface"],
  );
  expect(tokens.easings["--ease-out"]).not.toBe(
    tokens.easings["--ease-drawer"],
  );
  expect(tokens.easings["--ease-exit"]).not.toBe(tokens.easings["--ease-out"]);
  expect(tokens.easings["--ease-theme"]).not.toBe(tokens.easings["--ease-out"]);
});

test("representative shared controls share the feedback timing", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/tests/ui/fixtures/controls.html");
  const feedback = await page.evaluate(() => {
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue("--duration-fast")
      .trim();
    return raw.endsWith("ms") ? parseFloat(raw) : parseFloat(raw) * 1000;
  });
  for (const selector of [
    ".ui-button",
    ".ui-select-trigger",
    ".ui-input-group",
  ]) {
    const durations = await page
      .locator(selector)
      .first()
      .evaluate((el) =>
        getComputedStyle(el)
          .transitionDuration.split(",")
          .map((entry) => entry.trim()),
      );
    for (const duration of durations)
      expect(
        duration.endsWith("s") ? parseFloat(duration) * 1000 : Number.NaN,
        `${selector} uses ${duration} instead of the feedback timing`,
      ).toBeCloseTo(feedback, 1);
  }
});

test("shared overlays enter with the morph-open timing and leave with the exit timing, and a wide dialog takes its own step", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/tests/ui/fixtures/overlays.html?kind=dialog");
  const tokens = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    const ms = (name: string) => {
      const raw = style.getPropertyValue(name).trim();
      return raw.endsWith("ms") ? parseFloat(raw) : parseFloat(raw) * 1000;
    };
    return {
      open: ms("--duration-morph-open"),
      exit: ms("--duration-morph-exit"),
      dialogOpen: ms("--duration-dialog"),
      dialogExit: ms("--duration-dialog-exit"),
    };
  });
  // A wide dialog settles on its own step (design.md Section 3.2): 200ms in
  // on the surface curve and 130ms out on the exit curve. Every other overlay
  // keeps the shared morph-open and exit timing, the dialog a phone draws
  // included, because the dialog motion starts at 768px.
  const wide = (page.viewportSize()?.width ?? 1440) >= 768;
  const step = wide
    ? { open: tokens.dialogOpen, exit: tokens.dialogExit }
    : { open: tokens.open, exit: tokens.exit };

  await page.getByTestId("toggle").click();
  const content = page.locator('[data-slot="dialog-content"]');
  await expect(content).toBeVisible();
  const enterDurations = await content.evaluate((el) =>
    getComputedStyle(el)
      .transitionDuration.split(",")
      .map((entry) => parseFloat(entry.trim()) * 1000),
  );
  for (const duration of enterDurations)
    expect(duration).toBeCloseTo(step.open, 1);

  // Capture the exit style in the page before the surface can unmount.
  const exitDurations = await content.evaluate((element) => {
    const close = element.querySelector<HTMLButtonElement>(
      '[data-slot="dialog-close"]',
    );
    if (!close) throw new Error("Missing dialog close button");
    return new Promise<number[]>((resolve) => {
      const observer = new MutationObserver(() => {
        if (!element.hasAttribute("data-ending-style")) return;
        observer.disconnect();
        resolve(
          getComputedStyle(element)
            .transitionDuration.split(",")
            .map((entry) => parseFloat(entry.trim()) * 1000),
        );
      });
      observer.observe(element, {
        attributes: true,
        attributeFilter: ["data-ending-style"],
      });
      close.click();
    });
  });
  for (const duration of exitDurations)
    expect(duration).toBeCloseTo(step.exit, 1);
});

test("sheet height refits animate with the shared navigation timing", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet presentation");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/tests/ui/fixtures/overlays.html?kind=morph");
  await page.getByTestId("toggle").click();
  const sheet = page.locator('[data-slot="dialog-content"]');
  await expect(sheet).toBeVisible();
  const navigationMs = await page.evaluate(() => {
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue("--duration-navigation")
      .trim();
    return raw.endsWith("ms") ? parseFloat(raw) : parseFloat(raw) * 1000;
  });

  await expect
    .poll(() => sheet.evaluate((element) => element.getAnimations().length))
    .toBe(0);
  // Observe in the page on every frame so RPC scheduling cannot miss a brief
  // refit or mistake the opening transition for the height animation.
  const refit = await sheet.evaluate(async (element, timeoutMs) => {
    await new Promise(requestAnimationFrame);
    const resize = element.querySelector<HTMLButtonElement>(
      '[data-testid="resize"]',
    );
    if (!resize) throw new Error("Missing resize control");
    resize.click();
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      // The refit glides the box's real height; the top bar is never sliced
      // away by a clip mask.
      const animation = element.getAnimations().find((candidate) => {
        const effect = candidate.effect;
        return (
          effect instanceof KeyframeEffect &&
          effect.getKeyframes().some((frame) => frame.height !== undefined)
        );
      });
      const effect = animation?.effect;
      const timing = effect?.getTiming();
      if (
        effect instanceof KeyframeEffect &&
        typeof timing?.duration === "number"
      )
        return {
          duration: timing.duration,
          clips: effect
            .getKeyframes()
            .some((frame) => frame.clipPath !== undefined),
        };
    }
    return null;
  }, navigationMs * 4);
  expect(refit?.duration).toBe(navigationMs);
  expect(refit?.clips, "the refit never slices the top bar").toBe(false);
});

test("reduced motion removes representative control transitions and overlay animation", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/ui/fixtures/controls.html");
  for (const selector of [
    ".ui-button",
    ".ui-select-trigger",
    ".ui-input-group",
  ]) {
    const durations = await page
      .locator(selector)
      .first()
      .evaluate((el) =>
        getComputedStyle(el)
          .transitionDuration.split(",")
          .map((entry) => entry.trim()),
      );
    for (const duration of durations)
      expect(
        duration,
        `${selector} keeps a transition under reduced motion`,
      ).toBe("0s");
  }

  await page.goto("/tests/ui/fixtures/overlays.html?kind=morph");
  await page.getByTestId("toggle").click();
  const sheet = page.locator('[data-slot="dialog-content"]');
  await expect(sheet).toBeVisible();
  await sheet.getByTestId("resize").click();
  await expect(sheet.getByTestId("extra-details")).toBeVisible();
  expect(await sheet.evaluate((el) => el.getAnimations().length)).toBe(0);
});
