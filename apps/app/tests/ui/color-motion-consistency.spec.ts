import { expect, test, type Page } from "@playwright/test";

const SKINS = [
  "threads",
  "indigo",
  "blue",
  "teal",
  "green",
  "brown",
  "orange",
  "pink",
  "purple",
  "slate",
  "black",
] as const;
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
    skin: (name: string) =>
      page.locator(`.color-disc-option:has(input[value="${name}"])`),
    mode: (name: string) => root.locator(`label:has(input[value="${name}"])`),
  };
}

test("all eleven themes keep readable normal, muted, action and status colors in light and dark", async ({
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

      // The wordmark, a graphic, wears the accent in the sidebar and on
      // sign-in.
      for (const surface of ["--sidebar", "--background"] as const) {
        expectContrast(colors["--primary"], colors[surface], NON_TEXT_MIN);
      }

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
  const ink = (name: string) =>
    view.mode(name).evaluate((element) => getComputedStyle(element).color);
  expect(await ink("light")).not.toBe(await ink("dark"));

  // The chosen color carries a ring and a tick, never a tint alone.
  const disc = (name: string) => view.skin(name).locator(".color-disc");
  await expect(disc("threads").locator("svg")).toHaveCount(1);
  await expect(disc("threads")).not.toHaveCSS("box-shadow", "none");
  await expect(disc("green").locator("svg")).toHaveCount(0);
  await expect(disc("green")).toHaveCSS("box-shadow", "none");

  // The focus ring (the skin's primary action color) must be discernible on
  // the card surface it sits on.
  const ringContrast = await computedColors(page, ["--ring", "--card"]).then(
    (colors) => contrastRatio(colors["--ring"], colors["--card"]),
  );
  expect(ringContrast).toBeGreaterThanOrEqual(NON_TEXT_MIN);

  // Tab establishes keyboard modality; modifier keys alone do not.
  const textSize = page.getByRole("button", {
    name: "Increase Text size",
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
    .locator('.color-disc-option:has(input[value="green"]) input')
    .first();
  await skinInput.focus();
  const skinOutline = await skinInput.evaluate((element) => {
    const label = element.closest(".color-disc-option");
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
