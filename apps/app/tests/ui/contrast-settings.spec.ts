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

    await choose(page, "Border contrast", "Standard");
    await expect(root(page)).not.toHaveAttribute("data-border-contrast", /.*/);
    expect(await stored(page, KEYS.borderContrast)).toBeNull();
    expect(await rootToken(page, "--border-w")).toBe("1px");
    expect(await rootToken(page, "--divider-mix")).toBe("65%");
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
