import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures/app";

test.use({ reducedMotion: "no-preference" });

/**
 * The phone's two top header circles in DOM order: the pinned navigation toggle
 * (or a work page's Back circle) at the start edge first, then Calculator at the
 * end edge. The navigation circle lives in the shell layer rather than inside the
 * header, so both hosts are read as one row.
 */
function headerCircles(page: Page) {
  return page.locator(
    ".mobile-nav-host .mobile-shell-circle, .mobile-shell-header .mobile-shell-circle",
  );
}

/**
 * The phone control height the root's `--control-h` token resolves to at the
 * text size in force: 44 pixels at 100 percent text and 66 at 150 percent. The
 * header circles, the scrolled title pill and the pill's corner radius all
 * follow it, so each check reads it instead of a fixed number.
 */
function phoneControlHeight(page: Page): Promise<number> {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.position = "absolute";
    probe.style.height = "var(--control-h)";
    document.documentElement.append(probe);
    const height = probe.getBoundingClientRect().height;
    probe.remove();
    return height;
  });
}

/**
 * The phone header holds two circles, one at each end of the same row: the
 * navigation toggle (or Back) at the start edge and Calculator at the end edge,
 * with the centered title filling the middle column between them.
 */
async function expectPhoneHeaderRow(page: Page, topic: Locator) {
  const bar = page.locator(".mobile-shell-header");
  const circles = headerCircles(page);
  await expect(circles).toHaveCount(2);
  const barBox = await bar.boundingBox();
  const circle = await circles.first().boundingBox();
  const calculator = await circles.nth(1).boundingBox();
  const title = await topic.boundingBox();
  if (!barBox || !circle || !calculator || !title)
    throw new Error("Missing header geometry");
  const control = await phoneControlHeight(page);
  for (const box of [circle, calculator]) {
    expect(box.width).toBeCloseTo(control, 0);
    expect(box.height).toBeCloseTo(control, 0);
    expect(
      Math.abs(title.y + title.height / 2 - (box.y + box.height / 2)),
    ).toBeLessThanOrEqual(1.5);
  }
  expect(
    Math.abs(title.x - (circle.x + circle.width + 10)),
  ).toBeLessThanOrEqual(1);
  // The end circle mirrors the start circle: one inline gap from the title
  // column and the header's own gutter from its end edge.
  expect(
    Math.abs(calculator.x - (title.x + title.width + 10)),
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(
      barBox.x +
        barBox.width -
        (calculator.x + calculator.width) -
        (circle.x - barBox.x),
    ),
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(
      barBox.x +
        barBox.width -
        (title.x + title.width) -
        (circle.x - barBox.x + circle.width + 10),
    ),
  ).toBeLessThanOrEqual(1);
}

/** The shell's live bottom-left search circle, never the disabled boot skeleton copy. */
function pageSearchCircle(page: Page) {
  return page.locator(
    '.mobile-search-circle[aria-label="Search"]:not(:disabled)',
  );
}

for (const mode of ["light", "dark"] as const) {
  test(`${mode} phone header keeps its centered title and curvy sheet on scroll`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Phone header");
    await page.setViewportSize({
      width: page.viewportSize()?.width ?? 1440,
      height: 600,
    });
    await page.emulateMedia({ colorScheme: mode });
    await page.goto("/orders");
    await expect(pageSearchCircle(page)).toBeVisible();
    const title = page.locator(".shell-scroll h1.page-title");
    const bar = page.locator(".mobile-shell-header");
    const backdrop = bar.locator(".mobile-shell-header-backdrop");
    const topic = bar.locator(".shell-page-topic");
    const scroll = page.locator(".shell-scroll");

    // On phone the in-page h1 stays mounted for screen readers (1px clip)
    // while the centered header title is always visible with no pill chrome.
    await expect(title).toHaveCount(1);
    expect(
      await title.evaluate((element) => element.getBoundingClientRect().width),
    ).toBeLessThanOrEqual(1.5);
    await expect(topic).toHaveText("Orders");
    await expect(topic).toHaveAttribute("data-visible", "true");
    await expect(topic).toBeVisible();
    await expect(topic).toHaveCSS("opacity", "1");
    await expect(topic).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(topic).toHaveCSS("border-top-width", "0px");
    await expect(topic).toHaveCSS("border-radius", "0px");
    await expect(topic).toHaveCSS("backdrop-filter", "none");
    await expect(topic).toHaveCSS("box-shadow", "none");
    await expect(bar).toHaveAttribute("data-scrolled", "false");
    await expect(backdrop).toHaveCSS("opacity", "0");
    await expect(backdrop).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(backdrop).toHaveCSS("border-bottom-width", "0px");
    await expect(backdrop).toHaveCSS("transition-property", "none");

    await expect(headerCircles(page)).toHaveCount(2);
    for (const control of await headerCircles(page).all()) {
      await expect(control).toHaveCSS("backdrop-filter", "none");
      await expect(control).toHaveCSS("border-radius", "9999px");
    }

    // Scrolling changes the state flag but never paints a bar or divider.
    // The page sheet keeps its own canvas, hairline and curved top edge.
    await scroll.evaluate((element) => {
      element.scrollTop = 2;
    });
    await expect(bar).toHaveAttribute("data-scrolled", "false");
    await scroll.evaluate((element) => {
      element.scrollTop = 200;
    });
    await expect(bar).toHaveAttribute("data-scrolled", "true");
    await expect(backdrop).toHaveCSS("opacity", "0");
    await expect(backdrop).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(backdrop).toHaveCSS("border-bottom-width", "0px");
    await expect(backdrop).toHaveCSS("transition-property", "none");
    await expect(backdrop).toHaveCSS("backdrop-filter", "none");
    await expect(backdrop).toHaveCSS("mask-image", "none");
    await expect(backdrop).toHaveCSS("pointer-events", "none");
    const canvasBg = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(--background)";
      document.body.append(probe);
      const colour = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return colour;
    });
    const sheet = await scroll.evaluate((element) => {
      const style = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();
      const header = document
        .querySelector(".mobile-shell-header")
        ?.getBoundingClientRect();
      if (!header) throw new Error("Missing phone header");
      return {
        backgroundColor: style.backgroundColor,
        borderTopWidth: style.borderTopWidth,
        borderTopLeftRadius: style.borderTopLeftRadius,
        borderTopRightRadius: style.borderTopRightRadius,
        borderBottomLeftRadius: style.borderBottomLeftRadius,
        borderBottomRightRadius: style.borderBottomRightRadius,
        overflowY: style.overflowY,
        top: bounds.top,
        headerBottom: header.bottom,
      };
    });
    expect(sheet.backgroundColor).toBe(canvasBg);
    expect(Number.parseFloat(sheet.borderTopWidth)).toBeGreaterThanOrEqual(1);
    expect(sheet.borderTopLeftRadius).toBe("28px");
    expect(sheet.borderTopRightRadius).toBe("28px");
    expect(sheet.borderBottomLeftRadius).toBe("0px");
    expect(sheet.borderBottomRightRadius).toBe("0px");
    expect(sheet.overflowY).toBe("auto");
    expect(sheet.top).toBeCloseTo(sheet.headerBottom, 0);

    for (const control of await headerCircles(page).all()) {
      await expect(control).toHaveCSS("backdrop-filter", "none");
      await expect(control).toHaveCSS("border-radius", "9999px");
      await expect(control).not.toHaveCSS(
        "background-color",
        "rgba(0, 0, 0, 0)",
      );
      await expect(control).not.toHaveCSS(
        "border-top-color",
        "rgba(0, 0, 0, 0)",
      );
    }

    // Fallbacks keep the backdrop invisible and the sheet edge visible.
    await page.emulateMedia({ forcedColors: "active" });
    await expect(backdrop).toHaveCSS("opacity", "0");
    await expect(backdrop).toHaveCSS("border-bottom-width", "0px");
    await expect(backdrop).toHaveCSS("backdrop-filter", "none");
    await expect(scroll).toHaveCSS("border-top-width", "1px");
    for (const control of await headerCircles(page).all()) {
      await expect(control).toHaveCSS("backdrop-filter", "none");
    }
    await page.emulateMedia({ forcedColors: "none" });
    await page.evaluate(() => {
      document.documentElement.dataset.contrast = "high";
    });
    await expect(backdrop).toHaveCSS("opacity", "0");
    await expect(backdrop).toHaveCSS("border-bottom-width", "0px");
    await expect(backdrop).toHaveCSS("backdrop-filter", "none");
    for (const control of await headerCircles(page).all()) {
      await expect(control).toHaveCSS("backdrop-filter", "none");
    }
    await page.evaluate(() => {
      delete document.documentElement.dataset.contrast;
    });
    await expect(backdrop).toHaveCSS("opacity", "0");
    await expect(backdrop).toHaveCSS("border-bottom-width", "0px");
    await expect(backdrop).toHaveCSS("backdrop-filter", "none");
    await expect(topic).toHaveCSS("opacity", "1");
    await expect(topic).toHaveText("Orders");

    const bounds = await topic.boundingBox();
    const barBounds = await bar.boundingBox();
    if (!bounds || !barBounds) throw new Error("Missing title bar");
    expect(bounds.x + bounds.width / 2).toBeCloseTo(
      barBounds.x + barBounds.width / 2,
      0,
    );
    await expectPhoneHeaderRow(page, topic);
    await expect(topic).toHaveCSS("text-align", "center");
    const menu = await headerCircles(page).first().boundingBox();
    const scrollBounds = await scroll.boundingBox();
    if (!menu || !scrollBounds) throw new Error("Missing phone controls");
    expect(scrollBounds.y).toBeCloseTo(barBounds.y + barBounds.height, 0);
    // Header gaps hit inert chrome, never page content or an interactive control.
    for (const gapX of [menu.x + menu.width + 5, bounds.x + bounds.width + 5]) {
      expect(
        await page.evaluate(
          ({ x, y }) => {
            const hit = document.elementFromPoint(x, y);
            return (
              hit !== null &&
              !hit.closest("button, a, input, select, textarea") &&
              !Boolean(document.querySelector(".shell-scroll")?.contains(hit))
            );
          },
          { x: gapX, y: bounds.y + bounds.height / 2 },
        ),
      ).toBe(true);
    }

    await scroll.evaluate((element) => {
      element.scrollTop = 0;
    });
    await expect(bar).toHaveAttribute("data-scrolled", "false");
    await expect(backdrop).toHaveCSS("opacity", "0");
    await expect(topic).toBeVisible();

    await scroll.evaluate((element) => {
      element.scrollTop = 450;
    });
    await expect(bar).toHaveAttribute("data-scrolled", "true");
    await page.keyboard.press("Control+k");
    const launcher = page.getByRole("dialog", {
      name: "Search",
      exact: true,
    });
    await expect(launcher).toBeVisible();
    await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
    await page.getByRole("combobox", { name: "Search" }).fill("Connected");
    await launcher.getByRole("option", { name: /Connected devices/ }).click();
    await expect(launcher).toBeHidden();
    // The search entry opens Settings on the Connected devices section: the
    // page heading names the section and the pane shows its own h2.
    await expect(page).toHaveURL(/\/settings\?section=devices/);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Connected devices",
        exact: true,
      }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("heading", { name: "Signed-in devices", exact: true }),
    ).toBeVisible();
    await expect(topic).toHaveText("Connected devices");
    await expect(topic).toBeVisible();
    await expect(bar).toHaveAttribute("data-scrolled", "false");
    expect(await scroll.evaluate((element) => element.scrollTop)).toBe(0);
  });
}

test("phone header scroll state respects reduced motion and layout changes", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/orders");
  await expect(pageSearchCircle(page)).toBeVisible();
  const scroll = page.locator(".shell-scroll");
  const bar = page.locator(".mobile-shell-header");
  const backdrop = bar.locator(".mobile-shell-header-backdrop");
  const phoneTopic = bar.locator(".shell-page-topic");
  const wideTopic = page.locator(".shell-topbar .shell-page-topic");
  await expect(phoneTopic).toBeVisible();
  await expect(bar).toHaveAttribute("data-scrolled", "false");
  await expect
    .poll(() =>
      scroll.evaluate((element) => element.scrollHeight - element.clientHeight),
    )
    .toBeGreaterThan(400);
  await scroll.evaluate((element) => {
    element.scrollTop = 400;
  });
  await expect
    .poll(() => scroll.evaluate((element) => element.scrollTop))
    .toBe(400);
  await expect(bar).toHaveAttribute("data-scrolled", "true");
  await expect(backdrop).toHaveCSS("opacity", "0");
  await expect(backdrop).toHaveCSS("border-bottom-width", "0px");
  await expect(backdrop).toHaveCSS("transition-property", "none");
  expect(
    await backdrop.evaluate((element) => element.getAnimations().length),
  ).toBe(0);

  await page.setViewportSize({ width: 1024, height: 600 });
  // The form factor rides the CSS and one media-list hook, so crossing the 768
  // boundary keeps the page's mount and its scroll position instead of opening
  // a fresh workspace (design.md Section 2.0). The phone header is hidden here
  // only because the wide presentation paints no phone header.
  await expect(wideTopic).toHaveCount(0);
  await expect(phoneTopic).toBeHidden();
  await page.setViewportSize({ width: 320, height: 600 });
  await expect(wideTopic).toHaveCount(0);
  await expect(phoneTopic).toBeVisible();
  // A presentation swap may clamp or restore the offset; either way the
  // header must answer the offset the page really holds.
  if ((await scroll.evaluate((element) => element.scrollTop)) === 0) {
    await scroll.evaluate((element) => {
      element.scrollTop = 400;
    });
  }
  await expect
    .poll(() => scroll.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  await expect(bar).toHaveAttribute("data-scrolled", "true");
  await scroll.evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect(bar).toHaveAttribute("data-scrolled", "false");
  await expect(backdrop).toHaveCSS("opacity", "0");
  await expect(backdrop).toHaveCSS("border-bottom-width", "0px");
});

test("wide company and page controls remain visible while scrolling", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide header");
  await page.setViewportSize({ width: 1440, height: 600 });
  await page.goto("/orders");
  const header = page.locator(".shell-topbar");
  const company = page
    .locator(".shell-sidebar")
    .getByRole("combobox", { name: /^Company:/ });
  const pagePicker = header.getByRole("button", { name: "New work tab" });
  await expect(company).toBeVisible();
  await expect(pagePicker).toBeVisible();
  await page
    .locator(".shell-tab-pane.shell-scroll:visible")
    .evaluate((element) => {
      element.scrollTop = 400;
    });
  await expect(company).toBeVisible();
  await expect(pagePicker).toBeVisible();
  await pagePicker.click();
  const launcher = page.getByRole("menu", { name: "New work tab pages" });
  await expect(launcher).toBeVisible();
  await launcher
    .getByRole("menuitem", { name: "Challans", exact: true })
    .click();
  await expect(launcher).toBeHidden();
  await expect(pagePicker).toBeVisible();
  await page.getByRole("button", { name: "Close sidebar" }).click();
  const sidebar = page.locator(".shell-sidebar");
  const sidebarContent = sidebar.locator(".shell-sidebar-content");
  await expect(sidebarContent).toBeVisible();
  await expect(company).toBeVisible();
  await expect(company).toHaveClass(/company-switcher-rail/);
  await expect(company).toHaveAccessibleName(/^Company: /);
  await expect(sidebar.locator(".shell-brand-wordmark")).toBeVisible();
  await expect(sidebar.locator(".shell-search-trigger")).toBeVisible();
  const open = sidebar.getByRole("button", { name: "Open sidebar" });
  await expect(open).toBeVisible();
  await expect(
    header.getByRole("button", { name: "Open sidebar" }),
  ).toHaveCount(0);
  await expect(pagePicker).toBeVisible();
  await open.click();
  await expect(sidebarContent).toBeVisible();
  await expect(company).toBeVisible();
  await expect(company).toHaveClass(/company-switcher-sidebar/);
  await expect(company.locator(".company-switcher-label")).toBeVisible();
  // The pill names its company in the shell's one styled label and keeps no
  // native `title`, which used to draw a second bubble on the same hover.
  await expect(company).not.toHaveAttribute("title");
  await company.hover();
  await expect(page.locator(".ui-tooltip")).toHaveText(/^Company: .+$/);
  await page.mouse.move(0, 0);
  await expect(page.locator(".ui-tooltip")).toHaveCount(0);
  await expect(company.locator(".company-switcher-label")).toBeVisible();
});

test("phone settings use the open section title and clear it on Back", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone settings sections");
  await page.setViewportSize({
    width: page.viewportSize()?.width ?? 390,
    height: 600,
  });
  await page.goto("/settings");
  const bar = page.locator(".mobile-shell-header");
  const topic = bar.locator(".shell-page-topic");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toHaveCount(1);
  await expect(topic).toHaveText("Settings");
  await expect(topic).toBeVisible();
  await expect(bar).toHaveAttribute("data-scrolled", "false");
  await page.getByRole("link", { name: /Appearance/ }).click();
  await expect(
    page.getByRole("heading", { name: "Appearance", exact: true }),
  ).toHaveCount(1);
  await expect(topic).toHaveText("Appearance");
  await expect(topic).toBeVisible();
  await page.locator(".shell-scroll").evaluate((element) => {
    element.scrollTop = 400;
  });
  await expect(bar).toHaveAttribute("data-scrolled", "true");
  await page.goBack();
  await expect(topic).toHaveText("Settings");
  await expect(topic).toBeVisible();
  await expect(bar).toHaveAttribute("data-scrolled", "false");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toHaveCount(1);
});

test("phone title crossfades between old and new words without a blank gap", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone title transition");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/orders");
  const topic = page.locator(".mobile-shell-header .shell-page-topic");
  await expect(topic).toHaveText("Orders");
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  const result = await page
    .getByRole("link", { name: "Masters", exact: true })
    .filter({ visible: true })
    .evaluate(async (element) => {
      const topic = document.querySelector(
        ".mobile-shell-header .shell-page-topic",
      );
      if (!topic) throw new Error("Missing phone title");
      if (!(element instanceof HTMLAnchorElement))
        throw new Error("Missing Masters link");
      let blend = false;
      let sawLeaving = false;
      let sawIncoming = false;
      let firstOverlap: number | null = null;
      let lastOverlap: number | null = null;
      const start = performance.now();
      element.click();
      while (performance.now() - start < 550) {
        const elapsed = performance.now() - start;
        const labels = [
          ...topic.querySelectorAll(".shell-page-topic-label"),
        ].map((label) => ({
          text: label.textContent ?? "",
          opacity: Number(getComputedStyle(label).opacity),
        }));
        if (labels.length === 2) {
          sawLeaving ||= labels[0].opacity > 0.05;
          sawIncoming ||= labels[1].opacity > 0.05;
          if (labels.every((label) => label.opacity > 0.05)) {
            firstOverlap ??= elapsed;
            lastOverlap = elapsed;
            const total = labels[0].opacity + labels[1].opacity;
            if (total > 0.65 && total < 1.35) blend = true;
          }
        }
        await new Promise(requestAnimationFrame);
      }
      return {
        blend,
        overlapMs:
          firstOverlap === null
            ? 0
            : (lastOverlap ?? firstOverlap) - firstOverlap,
        sawLeaving,
        sawIncoming,
      };
    });
  expect(result.blend).toBe(true);
  expect(result.overlapMs).toBeLessThan(400);
  expect(result.sawLeaving).toBe(true);
  expect(result.sawIncoming).toBe(true);
  await expect(topic).toHaveText("Masters");
  await expect(topic.locator(".shell-page-topic-label")).toHaveCount(1);
});

test("centered phone title fits 390px and 320px including 150% text", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone header title");
  await page.goto("/orders");
  await expect(pageSearchCircle(page)).toBeVisible();
  const bar = page.locator(".mobile-shell-header");
  const topic = bar.locator(".shell-page-topic");
  const scroll = page.locator(".shell-scroll");
  for (const { width, scale } of [
    { width: 390, scale: "1" },
    { width: 320, scale: "1" },
    { width: 320, scale: "1.5" },
  ]) {
    await page.setViewportSize({ width, height: 600 });
    await page.evaluate((textScale) => {
      document.documentElement.style.setProperty("--text-scale", textScale);
    }, scale);
    await expect(topic).toHaveAttribute("data-visible", "true");
    await expect(topic).toHaveCSS("opacity", "1");
    await expect(topic).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(topic).toHaveCSS("border-radius", "0px");
    await expect(topic).toHaveCSS("font-size", `${16 * Number(scale)}px`);
    await expectPhoneHeaderRow(page, topic);
    expect(
      await topic.evaluate(
        (element) =>
          element.scrollWidth <= element.clientWidth + 1 &&
          element.scrollHeight <= element.clientHeight + 1,
      ),
    ).toBe(true);
    await scroll.evaluate((element) => {
      element.scrollTop = 450;
    });
    await expect(bar).toHaveAttribute("data-scrolled", "true");
    const backdrop = bar.locator(".mobile-shell-header-backdrop");
    await expect(backdrop).toHaveCSS("backdrop-filter", "none");
    await expect(backdrop).toHaveCSS("opacity", "0");
    await expect(backdrop).toHaveCSS("border-bottom-width", "0px");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await scroll.evaluate((element) => {
      element.scrollTop = 0;
    });
  }
});

test("long phone titles truncate cleanly and Search keeps the backdrop hidden", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone header title");
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto("/job-work?task=new");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "New Job Work Challan",
      exact: true,
    }),
  ).toHaveCount(1);
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--text-scale", "1.5");
    // Guarantee scroll room regardless of seeded data length.
    const spacer = document.createElement("div");
    spacer.style.height = "1600px";
    document.querySelector(".shell-main")?.append(spacer);
  });
  const bar = page.locator(".mobile-shell-header");
  const backdrop = bar.locator(".mobile-shell-header-backdrop");
  const topic = bar.locator(".shell-page-topic");
  const label = topic.locator(".shell-page-topic-label");
  await expect(topic).toHaveText("New Job Work Challan");
  await expect(label).toHaveCSS("white-space", "nowrap");
  await expect(label).toHaveCSS("text-overflow", "ellipsis");
  expect(
    await label.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    ),
  ).toBe(true);
  await expectPhoneHeaderRow(page, topic);

  await page.locator(".shell-scroll").evaluate((element) => {
    element.scrollTop = 900;
  });
  await expect(bar).toHaveAttribute("data-scrolled", "true");
  await expect(backdrop).toHaveCSS("opacity", "0");
  await expect(backdrop).toHaveCSS("border-bottom-width", "0px");

  // Bold borders reach the floating circles while the title stays pill-free.
  const circle = page.locator(".mobile-search-circle");
  const before = await circle.evaluate(
    (node) => getComputedStyle(node).borderTopColor,
  );
  await page.evaluate(() => {
    document.documentElement.dataset.borderContrast = "bold";
  });
  await expect
    .poll(() =>
      circle.evaluate((node) => getComputedStyle(node).borderTopColor),
    )
    .not.toBe(before);
  await page.evaluate(() => {
    delete document.documentElement.dataset.borderContrast;
  });

  // Open work pages intentionally block Search; return to the register first.
  await bar.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Job work", exact: true }),
  ).toHaveCount(1);
  await page.locator(".shell-scroll").evaluate((element) => {
    element.scrollTop = 450;
  });
  await expect(bar).toHaveAttribute("data-scrolled", "true");
  await expect(backdrop).toHaveCSS("opacity", "0");
  await expect(backdrop).toHaveCSS("border-bottom-width", "0px");
  await expect(backdrop).toHaveCSS("backdrop-filter", "none");
  await page.keyboard.press("Control+k");
  await expect(bar).toHaveAttribute("data-search-open", "true");
  await expect(backdrop).toHaveCSS("opacity", "0");
  await expect(backdrop).toHaveCSS("border-bottom-width", "0px");
  await expect(backdrop).toHaveCSS("transition-property", "none");
  await expect(backdrop).toHaveCSS("backdrop-filter", "none");
  for (const control of await headerCircles(page).all()) {
    await expect(control).toHaveCSS("backdrop-filter", "none");
    await expect(control).toHaveCSS("opacity", "0");
  }
  await expect(circle).toHaveCSS("opacity", "0");
  // The register's Filter / Sort circle hands over its slot the same way.
  await expect(
    page.locator(".mobile-filter-action-host .mobile-filter-circle"),
  ).toHaveCSS("opacity", "0");
  await page.getByRole("button", { name: "Close search" }).click();
  await expect(bar).not.toHaveAttribute("data-search-open", "true");
  await expect(backdrop).toHaveCSS("opacity", "0");
  await expect(backdrop).toHaveCSS("border-bottom-width", "0px");
  await expect(backdrop).toHaveCSS("transition-property", "none");
  await expect(backdrop).toHaveCSS("backdrop-filter", "none");
});

test("phone: empty in-page headers collapse without leaving a blank vertical gap", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone page header");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings");
  const metrics = await page.evaluate(() => {
    const main = document.querySelector(".shell-main");
    const header = document.querySelector(".page-header");
    const nav = document.querySelector(".settings-page-navigation");
    if (!main || !header || !nav) throw new Error("Missing settings layout");
    const mainStyle = getComputedStyle(main);
    const contentTop =
      main.getBoundingClientRect().top +
      (Number.parseFloat(mainStyle.paddingTop) || 0);
    return {
      headerHeight: header.getBoundingClientRect().height,
      navTopOffset: nav.getBoundingClientRect().top - contentTop,
    };
  });
  expect(metrics.headerHeight).toBeLessThanOrEqual(1.5);
  expect(Math.abs(metrics.navTopOffset)).toBeLessThanOrEqual(1.5);
});

test("phone: the 404 title appears centered in the phone header", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone header title");
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto("/whatsapp-tab");
  await expect(
    page.getByRole("heading", { name: "Page not found", exact: true }),
  ).toHaveCount(1);
  const bar = page.locator(".mobile-shell-header");
  const topic = bar.locator(".shell-page-topic");
  await expect(topic).toHaveText("Page not found");
  await expect(topic).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--text-scale", "1.5");
    const spacer = document.createElement("div");
    spacer.style.height = "1400px";
    document.querySelector(".shell-main")?.append(spacer);
  });
  await page.locator(".shell-scroll").evaluate((element) => {
    element.scrollTop = 400;
  });
  await expect(bar).toHaveAttribute("data-scrolled", "true");
  await expect(topic).toHaveText("Page not found");
});

/**
 * A phone page action belongs to the page header: its box sits inside the
 * header's own height, on the content's trailing edge, and the region under
 * the header starts at or below it. The title may push the action onto a row
 * of its own at large text, which is the case the header used to lose: the
 * action dropped to the left gutter and the header grew past it.
 */
test("a phone page action floats beside the More circle on the content's right edge", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone page header");
  for (const route of [{ path: "/challans", action: "More challan actions" }]) {
    for (const { width, height, scale } of [
      { width: 390, height: 844, scale: 1 },
      { width: 320, height: 568, scale: 1 },
      { width: 390, height: 844, scale: 1.5 },
      { width: 320, height: 568, scale: 1.5 },
    ]) {
      const where = `${route.path} at ${width} by ${height} and ${scale} text scale`;
      await page.setViewportSize({ width, height });
      await page.goto(route.path);
      await page.evaluate((textScale) => {
        document.documentElement.style.setProperty(
          "--text-scale",
          String(textScale),
        );
      }, scale);
      const action = page.getByRole("button", {
        name: route.action,
        exact: true,
      });
      await expect(action).toBeVisible();
      // The circle follows the text scale, so its own size states that the
      // scale is live before any box is measured.
      await expect
        .poll(async () => (await action.boundingBox())?.width ?? 0)
        .toBeCloseTo(44 * scale, 0);
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const host = document.querySelector(
                ".mobile-primary-action-host",
              );
              const more = host?.querySelector(".more-menu-fab");
              const capsule = host?.querySelector(".page-primary-action");
              if (!more || !capsule) return 999;
              const settled =
                !more
                  .getAnimations()
                  .some((animation) => animation.playState === "running") &&
                !capsule
                  .getAnimations()
                  .some((animation) => animation.playState === "running");
              if (!settled) return 999;
              return Math.abs(
                capsule.getBoundingClientRect().x -
                  more.getBoundingClientRect().right -
                  8,
              );
            }),
          { message: `${where}: the More circle sits 8px left of the capsule` },
        )
        .toBeLessThanOrEqual(1);
      const geometry = await page.evaluate(() => {
        const header = document.querySelector(".page-header");
        const host = document.querySelector(".mobile-primary-action-host");
        const more = host?.querySelector(".more-menu-fab") ?? null;
        const capsule = host?.querySelector(".page-primary-action") ?? null;
        const summary = document.querySelector(".register-summary");
        if (!header || !host || !more || !capsule) {
          throw new Error("Missing floating phone actions");
        }
        const box = (element: Element) => {
          const rect = element.getBoundingClientRect();
          return {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            right: rect.x + rect.width,
            bottom: rect.y + rect.height,
          };
        };
        const headerBox = box(header);
        const next = header.nextElementSibling;
        return {
          header: headerBox,
          more: box(more),
          capsule: box(capsule),
          moreInHeader: header.contains(more),
          headerActionButtons: header.querySelectorAll(
            ".page-header-action button",
          ).length,
          nextTop: next ? next.getBoundingClientRect().top : headerBox.bottom,
          summary: summary ? box(summary) : null,
        };
      });
      const { header, more, capsule, summary } = geometry;
      expect(
        geometry.moreInHeader,
        `${where}: the More circle leaves the page header`,
      ).toBe(false);
      expect(
        geometry.headerActionButtons,
        `${where}: the page header keeps no visible action button`,
      ).toBe(0);
      expect(
        more.bottom,
        `${where}: the More circle sits inside the viewport`,
      ).toBeLessThanOrEqual(height + 0.5);
      expect(
        more.x,
        `${where}: the More circle stays inside the viewport`,
      ).toBeGreaterThanOrEqual(-0.5);
      expect(
        Math.abs(more.bottom - capsule.bottom),
        `${where}: the More circle shares the capsule's bottom edge`,
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(capsule.x - more.right - 8),
        `${where}: the More circle sits 8px left of the capsule`,
      ).toBeLessThanOrEqual(1);
      if (summary) {
        expect(
          Math.abs(capsule.right - summary.right),
          `${where}: the capsule ends on the content's right edge`,
        ).toBeLessThanOrEqual(1);
      }
      expect(
        geometry.nextTop - header.bottom,
        `${where}: the next region starts at or below the header`,
      ).toBeGreaterThanOrEqual(-0.5);
      if (summary) {
        expect(
          summary.y,
          `${where}: the summary card starts below the header`,
        ).toBeGreaterThanOrEqual(header.bottom - 0.5);
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        `${where}: the floating actions never widen the page`,
      ).toBe(true);
    }
  }
});
