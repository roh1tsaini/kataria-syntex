import { test, expect } from "./fixtures/app";

test.use({ reducedMotion: "no-preference" });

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
    await expect(
      page.getByRole("searchbox", { name: "Search raw material entries" }),
    ).toBeVisible();
    const title = page.getByRole("heading", {
      name: "Raw material",
      exact: true,
    });
    const bar = page.locator(
      isMobile ? ".mobile-shell-header" : ".shell-topbar",
    );
    const topic = bar.locator(".shell-page-topic");
    const scroll = page.locator(".shell-scroll");
    await expect(title).toBeInViewport();
    await expect(topic).toHaveText("Raw material");
    await expect(topic).toBeHidden();
    await expect(topic).toHaveCSS("backdrop-filter", "none");
    await expect(bar.locator(".mobile-shell-circle")).toHaveCount(2);
    for (const control of await bar.locator(".mobile-shell-circle").all()) {
      await expect(control).toHaveCSS("backdrop-filter", /^blur\(10px\)/);
    }

    // Enlarged headings can wrap; collapse only after their last line leaves.
    await title.evaluate((element) => {
      element.style.fontSize = "calc(var(--text-page) * 2)";
    });
    const cutoff = await title.evaluate((element, phone) => {
      const root = element.closest(".shell-scroll");
      const header = document.querySelector(".mobile-shell-header");
      if (!root || !header) throw new Error("Missing shell geometry");
      const boundary = phone
        ? header.getBoundingClientRect().bottom
        : root.getBoundingClientRect().top;
      return Math.ceil(
        root.scrollTop + element.getBoundingClientRect().bottom - boundary,
      );
    }, isMobile);
    await scroll.evaluate((element, top) => {
      element.scrollTop = top;
    }, cutoff - 2);
    await expect(topic).toHaveAttribute("data-visible", "false");
    await scroll.evaluate((element, top) => {
      element.scrollTop = top;
    }, cutoff + 2);
    await expect(topic).toHaveAttribute("data-visible", "true");
    await expect(topic).toHaveCSS("backdrop-filter", /^blur\(10px\)/);
    await page.emulateMedia({ forcedColors: "active" });
    await expect(topic).toHaveCSS("backdrop-filter", "none");
    for (const control of await bar.locator(".mobile-shell-circle").all()) {
      await expect(control).toHaveCSS("backdrop-filter", "none");
    }
    await page.emulateMedia({ forcedColors: "none" });
    await expect(topic).toHaveCSS("opacity", "1");
    await expect(topic).toHaveCSS("transform", "none");
    await expect(topic).toHaveText("Raw material");
    const bounds = await topic.boundingBox();
    const barBounds = await bar.boundingBox();
    if (!bounds || !barBounds) throw new Error("Missing title bar");
    expect(bounds.x).toBeLessThan(barBounds.x + barBounds.width / 2);
    expect(bounds.x + bounds.width).toBeLessThan(barBounds.x + barBounds.width);
    expect(bounds.height).toBeLessThanOrEqual(44);
    if (isMobile) {
      const menu = await bar
        .getByRole("button", { name: "Open navigation" })
        .boundingBox();
      const search = await bar
        .getByRole("button", { name: "Search" })
        .boundingBox();
      if (!menu || !search) throw new Error("Missing phone controls");
      expect(bounds.x).toBe(menu.x + menu.width + 10);
      expect(bounds.x + bounds.width).toBe(search.x - 10);
      await expect(topic).toHaveCSS("text-align", "center");
    } else {
      await expect(topic).toHaveCSS("border-top-width", "0px");
      await expect(topic).toHaveCSS("border-radius", "0px");
      await expect(topic).toHaveCSS("box-shadow", "none");
    }
    expect(await scroll.evaluate((element) => element.scrollTop)).toBe(
      cutoff + 2,
    );
    await expect(title).toHaveCount(1);

    await scroll.evaluate((element) => {
      element.scrollTop = 0;
    });
    await expect(topic).toBeHidden();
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
      page.getByRole("heading", { name: "Devices", exact: true }),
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
  await expect(
    page.getByRole("searchbox", { name: "Search raw material entries" }),
  ).toBeVisible();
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
  // Entering another presentation starts a fresh workspace at the current URL.
  await expect(wideTopic).toHaveCount(0);
  await expect(phoneTopic).toBeHidden();
  await page.setViewportSize({ width: 320, height: 600 });
  await expect(phoneTopic).toBeHidden();
  await expect(wideTopic).toHaveCount(0);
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
    .getByRole("menuitem", { name: "Connected devices", exact: true })
    .click();
  await expect(launcher).toBeHidden();
  await expect(pagePicker).toBeVisible();
  await page.getByRole("button", { name: "Close sidebar" }).click();
  await expect(company).toBeHidden();
  const open = header.getByRole("button", { name: "Open sidebar" });
  await expect(open).toBeVisible();
  await expect(pagePicker).toBeVisible();
  await open.click();
  await expect(company).toBeVisible();
  await expect(company).toHaveAttribute("title", /^Company: .+/);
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
