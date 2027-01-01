import { expect, test, type Page, type TestInfo } from "@playwright/test";

const KEYS = {
  textSize: "threads-text-size.v1",
  contrast: "threads-contrast.v1",
} as const;
const MODES = ["light", "dark"] as const;
type Rgb = [number, number, number];

const stepper = (page: Page, name: string) =>
  page.getByRole("group", { name, exact: true });
const value = (page: Page, name: string) =>
  stepper(page, name).getByRole("status");
const root = (page: Page) => page.locator("html");
/** Presses plus or minus until the setting reads `percent`. */
async function setPercent(page: Page, name: string, percent: number) {
  const read = async () =>
    Number.parseInt((await value(page, name).textContent()) ?? "", 10);
  for (let from = await read(); from !== percent; from = await read()) {
    await stepper(page, name)
      .getByRole("button", {
        name: `${from < percent ? "Increase" : "Decrease"} ${name}`,
      })
      .click();
    await expect(value(page, name)).not.toHaveText(`${from}%`);
  }
}

const stored = (page: Page, key: string) =>
  page.evaluate((name) => localStorage.getItem(name), key);

/** Resolves root tokens to sRGB bytes through a 1px canvas. */
async function colors(page: Page, tokens: readonly string[]) {
  return page.evaluate((names) => {
    const probe = document.createElement("div");
    probe.style.display = "none";
    document.body.append(probe);
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("2D canvas is unavailable");
    const result: Record<string, [number, number, number, number]> = {};
    for (const name of names) {
      probe.style.color = `var(${name})`;
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = getComputedStyle(probe).color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      result[name] = [r, g, b, a];
    }
    probe.remove();
    return result;
  }, tokens);
}

function luminance([r, g, b]: Rgb) {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function ratio(a: Rgb, b: Rgb) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
const rgb = (value: number[]): Rgb => [value[0], value[1], value[2]];

async function contrastReport(page: Page) {
  const tokens = await colors(page, [
    "--foreground",
    "--secondary-foreground",
    "--muted-foreground",
    "--background",
    "--card",
    "--border",
    "--input",
    "--sidebar",
    "--ring",
    "--primary",
  ]);
  return {
    tokens,
    muted: ratio(
      rgb(tokens["--muted-foreground"]),
      rgb(tokens["--background"]),
    ),
    secondary: ratio(
      rgb(tokens["--secondary-foreground"]),
      rgb(tokens["--background"]),
    ),
    border: ratio(rgb(tokens["--border"]), rgb(tokens["--card"])),
    input: ratio(rgb(tokens["--input"]), rgb(tokens["--card"])),
    canvas: ratio(rgb(tokens["--background"]), rgb(tokens["--card"])),
  };
}

const rootToken = (page: Page, name: string) =>
  page.evaluate(
    (token) =>
      getComputedStyle(document.documentElement).getPropertyValue(token).trim(),
    name,
  );

async function openAppearance(page: Page, mode: (typeof MODES)[number]) {
  await page.emulateMedia({ colorScheme: mode });
  await page.goto("/settings?section=appearance");
  await expect(stepper(page, "Text size")).toBeVisible();
  if (mode === "dark") await expect(root(page)).toHaveClass(/\bdark\b/);
  else await expect(root(page)).not.toHaveClass(/\bdark\b/);
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  if (!process.env.KC_UI_SCREENSHOTS) return;
  await page
    .locator(".settings-group")
    .screenshot({ path: testInfo.outputPath(`${name}.png`) });
}

for (const mode of MODES) {
  test(`${mode}: Contrast moves text, edges, fields and surfaces together`, async ({
    page,
  }) => {
    await openAppearance(page, mode);
    const standard = await contrastReport(page);
    let last = standard;
    for (const percent of [125, 150, 175, 200]) {
      await setPercent(page, "Contrast", percent);
      await expect(root(page)).toHaveAttribute(
        "data-contrast",
        percent === 200 ? "max" : "high",
      );
      expect(await stored(page, KEYS.contrast)).toBe(String(percent));
      const next = await contrastReport(page);
      for (const part of ["secondary", "border", "input"] as const)
        expect(next[part], `${part} at ${percent}`).toBeGreaterThan(last[part]);
      expect(next.muted, `muted at ${percent}`).toBeGreaterThan(last.muted);
      expect(next.tokens["--background"], "the page tone deepens").not.toEqual(
        standard.tokens["--background"],
      );
      last = next;
    }
    // Full contrast: strong lines, the ink as focus ring, a thicker outline.
    expect(last.border).toBeGreaterThanOrEqual(3);
    expect(last.muted).toBeGreaterThan(7);
    expect(last.tokens["--ring"]).toEqual(last.tokens["--foreground"]);
    expect(await rootToken(page, "--border-w")).toBe("1.5px");
    expect(await rootToken(page, "--focus-outline-w")).toBe("2.5px");

    // Below 100 only the edges go quieter; text never loses contrast.
    await setPercent(page, "Contrast", 50);
    await expect(root(page)).not.toHaveAttribute("data-contrast", /.*/);
    const soft = await contrastReport(page);
    expect(soft.border).toBeLessThan(standard.border);
    expect(soft.input).toBeLessThan(standard.input);
    expect(soft.muted).toBe(standard.muted);

    await setPercent(page, "Contrast", 100);
    expect(await stored(page, KEYS.contrast)).toBeNull();
    expect((await contrastReport(page)).tokens).toEqual(standard.tokens);
  });
}

test("every theme shares one neutral base and changes only the accent and the light sidebar", async ({
  page,
}) => {
  const neutral = [
    "--background",
    "--card",
    "--popover",
    "--muted",
    "--border",
    "--input",
    "--foreground",
    "--muted-foreground",
  ];
  for (const mode of MODES) {
    await openAppearance(page, mode);
    const accents = new Set<string>();
    const sidebars = new Set<string>();
    let base: Awaited<ReturnType<typeof colors>> | null = null;
    for (const skin of SKINS) {
      await page
        .locator(`.color-disc-option:has(input[value="${skin}"])`)
        .click();
      await expect(root(page)).toHaveAttribute("data-skin", skin);
      const tokens = await colors(page, neutral);
      base ??= tokens;
      expect(tokens, `${mode} ${skin}`).toEqual(base);
      sidebars.add(
        JSON.stringify((await colors(page, ["--sidebar"]))["--sidebar"]),
      );
      accents.add(
        JSON.stringify((await colors(page, ["--accent"]))["--accent"]),
      );
    }
    expect(accents.size, mode).toBe(SKINS.length);
    // Light rails wear a soft shade of the theme; dark ones are plain black.
    expect(sidebars.size, mode).toBe(mode === "light" ? SKINS.length : 1);
    if (mode === "light" || !base) continue;
    // Dark is black: no surface leans toward any hue.
    for (const name of ["--background", "--card", "--popover"]) {
      const [red, green, blue] = base[name];
      expect(
        Math.max(red, green, blue) - Math.min(red, green, blue),
        name,
      ).toBeLessThanOrEqual(3);
      expect(Math.max(red, green, blue), name).toBeLessThanOrEqual(48);
    }
  }
});

test("contrast survives a reload", async ({ page }) => {
  await page.goto("/settings?section=appearance");
  await setPercent(page, "Contrast", 150);
  await page.reload();
  await expect(root(page)).toHaveAttribute("data-contrast", "high");
  await expect(value(page, "Contrast")).toHaveText("150%");
  // The end keeps focus and simply stops.
  await setPercent(page, "Contrast", 200);
  const more = stepper(page, "Contrast").getByRole("button", {
    name: "Increase Contrast",
  });
  await expect(more).toHaveAttribute("aria-disabled", "true");
  await more.press("Enter");
  await expect(more).toBeFocused();
  await expect(value(page, "Contrast")).toHaveText("200%");
});

test("saved contrast agrees before paint and after the theme store starts", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/tests/ui/fixtures/contrast.html");
  for (const [mode, contrast, attribute, level, background] of [
    [null, "200", "max", "1", "#ededf0"],
    [null, "110", null, "0", "#f5f5f7"],
    [null, "50", null, "-0.5", "#f5f5f7"],
    ["dark", "125", "high", "0.25", "#000000"],
    ["dark", null, null, "0", "#0a0a0b"],
  ] as const) {
    await page.evaluate(
      ([theme, saved]) => {
        localStorage.clear();
        if (theme) localStorage.setItem("threads-theme", theme);
        if (saved) localStorage.setItem("threads-contrast.v1", saved);
      },
      [mode, contrast] as const,
    );
    await page.reload();
    const label = `${mode} ${contrast}`;
    await expect(root(page)).toHaveAttribute("data-theme-ready", "");
    expect(
      JSON.parse((await root(page).getAttribute("data-boot")) ?? "{}"),
      label,
    ).toEqual({ contrast: attribute, level });
    await expect(root(page), label).toHaveAttribute(
      "data-boot-background",
      `var(--background, ${background})`,
    );
    expect(
      await root(page).evaluate((element) => ({
        contrast: element.getAttribute("data-contrast"),
        level: element.style.getPropertyValue("--contrast-level"),
      })),
      label,
    ).toEqual({ contrast: attribute, level });
  }
});

test("OS high contrast keeps full foreground edges across dark skins and app contrast", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark", contrast: "more" });
  await page.goto("/settings?section=appearance");
  await expect(root(page)).toHaveClass(/\bdark\b/);

  for (const skin of ["green", "slate"] as const) {
    await page
      .locator(`.color-disc-option:has(input[value="${skin}"])`)
      .click();
    await expect(root(page)).toHaveAttribute("data-skin", skin);
    const skinColors = await colors(page, [
      "--foreground",
      "--border",
      "--input",
    ]);
    expect(skinColors["--border"], skin).toEqual(skinColors["--foreground"]);
    expect(skinColors["--input"], skin).toEqual(skinColors["--foreground"]);
  }

  await page.goto("/settings?section=appearance");
  await setPercent(page, "Contrast", 150);
  const combined = await colors(page, ["--foreground", "--border", "--input"]);
  expect(combined["--border"]).toEqual(combined["--foreground"]);
  expect(combined["--input"]).toEqual(combined["--foreground"]);
});

test("contrast changes sync in both directions between tabs", async ({
  page,
  context,
}) => {
  await page.goto("/settings?section=appearance");
  const other = await context.newPage();
  await other.goto("/settings?section=appearance");
  await setPercent(page, "Contrast", 150);
  await expect(root(other)).toHaveAttribute("data-contrast", "high");
  await expect(value(other, "Contrast")).toHaveText("150%");
  await setPercent(other, "Contrast", 100);
  await expect(root(page)).not.toHaveAttribute("data-contrast", /.*/);
  await expect(value(page, "Contrast")).toHaveText("100%");
});

test("contrast changes keep the wide Settings dialog anchored", async ({
  page,
}) => {
  const width = page.viewportSize()?.width ?? 1440;
  test.skip(width < 768, "The wide Settings dialog only exists on desktop");
  await openAppearance(page, "dark");
  const dialog = page.locator(".settings-dialog");
  await expect(dialog).toBeVisible();
  // Scroll the pane down to the Contrast section, like a user reaching it.
  await page.locator("#setting-contrast").scrollIntoViewIfNeeded();

  // The header, its "Settings" heading and the Contrast panel must stay
  // inside the fixed dialog shell, which itself must never scroll away.
  const anchored = () =>
    page.evaluate(() => {
      const box = (element: Element | null) => {
        if (!element) throw new Error("Settings dialog element missing");
        const { top, bottom } = element.getBoundingClientRect();
        return { top, bottom };
      };
      const shell = document.querySelector<HTMLElement>(".settings-dialog");
      if (!shell) throw new Error("Wide settings dialog missing");
      return {
        scrollTop: shell.scrollTop,
        scrollLeft: shell.scrollLeft,
        dialog: box(shell),
        header: box(document.querySelector(".settings-dialog-header")),
        heading: box(
          document.querySelector(
            '.settings-dialog-header [data-slot="dialog-title"]',
          ),
        ),
        panel: box(document.querySelector("#setting-contrast")),
      };
    });

  for (const change of [
    () => setPercent(page, "Contrast", 150),
    () => setPercent(page, "Contrast", 50),
  ]) {
    await change();
    const state = await anchored();
    // Focusing the hidden radio must never program the fixed dialog shell to
    // scroll itself into its own blank overflow space.
    expect(state.scrollTop).toBe(0);
    expect(state.scrollLeft).toBe(0);
    expect(state.header.top).toBeGreaterThanOrEqual(state.dialog.top);
    expect(state.header.bottom).toBeLessThanOrEqual(state.dialog.bottom);
    expect(state.heading.top).toBeGreaterThanOrEqual(state.dialog.top);
    expect(state.heading.bottom).toBeLessThanOrEqual(state.dialog.bottom);
    // The Contrast panel stays visibly intersecting the dialog.
    expect(state.panel.bottom).toBeGreaterThan(state.dialog.top);
    expect(state.panel.top).toBeLessThan(state.dialog.bottom);
  }
});

/** Every Appearance control stays inside its card and is easy to tap. */
async function expectAppearanceFits(page: Page, label: string) {
  const layout = await page.evaluate(() => {
    const html = document.documentElement;
    const outside: string[] = [];
    for (const card of document.querySelectorAll<HTMLElement>(
      ".settings-group .settings-list",
    )) {
      const box = card.getBoundingClientRect();
      for (const element of card.querySelectorAll<HTMLElement>(
        ".settings-row, .mode-option, .color-disc-option, .ui-stepper",
      )) {
        const { left, right } = element.getBoundingClientRect();
        if (left < box.left - 1 || right > box.right + 1)
          outside.push(element.className);
        if (element.scrollWidth > element.clientWidth + 1)
          outside.push(`${element.className} clips`);
      }
    }
    return { page: html.scrollWidth - html.clientWidth, outside };
  });
  expect(layout.page, label).toBeLessThanOrEqual(0);
  expect(layout.outside, label).toEqual([]);
  if ((page.viewportSize()?.width ?? 1280) >= 768) return;
  for (const selector of [
    ".mode-option",
    ".color-disc-option",
    ".ui-stepper-button",
  ]) {
    const box = await page.locator(selector).first().boundingBox();
    expect(box?.height ?? 0, `${label} ${selector}`).toBeGreaterThanOrEqual(44);
  }
}

test("Appearance fits at 320px with 20 px text and full contrast", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(
    ([textSize, contrast]) => {
      localStorage.setItem(textSize, "20");
      localStorage.setItem(contrast, "200");
    },
    [KEYS.textSize, KEYS.contrast] as const,
  );
  await openAppearance(page, "light");
  await expectAppearanceFits(page, "320px");
});

for (const mode of MODES) {
  test(`${mode}: Appearance fits without horizontal overflow at 16 px and 20 px`, async ({
    page,
  }, testInfo) => {
    for (const size of [16, 20]) {
      await openAppearance(page, mode);
      await page.evaluate(
        ({ key, size }) => localStorage.setItem(key, String(size)),
        { key: KEYS.textSize, size },
      );
      await page.reload();
      await expect(value(page, "Text size")).toHaveText(String(size));
      await expectAppearanceFits(page, `${mode} ${size}px`);
      await shot(page, testInfo, `${mode}-${size}-default`);
      await setPercent(page, "Contrast", 200);
      await expectAppearanceFits(page, `${mode} ${size}px strong`);
      await shot(page, testInfo, `${mode}-${size}-strong`);
      await setPercent(page, "Contrast", 100);
    }
  });
}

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

/** The five status inks and the soft fill each one sits on. */
const STATUS_PAIRS = [
  ["destructive", "--destructive", "--destructive-soft"],
  ["success", "--success", "--success-soft"],
  ["warning", "--warning", "--warning-soft"],
  ["info", "--info", "--info-soft"],
  ["update", "--update", "--update-soft"],
] as const;

test("every dark status ink clears 6:1 on its soft fill at Maximum contrast on all skins", async ({
  page,
}) => {
  // Maximum contrast thins each dark soft fill to a 6 percent tint of its own
  // ink, and lifts the destructive and update inks toward white. The pair is
  // what a badge paints, so the pair is what has to clear the floor: the ink on
  // the card is a different, easier reading and never substitutes for it.
  await page.emulateMedia({ colorScheme: "dark" });
  for (const skin of SKINS) {
    await page.goto("/settings?section=appearance");
    await page.evaluate((name) => {
      localStorage.setItem("threads-skin.v1", name);
      localStorage.setItem("threads-contrast.v1", "200");
      localStorage.removeItem("threads-theme");
    }, skin);
    await page.reload();
    await expect(stepper(page, "Text size")).toBeVisible();
    await expect(root(page)).toHaveClass(/\bdark\b/);
    await expect(root(page)).toHaveAttribute("data-skin", skin);
    await expect(root(page)).toHaveAttribute("data-contrast", "max");
    const tokens = await colors(
      page,
      STATUS_PAIRS.flatMap(([, ink, fill]) => [ink, fill]),
    );
    for (const [status, ink, fill] of STATUS_PAIRS) {
      const measured = ratio(rgb(tokens[ink]), rgb(tokens[fill]));
      expect(
        measured,
        `${skin} ${status} ink on its own soft fill at Maximum contrast`,
      ).toBeGreaterThanOrEqual(6);
    }
  }
});
