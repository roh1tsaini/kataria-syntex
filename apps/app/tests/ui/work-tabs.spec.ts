import { test, expect } from "./fixtures/app";
import type { Page } from "@playwright/test";
import { beginPointerDrag } from "./fixtures/pointer-drag";

async function openTab(page: Page, name: string) {
  await page.getByRole("button", { name: "New work tab", exact: true }).click();
  const launcher = page.getByRole("menu", { name: "New work tab pages" });
  await expect(launcher).toBeVisible();
  await launcher.getByRole("menuitem", { name, exact: true }).click();
  await expect(launcher).toBeHidden();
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
  const menu = page.getByRole("menu", { name: "New work tab pages" });
  const launcher = page.getByRole("dialog", {
    name: "Search",
    exact: true,
  });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Settings" })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Home", exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(
    menu.getByRole("menuitem", { name: "Orders", exact: true }),
  ).toBeFocused();
  await expect(
    page.getByRole("searchbox", {
      name: "Search raw material entries",
      includeHidden: true,
    }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(launcher).toBeVisible();
  await launcher.getByRole("combobox", { name: "Search" }).fill("Masters");
  await launcher
    .getByRole("option", { name: "Open Masters", exact: true })
    .click();
  await expect(launcher).toBeHidden();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await expect(strip.getByRole("tab")).toHaveText("Masters");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(launcher).toBeVisible();
  await launcher.getByRole("combobox", { name: "Search" }).fill("Text size");
  await launcher.getByRole("option", { name: /Text size/ }).click();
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
  await expect(launcher).toBeVisible();
  await launcher.getByRole("combobox", { name: "Search" }).fill("Raw material");
  await launcher
    .getByRole("option", { name: /Raw material/ })
    .first()
    .click();
  await expect(launcher).toBeHidden();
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
    const pane = page.getByRole("region", { name: "Raw material records" });
    await pane.evaluate((element) => {
      element.scrollTop = 180;
    });
    const savedScroll = await pane.evaluate((element) => element.scrollTop);
    expect(savedScroll).toBeGreaterThan(100);
    await strip.getByRole("tab", { name: "Masters", exact: true }).click();
    await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
    await strip.getByRole("tab", { name: "Raw material", exact: true }).click();
    await expect
      .poll(() => pane.evaluate((element) => element.scrollTop))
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
  const picker = page.getByRole("menu", { name: "New work tab pages" });
  await expect(picker).toBeVisible();
  await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
  await picker.getByRole("menuitem", { name: "Masters", exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await expect(strip.getByRole("tab")).toHaveCount(2);
  const masters = strip.getByRole("tab", { name: "Masters", exact: true });
  const raw = strip.getByRole("tab", { name: "Raw material", exact: true });
  await masters.focus();
  await page.keyboard.press("Home");
  await expect(raw).toBeFocused();
  await raw.press("Enter");
  await expect(page).toHaveURL(/\/raw-material$/);
  const rawBounds = await raw.boundingBox();
  if (!rawBounds)
    throw new Error("The raw material tab is outside the viewport.");
  const start = await beginPointerDrag(page, masters);
  await page.mouse.move(rawBounds.x + 12, start.y, { steps: 8 });
  await page.mouse.up();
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

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: a lifted work tab follows the pointer, shifts its neighbours and cancels on Escape`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Wide work tabs only");
    await page.emulateMedia({
      colorScheme: theme,
      reducedMotion: theme === "light" ? "no-preference" : "reduce",
    });
    await startWork(page);
    await openTab(page, "Masters");
    await openTab(page, "Home");
    const strip = page.getByRole("tablist", { name: "Open work pages" });
    const tabs = strip.getByRole("tab");
    const masters = page.getByRole("tab", { name: "Masters", exact: true });
    const realTab = strip.locator(".work-tab").filter({ has: masters });
    const homeTab = strip.locator(".work-tab").filter({
      has: page.getByRole("tab", { name: "Home", exact: true }),
    });
    const lifted = strip.locator('.work-tab[data-dragging="true"]');
    const initial = await realTab.boundingBox();
    const home = await homeTab.boundingBox();
    if (!initial || !home)
      throw new Error("The work tabs are outside the viewport.");

    const start = await beginPointerDrag(page, masters);
    await page.mouse.move(start.x + 40, start.y + 10, { steps: 5 });
    await expect(lifted.getByRole("tab")).toHaveText("Masters");
    await expect
      .poll(async () => {
        const bounds = await lifted.boundingBox();
        return (
          bounds &&
          Math.round(
            bounds.x + bounds.width / 2 - initial.x - initial.width / 2,
          )
        );
      })
      .toBe(40);
    const during = await lifted.boundingBox();
    if (!during) throw new Error("The lifted tab is outside the viewport.");
    expect(during.width).toBeGreaterThan(initial.width);
    expect(during.y + during.height / 2).toBeCloseTo(
      initial.y + initial.height / 2,
    );
    await expect(strip.locator('[data-drag-origin="true"]')).toHaveCount(1);

    await page.mouse.move(start.x + home.x - initial.x, start.y, { steps: 8 });
    await expect(homeTab).toHaveAttribute("data-shift", "left");
    await expect(homeTab).toHaveCSS(
      "transition-duration",
      theme === "light" ? "0.15s, 0.1s, 0.1s, 0.1s" : "0s",
    );
    await expect
      .poll(async () => (await homeTab.boundingBox())?.x)
      .toBeLessThan(home.x - 100);
    const stripBounds = await strip.boundingBox();
    if (!stripBounds) throw new Error("The tab strip is outside the viewport.");
    const stripEnd = stripBounds.x + stripBounds.width;
    await page.mouse.move(stripEnd + 15, start.y);
    await expect
      .poll(async () => {
        const bounds = await lifted.boundingBox();
        return bounds && Math.round(bounds.x + bounds.width - stripEnd);
      })
      .toBe(0);
    await realTab.evaluate((element) => {
      element.addEventListener("transitionrun", (event) => {
        if (
          event instanceof TransitionEvent &&
          event.propertyName === "transform"
        )
          element.setAttribute("data-return-animated", "true");
      });
    });
    await page.keyboard.press("Escape");
    await expect(lifted).toHaveCount(0);
    if (theme === "light")
      await expect(realTab).toHaveAttribute("data-return-animated", "true");
    await page.mouse.move(start.x, start.y);
    await page.mouse.up();
    await expect(tabs).toHaveText(["Raw material", "Masters", "Home"]);
    await expect(page).toHaveURL(/\/$/);
    await expect
      .poll(async () => (await realTab.boundingBox())?.x)
      .toBe(initial.x);
    await expect
      .poll(async () => (await homeTab.boundingBox())?.x)
      .toBe(home.x);

    const retry = await beginPointerDrag(page, masters);
    await page.mouse.move(retry.x + home.x - initial.x, retry.y, { steps: 8 });
    await page.mouse.up();
    await expect(tabs).toHaveText(["Raw material", "Home", "Masters"]);
    await expect(
      page.getByRole("status").filter({ hasText: "Masters moved" }),
    ).toHaveText("Masters moved to position 3 of 3.");
    await expect(page).toHaveURL(/\/$/);
    await masters.click();
    await expect(page).toHaveURL(/\/masters$/);
  });
}

test("workspace shows one page with floating tabs and no split actions", async ({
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
  expect(connected.bottomRadius).toBeGreaterThan(0);
  expect(connected.background).not.toBe(connected.pageBackground);
  expect(connected.divider).toBe("rgba(0, 0, 0, 0)");
  expect(connected.tabBottom).toBeLessThan(connected.topbarBottom);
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
  await page.getByRole("button", { name: "Back", exact: true }).click();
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
  const bar = await page.locator(".shell-topbar").boundingBox();
  expect(bar?.height).toBe(52);
  expect(dimensions.height).toBeLessThanOrEqual(bar?.height ?? 0);
  expect(dimensions.scrollHeight).toBeLessThanOrEqual(dimensions.height);
  await strip.evaluate((element) => {
    element.scrollLeft = 0;
  });
  await expect
    .poll(() => strip.evaluate((element) => element.scrollLeft))
    .toBe(0);
});

test("coarse wide tabs fit the 56px title bar", async ({ page, isMobile }) => {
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
  expect(header.height).toBe(56);
  expect(tab.y).toBeGreaterThan(header.y);
  expect(tab.height).toBe(44);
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

test("wide shell insets tabs and keeps one page within the viewport", async ({
  page,
  isMobile,
}) => {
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
    // Without a saved choice the sidebar is open from 1024px and closed
    // below it, where the top bar's Open sidebar control leads the tabs.
    const sidebarOpen = width >= 1024;
    await expect(page.locator(".app-shell-root")).toHaveAttribute(
      "data-sidebar",
      sidebarOpen ? "open" : "closed",
    );
    const leading = sidebarOpen
      ? page.locator(".shell-sidebar")
      : page.getByRole("button", { name: "Open sidebar", exact: true });
    await expect(leading).toBeVisible();
    const tabBox = await strip.boundingBox();
    const brandBox = await page
      .locator(
        sidebarOpen
          ? ".shell-brand-row"
          : ".shell-topbar .shell-sidebar-toggle",
      )
      .boundingBox();
    const sidebarBox = await leading.boundingBox();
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
    expect(firstTabBox.x).toBeGreaterThan(sidebarBox.x + sidebarBox.width);
    // A closed sidebar is inert, so its company control leaves the
    // accessibility tree until the sidebar opens again.
    if (sidebarOpen) {
      expect(tabBox.y).toBeGreaterThanOrEqual(sidebarBox.y);
      expect(
        await company.evaluate((element) =>
          Boolean(element.closest(".shell-sidebar")),
        ),
      ).toBe(true);
    } else await expect(company).toHaveCount(0);
    expect(
      Math.abs(
        tabBox.y + tabBox.height / 2 - (brandBox.y + brandBox.height / 2),
      ),
    ).toBeLessThanOrEqual(10);
    expect(addBox.x - (lastTabBox.x + lastTabBox.width)).toBeGreaterThanOrEqual(
      0,
    );
    expect(addBox.x - (lastTabBox.x + lastTabBox.width)).toBeGreaterThan(0);
    expect(topbarBox.height).toBe(52);
    expect(firstTabBox.y).toBeGreaterThan(topbarBox.y);
    expect(firstTabBox.height).toBe(36);
    expect(addBox.height).toBe(36);
    if (sidebarOpen)
      expect(Math.abs(brandBox.height - topbarBox.height)).toBeLessThanOrEqual(
        1,
      );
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
    expect(active.bottomRadius).toBeGreaterThan(0);
    expect(active.bottom).toBeLessThan(topbarBox.y + topbarBox.height);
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
      await expect(page.locator('.work-tab[data-active="true"]')).toBeVisible();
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
  await page.getByRole("button", { name: "Close sidebar" }).click();
  await expect(company).toBeHidden();
  await page.getByRole("button", { name: "Open sidebar" }).click();
  await expect(company).toHaveAccessibleName(/^Company: /);
  await expect(company.locator(".company-switcher-label")).toBeVisible();
  await company.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
});
