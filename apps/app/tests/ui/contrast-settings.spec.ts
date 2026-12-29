import { expect, test, type Page, type TestInfo } from "@playwright/test";

const KEYS = {
  textSize: "threads-text-size.v1",
  contrast: "threads-contrast.v1",
  borderContrast: "threads-border-contrast.v1",
  contrastColor: "threads-contrast-color.v1",
} as const;
const MODES = ["light", "dark"] as const;
type Rgb = [number, number, number];

const stepper = (page: Page, name: string) =>
  page.getByRole("group", { name, exact: true });
const value = (page: Page, name: string) =>
  stepper(page, name).getByRole("status");
const root = (page: Page) => page.locator("html");
const contrastColors = (page: Page) =>
  page.getByRole("radiogroup", { name: "Contrast color", exact: true });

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

async function chooseColor(page: Page, option: string) {
  const radio = page.getByRole("radio", { name: option, exact: true });
  await contrastColors(page).locator("label").filter({ has: radio }).click();
  await expect(radio).toBeChecked();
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
    .locator(".settings-stack")
    .screenshot({ path: testInfo.outputPath(`${name}.png`) });
}

for (const mode of MODES) {
  test(`${mode}: App contrast strengthens text, surfaces and edges`, async ({
    page,
  }) => {
    await openAppearance(page, mode);
    const standard = await contrastReport(page);

    await setPercent(page, "App contrast", 150);
    await expect(root(page)).toHaveAttribute("data-contrast", "high");
    expect(await stored(page, KEYS.contrast)).toBe("150");
    const high = await contrastReport(page);
    expect(high.muted).toBeGreaterThan(standard.muted);
    expect(high.secondary).toBeGreaterThan(standard.secondary);
    expect(high.border).toBeGreaterThan(standard.border);
    expect(high.input).toBeGreaterThan(standard.input);
    expect(high.canvas).toBeGreaterThan(standard.canvas);
    expect(high.tokens["--background"]).toEqual(high.tokens["--sidebar"]);

    await setPercent(page, "App contrast", 200);
    await expect(root(page)).toHaveAttribute("data-contrast", "max");
    const max = await contrastReport(page);
    expect(max.muted).toBeGreaterThan(high.muted);
    expect(max.border).toBeGreaterThan(high.border);
    expect(max.tokens["--ring"]).toEqual(max.tokens["--foreground"]);
    expect(await rootToken(page, "--focus-outline-w")).toBe("2.5px");
    // Muted text keeps comfortable reading contrast at Maximum.
    expect(max.muted).toBeGreaterThan(7);

    await setPercent(page, "App contrast", 100);
    await expect(root(page)).not.toHaveAttribute("data-contrast", /.*/);
    expect(await stored(page, KEYS.contrast)).toBeNull();
    expect((await contrastReport(page)).tokens).toEqual(standard.tokens);
  });

  test(`${mode}: Border contrast steps from 50 to 200 percent`, async ({
    page,
  }) => {
    await openAppearance(page, mode);
    const levels: Record<string, number> = {};
    levels.standard = (await contrastReport(page)).border;
    for (const [percent, band] of [
      [50, "subtle"],
      [150, "strong"],
      [200, "bold"],
    ] as const) {
      await setPercent(page, "Border contrast", percent);
      await expect(root(page)).toHaveAttribute("data-border-contrast", band);
      expect(await stored(page, KEYS.borderContrast)).toBe(String(percent));
      levels[band] = (await contrastReport(page)).border;
    }
    expect(levels.subtle).toBeLessThan(levels.standard);
    expect(levels.strong).toBeGreaterThan(levels.standard);
    expect(levels.bold).toBeGreaterThan(levels.strong);
    // Non-text edges reach the 3:1 guideline from Bold up.
    expect(levels.bold).toBeGreaterThanOrEqual(3);
    expect(await rootToken(page, "--border-w")).toBe("1.5px");
    expect(await rootToken(page, "--divider-mix")).toBe("100%");

    await setPercent(page, "Border contrast", 100);
    await expect(root(page)).not.toHaveAttribute("data-border-contrast", /.*/);
    expect(await stored(page, KEYS.borderContrast)).toBeNull();
    expect(await rootToken(page, "--border-w")).toBe("1px");
    expect(await rootToken(page, "--divider-mix")).toBe("65%");
  });

  test(`${mode}: Contrast color tints edges and the focus ring`, async ({
    page,
  }) => {
    await openAppearance(page, mode);
    const standard = await contrastReport(page);
    const swatches = await colors(page, [
      "--contrast-swatch-blue",
      "--contrast-swatch-neutral",
    ]);

    await chooseColor(page, "Blue");
    await expect(root(page)).toHaveAttribute("data-contrast-color", "blue");
    expect(await stored(page, KEYS.contrastColor)).toBe("blue");
    const blue = await contrastReport(page);
    expect(blue.tokens["--ring"]).toEqual(swatches["--contrast-swatch-blue"]);
    const [r, , b] = blue.tokens["--border"];
    expect(b - r).toBeGreaterThan(20);
    expect(blue.tokens["--border"]).not.toEqual(standard.tokens["--border"]);

    // The tint grows with Border contrast.
    const tint = (value: number[]) => value[2] - value[0];
    await setPercent(page, "Border contrast", 200);
    const bold = await contrastReport(page);
    expect(tint(bold.tokens["--border"])).toBeGreaterThan(
      tint(blue.tokens["--border"]),
    );
    expect(bold.border).toBeGreaterThan(blue.border);

    await chooseColor(page, "Neutral");
    expect((await contrastReport(page)).tokens["--ring"]).toEqual(
      swatches["--contrast-swatch-neutral"],
    );
    await chooseColor(page, "Theme");
    const themed = await contrastReport(page);
    expect(themed.tokens["--ring"]).toEqual(themed.tokens["--primary"]);

    await chooseColor(page, "Default");
    await expect(root(page)).not.toHaveAttribute("data-contrast-color", /.*/);
    expect(await stored(page, KEYS.contrastColor)).toBeNull();
  });
}

test("App and Border contrast add up instead of replacing each other", async ({
  page,
}) => {
  await openAppearance(page, "light");
  let last = (await contrastReport(page)).border;
  for (const [name, percent] of [
    ["App contrast", 125],
    ["Border contrast", 125],
    ["App contrast", 200],
    ["Border contrast", 200],
  ] as const) {
    await setPercent(page, name, percent);
    const next = (await contrastReport(page)).border;
    expect(next, `${name} ${percent}`).toBeGreaterThan(last);
    last = next;
  }
  // The ends keep focus and simply stop.
  const more = stepper(page, "App contrast").getByRole("button", {
    name: "Increase App contrast",
  });
  await expect(more).toHaveAttribute("aria-disabled", "true");
  await more.press("Enter");
  await expect(more).toBeFocused();
  await expect(value(page, "App contrast")).toHaveText("200%");
});

test("contrast choices survive reload and Reset clears them", async ({
  page,
}) => {
  await page.goto("/settings?section=appearance");
  const reset = page.getByRole("button", { name: "Reset", exact: true });
  await expect(reset).toBeDisabled();
  await setPercent(page, "App contrast", 150);
  await setPercent(page, "Border contrast", 200);
  await chooseColor(page, "Rose");
  await expect(reset).toBeEnabled();

  await page.reload();
  await expect(root(page)).toHaveAttribute("data-contrast", "high");
  await expect(root(page)).toHaveAttribute("data-border-contrast", "bold");
  await expect(root(page)).toHaveAttribute("data-contrast-color", "rose");
  await expect(value(page, "App contrast")).toHaveText("150%");
  await expect(value(page, "Border contrast")).toHaveText("200%");
  await expect(
    contrastColors(page).getByRole("radio", { name: "Rose" }),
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
  await expect(value(page, "App contrast")).toHaveText("100%");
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
        "threads-theme": null,
        "threads-skin.v1": null,
        [KEYS.contrast]: "200",
        [KEYS.borderContrast]: "200",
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
        "threads-theme": null,
        "threads-skin.v1": null,
        [KEYS.contrast]: "110",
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
        "threads-theme": null,
        "threads-skin.v1": null,
        [KEYS.contrast]: "75",
        [KEYS.borderContrast]: "75",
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
        "threads-theme": "dark",
        "threads-skin.v1": "matcha",
        [KEYS.contrast]: "125",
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
  await setPercent(page, "App contrast", 150);
  await setPercent(page, "Border contrast", 50);
  await chooseColor(page, "Blue");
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
  await setPercent(page, "App contrast", 150);
  await setPercent(page, "Border contrast", 150);
  await chooseColor(page, "Green");
  await expect(root(other)).toHaveAttribute("data-contrast", "high");
  await expect(root(other)).toHaveAttribute("data-border-contrast", "strong");
  await expect(root(other)).toHaveAttribute("data-contrast-color", "green");
  await expect(
    contrastColors(other).getByRole("radio", { name: "Green" }),
  ).toBeChecked();

  await other.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(root(page)).not.toHaveAttribute("data-contrast", /.*/);
  await expect(root(page)).not.toHaveAttribute("data-border-contrast", /.*/);
  await expect(root(page)).not.toHaveAttribute("data-contrast-color", /.*/);
  await expect(value(page, "App contrast")).toHaveText("100%");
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
    () => setPercent(page, "App contrast", 150),
    () => setPercent(page, "Border contrast", 150),
    () => chooseColor(page, "Blue"),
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
      ".settings-stack .settings-list",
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
    ([textSize, contrast, border]) => {
      localStorage.setItem(textSize, "20");
      localStorage.setItem(contrast, "200");
      localStorage.setItem(border, "200");
    },
    [KEYS.textSize, KEYS.contrast, KEYS.borderContrast] as const,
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
      await setPercent(page, "App contrast", 200);
      await setPercent(page, "Border contrast", 150);
      await chooseColor(page, "Amber");
      await expectAppearanceFits(page, `${mode} ${size}px strong`);
      await shot(page, testInfo, `${mode}-${size}-strong`);
      await page.getByRole("button", { name: "Reset", exact: true }).click();
    }
  });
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
