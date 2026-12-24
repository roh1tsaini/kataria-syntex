import { expect, test, type Page } from "@playwright/test";

const trigger = (page: Page) =>
  page.getByRole("combobox", { name: "Text size", exact: true });
const valueText = (page: Page) => trigger(page).locator(".ui-select-value");
const root = (page: Page) => page.locator("html");

async function expectSize(page: Page, size: number) {
  await expect(valueText(page)).toHaveText(`${size} px`);
  await expect(root(page)).toHaveAttribute("data-text-size", String(size));
  await expect(root(page)).toHaveCSS("--text-scale", String(size / 16));
}

async function chooseSize(page: Page, value: number) {
  await trigger(page).click();
  await page.getByRole("option", { name: `${value} px`, exact: true }).click();
  await expectSize(page, value);
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement("span");
    probe.className = "text-sm";
    document.body.append(probe);
    const tailwind = parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    return {
      body: parseFloat(getComputedStyle(document.body).fontSize),
      label: parseFloat(
        getComputedStyle(document.querySelector(".appearance-legend")!)
          .fontSize,
      ),
      tailwind,
    };
  });
}

test("the dropdown lists 12 px to 20 px and applies and persists the chosen size", async ({
  page,
}) => {
  await page.goto("/settings?section=appearance");
  await expectSize(page, 16);
  const original = await measure(page);

  await trigger(page).click();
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
  await expect(
    page.getByRole("option", { name: "16 px", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.getByRole("option", { name: "20 px", exact: true }).click();
  await expectSize(page, 20);
  const larger = await measure(page);
  expect(larger.body / original.body).toBeCloseTo(1.25, 2);
  expect(larger.label / original.label).toBeCloseTo(1.25, 2);
  expect(larger.tailwind / original.tailwind).toBeCloseTo(1.25, 2);
  expect(
    await page.evaluate(() => localStorage.getItem("kataria-text-size.v1")),
  ).toBe("20");

  await page.reload();
  await expectSize(page, 20);
  await page.goto("/masters?list=color");
  expect(
    await page
      .locator(".master-list-nav a")
      .first()
      .evaluate((item) => {
        return parseFloat(getComputedStyle(item).fontSize);
      }),
  ).toBeGreaterThan(original.body);
  if ((page.viewportSize()?.width ?? 0) >= 1280) {
    await expect(
      page
        .locator(".shell-nav-link")
        .filter({ hasText: "Match & Analysis" })
        .locator("span")
        .first(),
    ).toHaveCSS("white-space", "normal");
  }

  await page.goto("/settings?section=appearance");
  await chooseSize(page, 12);
  expect(
    await page.evaluate(() => localStorage.getItem("kataria-text-size.v1")),
  ).toBe("12");
  await chooseSize(page, 16);
  expect(await measure(page)).toEqual(original);
  expect(
    await page.evaluate(() => localStorage.getItem("kataria-text-size.v1")),
  ).toBeNull();
});

test("the dropdown opens and selects with the keyboard", async ({ page }) => {
  await page.goto("/settings?section=appearance");
  await expectSize(page, 16);
  await trigger(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  const highlighted = page.locator('[role="option"][data-highlighted]');
  await expect(highlighted).toHaveCount(1);
  const chosen = Number.parseInt((await highlighted.textContent()) ?? "", 10);
  expect(chosen).toBeGreaterThanOrEqual(12);
  expect(chosen).toBeLessThanOrEqual(20);
  await page.keyboard.press("Enter");
  await expectSize(page, chosen);
  await trigger(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toBeHidden();
  await chooseSize(page, 16);
});

test("text-size changes sync in both directions between tabs", async ({
  page,
  context,
}) => {
  await page.goto("/settings?section=appearance");
  const otherTab = await context.newPage();
  await otherTab.goto("/settings?section=appearance");
  await chooseSize(page, 20);
  await expectSize(otherTab, 20);

  await chooseSize(otherTab, 12);
  await expectSize(page, 12);
});

test("saved text sizes agree before paint and after the theme store starts", async ({
  page,
}) => {
  const fixture = "/tests/ui/fixtures/text-size.html";
  await page.goto(fixture);
  for (const [stored, expected] of [
    ["large", 16],
    ["extra-large", 16],
    ["500", 16],
    ["88", 16],
    ["105.5", 16],
    ["abc", 16],
    ["125", 16],
    ["12", 12],
    ["18", 18],
    ["20", 20],
  ] as const) {
    await page.evaluate((value) => {
      localStorage.setItem("kataria-text-size.v1", value);
    }, stored);
    await page.reload();
    const size = String(expected);
    const scale = String(expected / 16);
    const large = String(expected > 16);
    await expect(root(page), stored).toHaveAttribute("data-boot-size", size);
    await expect(root(page), stored).toHaveAttribute("data-boot-scale", scale);
    await expect(root(page), stored).toHaveAttribute("data-boot-large", large);
    await expect(root(page)).toHaveAttribute("data-theme-ready", "");
    await expect(root(page), stored).toHaveAttribute("data-text-size", size);
    await expect(root(page), stored).toHaveCSS("--text-scale", scale);
    expect(
      await root(page).evaluate((element) =>
        element.hasAttribute("data-text-large"),
      ),
      stored,
    ).toBe(expected > 16);
  }
});

test("the dropdown remains usable without horizontal overflow at 20 px", async ({
  page,
}) => {
  await page.goto("/settings?section=appearance");
  await chooseSize(page, 20);
  const overflowing = await page
    .locator(".text-size-row, .text-size-select, .appearance-section")
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.scrollWidth > element.clientWidth + 1)
        .map((element) => element.className),
    );
  expect(overflowing).toEqual([]);
  await expect(trigger(page)).toBeVisible();
  const bounds = await trigger(page).boundingBox();
  const width = page.viewportSize()?.width ?? 1280;
  expect(bounds?.height).toBeGreaterThanOrEqual(width < 768 ? 44 : 36);
});

test("phone control height follows the text size with the 44px floor", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone control heights");
  await page.goto("/orders");
  /** The box the floating controls wear, plus the share its glyph holds. */
  const measure = () =>
    page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.cssText = "position:absolute;visibility:hidden";
      probe.style.width = "var(--control-h)";
      probe.style.height = "var(--control-h)";
      document.body.append(probe);
      const control = probe.getBoundingClientRect();
      probe.remove();
      const box = (selector: string) => {
        const element = document.querySelector(selector);
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        const glyph = element.querySelector("svg");
        const glyphRect = glyph ? glyph.getBoundingClientRect() : null;
        return {
          width: rect.width,
          height: rect.height,
          glyph: glyphRect ? glyphRect.width : null,
        };
      };
      return {
        controlWidth: control.width,
        controlHeight: control.height,
        nav: box(".mobile-nav-host .mobile-nav-trigger"),
        calculator: box(".mobile-shell-header .mobile-calculator-trigger"),
        // The bottom-left cluster: the Search circle and, on a register page,
        // the Filter / Sort circle beside it. The boot skeleton's disabled
        // Search copy is skipped so the live circle is the one measured.
        search: box(".mobile-search-host .mobile-search-circle:not(:disabled)"),
        filter: box(".mobile-filter-action-host .mobile-filter-circle"),
        action: box(".mobile-primary-action-host .page-primary-action"),
        topic: (() => {
          const el = document.querySelector<HTMLElement>(
            ".mobile-shell-header .shell-page-topic",
          );
          if (!el) return null;
          const rect = el.getBoundingClientRect();
          return {
            top: rect.top,
            height: rect.height,
            fontSize: Number.parseFloat(getComputedStyle(el).fontSize),
            overflows: el.scrollWidth > el.clientWidth + 1,
          };
        })(),
      };
    });

  for (const [size, expected] of [
    [12, 44],
    [16, 44],
    [18, 49.5],
    [20, 55],
  ] as const) {
    await page.evaluate((value) => {
      localStorage.setItem("kataria-text-size.v1", String(value));
    }, size);
    await page.reload();
    // The dropdown lives on Settings, so the page under test is asked for the
    // root attribute the theme store writes instead.
    await expect(page.locator("html")).toHaveAttribute(
      "data-text-size",
      String(size),
    );
    const nav = page.locator(".mobile-nav-host .mobile-nav-trigger");
    const calculator = page.locator(
      ".mobile-shell-header .mobile-calculator-trigger",
    );
    await expect(nav).toBeVisible();
    await expect(calculator).toBeVisible();
    // The register's Filter / Sort circle portals into the shell's host from
    // the first paint, so the cluster is complete before anything is measured.
    await expect(
      page.locator(".mobile-filter-action-host .mobile-filter-circle"),
    ).toHaveCount(1);
    await expect
      .poll(async () => (await measure()).controlHeight)
      .toBeCloseTo(expected, 1);
    const measured = await measure();
    if (
      !measured.nav ||
      !measured.calculator ||
      !measured.search ||
      !measured.filter ||
      !measured.action ||
      !measured.topic
    )
      throw new Error("The floating controls must be on screen");
    expect(
      measured.topic.fontSize,
      `${size} px scales the phone header title`,
    ).toBeCloseTo(size, 1);
    expect(
      measured.topic.overflows,
      `${size} px title fits without horizontal overflow`,
    ).toBe(false);
    for (const [name, box] of [
      ["navigation", measured.nav],
      ["calculator", measured.calculator],
      ["search circle", measured.search],
      ["filter circle", measured.filter],
      ["primary action", measured.action],
    ] as const) {
      expect(box.height, `${size} px sets the ${name} box`).toBeCloseTo(
        expected,
        0,
      );
    }
    for (const [name, box] of [
      ["navigation", measured.nav],
      ["calculator", measured.calculator],
      ["search circle", measured.search],
      ["filter circle", measured.filter],
    ] as const) {
      expect(box.width, `${size} px keeps the ${name} box square`).toBeCloseTo(
        expected,
        0,
      );
      // The glyph follows the text size step. From 16 px up the box grows
      // with it, so a circle keeps the share it holds at 16 px and the 44px
      // and 55px boxes read the same, only larger; below 16 px the box stays
      // on its 44px floor and the small circle caps its glyph.
      expect(box.glyph, `${size} px sets the ${name} glyph`).toBeCloseTo(
        (20 * size) / 16,
        1,
      );
      if (size >= 16)
        expect(
          (box.glyph ?? 0) / box.width,
          `${size} px keeps the ${name} glyph share`,
        ).toBeCloseTo(20 / 44, 2);
    }
  }
  await page.evaluate(() => localStorage.removeItem("kataria-text-size.v1"));
});
