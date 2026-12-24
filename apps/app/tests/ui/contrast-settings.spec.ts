import { expect, test, type Page, type TestInfo } from "@playwright/test";

const KEYS = {
  textSize: "kataria-text-size.v1",
  contrast: "kataria-contrast.v1",
  borderContrast: "kataria-border-contrast.v1",
  contrastColor: "kataria-contrast-color.v1",
} as const;
const MODES = ["light", "dark"] as const;
type Rgb = [number, number, number];

const textSizeTrigger = (page: Page) =>
  page.getByRole("combobox", { name: "Text size", exact: true });
const textSizeValue = (page: Page) =>
  textSizeTrigger(page).locator(".ui-select-value");
const root = (page: Page) => page.locator("html");
const group = (page: Page, name: string) =>
  page.getByRole("group", { name, exact: true });

async function choose(page: Page, groupName: string, option: string) {
  await group(page, groupName)
    .locator("label")
    .filter({ has: page.getByRole("radio", { name: option, exact: true }) })
    .click();
  await expect(
    group(page, groupName).getByRole("radio", { name: option, exact: true }),
  ).toBeChecked();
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
  await expect(textSizeTrigger(page)).toBeVisible();
  if (mode === "dark") await expect(root(page)).toHaveClass(/\bdark\b/);
  else await expect(root(page)).not.toHaveClass(/\bdark\b/);
}

/** The contrast controls moved to their own section in the Settings split. */
async function openContrast(page: Page, mode: (typeof MODES)[number]) {
  await page.emulateMedia({ colorScheme: mode });
  await page.goto("/settings?section=contrast");
  await expect(group(page, "App contrast")).toBeVisible();
  if (mode === "dark") await expect(root(page)).toHaveClass(/\bdark\b/);
  else await expect(root(page)).not.toHaveClass(/\bdark\b/);
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  if (!process.env.KC_UI_SCREENSHOTS) return;
  for (const [part, selector] of [
    ["text-size", ".text-size-row"],
    ["contrast", "section:has(> .contrast-panel)"],
  ] as const) {
    // Each part lives in its own section now; skip what this page lacks.
    const target = page.locator(selector);
    if ((await target.count()) === 0) continue;
    await target.screenshot({
      path: testInfo.outputPath(`${name}-${part}.png`),
    });
  }
}

test("the text size dropdown picks a pixel size and returns to 16 px", async ({
  page,
}) => {
  await page.goto("/settings?section=appearance");
  const trigger = textSizeTrigger(page);
  await expect(textSizeValue(page)).toHaveText("16 px");
  await expect(root(page)).toHaveAttribute("data-text-size", "16");

  await trigger.click();
  await expect(
    page.getByRole("searchbox", { name: "Search options" }),
  ).toHaveCount(0);
  await expect(page.getByRole("option")).toHaveText([
    "12 px",
    "13 px",
    "14 px",
    "15 px",
    "16 px",
    "17 px",
    "18 px",
    "19 px",
    "20 px",
  ]);
  await page.getByRole("option", { name: "18 px", exact: true }).click();
  await expect(textSizeValue(page)).toHaveText("18 px");
  await expect(root(page)).toHaveAttribute("data-text-size", "18");
  await expect(root(page)).toHaveCSS("--text-scale", "1.125");
  expect(await stored(page, KEYS.textSize)).toBe("18");

  await trigger.click();
  await page.getByRole("option", { name: "12 px", exact: true }).click();
  await expect(textSizeValue(page)).toHaveText("12 px");
  await expect(root(page)).toHaveAttribute("data-text-size", "12");
  await expect(root(page)).toHaveCSS("--text-scale", "0.75");
  expect(await stored(page, KEYS.textSize)).toBe("12");

  await trigger.click();
  await page.getByRole("option", { name: "16 px", exact: true }).click();
  await expect(textSizeValue(page)).toHaveText("16 px");
  await expect(root(page)).not.toHaveAttribute("data-text-large", "");
  expect(await stored(page, KEYS.textSize)).toBeNull();
});

for (const mode of MODES) {
  test(`${mode}: App contrast strengthens text, surfaces and edges`, async ({
    page,
  }) => {
    await openContrast(page, mode);
    const standard = await contrastReport(page);

    await choose(page, "App contrast", "High");
    await expect(root(page)).toHaveAttribute("data-contrast", "high");
    expect(await stored(page, KEYS.contrast)).toBe("high");
    const high = await contrastReport(page);
    expect(high.muted).toBeGreaterThan(standard.muted);
    expect(high.secondary).toBeGreaterThan(standard.secondary);
    expect(high.border).toBeGreaterThan(standard.border);
    expect(high.input).toBeGreaterThan(standard.input);
    expect(high.canvas).toBeGreaterThan(standard.canvas);
    expect(high.tokens["--background"]).toEqual(high.tokens["--sidebar"]);

    await choose(page, "App contrast", "Maximum");
    await expect(root(page)).toHaveAttribute("data-contrast", "max");
    const max = await contrastReport(page);
    expect(max.muted).toBeGreaterThan(high.muted);
    expect(max.border).toBeGreaterThan(high.border);
    expect(max.tokens["--ring"]).toEqual(max.tokens["--foreground"]);
    expect(await rootToken(page, "--focus-outline-w")).toBe("2.5px");
    // Muted text keeps comfortable reading contrast at Maximum.
    expect(max.muted).toBeGreaterThan(7);

    await choose(page, "App contrast", "Standard");
    await expect(root(page)).not.toHaveAttribute("data-contrast", /.*/);
    expect(await stored(page, KEYS.contrast)).toBeNull();
    expect((await contrastReport(page)).tokens).toEqual(standard.tokens);
  });

  test(`${mode}: Border contrast steps from Subtle to Bold`, async ({
    page,
  }) => {
    await openContrast(page, mode);
    const levels: Record<string, number> = {};
    levels.standard = (await contrastReport(page)).border;
    for (const [label, value] of [
      ["Subtle", "subtle"],
      ["Strong", "strong"],
      ["Bold", "bold"],
    ] as const) {
      await choose(page, "Border contrast", label);
      await expect(root(page)).toHaveAttribute("data-border-contrast", value);
      expect(await stored(page, KEYS.borderContrast)).toBe(value);
      levels[value] = (await contrastReport(page)).border;
    }
    expect(levels.subtle).toBeLessThan(levels.standard);
    expect(levels.strong).toBeGreaterThan(levels.standard);
    expect(levels.bold).toBeGreaterThan(levels.strong);
    // Non-text edges reach the 3:1 guideline from Bold up.
    expect(levels.bold).toBeGreaterThanOrEqual(3);
    expect(await rootToken(page, "--border-w")).toBe("1.5px");
    expect(await rootToken(page, "--divider-mix")).toBe("100%");
    expect(await rootToken(page, "--resting-outline-w")).toBe("1.5px");

    await choose(page, "Border contrast", "Standard");
    await expect(root(page)).not.toHaveAttribute("data-border-contrast", /.*/);
    expect(await stored(page, KEYS.borderContrast)).toBeNull();
    expect(await rootToken(page, "--border-w")).toBe("1px");
    expect(await rootToken(page, "--divider-mix")).toBe("65%");
  });

  test(`${mode}: control hairlines step up with the contrast settings`, async ({
    page,
  }) => {
    await openContrast(page, mode);
    const edges = () =>
      colors(page, [
        "--control-border",
        "--navigation-control-border",
        "--chip-active-border",
        "--border",
        "--card",
        "--primary",
        "--foreground",
      ]);

    // The selected chip wears a 42% primary mix into the current --border
    // edge, opaque, at every step that does not restate the chip edge.
    const expectChipMix = (
      edge: Record<string, [number, number, number, number]>,
      label: string,
    ) => {
      for (let channel = 0; channel < 3; channel += 1) {
        const expected = Math.round(
          edge["--primary"][channel] * 0.42 + edge["--border"][channel] * 0.58,
        );
        expect(
          Math.abs(edge["--chip-active-border"][channel] - expected),
          `${label} chip edge channel ${channel}`,
        ).toBeLessThanOrEqual(1);
      }
      expect(edge["--chip-active-border"][3], `${label} chip edge`).toBe(255);
    };

    // Resting controls wear the shared opaque --border hairline, and the
    // selected chip mixes 42% primary into that same edge, so one recipe
    // reads the same on every skin in both modes.
    const resting = await edges();
    expect(resting["--control-border"]).toEqual(resting["--border"]);
    expect(resting["--navigation-control-border"]).toEqual(resting["--border"]);
    expect(resting["--control-border"][3]).toBe(255);
    expectChipMix(resting, "resting");

    // High and Maximum step the shared edge up and the control hairlines
    // follow it, and Maximum takes the selected chip all the way to the
    // primary ink.
    for (const level of ["High", "Maximum"] as const) {
      await choose(page, "App contrast", level);
      const stepped = await edges();
      expect(stepped["--control-border"], level).toEqual(stepped["--border"]);
      expect(stepped["--navigation-control-border"], level).toEqual(
        stepped["--border"],
      );
      if (level === "Maximum") {
        expect(stepped["--chip-active-border"]).toEqual(stepped["--primary"]);
      } else {
        expectChipMix(stepped, level);
      }
    }
    await choose(page, "App contrast", "Standard");

    // Bold border contrast lifts the same edges on its own.
    await choose(page, "Border contrast", "Bold");
    const bold = await edges();
    expect(bold["--control-border"]).toEqual(bold["--border"]);
    expect(bold["--navigation-control-border"]).toEqual(bold["--border"]);
    await choose(page, "Border contrast", "Standard");

    // Subtle only weakens the shared edge toward the card and keeps the
    // navigation circles on the control edge.
    await choose(page, "Border contrast", "Subtle");
    const subtle = await edges();
    expect(subtle["--control-border"]).toEqual(subtle["--border"]);
    expect(
      ratio(rgb(subtle["--control-border"]), rgb(subtle["--card"])),
      "Subtle weakens the shared edge toward the card",
    ).toBeLessThan(
      ratio(rgb(resting["--control-border"]), rgb(resting["--card"])),
    );
    expect(subtle["--navigation-control-border"]).toEqual(
      subtle["--control-border"],
    );

    // A Contrast color still wins over Subtle and routes both control edges
    // through the tinted opaque --border, so a weaker edge never falls back to
    // a neutral alpha.
    await choose(page, "Contrast color", "Blue");
    const subtleBlue = await edges();
    for (const name of [
      "--control-border",
      "--navigation-control-border",
    ] as const) {
      expect(subtleBlue[name], name).toEqual(subtleBlue["--border"]);
      expect(subtleBlue[name][3], name).toBe(255);
      expect(subtleBlue[name][2] - subtleBlue[name][0], name).toBeGreaterThan(
        20,
      );
    }

    // High and Maximum outrank Subtle in both modes and keep the opaque edge.
    await choose(page, "App contrast", "High");
    const highSubtle = await edges();
    for (const name of [
      "--control-border",
      "--navigation-control-border",
    ] as const) {
      expect(highSubtle[name], name).toEqual(highSubtle["--border"]);
      expect(highSubtle[name][3], name).toBe(255);
    }
    await choose(page, "App contrast", "Standard");
    await choose(page, "Contrast color", "Default");
    await choose(page, "Border contrast", "Standard");

    // OS high contrast is a foreground floor above every app setting.
    await page.emulateMedia({ colorScheme: mode, contrast: "more" });
    const osContrast = await edges();
    for (const name of [
      "--control-border",
      "--navigation-control-border",
      "--chip-active-border",
    ]) {
      expect(osContrast[name], name).toEqual(osContrast["--foreground"]);
    }
    // The floor also outranks app contrast, which states its chip edge on a
    // (0,2,0) selector that the light root alone could never beat.
    for (const level of ["High", "Maximum"] as const) {
      await choose(page, "App contrast", level);
      const floor = await edges();
      for (const name of [
        "--control-border",
        "--navigation-control-border",
        "--chip-active-border",
      ] as const) {
        expect(floor[name], `${name} at ${level}`).toEqual(
          floor["--foreground"],
        );
      }
    }
    await choose(page, "App contrast", "Standard");
    await page.emulateMedia({ colorScheme: mode, contrast: null });
  });

  test(`${mode}: Contrast color tints edges and the focus ring`, async ({
    page,
  }) => {
    await openContrast(page, mode);
    const standard = await contrastReport(page);
    const swatches = await colors(page, [
      "--contrast-swatch-blue",
      "--contrast-swatch-neutral",
    ]);

    await choose(page, "Contrast color", "Blue");
    await expect(root(page)).toHaveAttribute("data-contrast-color", "blue");
    expect(await stored(page, KEYS.contrastColor)).toBe("blue");
    const blue = await contrastReport(page);
    expect(blue.tokens["--ring"]).toEqual(swatches["--contrast-swatch-blue"]);
    const [r, , b] = blue.tokens["--border"];
    expect(b - r).toBeGreaterThan(20);
    expect(blue.tokens["--border"]).not.toEqual(standard.tokens["--border"]);

    // The tint grows with Border contrast.
    const tint = (value: number[]) => value[2] - value[0];
    await choose(page, "Border contrast", "Bold");
    const bold = await contrastReport(page);
    expect(tint(bold.tokens["--border"])).toBeGreaterThan(
      tint(blue.tokens["--border"]),
    );
    expect(bold.border).toBeGreaterThan(blue.border);

    await choose(page, "Contrast color", "Neutral");
    expect((await contrastReport(page)).tokens["--ring"]).toEqual(
      swatches["--contrast-swatch-neutral"],
    );
    await choose(page, "Contrast color", "Theme");
    const themed = await contrastReport(page);
    expect(themed.tokens["--ring"]).toEqual(themed.tokens["--primary"]);

    // Live skin previews draw their own palette with the same edge rules.
    // The skin tiles live in the Appearance section, so the preview is read
    // there while the color itself is set back in the Contrast section.
    await page.goto("/settings?section=appearance");
    const previewBorder = await page
      .locator('.skin-preview[data-skin="matcha"]')
      .evaluate((element) =>
        getComputedStyle(element).getPropertyValue("--border").trim(),
      );
    await page.goto("/settings?section=contrast");
    await choose(page, "Contrast color", "Default");
    await expect(root(page)).not.toHaveAttribute("data-contrast-color", /.*/);
    expect(await stored(page, KEYS.contrastColor)).toBeNull();
    await page.goto("/settings?section=appearance");
    expect(
      await page
        .locator('.skin-preview[data-skin="matcha"]')
        .evaluate((element) =>
          getComputedStyle(element).getPropertyValue("--border").trim(),
        ),
    ).not.toBe(previewBorder);
  });
}

test("surfaces are solid by default with no Solid surfaces switch", async ({
  page,
}) => {
  await page.goto("/settings?section=contrast");
  // The Solid surfaces switch is gone: solid opaque surfaces are the
  // unconditional default, so no toggle exists to turn them on or off.
  await expect(
    page.getByRole("switch", { name: "Solid surfaces" }),
  ).toHaveCount(0);
  await expect(root(page)).not.toHaveAttribute("data-solid-surfaces", /.*/);
  // No backdrop-filter blur token carries a blur value: every surface is
  // solid and opaque without an opt-in.
  for (const token of [
    "--navigation-control-backdrop-filter",
    "--overlay-backdrop-filter",
    "--popover-backdrop-filter",
    "--phone-header-scroll-backdrop-filter",
  ]) {
    const value = await rootToken(page, token);
    expect(value, `${token} carries no blur`).not.toMatch(/blur\(/);
  }
});

test("contrast choices survive reload and Reset contrast clears them", async ({
  page,
}) => {
  await page.goto("/settings?section=contrast");
  const reset = page.getByRole("button", { name: "Reset contrast" });
  await expect(reset).toBeDisabled();
  await choose(page, "App contrast", "High");
  await choose(page, "Border contrast", "Bold");
  await choose(page, "Contrast color", "Rose");
  await expect(reset).toBeEnabled();

  await page.reload();
  await expect(root(page)).toHaveAttribute("data-contrast", "high");
  await expect(root(page)).toHaveAttribute("data-border-contrast", "bold");
  await expect(root(page)).toHaveAttribute("data-contrast-color", "rose");
  await expect(
    group(page, "App contrast").getByRole("radio", { name: "High" }),
  ).toBeChecked();
  await expect(
    group(page, "Border contrast").getByRole("radio", { name: "Bold" }),
  ).toBeChecked();
  await expect(
    group(page, "Contrast color").getByRole("radio", { name: "Rose" }),
  ).toBeChecked();

  await reset.click();
  for (const name of [
    "data-contrast",
    "data-border-contrast",
    "data-contrast-color",
  ])
    await expect(root(page)).not.toHaveAttribute(name, /.*/);
  for (const key of [KEYS.contrast, KEYS.borderContrast, KEYS.contrastColor])
    expect(await stored(page, key)).toBeNull();
  await expect(reset).toBeDisabled();
  await expect(
    group(page, "App contrast").getByRole("radio", { name: "Standard" }),
  ).toBeChecked();
});

test("saved contrast agrees before paint and after the theme store starts", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/tests/ui/fixtures/contrast.html");
  const cases: {
    saved: Record<string, string | null>;
    expected: Record<string, string | null>;
    bootBackground: string;
  }[] = [
    {
      saved: {
        "kataria-theme": null,
        "kataria-skin.v1": null,
        [KEYS.contrast]: "max",
        [KEYS.borderContrast]: "bold",
        [KEYS.contrastColor]: "primary",
      },
      expected: {
        "data-contrast": "max",
        "data-border-contrast": "bold",
        "data-contrast-color": "primary",
      },
      bootBackground: "var(--background, #eef0f5)",
    },
    {
      saved: {
        "kataria-theme": null,
        "kataria-skin.v1": null,
        [KEYS.contrast]: "standard",
        [KEYS.borderContrast]: "thick",
        [KEYS.contrastColor]: "purple",
      },
      expected: {
        "data-contrast": null,
        "data-border-contrast": null,
        "data-contrast-color": null,
      },
      bootBackground: "var(--background, #f5f6fa)",
    },
    {
      saved: {
        "kataria-theme": null,
        "kataria-skin.v1": null,
        [KEYS.contrast]: "HIGH",
        [KEYS.borderContrast]: "subtle",
        [KEYS.contrastColor]: "default",
      },
      expected: {
        "data-contrast": null,
        "data-border-contrast": "subtle",
        "data-contrast-color": null,
      },
      bootBackground: "var(--background, #f5f6fa)",
    },
    {
      saved: {
        "kataria-theme": "dark",
        "kataria-skin.v1": "matcha",
        [KEYS.contrast]: "high",
        [KEYS.borderContrast]: null,
        [KEYS.contrastColor]: null,
      },
      expected: {
        "data-contrast": "high",
        "data-border-contrast": null,
        "data-contrast-color": null,
      },
      bootBackground: "var(--background, #0a0e0b)",
    },
  ];
  for (const { saved, expected, bootBackground } of cases) {
    await page.evaluate((values) => {
      for (const [key, value] of Object.entries(values)) {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }
    }, saved);
    await page.reload();
    await expect(root(page)).toHaveAttribute("data-theme-ready", "");
    const boot = JSON.parse(
      (await root(page).getAttribute("data-boot")) ?? "{}",
    ) as Record<string, string | null>;
    expect(boot, JSON.stringify(saved)).toEqual(expected);
    await expect(root(page), JSON.stringify(saved)).toHaveAttribute(
      "data-boot-background",
      bootBackground,
    );
    const runtime = await root(page).evaluate(
      (element, names) =>
        Object.fromEntries(
          names.map((name) => [name, element.getAttribute(name)]),
        ),
      Object.keys(expected),
    );
    expect(runtime, JSON.stringify(saved)).toEqual(expected);
  }
});

test("OS high contrast keeps full foreground edges across dark skins and app contrast", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark", contrast: "more" });
  await page.goto("/settings?section=appearance");
  await expect(root(page)).toHaveClass(/\bdark\b/);

  for (const skin of ["matcha", "nord"] as const) {
    await page.locator(`.skin-option:has(input[value="${skin}"])`).click();
    await expect(root(page)).toHaveAttribute("data-skin", skin);
    const skinColors = await colors(page, [
      "--foreground",
      "--border",
      "--input",
    ]);
    expect(skinColors["--border"], skin).toEqual(skinColors["--foreground"]);
    expect(skinColors["--input"], skin).toEqual(skinColors["--foreground"]);
  }

  // The contrast choices live in the Contrast section.
  await page.goto("/settings?section=contrast");
  await choose(page, "App contrast", "High");
  await choose(page, "Border contrast", "Subtle");
  await choose(page, "Contrast color", "Blue");
  const combined = await colors(page, ["--foreground", "--border", "--input"]);
  expect(combined["--border"]).toEqual(combined["--foreground"]);
  expect(combined["--input"]).toEqual(combined["--foreground"]);
});

test("contrast changes sync in both directions between tabs", async ({
  page,
  context,
}) => {
  await page.goto("/settings?section=contrast");
  const other = await context.newPage();
  await other.goto("/settings?section=contrast");
  await choose(page, "App contrast", "High");
  await choose(page, "Border contrast", "Strong");
  await choose(page, "Contrast color", "Green");
  await expect(root(other)).toHaveAttribute("data-contrast", "high");
  await expect(root(other)).toHaveAttribute("data-border-contrast", "strong");
  await expect(root(other)).toHaveAttribute("data-contrast-color", "green");
  await expect(
    group(other, "Contrast color").getByRole("radio", { name: "Green" }),
  ).toBeChecked();

  await other.getByRole("button", { name: "Reset contrast" }).click();
  await expect(root(page)).not.toHaveAttribute("data-contrast", /.*/);
  await expect(root(page)).not.toHaveAttribute("data-border-contrast", /.*/);
  await expect(root(page)).not.toHaveAttribute("data-contrast-color", /.*/);
  await expect(
    group(page, "App contrast").getByRole("radio", { name: "Standard" }),
  ).toBeChecked();
});

test("contrast clicks keep the wide Settings dialog anchored", async ({
  page,
}) => {
  const width = page.viewportSize()?.width ?? 1440;
  test.skip(width < 768, "The wide Settings dialog only exists on desktop");
  await openContrast(page, "dark");
  const dialog = page.locator(".settings-dialog");
  await expect(dialog).toBeVisible();
  // Header bottom must sit flush against the body wrapper (no 20px dialog-body flex gap).
  const flushCheck = await page.evaluate(() => {
    const header = document.querySelector(".settings-dialog-header");
    const body = document.querySelector(".settings-dialog-body");
    const nav = document.querySelector(".settings-dialog-navigation");
    const pane = document.querySelector(".settings-dialog-pane");
    if (!header || !body || !nav || !pane)
      throw new Error("Settings dialog layout missing");
    const hBottom = header.getBoundingClientRect().bottom;
    return {
      bodyGap: Math.abs(body.getBoundingClientRect().top - hBottom),
      navGap: Math.abs(nav.getBoundingClientRect().top - hBottom),
      paneGap: Math.abs(pane.getBoundingClientRect().top - hBottom),
    };
  });
  expect(flushCheck.bodyGap).toBeLessThanOrEqual(1);
  expect(flushCheck.navGap).toBeLessThanOrEqual(1);
  expect(flushCheck.paneGap).toBeLessThanOrEqual(1);
  // Scroll the pane down to the Contrast section, like a user reaching it.
  await page.locator(".contrast-panel").scrollIntoViewIfNeeded();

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
        panel: box(document.querySelector(".contrast-panel")),
      };
    });

  for (const [groupName, option] of [
    ["App contrast", "High"],
    ["Border contrast", "Strong"],
    ["Contrast color", "Blue"],
  ] as const) {
    await choose(page, groupName, option);
    const state = await anchored();
    // Pin the position: relative fix directly: every hidden contrast radio
    // must treat its own label as the offsetParent, not the positioned
    // .settings-dialog shell, so focus cannot hand the shell a scroll
    // offset even if overflow: clip keeps scrollTop at 0.
    const inputsOwnedByLabel = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll<HTMLInputElement>(
          ".contrast-choice input, .contrast-color-option input",
        ),
      ).map((input) => input.offsetParent === input.closest("label")),
    );
    expect(
      inputsOwnedByLabel.length,
      "contrast radios present",
    ).toBeGreaterThan(0);
    expect(inputsOwnedByLabel).not.toContain(false);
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

test.describe("mode motion", () => {
  test.use({ reducedMotion: "no-preference" });

  test("Light and Dark still crossfade with a contrast combination", async ({
    page,
  }) => {
    // The contrast combination is set in the Contrast section...
    await openContrast(page, "light");
    await choose(page, "App contrast", "High");
    await choose(page, "Border contrast", "Bold");
    await choose(page, "Contrast color", "Blue");

    // ...while the mode tiles it interpolates between live in Appearance.
    await page.goto("/settings?section=appearance");
    const modes = page.locator(
      '.mode-options:has(input[name="appearance-mode"])',
    );
    await modes.locator('label:has(input[value="light"])').click();

    const sampleTransition = async (targetMode: "light" | "dark") =>
      modes.evaluate(async (group, nextMode) => {
        const html = document.documentElement;
        const target = group.querySelector<HTMLLabelElement>(
          `label:has(input[value="${nextMode}"])`,
        );
        if (!target) throw new Error(`${nextMode} option missing`);
        const read = (token: string) =>
          getComputedStyle(html).getPropertyValue(token).trim();
        const toRgba = (token: string): [number, number, number, number] => {
          const probe = document.createElement("div");
          probe.style.display = "none";
          probe.style.color = `var(${token})`;
          document.body.append(probe);
          const ctx = document.createElement("canvas").getContext("2d");
          if (!ctx) throw new Error("2D canvas is unavailable");
          ctx.fillStyle = getComputedStyle(probe).color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
          probe.remove();
          return [r, g, b, a];
        };
        const before = read("--border");
        target.click();
        const active = html.hasAttribute("data-mode-transition");
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const viewTransition = document
          .getAnimations()
          .some(
            (animation) =>
              animation.effect instanceof KeyframeEffect &&
              animation.effect.pseudoElement === "::view-transition-new(root)",
          );
        return {
          before,
          active,
          viewTransition,
          landedBorder: read("--border"),
          landedMuted: toRgba("--muted-foreground"),
        };
      }, targetMode);

    const highToDark = await sampleTransition("dark");
    expect(highToDark.active).toBe(true);
    expect(highToDark.viewTransition).toBe(true);
    await expect(root(page)).not.toHaveAttribute("data-mode-transition", "");
    await expect(root(page)).toHaveClass(/\bdark\b/);

    // The crossfade lands on the true destination canvas and text colors.
    const landedBorder = await rootToken(page, "--border");
    const landedMuted = (await colors(page, ["--muted-foreground"]))[
      "--muted-foreground"
    ];
    expect(landedBorder).not.toBe(highToDark.before);
    expect(highToDark.landedBorder).toBe(landedBorder);
    expect(highToDark.landedMuted).toEqual(landedMuted);
    await page.reload();
    await expect(root(page)).toHaveClass(/\bdark\b/);
    expect(await rootToken(page, "--border")).toBe(landedBorder);
    expect(
      (await colors(page, ["--muted-foreground"]))["--muted-foreground"],
    ).toEqual(landedMuted);

    // Maximum contrast switching dark -> light also lands on the true
    // destination --muted-foreground with no snap after cleanup.
    await page.goto("/settings?section=contrast");
    await choose(page, "App contrast", "Maximum");
    await page.goto("/settings?section=appearance");
    const maxToLight = await sampleTransition("light");
    expect(maxToLight.active).toBe(true);
    expect(maxToLight.viewTransition).toBe(true);
    await expect(root(page)).not.toHaveAttribute("data-mode-transition", "");
    await expect(root(page)).not.toHaveClass(/\bdark\b/);
    expect(maxToLight.landedMuted).toEqual(
      (await colors(page, ["--muted-foreground"]))["--muted-foreground"],
    );
  });
});

test("Appearance fits at 320px with 20 px text and Maximum contrast", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openAppearance(page, "light");
  await textSizeTrigger(page).click();
  await page.getByRole("option", { name: "20 px", exact: true }).click();
  await page.goto("/settings?section=contrast");
  await choose(page, "App contrast", "Maximum");
  await choose(page, "Border contrast", "Bold");
  await page.goto("/settings?section=appearance");
  // The Settings route mounts lazily after load, so wait for the control
  // before measuring it instead of racing the bootstrap.
  await expect(page.locator(".text-size-row")).toBeVisible();

  const layout = await page.evaluate(() => {
    const html = document.documentElement;
    const control = document.querySelector<HTMLElement>(".text-size-row");
    if (!control) throw new Error("Text size control missing");
    const select = control.querySelector<HTMLElement>(".text-size-select");
    const controlBox = control.getBoundingClientRect();
    const selectBox = select?.getBoundingClientRect();
    return {
      pageOverflow: html.scrollWidth - html.clientWidth,
      controlOverflow: control.scrollWidth - control.clientWidth,
      outside:
        selectBox &&
        (selectBox.left < controlBox.left - 1 ||
          selectBox.right > controlBox.right + 1)
          ? [select?.textContent]
          : [],
    };
  });
  expect(layout.pageOverflow).toBeLessThanOrEqual(0);
  expect(layout.controlOverflow).toBeLessThanOrEqual(1);
  expect(layout.outside).toEqual([]);
});

for (const mode of MODES) {
  test(`${mode}: Appearance fits without horizontal overflow at 16 px and 20 px`, async ({
    page,
  }, testInfo) => {
    await openAppearance(page, mode);
    for (const size of [16, 20]) {
      await page.evaluate(
        ({ key, value }) => {
          if (value === 16) localStorage.removeItem(key);
          else localStorage.setItem(key, String(value));
        },
        { key: KEYS.textSize, value: size },
      );
      await page.goto("/settings?section=appearance");
      await expect(textSizeValue(page)).toHaveText(`${size} px`);
      await shot(page, testInfo, `${mode}-${size}-default`);

      // The strong combination is set in the Contrast section.
      await page.goto("/settings?section=contrast");
      await shot(page, testInfo, `${mode}-${size}-default`);
      await choose(page, "App contrast", "Maximum");
      await choose(page, "Border contrast", "Strong");
      await choose(page, "Contrast color", "Amber");

      // The Contrast pane must fit the combination...
      const contrastOverflow = await page.evaluate(() => {
        const html = document.documentElement;
        const selectors = [
          ".appearance-section",
          ".contrast-panel",
          ".contrast-choices",
          ".contrast-colors",
          ".contrast-switch-row",
        ];
        const elements = selectors.flatMap((selector) => [
          ...document.querySelectorAll<HTMLElement>(selector),
        ]);
        const panel = document.querySelector(".contrast-panel");
        const panelBox = panel?.getBoundingClientRect();
        const outside = [
          ...document.querySelectorAll<HTMLElement>(
            ".contrast-choice, .contrast-color-option, .appearance-switch",
          ),
        ].filter((element) => {
          const box = element.getBoundingClientRect();
          return (
            !panelBox ||
            (element.closest(".contrast-panel") &&
              (box.left < panelBox.left - 1 || box.right > panelBox.right + 1))
          );
        });
        return {
          page: html.scrollWidth - html.clientWidth,
          clipped: elements
            .filter((element) => element.scrollWidth > element.clientWidth + 1)
            .map((element) => element.className),
          outside: outside.map((element) => element.className),
        };
      });
      expect(
        contrastOverflow.page,
        `${mode} ${size}px contrast`,
      ).toBeLessThanOrEqual(0);
      expect(contrastOverflow.clipped, `${mode} ${size}px contrast`).toEqual(
        [],
      );
      expect(contrastOverflow.outside, `${mode} ${size}px contrast`).toEqual(
        [],
      );

      const width = page.viewportSize()?.width ?? 1280;
      if (width < 768) {
        for (const target of [
          page.locator(".contrast-color-option").first(),
          page.locator(".contrast-choice").first(),
        ]) {
          const box = await target.boundingBox();
          expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        }
      }
      await shot(page, testInfo, `${mode}-${size}-strong`);

      // ...and the Appearance pane must fit it at the same text size.
      await page.goto("/settings?section=appearance");
      // Wait out the lazy Settings mount before measuring the pane.
      await expect(page.locator(".text-size-row")).toBeVisible();
      const appearanceOverflow = await page.evaluate(() => {
        const html = document.documentElement;
        const selectors = [
          ".appearance-section",
          ".text-size-row",
          ".text-size-select",
        ];
        const elements = selectors.flatMap((selector) => [
          ...document.querySelectorAll<HTMLElement>(selector),
        ]);
        return {
          page: html.scrollWidth - html.clientWidth,
          clipped: elements
            .filter((element) => element.scrollWidth > element.clientWidth + 1)
            .map((element) => element.className),
        };
      });
      expect(
        appearanceOverflow.page,
        `${mode} ${size}px appearance`,
      ).toBeLessThanOrEqual(0);
      expect(
        appearanceOverflow.clipped,
        `${mode} ${size}px appearance`,
      ).toEqual([]);
      if (width < 768) {
        const box = await textSizeTrigger(page).boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await shot(page, testInfo, `${mode}-${size}-strong`);

      await page.goto("/settings?section=contrast");
      await page.getByRole("button", { name: "Reset contrast" }).click();
    }
  });
}

/** The bytes one computed colour paints, read through a 1px canvas. */
async function paintBytes(page: Page, color: string) {
  return page.evaluate((value) => {
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("2D canvas is unavailable");
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data);
  }, color);
}

const SKINS = ["tokyo", "solar-blue", "matcha", "nord", "graphite"] as const;

test("a board column link clears its floor on every skin at High and Maximum contrast", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Phone overview keeps one list with section chips");
  // The column tray is a muted fill, so both contrast steps deepen the surface
  // a link sits on. Link ink follows the ring's stepped shade there, which
  // keeps every skin at 4.5:1 on its own tray instead of 4.34:1 on the
  // tightest one.
  await page.emulateMedia({ colorScheme: "light" });
  for (const skin of SKINS) {
    const inks: Record<string, string> = {};
    for (const level of ["Standard", "High", "Maximum"] as const) {
      await page.goto("/");
      await page.evaluate(
        ({ skin, level }) => {
          localStorage.setItem("kataria-skin.v1", skin);
          localStorage.removeItem("kataria-theme");
          if (level === "Standard")
            localStorage.removeItem("kataria-contrast.v1");
          else
            localStorage.setItem(
              "kataria-contrast.v1",
              level === "High" ? "high" : "max",
            );
        },
        { skin, level },
      );
      await page.reload();
      const link = page.locator(".register-board-see-all").first();
      await expect(link).toBeVisible();
      const column = page.locator(".register-board-column").first();
      await expect(column).toBeVisible();
      const ink = await link.evaluate(
        (element) => getComputedStyle(element).color,
      );
      const surface = await column.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      );
      const measured = ratio(
        rgb(await paintBytes(page, ink)),
        rgb(await paintBytes(page, surface)),
      );
      expect(
        measured,
        `${skin} link on its own board column at ${level} contrast`,
      ).toBeGreaterThanOrEqual(4.5);
      inks[level] = ink;
    }
    // The link ink is the stepped shade, not the raw primary, at both steps.
    expect(inks.High, `${skin} link ink steps at High contrast`).not.toBe(
      inks.Standard,
    );
    expect(inks.Maximum, `${skin} link ink steps at Maximum contrast`).not.toBe(
      inks.Standard,
    );
  }
});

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
      localStorage.setItem("kataria-skin.v1", name);
      localStorage.setItem("kataria-contrast.v1", "max");
      localStorage.removeItem("kataria-theme");
    }, skin);
    await page.reload();
    await expect(textSizeTrigger(page)).toBeVisible();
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
