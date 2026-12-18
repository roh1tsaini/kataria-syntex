import { expect, test, type Page } from "@playwright/test";

const control = (page: Page) => page.getByRole("slider", { name: "Text size" });
const percent = (page: Page) => page.locator(".text-size-value");

async function expectSize(page: Page, value: number) {
  await expect(control(page)).toHaveValue(String(value));
  await expect(percent(page)).toHaveText(`${value}%`);
  await expect(page.locator("html")).toHaveAttribute(
    "data-text-size",
    String(value),
  );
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

test("minus, plus and the range adjust text live and persist the chosen size", async ({
  page,
}) => {
  await page.goto("/settings?section=appearance");
  await expectSize(page, 100);
  const original = await measure(page);
  const minus = page.getByRole("button", { name: "Decrease text size" });
  const plus = page.getByRole("button", { name: "Increase text size" });

  await plus.click();
  await expectSize(page, 105);
  await minus.click();
  await expectSize(page, 100);
  await control(page).focus();
  await control(page).press("End");
  await expectSize(page, 150);
  await expect(control(page)).toHaveAttribute("aria-valuetext", "150 percent");
  await expect(plus).toBeDisabled();
  const larger = await measure(page);
  expect(larger.body / original.body).toBeCloseTo(1.5, 2);
  expect(larger.label / original.label).toBeCloseTo(1.5, 2);
  expect(larger.tailwind / original.tailwind).toBeCloseTo(1.5, 2);
  expect(
    await page.evaluate(() => localStorage.getItem("kataria-text-size.v1")),
  ).toBe("150");

  await page.reload();
  await expectSize(page, 150);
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
  await control(page).focus();
  await control(page).press("Home");
  await expectSize(page, 90);
  await expect(minus).toBeDisabled();
  await control(page).press("ArrowRight");
  await expectSize(page, 95);

  // The track is draggable, not just a decorative progress bar.
  const track = await control(page).boundingBox();
  if (!track) throw new Error("Text-size range has no bounding box");
  await page.mouse.move(track.x + 13, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    track.x + track.width * 0.73,
    track.y + track.height / 2,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect
    .poll(() => control(page).inputValue().then(Number))
    .toBeGreaterThan(105);

  // Immediately tapping the handle after a drag must not reset to 100%.
  // Re-measure because larger text shifts the slider downward on phones.
  const draggedValue = Number(await control(page).inputValue());
  const settledTrack = await control(page).boundingBox();
  if (!settledTrack) throw new Error("Text-size range has no bounding box");
  const thumbX =
    settledTrack.x +
    12 +
    (settledTrack.width - 24) * ((draggedValue - 90) / 60);
  await page.mouse.click(thumbX, settledTrack.y + settledTrack.height / 2);
  await expectSize(page, draggedValue);

  await control(page).focus();
  await control(page).press("Home");
  await plus.click();
  await plus.click();
  await expectSize(page, 100);
  expect(await measure(page)).toEqual(original);
  expect(
    await page.evaluate(() => localStorage.getItem("kataria-text-size.v1")),
  ).toBeNull();
});

test("text-size changes sync in both directions between tabs", async ({
  page,
  context,
}) => {
  await page.goto("/settings?section=appearance");
  const otherTab = await context.newPage();
  await otherTab.goto("/settings?section=appearance");
  await control(page).focus();
  await control(page).press("End");
  await expectSize(otherTab, 150);

  await control(otherTab).focus();
  await control(otherTab).press("Home");
  await expectSize(page, 90);
});

test("saved text sizes agree before paint and after the theme store starts", async ({
  page,
}) => {
  const fixture = "/tests/ui/fixtures/text-size.html";
  await page.goto(fixture);
  for (const [stored, expected] of [
    ["large", 100],
    ["extra-large", 100],
    ["500", 100],
    ["88", 100],
    ["105.5", 100],
    ["abc", 100],
    ["125", 125],
  ] as const) {
    await page.evaluate((value) => {
      localStorage.setItem("kataria-text-size.v1", value);
    }, stored);
    await page.reload();
    const root = page.locator("html");
    const size = String(expected);
    const scale = String(expected / 100);
    const large = String(expected > 100);
    await expect(root, stored).toHaveAttribute("data-boot-size", size);
    await expect(root, stored).toHaveAttribute("data-boot-scale", scale);
    await expect(root, stored).toHaveAttribute("data-boot-large", large);
    await expect(root).toHaveAttribute("data-theme-ready", "");
    await expect(root, stored).toHaveAttribute("data-text-size", size);
    await expect(root, stored).toHaveCSS("--text-scale", scale);
    expect(
      await root.evaluate((element) => element.hasAttribute("data-text-large")),
      stored,
    ).toBe(expected > 100);
  }
});

test("the slider remains usable without horizontal overflow at 150%", async ({
  page,
}) => {
  await page.goto("/settings?section=appearance");
  await control(page).focus();
  await control(page).press("End");
  await expectSize(page, 150);
  const overflowing = await page
    .locator(
      ".text-size-control, .text-size-stepper, .text-size-range, .appearance-section",
    )
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.scrollWidth > element.clientWidth + 1)
        .map((element) => element.className),
    );
  expect(overflowing).toEqual([]);
  await expect(
    page.getByRole("button", { name: "Decrease text size" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Increase text size" }),
  ).toBeVisible();
  const width = page.viewportSize()?.width ?? 1280;
  for (const name of ["Decrease text size", "Increase text size"]) {
    const bounds = await page.getByRole("button", { name }).boundingBox();
    // Page circles: --control-h (36px wide, 44px phone), still round.
    expect(bounds?.width).toBeGreaterThanOrEqual(width < 768 ? 44 : 36);
    expect(bounds?.height).toBe(bounds?.width);
  }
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
    [90, 44],
    [100, 44],
    [130, 57.2],
    [150, 66],
  ] as const) {
    await page.evaluate((value) => {
      localStorage.setItem("kataria-text-size.v1", String(value));
    }, size);
    await page.reload();
    // The slider lives on Settings, so the page under test is asked for the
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
      `${size}% scales the phone header title`,
    ).toBeCloseTo((16 * size) / 100, 1);
    expect(
      measured.topic.overflows,
      `${size}% title fits without horizontal overflow`,
    ).toBe(false);
    for (const [name, box] of [
      ["navigation", measured.nav],
      ["calculator", measured.calculator],
      ["search circle", measured.search],
      ["filter circle", measured.filter],
      ["primary action", measured.action],
    ] as const) {
      expect(box.height, `${size}% sets the ${name} box`).toBeCloseTo(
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
      expect(box.width, `${size}% keeps the ${name} box square`).toBeCloseTo(
        expected,
        0,
      );
      // The glyph follows the text size step. From 100 percent up the box
      // grows with it, so a circle keeps the share it holds at 100 percent and
      // the 44px and 66px boxes read the same, only larger; below 100 the box
      // stays on its 44px floor and the small circle caps its glyph.
      expect(box.glyph, `${size}% sets the ${name} glyph`).toBeCloseTo(
        (20 * size) / 100,
        1,
      );
      if (size >= 100)
        expect(
          (box.glyph ?? 0) / box.width,
          `${size}% keeps the ${name} glyph share`,
        ).toBeCloseTo(20 / 44, 2);
    }
  }
  await page.evaluate(() => localStorage.removeItem("kataria-text-size.v1"));
});
