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
 * with the title pill filling the column between them. Their gaps mirror each
 * other, so the pill stays on the header's own centre line.
 */
async function expectPhoneHeaderRow(page: Page, topic: Locator) {
  const bar = page.locator(".mobile-shell-header");
  const circles = headerCircles(page);
  await expect(circles).toHaveCount(2);
  const barBox = await bar.boundingBox();
  const circle = await circles.first().boundingBox();
  const calculator = await circles.nth(1).boundingBox();
  const pill = await topic.boundingBox();
  if (!barBox || !circle || !calculator || !pill)
    throw new Error("Missing header geometry");
  const control = await phoneControlHeight(page);
  for (const box of [circle, calculator]) {
    expect(box.width).toBeCloseTo(control, 0);
    expect(box.height).toBeCloseTo(control, 0);
    expect(Math.abs(pill.y - box.y)).toBeLessThanOrEqual(1);
  }
  expect(Math.abs(pill.x - (circle.x + circle.width + 10))).toBeLessThanOrEqual(
    1,
  );
  // The end circle mirrors the start circle: one inline gap from the pill and
  // the header's own gutter from its end edge.
  expect(
    Math.abs(calculator.x - (pill.x + pill.width + 10)),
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
        (pill.x + pill.width) -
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
  test(`${mode} title appears only after the entire heading has scrolled away`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Phone scrolling title");
    await page.setViewportSize({
      width: page.viewportSize()?.width ?? 1440,
      height: 600,
    });
    await page.emulateMedia({ colorScheme: mode });
    await page.goto("/raw-material");
    await expect(pageSearchCircle(page)).toBeVisible();
    const title = page.getByRole("heading", {
      name: "Raw material",
      exact: true,
    });
    const bar = page.locator(".mobile-shell-header");
    const topic = bar.locator(".shell-page-topic");
    const scroll = page.locator(".shell-scroll");
    await expect(title).toBeInViewport();
    await expect(topic).toHaveText("Raw material");
    await expect(topic).toBeHidden();
    await expect(topic).toHaveCSS("backdrop-filter", "none");
    await expect(headerCircles(page)).toHaveCount(2);
    for (const control of await headerCircles(page).all()) {
      await expect(control).toHaveCSS("backdrop-filter", /^blur\(16px\)/);
      await expect(control).toHaveCSS("border-radius", "9999px");
    }

    // Enlarged headings can wrap; collapse only after their last line leaves.
    await title.evaluate((element) => {
      element.style.fontSize = "calc(var(--text-page) * 2)";
    });
    const cutoff = await title.evaluate((element) => {
      const root = element.closest(".shell-scroll");
      const header = document.querySelector(".mobile-shell-header");
      if (!root || !header) throw new Error("Missing shell geometry");
      const boundary = header.getBoundingClientRect().bottom;
      return Math.ceil(
        root.scrollTop + element.getBoundingClientRect().bottom - boundary,
      );
    });
    await scroll.evaluate((element, top) => {
      element.scrollTop = top;
    }, cutoff - 2);
    await expect(topic).toHaveAttribute("data-visible", "false");
    await expect(topic).toHaveCSS("backdrop-filter", "none");
    await scroll.evaluate((element, top) => {
      element.scrollTop = top;
    }, cutoff + 2);
    await expect(topic).toHaveAttribute("data-visible", "true");
    await expect(topic).toHaveCSS("backdrop-filter", /^blur\(16px\)/);
    // The pill stands in for the heading, so the real one steps behind it
    // instead of painting a second copy under the frosted rows.
    await expect(title).toHaveAttribute("data-heading-docked", "true");
    // Frosted phone glass: the wide 16px blur paired with 150% saturation, so
    // scrolling cards visibly glide through it while everything on top stays
    // crisp. Solid surfaces, higher contrast and forced colors still drop the
    // blur cleanly.
    await expect(topic).toHaveCSS(
      "backdrop-filter",
      "blur(16px) saturate(1.5)",
    );
    await expect(topic).toHaveCSS("border-radius", "22px");
    await expect(topic).toHaveCSS("box-shadow", "none");
    for (const control of await headerCircles(page).all()) {
      await expect(control).toHaveCSS("backdrop-filter", /^blur\(16px\)/);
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
    await page.emulateMedia({ forcedColors: "active" });
    await expect(topic).toHaveCSS("backdrop-filter", "none");
    for (const control of await headerCircles(page).all()) {
      await expect(control).toHaveCSS("backdrop-filter", "none");
    }
    await page.emulateMedia({ forcedColors: "none" });
    await page.evaluate(() => {
      document.documentElement.dataset.solidSurfaces = "true";
    });
    await expect(topic).toHaveCSS("backdrop-filter", "none");
    for (const control of await headerCircles(page).all()) {
      await expect(control).toHaveCSS("backdrop-filter", "none");
    }
    await page.evaluate(() => {
      delete document.documentElement.dataset.solidSurfaces;
      document.documentElement.dataset.contrast = "high";
    });
    await expect(topic).toHaveCSS("backdrop-filter", "none");
    for (const control of await headerCircles(page).all()) {
      await expect(control).toHaveCSS("backdrop-filter", "none");
    }
    await page.evaluate(() => {
      delete document.documentElement.dataset.contrast;
    });
    await expect(topic).toHaveCSS("backdrop-filter", /^blur\(16px\)/);
    await expect(topic).toHaveCSS("opacity", "1");
    await expect(topic).toHaveCSS("transform", "none");
    await expect(topic).toHaveText("Raw material");
    const bounds = await topic.boundingBox();
    const barBounds = await bar.boundingBox();
    if (!bounds || !barBounds) throw new Error("Missing title bar");
    expect(bounds.x + bounds.width / 2).toBeCloseTo(
      barBounds.x + barBounds.width / 2,
      0,
    );
    expect(bounds.height).toBeCloseTo(44, 0);
    await expectPhoneHeaderRow(page, topic);
    await expect(topic).toHaveCSS("text-align", "center");
    const menu = await headerCircles(page).first().boundingBox();
    if (!menu) throw new Error("Missing phone controls");
    for (const gapX of [menu.x + menu.width + 5, bounds.x + bounds.width + 5]) {
      expect(
        await page.evaluate(
          ({ x, y }) => {
            const hit = document.elementFromPoint(x, y);
            return (
              hit !== null &&
              Boolean(document.querySelector(".shell-main")?.contains(hit))
            );
          },
          { x: gapX, y: bounds.y + bounds.height / 2 },
        ),
      ).toBe(true);
    }
    expect(await scroll.evaluate((element) => element.scrollTop)).toBe(
      cutoff + 2,
    );
    await expect(title).toHaveCount(1);

    await scroll.evaluate((element) => {
      element.scrollTop = 0;
    });
    await expect(topic).toBeHidden();
    await expect(topic).toHaveCSS("backdrop-filter", "none");
    await expect(title).not.toHaveAttribute("data-heading-docked");
    await expect(title).toBeInViewport();

    await scroll.evaluate((element) => {
      element.scrollTop = 450;
    });
    await expect(topic).toHaveAttribute("data-visible", "true");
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
    await expect(
      page.getByRole("heading", { level: 1, name: "Devices", exact: true }),
    ).toBeInViewport();
    await expect(topic).toHaveText("Devices");
    await expect(topic).toBeHidden();
    expect(await scroll.evaluate((element) => element.scrollTop)).toBe(0);
  });
}

test("scrolling titles respect reduced motion and follow layout changes", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/raw-material");
  await expect(pageSearchCircle(page)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Raw material", exact: true }),
  ).toBeInViewport();
  const scroll = page.locator(".shell-scroll");
  const phoneTopic = page.locator(".mobile-shell-header .shell-page-topic");
  const wideTopic = page.locator(".shell-topbar .shell-page-topic");
  await expect(phoneTopic).toBeHidden();
  await scroll.evaluate((element) => {
    element.scrollTop = 400;
  });
  await expect(phoneTopic).toHaveAttribute("data-visible", "true");
  expect(
    await phoneTopic.evaluate((element) => element.getAnimations().length),
  ).toBe(0);

  await page.setViewportSize({ width: 1024, height: 600 });
  // The form factor rides the CSS and one media-list hook, so crossing the 768
  // boundary keeps the page's mount and its scroll position instead of opening
  // a fresh workspace (design.md Section 2.0). The phone pill is hidden here
  // only because the wide presentation paints no phone header.
  await expect(wideTopic).toHaveCount(0);
  await expect(phoneTopic).toBeHidden();
  await page.setViewportSize({ width: 320, height: 600 });
  await expect(wideTopic).toHaveCount(0);
  // Back on the phone the heading is still scrolled away, so its pill still
  // stands in for it.
  await expect(phoneTopic).toHaveAttribute("data-visible", "true");
  expect(
    await scroll.evaluate((element) => element.scrollTop),
    "crossing the boundary keeps the page's scroll position",
  ).toBeGreaterThan(0);
  await scroll.evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect(phoneTopic).toBeHidden();
});

test("wide company and page controls remain visible while scrolling", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide header");
  await page.setViewportSize({ width: 1440, height: 600 });
  await page.goto("/raw-material");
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
    .getByRole("menuitem", { name: "Job work", exact: true })
    .click();
  await expect(launcher).toBeHidden();
  await expect(pagePicker).toBeVisible();
  await page.getByRole("button", { name: "Close sidebar" }).click();
  const sidebar = page.locator(".shell-sidebar");
  const railCompany = sidebar.locator(".company-switcher-rail");
  await expect(railCompany).toBeVisible();
  await expect(railCompany.locator(".company-switcher-label")).toHaveCount(0);
  const headerCompany = sidebar.locator(".shell-company-control");
  await expect(headerCompany).toHaveAttribute("inert", "");
  await expect(headerCompany).toHaveCSS("opacity", "0");
  const open = sidebar.getByRole("button", { name: "Open sidebar" });
  await expect(open).toBeVisible();
  await expect(
    header.getByRole("button", { name: "Open sidebar" }),
  ).toHaveCount(0);
  await expect(pagePicker).toBeVisible();
  await open.click();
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
  const topic = page.locator(".mobile-shell-header .shell-page-topic");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeInViewport();
  await expect(topic).toHaveText("Settings");
  await expect(topic).toBeHidden();
  await page.getByRole("link", { name: /Appearance/ }).click();
  await expect(
    page.getByRole("heading", { name: "Appearance", exact: true }),
  ).toBeInViewport();
  await expect(topic).toHaveText("Appearance");
  await expect(topic).toBeHidden();
  await page.locator(".shell-scroll").evaluate((element) => {
    element.scrollTop = 400;
  });
  await expect(topic).toHaveAttribute("data-visible", "true");
  await page.goBack();
  await expect(topic).toHaveText("Settings");
  await expect(topic).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeInViewport();
});

test("floating phone title pill fits 390px and 320px including 150% text", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone scrolling title");
  await page.goto("/raw-material");
  await expect(pageSearchCircle(page)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Raw material", exact: true }),
  ).toBeInViewport();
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
    await scroll.evaluate((element) => {
      element.scrollTop = 450;
    });
    await expect(topic).toHaveAttribute("data-visible", "true");
    await expect(topic).toHaveCSS("opacity", "1");
    await expect(topic).toHaveCSS("transform", "none");
    const control = await phoneControlHeight(page);
    // The pill is one control tall, and its corner follows that height, so the
    // radius stays half of it as the reader's text size grows.
    await expect(topic).toHaveCSS("border-radius", `${control / 2}px`);
    await expect(topic).toHaveCSS("backdrop-filter", /^blur\(16px\)/);
    await expectPhoneHeaderRow(page, topic);
    const pill = await topic.boundingBox();
    if (!pill) throw new Error("Missing pill geometry");
    expect(pill.height).toBeGreaterThanOrEqual(control);
    expect(
      await topic.evaluate(
        (element) =>
          element.scrollWidth <= element.clientWidth + 1 &&
          element.scrollHeight <= element.clientHeight + 1,
      ),
    ).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  }
  // The copy is only airborne for the flight; it never outlives the landing.
  await expect(page.locator(".shell-page-topic-morph-ghost")).toHaveCount(0);
});

test("the scrolled phone title keeps its blur through its exit fade", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone scrolling title");
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto("/raw-material");
  const topic = page.locator(".mobile-shell-header .shell-page-topic");
  const scroll = page.locator(".shell-scroll");
  const collapse = async () => {
    // The register grows while its first read lands, so the scroll is repeated
    // until the page is tall enough for the heading to leave the top.
    await expect
      .poll(async () => {
        await scroll.evaluate((element) => {
          element.scrollTop = 450;
        });
        return topic.getAttribute("data-visible");
      })
      .toBe("true");
    await expect(topic).toHaveCSS("opacity", "1");
    await expect(topic).toHaveCSS("backdrop-filter", /^blur\(16px\)/);
  };

  /**
   * Reads the pill on every frame, from the moment the heading comes back up
   * until the pill has hidden. `data-visible` clears on the first frame of the
   * exit fade, so a filter that changed with that attribute leaves the fading
   * pill on screen without its glass and the rows below slide through it
   * unsharpened.
   */
  const sampleExit = () =>
    page.evaluate(async () => {
      const pill = document.querySelector<HTMLElement>(
        ".mobile-shell-header .shell-page-topic",
      );
      const scroller = document.querySelector<HTMLElement>("div.shell-scroll");
      if (!pill || !scroller) throw new Error("Missing the phone title pill");
      const frames: Array<{
        opacity: number;
        visible: boolean;
        filter: string;
      }> = [];
      const gone = new Promise<void>((resolve) => {
        let painted = 0;
        const tick = () => {
          const style = getComputedStyle(pill);
          frames.push({
            opacity: Number(style.opacity),
            visible: style.visibility === "visible",
            filter: style.backdropFilter,
          });
          painted += 1;
          // One frame past the hide samples the state the pill rests in.
          if (style.visibility === "hidden" || painted > 240) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      scroller.scrollTop = 0;
      await Promise.race([
        gone,
        new Promise((resolve) => setTimeout(resolve, 2_000)),
      ]);
      return frames;
    });

  const unsharpened = (
    sampled: Array<{ opacity: number; visible: boolean; filter: string }>,
  ) =>
    sampled.filter(
      (frame) =>
        frame.visible &&
        frame.opacity > 0.05 &&
        !frame.filter.startsWith("blur("),
    );

  // A stalled frame can hide a whole fade, so the scroll runs again until one
  // sample lands while the pill is fading out from a settled visible state.
  const frames: Array<{ opacity: number; visible: boolean; filter: string }> =
    [];
  let sawFade = false;
  for (let attempt = 1; attempt <= 3 && !sawFade; attempt += 1) {
    await collapse();
    const sampled = await sampleExit();
    frames.push(...sampled);
    sawFade = sampled.some(
      (frame) => frame.visible && frame.opacity > 0.05 && frame.opacity < 0.99,
    );
    await expect(topic).toBeHidden();
  }
  expect(
    unsharpened(frames),
    "no frame of the exit fade is on screen without its blur",
  ).toEqual([]);
  expect(sawFade, "the exit fade was read while it painted").toBe(true);
  // The pill the fade ends on paints nothing, so it also holds no pass.
  await expect(topic).toHaveCSS("visibility", "hidden");
  await expect(topic).toHaveCSS("backdrop-filter", "none");

  // Reduced motion has no fade to ride: the glass leaves with the paint on the
  // same frame, so no sample catches it on screen unblurred.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await collapse();
  expect(
    unsharpened(await sampleExit()),
    "reduced motion drops the glass on the frame that stops the paint",
  ).toEqual([]);
  await expect(topic).toBeHidden();
  await expect(topic).toHaveCSS("backdrop-filter", "none");
});

test("long phone titles stay a compact single-line pill at 320px and 150% text", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone scrolling title");
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto("/job-work/received?task=new");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Receive from job worker",
      exact: true,
    }),
  ).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--text-scale", "1.5");
    // Guarantee scroll room regardless of sample-data length.
    const spacer = document.createElement("div");
    spacer.style.height = "1600px";
    document.querySelector(".shell-main")?.append(spacer);
  });
  const bar = page.locator(".mobile-shell-header");
  const topic = bar.locator(".shell-page-topic");
  const label = topic.locator(".shell-page-topic-label");
  await page.locator(".shell-scroll").evaluate((element) => {
    element.scrollTop = 900;
  });
  await expect(topic).toHaveAttribute("data-visible", "true");
  await expect(topic).toHaveCSS("opacity", "1");
  await expect(topic).toHaveText("Receive from job worker");
  await expect(label).toHaveCSS("white-space", "nowrap");
  await expect(label).toHaveCSS("text-overflow", "ellipsis");
  expect(
    await label.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    ),
  ).toBe(true);
  const pill = await topic.boundingBox();
  const header = await bar.boundingBox();
  if (!pill || !header) throw new Error("Missing pill geometry");
  await expectPhoneHeaderRow(page, topic);
  // The pill is exactly one control tall at this text size, and it still sits
  // inside the header's own row.
  expect(pill.height).toBeCloseTo(await phoneControlHeight(page), 0);
  expect(pill.y + pill.height).toBeLessThanOrEqual(header.y + header.height);

  // Bold borders reach the floating circles and pill.
  const circle = page.locator(".mobile-search-circle");
  const edges = () =>
    Promise.all(
      [circle, topic].map((element) =>
        element.evaluate((node) => getComputedStyle(node).borderTopColor),
      ),
    );
  const before = await edges();
  await page.evaluate(() => {
    document.documentElement.dataset.borderContrast = "bold";
  });
  await expect
    .poll(async () => {
      const after = await edges();
      return after[0] !== before[0] && after[1] !== before[1];
    })
    .toBe(true);
  await page.evaluate(() => {
    delete document.documentElement.dataset.borderContrast;
  });

  // Open work pages intentionally block Search; return to the register first.
  await bar.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Job work", exact: true }),
  ).toBeInViewport();
  await page.locator(".shell-scroll").evaluate((element) => {
    element.scrollTop = 450;
  });
  await expect(topic).toHaveAttribute("data-visible", "true");
  // Hidden header chrome leaves no blurred layer behind open Search. The
  // register's Search moved to the bottom-left circle, so the header holds only
  // its navigation and Calculator circles.
  await expect(topic).toHaveCSS("backdrop-filter", /^blur\(16px\)/);
  await page.keyboard.press("Control+k");
  await expect(bar).toHaveAttribute("data-search-open", "true");
  await expect(topic).toHaveCSS("backdrop-filter", "none");
  for (const control of await headerCircles(page).all()) {
    await expect(control).toHaveCSS("backdrop-filter", "none");
    await expect(control).toHaveCSS("opacity", "0");
  }
  // The bottom-left circle steps aside too: only the search bar stays painted.
  await expect(circle).toHaveCSS("opacity", "0");
  await page.getByRole("button", { name: "Exit search" }).click();
  await expect(bar).not.toHaveAttribute("data-search-open", "true");
  await expect(topic).toHaveCSS("backdrop-filter", /^blur\(16px\)/);
});

test("phone heading morph tracks slow scrolling without lagging or snapping", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone scrolling title");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/raw-material");
  await expect(pageSearchCircle(page)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Raw material", exact: true }),
  ).toBeInViewport();

  const metrics = await page.evaluate(async () => {
    const scroll = document.querySelector<HTMLElement>(".shell-scroll");
    const h1 = document.querySelector<HTMLElement>(".page-title");
    const bar = document.querySelector<HTMLElement>(".mobile-shell-header");
    const topic = bar?.querySelector<HTMLElement>(".shell-page-topic");
    const label = topic?.querySelector<HTMLElement>(".shell-page-topic-label");
    if (!scroll || !h1 || !bar || !topic || !label) {
      throw new Error("Missing phone heading geometry");
    }
    const nextFrame = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    // Measure settled pill label width before testing the slow morph.
    scroll.scrollTop = 200;
    await new Promise((resolve) => setTimeout(resolve, 260));
    const settledLabelWidth = label.getBoundingClientRect().width;
    scroll.scrollTop = 0;
    await new Promise((resolve) => setTimeout(resolve, 260));

    // Slow scroll DOWN: verify launch starts at the heading's live vertical
    // centre (no backward downward jump) and lands at the real label's width.
    let dockLaunchDelta: number | null = null;
    let dockLastGhostWidth: number | null = null;
    for (let y = 0; y <= 110; y += 3) {
      scroll.scrollTop = y;
      await nextFrame();
      const ghost = document.querySelector<HTMLElement>(
        ".shell-page-topic-morph-ghost",
      );
      if (ghost) {
        const gr = ghost.getBoundingClientRect();
        if (dockLaunchDelta === null) {
          const hr = h1.getBoundingClientRect();
          dockLaunchDelta = gr.top + gr.height / 2 - (hr.top + hr.height / 2);
        }
        dockLastGhostWidth = gr.width;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 220));

    // Slow scroll UP: keep moving scrollTop across the full exit flight and
    // verify the ghost stays locked to the scrolling heading with zero lag.
    let undockFrames = 0;
    let undockFinalDelta: number | null = null;
    for (let y = 90; y >= 0; y -= 3) {
      scroll.scrollTop = y;
      await nextFrame();
      const ghost = document.querySelector<HTMLElement>(
        ".shell-page-topic-morph-ghost",
      );
      if (ghost) {
        undockFrames += 1;
        const gr = ghost.getBoundingClientRect();
        const hr = h1.getBoundingClientRect();
        undockFinalDelta = gr.top + gr.height / 2 - (hr.top + hr.height / 2);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 200));

    return {
      settledLabelWidth,
      dockLaunchDelta,
      dockLastGhostWidth,
      undockFrames,
      undockFinalDelta,
      remainingGhosts: document.querySelectorAll(
        ".shell-page-topic-morph-ghost",
      ).length,
      stillDocked: h1.hasAttribute("data-heading-docked"),
    };
  });

  expect(metrics.dockLaunchDelta).not.toBeNull();
  // Launch stays on the heading's live axis instead of jumping downward.
  expect(Math.abs(metrics.dockLaunchDelta ?? 99)).toBeLessThanOrEqual(2);
  // Optical width matches the settled 15px pill label so handoff never pops.
  expect(
    Math.abs((metrics.dockLastGhostWidth ?? 0) - metrics.settledLabelWidth),
  ).toBeLessThanOrEqual(2);
  // Undock tracks the moving heading through slow scroll and lands on it.
  expect(metrics.undockFrames).toBeGreaterThan(0);
  expect(Math.abs(metrics.undockFinalDelta ?? 99)).toBeLessThanOrEqual(2);
  expect(metrics.remainingGhosts).toBe(0);
  expect(metrics.stillDocked).toBe(false);
});

test("phone heading copy starts at the heading's exact width, never truncated", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone scrolling title");
  for (const item of [
    { width: 390, scale: "1", nowrap: false, tracking: null },
    // A single-line heading wider than the pill: wide tracking stands in for a
    // long unbreakable title, the case the copy used to clip.
    { width: 320, scale: "1.5", nowrap: true, tracking: "0.4em" },
  ]) {
    await page.setViewportSize({ width: item.width, height: 700 });
    await page.goto("/raw-material");
    await expect(pageSearchCircle(page)).toBeVisible();
    await page.evaluate(({ scale, nowrap, tracking }) => {
      document.documentElement.style.setProperty("--text-scale", scale);
      const heading = document.querySelector<HTMLElement>(
        ".shell-scroll .page-title",
      );
      if (heading && nowrap) heading.style.whiteSpace = "nowrap";
      if (heading && tracking) heading.style.letterSpacing = tracking;
      // Guarantee scroll room regardless of sample-data length.
      const spacer = document.createElement("div");
      spacer.style.height = "1600px";
      document.querySelector(".shell-main")?.append(spacer);
    }, item);
    const reading = await page.evaluate(async () => {
      const scroll = document.querySelector<HTMLElement>(".shell-scroll");
      const heading = document.querySelector<HTMLElement>(
        ".shell-scroll .page-title",
      );
      if (!scroll || !heading)
        throw new Error("Missing phone heading geometry");
      scroll.scrollTop = 0;
      await new Promise((resolve) => setTimeout(resolve, 260));
      const range = document.createRange();
      range.selectNodeContents(heading);
      const line = Array.from(range.getClientRects()).find(
        (rect) => rect.width > 0 && rect.height > 0,
      );
      let sample: {
        ghostFont: number;
        headingFont: number;
        headingWidth: number;
        clientWidth: number;
        scrollWidth: number;
      } | null = null;
      for (let y = 0; y <= 220 && !sample; y += 2) {
        scroll.scrollTop = y;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve()),
        );
        const ghost = document.querySelector<HTMLElement>(
          ".shell-page-topic-morph-ghost",
        );
        if (!ghost) continue;
        // Freeze the flight on its very first frame, so this reads the launch
        // width instead of wherever a slow frame happened to catch it.
        const animations = ghost.getAnimations();
        for (const animation of animations) {
          animation.pause();
          animation.currentTime = 0;
        }
        sample = {
          ghostFont: Number.parseFloat(getComputedStyle(ghost).fontSize),
          headingFont: Number.parseFloat(getComputedStyle(heading).fontSize),
          headingWidth: line?.width ?? 0,
          clientWidth: ghost.clientWidth,
          scrollWidth: ghost.scrollWidth,
        };
        for (const animation of animations) animation.play();
      }
      return sample;
    });
    expect(reading, `a flight launched at ${item.width}px`).not.toBeNull();
    if (!reading) continue;
    expect(
      reading.scrollWidth,
      `the copy is never clipped at ${item.width}px`,
    ).toBeLessThanOrEqual(reading.clientWidth + 1);
    // The ghost's own layout at its scaled font is the heading's own width at
    // that font, so the launch has no width pop in either direction.
    const expected =
      reading.headingWidth * (reading.ghostFont / reading.headingFont);
    expect(
      Math.abs(reading.clientWidth - expected),
      `the copy matches the heading at ${item.width}px`,
    ).toBeLessThanOrEqual(2);
  }
});

test("phone: the 404 title joins the scrolled title pill", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone scrolling title");
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto("/whatsapp-tab");
  await expect(
    page.getByRole("heading", { name: "Page not found", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--text-scale", "1.5");
    const spacer = document.createElement("div");
    spacer.style.height = "1400px";
    document.querySelector(".shell-main")?.append(spacer);
  });
  const topic = page.locator(".mobile-shell-header .shell-page-topic");
  await expect
    .poll(async () => {
      await page.locator(".shell-scroll").evaluate((element) => {
        element.scrollTop = 400;
      });
      return topic.getAttribute("data-visible");
    })
    .toBe("true");
  await expect(topic).toHaveText("Page not found");
});

/**
 * A phone page action belongs to the page header: its box sits inside the
 * header's own height, on the content's trailing edge, and the region under
 * the header starts at or below it. The title may push the action onto a row
 * of its own at large text, which is the case the header used to lose: the
 * action dropped to the left gutter and the header grew past it.
 */
test("a phone page action stays inside the header on the content's right edge", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone page header");
  for (const route of [
    { path: "/raw-material", action: "More raw material actions" },
    { path: "/challans", action: "More challan actions" },
    { path: "/job-work/reconciliation", action: "Report actions" },
  ]) {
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
      const geometry = await page.evaluate(() => {
        const header = document.querySelector(".page-header");
        const cell = header?.querySelector(".page-header-action");
        const circle = cell?.querySelector("button") ?? null;
        if (!header || !circle) throw new Error("Missing page header action");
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
          circle: box(circle),
          title: box(header.querySelector(".page-title") ?? header),
          nextTop: next ? next.getBoundingClientRect().top : headerBox.bottom,
          summaryTop: (() => {
            const summary = document.querySelector(".register-summary");
            return summary ? summary.getBoundingClientRect().top : null;
          })(),
        };
      });
      const { header, circle } = geometry;
      expect(
        circle.y,
        `${where}: action starts inside the header`,
      ).toBeGreaterThanOrEqual(header.y - 0.5);
      expect(
        circle.bottom,
        `${where}: the header's height holds the action's box`,
      ).toBeLessThanOrEqual(header.bottom + 0.5);
      expect(
        Math.abs(circle.right - header.right),
        `${where}: action ends on the content's right edge`,
      ).toBeLessThanOrEqual(1);
      expect(
        geometry.nextTop - header.bottom,
        `${where}: the next region starts at or below the header`,
      ).toBeGreaterThanOrEqual(-0.5);
      if (geometry.summaryTop !== null) {
        expect(
          geometry.summaryTop,
          `${where}: the summary card starts below the header`,
        ).toBeGreaterThanOrEqual(header.bottom - 0.5);
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        `${where}: the header never widens the page`,
      ).toBe(true);
    }
  }
});
