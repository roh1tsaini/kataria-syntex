import { test, expect } from "./fixtures/app";
import type { Page } from "@playwright/test";

async function openTab(page: Page, name: string) {
  await page.getByRole("button", { name: "New work tab", exact: true }).click();
  await page.getByRole("option", { name: new RegExp(`^${name} `) }).click();
  await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
}

async function startWork(page: Page) {
  await page.goto("/raw-material");
  // The initial company load resets the tab scope. Capture identities only
  // after the receipt register is ready for work.
  await expect(
    page.getByRole("searchbox", { name: "Search raw material entries" }),
  ).toBeVisible();
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: sidebar replaces the current tab and preserves other tabs`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Wide work tabs only");
    await page.emulateMedia({ colorScheme: theme });
    await startWork(page);
    const strip = page.getByRole("tablist", { name: "Open work pages" });
    const firstId = await strip.getByRole("tab").first().getAttribute("id");
    await page.getByRole("link", { name: "Masters", exact: true }).click();
    await expect(strip.getByRole("tab")).toHaveCount(1);
    await expect(strip.getByRole("tab")).toHaveAttribute("id", firstId ?? "");
    await expect(strip.getByRole("tab")).toHaveText("Masters");
    await page.getByRole("link", { name: "Raw material", exact: true }).click();
    const search = page.getByRole("searchbox", {
      name: "Search raw material entries",
    });
    await search.fill("FIRST-TAB-FILTER");
    await openTab(page, "Masters");
    const secondId = await strip.getByRole("tab").nth(1).getAttribute("id");
    expect(secondId).not.toBe(firstId);
    await page
      .getByRole("link", { name: "Connected devices", exact: true })
      .click();
    await expect(strip.getByRole("tab")).toHaveCount(2);
    await expect(strip.getByRole("tab").nth(1)).toHaveAttribute(
      "id",
      secondId ?? "",
    );
    await expect(strip.getByRole("tab").nth(1)).toHaveText("Connected devices");
    await page.getByRole("link", { name: "Raw material", exact: true }).click();
    await expect(strip.getByRole("tab")).toHaveCount(2);
    await expect(strip.getByRole("tab").nth(1)).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(search).toHaveValue("");
    await search.fill("SECOND-TAB-FILTER");
    const controls = await strip.getByRole("tab").evaluateAll((tabs) =>
      tabs.map((tab) => ({
        id: tab.id,
        controls: tab.getAttribute("aria-controls"),
      })),
    );
    expect(new Set(controls.map((tab) => tab.id)).size).toBe(2);
    expect(new Set(controls.map((tab) => tab.controls)).size).toBe(2);
    await strip.getByRole("tab").first().click();
    await expect(search).toHaveValue("FIRST-TAB-FILTER");
    await strip.getByRole("tab").nth(1).click();
    await expect(search).toHaveValue("SECOND-TAB-FILTER");
    await strip
      .getByRole("tab")
      .nth(1)
      .locator("..")
      .getByRole("button", { name: "Close Raw material tab" })
      .click();
    await expect(strip.getByRole("tab")).toHaveCount(1);
    await expect(search).toHaveValue("FIRST-TAB-FILTER");
  });
}

test("only choosing a work page from + creates a tab", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await page.getByRole("button", { name: "New work tab" }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await page.getByRole("button", { name: "Search pages", exact: true }).click();
  await page.getByRole("option", { name: /^Masters / }).click();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await expect(strip.getByRole("tab")).toHaveText("Masters");
  await page.getByRole("button", { name: "New work tab" }).click();
  await page.getByRole("option", { name: /^Settings / }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  await expect(page.locator(".work-tab")).toHaveCount(1);
  await settings.getByRole("button", { name: "Close settings" }).click();
  await expect(settings).toBeHidden();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await expect(strip.getByRole("tab")).toHaveText("Masters");
  await page.getByRole("link", { name: "Raw material", exact: true }).click();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await page.keyboard.press("Control+k");
  await page.getByRole("option", { name: /^Raw material / }).click();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await openTab(page, "Raw material");
  await expect(
    strip.getByRole("tab", { name: "Raw material", exact: true }),
  ).toHaveCount(2);
  await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
});

test("Back and Forward replace the current tab without growing the strip", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const firstId = await strip.getByRole("tab").getAttribute("id");
  await page.getByRole("link", { name: "Masters", exact: true }).click();
  await page
    .getByRole("link", { name: "Connected devices", exact: true })
    .click();
  await page.goBack();
  await expect(strip.getByRole("tab")).toHaveText("Masters");
  await page.goBack();
  await expect(strip.getByRole("tab")).toHaveText("Raw material");
  await page.goForward();
  await expect(strip.getByRole("tab")).toHaveText("Masters");
  await expect(strip.getByRole("tab")).toHaveAttribute("id", firstId ?? "");
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await openTab(page, "Connected devices");
  const secondId = await strip.getByRole("tab").nth(1).getAttribute("id");
  await page.goBack();
  await expect(strip.getByRole("tab")).toHaveCount(2);
  await expect(strip.getByRole("tab").nth(1)).toHaveText("Masters");
  await expect(strip.getByRole("tab").nth(1)).toHaveAttribute(
    "id",
    secondId ?? "",
  );
  await expect(strip.getByRole("tab").nth(1)).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: work tabs retain page searches and scroll on wide layouts only`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({
      width: page.viewportSize()?.width ?? 1440,
      height: 600,
    });
    await page.goto("/raw-material");
    const search = page.getByRole("searchbox", {
      name: "Search raw material entries",
    });
    await expect(search).toBeVisible();
    if (isMobile) {
      await expect(
        page.getByRole("tablist", { name: "Open work pages" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "New work tab" }),
      ).toHaveCount(0);
      await page
        .getByRole("button", { name: "Open navigation", exact: true })
        .click();
      await page
        .getByRole("link", { name: "Masters", exact: true })
        .filter({ visible: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Masters", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("tablist", { name: "Open work pages" }),
      ).toHaveCount(0);
      return;
    }
    const strip = page.getByRole("tablist", { name: "Open work pages" });
    await expect(
      strip.getByRole("tab", { name: "Raw material", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await search.fill("NO-MATCH-TAB-SEARCH");
    await openTab(page, "Masters");
    await expect(
      page.getByRole("heading", { name: "Masters", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
    await strip.getByRole("tab", { name: "Raw material", exact: true }).click();
    await expect(search).toHaveValue("NO-MATCH-TAB-SEARCH");
    await search.fill("");
    const pane = page.locator(".shell-tab-pane.shell-scroll:visible");
    await pane.evaluate((element) => {
      element.scrollTop = 180;
    });
    const savedScroll = await pane.evaluate((element) => element.scrollTop);
    expect(savedScroll).toBeGreaterThan(100);
    await strip.getByRole("tab", { name: "Masters", exact: true }).click();
    await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
    await strip.getByRole("tab", { name: "Raw material", exact: true }).click();
    await expect
      .poll(() =>
        page
          .locator(".shell-tab-pane.shell-scroll:visible")
          .evaluate((element) => element.scrollTop),
      )
      .toBe(savedScroll);
    await expect(strip.getByRole("tab")).toHaveCount(2);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });
}

test("page picker, keyboard selection, reordering and closing tabs", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.goto("/raw-material");
  await expect(
    page.getByRole("heading", { name: "Raw material", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "New work tab", exact: true }).click();
  const picker = page.locator('[data-work-page="choice"]');
  await picker.getByRole("option", { name: /Masters/ }).click();
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await expect(strip.getByRole("tab")).toHaveCount(2);
  const masters = strip.getByRole("tab", { name: "Masters", exact: true });
  await masters.focus();
  await page.keyboard.press("Home");
  await expect(
    strip.getByRole("tab", { name: "Raw material", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/raw-material$/);
  await masters
    .locator("..")
    .dragTo(
      strip
        .getByRole("tab", { name: "Raw material", exact: true })
        .locator(".."),
    );
  await expect(strip.getByRole("tab").first()).toHaveText("Masters");
  await strip
    .getByRole("button", { name: "Close Masters tab", exact: true })
    .click();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await strip
    .getByRole("button", { name: "Close Raw material tab", exact: true })
    .click();
  await expect(
    strip.getByRole("tab", { name: "Home", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(strip.getByRole("tab")).toHaveCount(1);
});

test("workspace shows one connected page with no split actions", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto("/raw-material");
  await openTab(page, "Masters");
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await expect(strip.getByRole("tab")).toHaveCount(2);
  await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
  await expect(page.locator("[data-split]")).toHaveCount(0);
  const verticalFit = await page
    .locator(".shell-tab-pane:visible")
    .evaluate((element) => {
      const main = element.closest(".shell-main");
      if (!main) throw new Error("Missing workspace");
      return Math.abs(
        element.getBoundingClientRect().bottom -
          main.getBoundingClientRect().bottom,
      );
    });
  expect(verticalFit).toBeLessThanOrEqual(1);
  await expect(page.locator(".work-tab-unit")).toHaveCount(0);

  await strip
    .getByRole("tab", { name: "Masters", exact: true })
    .click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Split tab" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("menuitem", { name: "Separate tabs" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  const active = page.locator('.work-tab[data-active="true"]');
  const inactive = page.locator('.work-tab:not([data-active="true"])');
  const connected = await active.evaluate((element) => {
    const root = document.querySelector(".app-shell-root");
    const topbar = document.querySelector(".shell-topbar");
    if (!root || !topbar) throw new Error("Missing shell geometry");
    const style = getComputedStyle(element);
    return {
      background: style.backgroundColor,
      pageBackground: getComputedStyle(root).backgroundColor,
      topRadius: parseFloat(style.borderTopLeftRadius),
      bottomRadius: parseFloat(style.borderBottomLeftRadius),
      divider: getComputedStyle(topbar, "::after").backgroundColor,
      zIndex: style.zIndex,
      tabBottom: element.getBoundingClientRect().bottom,
      topbarBottom: topbar.getBoundingClientRect().bottom,
    };
  });
  expect(connected.topRadius).toBeGreaterThan(0);
  expect(connected.bottomRadius).toBe(0);
  expect(connected.background).toBe(connected.pageBackground);
  expect(connected.divider).not.toBe("rgba(0, 0, 0, 0)");
  expect(Number(connected.zIndex)).toBeGreaterThan(0);
  expect(
    Math.abs(connected.tabBottom - connected.topbarBottom),
  ).toBeLessThanOrEqual(1);
  const inactiveBackground = await inactive.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(inactiveBackground).not.toBe(connected.background);

  const paneTop = await page
    .locator(".shell-tab-pane:visible")
    .evaluate((element) => element.getBoundingClientRect().top);
  const notice = page.locator(".shell-demo-notice");
  if (await notice.count()) {
    const noticeBox = await notice.evaluate((element) => {
      const style = getComputedStyle(element);
      const root = document.querySelector(".app-shell-root");
      if (!root) throw new Error("Missing shell root");
      return {
        background: style.backgroundColor,
        pageBackground: getComputedStyle(root).backgroundColor,
        borderBottom: style.borderBottomWidth,
        top: element.getBoundingClientRect().top,
        bottom: element.getBoundingClientRect().bottom,
      };
    });
    expect(noticeBox.background).toBe(noticeBox.pageBackground);
    expect(noticeBox.borderBottom).toBe("0px");
    expect(
      Math.abs(noticeBox.top - connected.topbarBottom),
    ).toBeLessThanOrEqual(1);
    expect(Math.abs(noticeBox.bottom - paneTop)).toBeLessThanOrEqual(1);
  } else {
    expect(Math.abs(connected.topbarBottom - paneTop)).toBeLessThanOrEqual(1);
  }
});

test("open forms block tab changes and keep the entered draft", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  await openTab(page, "Masters");
  const strip = page.getByRole("tablist", {
    name: "Open work pages",
    includeHidden: true,
  });
  await strip.getByRole("tab", { name: "Raw material", exact: true }).click();
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  const form = page.locator(`[data-work-page="receipt"]`);
  await form.getByLabel("Net weight", { exact: false }).fill("42");
  await strip
    .getByRole("tab", { name: "Masters", exact: true, includeHidden: true })
    .evaluate((element) => (element as HTMLButtonElement).click());
  await expect(page).toHaveURL(/\/raw-material\?task=receipt.new/);
  await page
    .getByRole("link", { name: "Masters", exact: true, includeHidden: true })
    .evaluate((element) => (element as HTMLAnchorElement).click());
  await expect(page).toHaveURL(/\/raw-material\?task=receipt.new/);
  await expect(form.getByLabel("Net weight", { exact: false })).toHaveValue(
    "42",
  );
  await form.getByRole("button", { name: "Back", exact: true }).click();
  await expect(form).toBeHidden();
  await strip.getByRole("tab", { name: "Masters", exact: true }).click();
  await expect(page).toHaveURL(/\/masters$/);
});

test("closing the last default tab replaces its page DOM", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.goto("/");
  const panel = page.getByRole("tabpanel", { name: "Home" });
  await expect(panel).toBeVisible();
  await panel.evaluate((element) => {
    element.dataset.closedTabMarker = "old";
  });
  await page.getByRole("button", { name: "Close Home tab" }).click();
  await expect(page.getByRole("tabpanel", { name: "Home" })).toBeVisible();
  await expect(
    page.getByRole("tabpanel", { name: "Home" }),
  ).not.toHaveAttribute("data-closed-tab-marker", "old");
});

test("tab keyboard shortcuts close and reorder without using browser shortcuts", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.goto("/raw-material");
  await openTab(page, "Masters");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const masters = strip.getByRole("tab", { name: "Masters", exact: true });
  await masters.focus();
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  await expect(strip.getByRole("tab").first()).toHaveText("Masters");
  await expect(masters).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await expect(page).toHaveURL(/\/raw-material$/);
});

test("overflowing work tabs remain scrollable without reducing bar height", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.setViewportSize({ width: 768, height: 700 });
  await page.goto("/raw-material");
  for (const name of [
    "Home",
    "Masters",
    "Send to job worker",
    "Receive from job worker",
  ]) {
    await openTab(page, name);
    await expect(page.getByRole("tab", { name, exact: true })).toBeVisible();
  }
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const dimensions = await strip.evaluate((element) => ({
    width: element.clientWidth,
    scrollWidth: element.scrollWidth,
    height: element.clientHeight,
    scrollHeight: element.scrollHeight,
  }));
  expect(dimensions.scrollWidth).toBeGreaterThan(dimensions.width);
  expect(dimensions.height).toBe(40);
  expect(dimensions.scrollHeight).toBeLessThanOrEqual(dimensions.height);
  await strip.evaluate((element) => {
    element.scrollLeft = 0;
  });
  await expect
    .poll(() => strip.evaluate((element) => element.scrollLeft))
    .toBe(0);
});

test("coarse wide tabs fill the 44px title bar", async ({ page, isMobile }) => {
  test.skip(isMobile, "Wide work tabs only");
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await page.goto("/raw-material");
  await expect(
    page.getByRole("tab", { name: "Raw material", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
  ).toBe(true);
  const header = await page.locator(".shell-topbar").boundingBox();
  const tab = await page.locator(".work-tab").first().boundingBox();
  const add = await page
    .getByRole("button", { name: "New work tab" })
    .boundingBox();
  const company = await page.locator(".shell-brand-row").boundingBox();
  if (!header || !tab || !add || !company)
    throw new Error("Missing coarse geometry");
  expect(header.height).toBe(44);
  expect(Math.abs(tab.y - header.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(tab.height - header.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(company.height - header.height)).toBeLessThanOrEqual(1);
  expect(add.height).toBeGreaterThanOrEqual(44);
  for (const control of [
    page.getByRole("tab", { name: "Raw material", exact: true }),
    page.getByRole("button", { name: "Close Raw material tab" }),
  ]) {
    const box = await control.boundingBox();
    if (!box) throw new Error("Missing coarse control geometry");
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.y).toBeGreaterThanOrEqual(tab.y);
    expect(box.y + box.height).toBeLessThanOrEqual(tab.y + tab.height);
  }
  await session.detach();
});

test("wide shell starts tabs at the sidebar edge and keeps one page within the viewport", async ({
  page,
  isMobile,
}, testInfo) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto("/raw-material");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const company = page.getByRole("combobox", { name: /^Company:/ });
  await expect(company).toBeVisible();
  await company.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("heading", { name: "Raw material", exact: true }),
  ).toBeVisible();
  await openTab(page, "Masters");
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
  for (const width of [1440, 1024, 768]) {
    await page.setViewportSize({ width, height: 700 });
    const tabBox = await strip.boundingBox();
    const brandBox = await page.locator(".shell-brand-row").boundingBox();
    const sidebarBox = await page.locator(".shell-sidebar").boundingBox();
    const topbarBox = await page.locator(".shell-topbar").boundingBox();
    const firstTabBox = await strip.locator(".work-tab").first().boundingBox();
    const activeTabBox = await page
      .locator('.work-tab[data-active="true"]')
      .boundingBox();
    const addBox = await page
      .getByRole("button", { name: "New work tab" })
      .boundingBox();
    const lastTabBox = await strip.locator(".work-tab").last().boundingBox();
    const panes = await page.locator(".shell-tab-pane:visible").count();
    expect(
      tabBox &&
        brandBox &&
        sidebarBox &&
        topbarBox &&
        firstTabBox &&
        activeTabBox &&
        addBox &&
        lastTabBox,
    ).toBeTruthy();
    if (
      !tabBox ||
      !brandBox ||
      !sidebarBox ||
      !topbarBox ||
      !firstTabBox ||
      !activeTabBox ||
      !addBox ||
      !lastTabBox
    )
      throw new Error("Missing shell geometry");
    expect(
      Math.abs(firstTabBox.x - (sidebarBox.x + sidebarBox.width)),
    ).toBeLessThanOrEqual(1);
    expect(Math.abs(firstTabBox.x - topbarBox.x)).toBeLessThanOrEqual(1);
    expect(tabBox.y).toBeGreaterThanOrEqual(sidebarBox.y);
    expect(
      await company.evaluate((element) =>
        Boolean(element.closest(".shell-sidebar")),
      ),
    ).toBe(true);
    expect(
      Math.abs(
        tabBox.y + tabBox.height / 2 - (brandBox.y + brandBox.height / 2),
      ),
    ).toBeLessThanOrEqual(10);
    expect(addBox.x - (lastTabBox.x + lastTabBox.width)).toBeGreaterThanOrEqual(
      0,
    );
    expect(addBox.x - (lastTabBox.x + lastTabBox.width)).toBeLessThanOrEqual(1);
    expect(topbarBox.height).toBe(40);
    expect(Math.abs(firstTabBox.y - topbarBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(firstTabBox.height - topbarBox.height)).toBeLessThanOrEqual(
      1,
    );
    expect(Math.abs(brandBox.height - topbarBox.height)).toBeLessThanOrEqual(1);
    expect(panes).toBe(1);
    const active = await page
      .locator('.work-tab[data-active="true"]')
      .evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          topRadius: parseFloat(style.borderTopLeftRadius),
          bottomRadius: parseFloat(style.borderBottomLeftRadius),
          bottom: element.getBoundingClientRect().bottom,
        };
      });
    expect(active.topRadius).toBeGreaterThan(0);
    expect(active.bottomRadius).toBe(0);
    expect(
      Math.abs(active.bottom - topbarBox.y - topbarBox.height),
    ).toBeLessThanOrEqual(1);
    await strip.getByRole("tab", { name: "Raw material", exact: true }).click();
    await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
    const raw = page.locator(".shell-tab-pane:visible");
    const metric = raw.locator(".metric").filter({ hasText: "Total received" });
    const value = metric.locator(".metric-value span").first();
    await expect(value).toHaveText("9,549.025");
    const metricBox = await metric.boundingBox();
    const valueBox = await value.boundingBox();
    if (!metricBox || !valueBox) throw new Error("Missing metric geometry");
    expect(valueBox.x).toBeGreaterThanOrEqual(metricBox.x);
    expect(valueBox.x + valueBox.width).toBeLessThanOrEqual(
      metricBox.x + metricBox.width,
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.screenshot({
        path: testInfo.outputPath(`connected-${width}-${theme}.png`),
      });
    }
    for (const heading of [
      page.getByRole("heading", { name: "Raw material", exact: true }),
    ]) {
      expect(
        await heading.evaluate(
          (element) => element.scrollWidth <= element.clientWidth,
        ),
      ).toBe(true);
    }
  }
  await page.setViewportSize({ width: 1440, height: 700 });
  await expect(company).toHaveAccessibleName(/^Company: /);
  await expect(company.locator(".company-switcher-label")).toBeVisible();
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(company).toHaveAccessibleName(/^Company: /);
  await expect(company.locator(".company-switcher-label")).toHaveCount(0);
  await company.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
});
