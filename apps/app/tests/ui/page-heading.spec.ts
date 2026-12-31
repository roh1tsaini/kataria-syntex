import type { Locator, Page } from "@playwright/test";
import { addOpenOrders, test, expect } from "./fixtures/app";
import { hold } from "./fixtures/hold";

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
  // The title fills the middle column, clear of both circles and centred.
  expect(title.x).toBeGreaterThanOrEqual(circle.x + circle.width);
  expect(title.x + title.width).toBeLessThanOrEqual(calculator.x);
  expect(
    Math.abs(title.x + title.width / 2 - (barBox.x + barBox.width / 2)),
  ).toBeLessThanOrEqual(1);
}

/** The shell's live bottom-left Filter / Sort circle. */
function pageFilterCircle(page: Page) {
  return page.locator(".mobile-filter-circle:not(:disabled)");
}

test("phone header keeps its centred title and controls on scroll", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone header");
  await page.setViewportSize({
    width: page.viewportSize()?.width ?? 1440,
    height: 600,
  });
  await page.goto("/orders");
  await expect(pageFilterCircle(page)).toBeVisible();
  const title = page.locator(".shell-scroll h1.page-title");
  const bar = page.locator(".mobile-shell-header");
  const topic = bar.locator(".shell-page-topic");
  const scroll = page.locator(".shell-scroll");
  await scroll.evaluate((element) => {
    const spacer = document.createElement("div");
    spacer.style.height = "1400px";
    element.querySelector(".shell-main")?.append(spacer);
  });

  // The in-page heading stays for screen readers while the header names the
  // page.
  await expect(title).toHaveCount(1);
  expect(
    await title.evaluate((element) => element.getBoundingClientRect().width),
  ).toBeLessThanOrEqual(1.5);
  await expect(topic).toHaveText("Orders");
  await expect(topic).toBeVisible();
  await expect(bar).toHaveAttribute("data-scrolled", "false");

  await scroll.evaluate((element) => {
    element.scrollTop = 200;
  });
  await expect(bar).toHaveAttribute("data-scrolled", "true");
  await expect(topic).toBeVisible();
  await expectPhoneHeaderRow(page, topic);

  // Header gaps hit inert chrome, never page content or a control.
  const menu = await headerCircles(page).first().boundingBox();
  const bounds = await topic.boundingBox();
  if (!menu || !bounds) throw new Error("Missing phone controls");
  for (const gapX of [menu.x + menu.width + 5, bounds.x + bounds.width + 5]) {
    expect(
      await page.evaluate(
        ({ x, y }) => {
          const hit = document.elementFromPoint(x, y);
          return (
            hit !== null &&
            !hit.closest("button, a, input, select, textarea") &&
            !document.querySelector(".shell-scroll")?.contains(hit)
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

  // Opening a page from Search renames the header and starts it unscrolled.
  await scroll.evaluate((element) => {
    element.scrollTop = 450;
  });
  await expect(bar).toHaveAttribute("data-scrolled", "true");
  await page.keyboard.press("Control+k");
  const launcher = page.getByRole("dialog", { name: "Search", exact: true });
  await expect(launcher).toBeVisible();
  await page.getByRole("combobox", { name: "Search" }).fill("Connected");
  await launcher.getByRole("option", { name: /Connected devices/ }).click();
  await expect(launcher).toBeHidden();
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
  await expect(topic).toHaveText("SettingsConnected devices");
  await expect(topic).toBeVisible();
  await expect(bar).toHaveAttribute("data-scrolled", "false");
  expect(await scroll.evaluate((element) => element.scrollTop)).toBe(0);
});

test("phone header scroll state respects reduced motion and layout changes", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/orders");
  await expect(pageFilterCircle(page)).toBeVisible();
  const scroll = page.locator(".shell-scroll");
  await scroll.evaluate((element) => {
    const spacer = document.createElement("div");
    spacer.style.height = "1400px";
    element.querySelector(".shell-main")?.append(spacer);
  });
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
  // Opening the page returns the scroller to the top once, which can land after
  // the first scroll here.
  await expect(async () => {
    await scroll.evaluate((element) => {
      element.scrollTop = 400;
    });
    await expect(bar).toHaveAttribute("data-scrolled", "true", {
      timeout: 1000,
    });
    expect(await scroll.evaluate((element) => element.scrollTop)).toBe(400);
  }).toPass({ timeout: 15_000 });
  expect(
    await backdrop.evaluate((element) => element.getAnimations().length),
    "reduced motion runs no header animation",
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
  await expect(company.locator(".company-switcher-label")).toBeVisible();
});

test("phone settings use the open section title and clear it on Back", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone settings sections");
  await page.setViewportSize({
    width: page.viewportSize()?.width ?? 390,
    height: 340,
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
  await expect(topic).toHaveText("SettingsAppearance");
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

test("centered phone title fits 390px and 320px including 150% text", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone header title");
  await addOpenOrders(sampleApi, 6);
  await page.goto("/orders");
  await expect(pageFilterCircle(page)).toBeVisible();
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
    await expect(topic).toHaveCSS("font-size", `${16 * Number(scale)}px`);
    await expectPhoneHeaderRow(page, topic);
    expect(
      await topic.evaluate(
        (element) =>
          element.scrollWidth <= element.clientWidth + 1 &&
          element.scrollHeight <= element.clientHeight + 1,
      ),
    ).toBe(true);
    // The page scrolls only once the rows make it taller than the screen.
    await expect
      .poll(() =>
        scroll.evaluate((element) => {
          element.scrollTop = 450;
          return element.scrollTop;
        }),
      )
      .toBeGreaterThan(0);
    await expect(bar).toHaveAttribute("data-scrolled", "true");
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

test("long phone titles truncate cleanly and Search takes over the header", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone header title");
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto("/challans?task=type-edit:jw1");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Job Work Challan / Edit",
    }),
  ).toHaveCount(1);
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--text-scale", "1.5");
  });
  const bar = page.locator(".mobile-shell-header");
  const topic = bar.locator(".shell-page-topic");
  const label = topic.locator(".shell-page-topic-title");
  await expect(topic).toHaveText(
    /^Challans\s\/\sChallan settings\s*Job Work Challan\s\/\sEdit$/,
  );
  expect(
    await label.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    ),
  ).toBe(true);
  await expectPhoneHeaderRow(page, topic);

  // Full contrast reaches the floating circles while the title stays pill-free.
  const circle = bar.locator(".mobile-shell-circle").first();
  const before = await circle.evaluate(
    (node) => getComputedStyle(node).borderTopColor,
  );
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = "max";
    document.documentElement.style.setProperty("--contrast-level", "1");
  });
  await expect
    .poll(() =>
      circle.evaluate((node) => getComputedStyle(node).borderTopColor),
    )
    .not.toBe(before);
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
    document.documentElement.style.setProperty("--contrast-level", "0");
  });

  // Open work pages block Search; back on the register it covers the header
  // circles and hands them back on Close.
  await bar.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Challans", exact: true }),
  ).toHaveCount(1);
  await page.keyboard.press("Control+k");
  await expect(bar).toHaveAttribute("data-search-open", "true");
  for (const control of await headerCircles(page).all())
    await expect(control).toHaveCSS("opacity", "0");
  await page.getByRole("button", { name: "Close search" }).click();
  await expect(bar).not.toHaveAttribute("data-search-open", "true");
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
 * of its own at large text; the header keeps the action on the right edge.
 */
test("a phone page action floats beside the settings circle on the content's right edge", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone page header");
  for (const route of [{ path: "/challans", action: "Challan settings" }]) {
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

test("rows that arrive after the person scrolled keep the page where it is", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone page scrolls the register");
  await page.setViewportSize({
    width: page.viewportSize()?.width ?? 1440,
    height: 600,
  });
  const orders = hold();
  await page.route(/\/api\/orders(\/|\?|$)/, async (route) => {
    await orders.promise;
    await route.fallback();
  });
  await page.goto("/orders");
  const scroll = page.locator(".shell-scroll:visible").first();
  // The live page is up and still waits for its rows; the boot frame is gone.
  await expect(scroll.locator(".register-loading").first()).toBeAttached();
  await expect(
    page.locator(".mobile-nav-trigger:not(:disabled)"),
  ).toBeVisible();
  await scroll.evaluate((element) => {
    const spacer = document.createElement("div");
    spacer.style.height = "1400px";
    element.querySelector(".shell-main")?.append(spacer);
    element.scrollTop = 200;
  });
  await expect(page.getByText(/Shah Textiles/)).toHaveCount(0);
  orders.release();
  await expect(page.getByText(/Shah Textiles/).first()).toBeAttached();
  // Two frames cover the list's own measuring pass after its first rows.
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  // The first rows' real heights may move the page a few pixels to keep what
  // the person sees still, never back to the top.
  const position = await scroll.evaluate((element) => element.scrollTop);
  expect(position).toBeGreaterThanOrEqual(190);
  expect(position).toBeLessThanOrEqual(260);
});
