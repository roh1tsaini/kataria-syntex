import type { Page } from "@playwright/test";
import { addOpenOrders, test, expect } from "./fixtures/app";
import { hold } from "./fixtures/hold";
import { openTab } from "./fixtures/work-tab";

/** The page's two floating buttons, and what a tap on each would hit. */
async function floating(page: Page) {
  return page.evaluate(() => {
    const host = document.querySelector(".mobile-primary-action-host");
    const at = (element: Element | null | undefined) => {
      if (!element) return null;
      const { x, right, y, height, width } = element.getBoundingClientRect();
      const target = document.elementFromPoint(x + width / 2, y + height / 2);
      return {
        x: Math.round(x),
        right: Math.round(right),
        hit: target?.closest("button")?.getAttribute("aria-label") ?? null,
      };
    };
    return {
      buttons: host?.querySelectorAll("button").length ?? 0,
      action: at(host?.querySelector(".page-primary-action")),
      filter: at(document.querySelector(".mobile-filter-circle")),
    };
  });
}

test("phone: the main button and the Sort circle stand alone and apart on Challans", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Phone layout only");
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/challans");
    await expect
      .poll(async () => (await floating(page)).action?.hit)
      .toBe("New challan");
    await expect
      .poll(async () => (await floating(page)).filter?.hit)
      .toBe("Sort");
    const { action, filter, buttons } = await floating(page);
    // A page's settings are in Settings, so no gear joins the main button.
    expect(buttons).toBe(1);
    expect(action?.x ?? 0).toBeGreaterThanOrEqual(filter?.right ?? Infinity);
  }
});

test("phone: the floating buttons stay put behind the menu and leave for Calculator and Search", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Phone layout only");
  await page.goto("/challans");
  await expect
    .poll(async () => (await floating(page)).action?.hit)
    .toBe("New challan");
  const rest = (await floating(page)).action?.x;

  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  await expect(page.locator(".shell-nav-drawer")).toBeVisible();
  const behind = (await floating(page)).action;
  expect(behind?.x).toBe(rest);
  expect(behind?.hit).not.toBe("New challan");
  await page.keyboard.press("Escape");
  await expect(page.locator(".shell-nav-drawer")).toBeHidden();

  await page.getByRole("button", { name: "Calculator", exact: true }).click();
  const capsule = page.locator(
    ".mobile-primary-action-host .page-primary-action",
  );
  await expect(capsule).toHaveCSS("opacity", "0");
  await expect(capsule).toHaveCSS("pointer-events", "none");
});

test("phone: the loading frame and a failed list keep the same floating buttons", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Phone layout only");
  const chunk = hold();
  await page.route("**/assets/challans-*.js", async (route) => {
    await chunk.promise;
    await route.continue();
  });
  await page.goto("/challans", { waitUntil: "commit" });
  await expect.poll(async () => (await floating(page)).filter).not.toBeNull();
  await expect.poll(async () => (await floating(page)).buttons).toBe(1);
  const loading = await floating(page);
  chunk.release();
  await page.unroute("**/assets/challans-*.js");

  await page.route(/\/api\/challans(\/drafts)?\?/, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal_server_error" }),
    }),
  );
  await page.goto("/challans");
  await expect(page.getByRole("alert")).toContainText(
    "Could not load the challans. Check your connection and try again.",
  );
  await expect
    .poll(async () => (await floating(page)).action?.hit)
    .toBe("New challan");
  const failed = await floating(page);
  expect(failed.buttons).toBe(1);
  expect(failed.action?.x).toBe(loading.action?.x);
});

test("wide to phone resize keeps the shell and page mounted and the drawer works", async ({
  page,
  sampleApi,
}, testInfo) => {
  test.skip(testInfo.project.name !== "wide", "Wide layout only");
  await addOpenOrders(sampleApi, 6);
  // A short wide window makes the register scroll so the handoff to the phone
  // scroll container is measured too.
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.goto("/orders");
  await expect(
    page.getByRole("button", { name: "New order", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".shell-tab-pane")).toHaveCount(1);
  // Scroll the loaded rows, never the loading frame they replace.
  await expect(
    page.locator(".data-table tbody tr[data-index]").first(),
  ).toBeVisible();
  const scrolled = await page.evaluate(async () => {
    const root = document.querySelector<HTMLElement>(".app-shell-root");
    const column = document.querySelector<HTMLElement>(".app-shell-col");
    const main = document.querySelector<HTMLElement>(".shell-main");
    const pane = document.querySelector<HTMLElement>(".shell-tab-pane");
    if (!root || !column || !main || !pane) {
      throw new Error("Missing the wide shell or page elements");
    }
    root.dataset.probeRoot = "keep";
    column.dataset.probeColumn = "keep";
    main.dataset.probeMain = "keep";
    const recorded = new Promise<void>((resolve) => {
      pane.addEventListener("scroll", () => resolve(), { once: true });
    });
    pane.scrollTop = 120;
    if (pane.scrollTop > 0) await recorded;
    return pane.scrollTop;
  });
  expect(scrolled, "the wide register scrolls").toBeGreaterThan(0);
  await page.setViewportSize({ width: 390, height: 600 });
  await expect(page.locator(".shell-nav-drawer")).toHaveCount(1);
  await expect
    .poll(() =>
      page.evaluate(() => ({
        root: document.querySelector<HTMLElement>(".app-shell-root")?.dataset
          .probeRoot,
        column:
          document.querySelector<HTMLElement>(".app-shell-col")?.dataset
            .probeColumn,
        main: document.querySelector<HTMLElement>(".shell-main")?.dataset
          .probeMain,
        scrollTop:
          document.querySelector<HTMLElement>(".shell-scroll")?.scrollTop,
      })),
    )
    .toEqual({
      root: "keep",
      column: "keep",
      main: "keep",
      scrollTop: scrolled,
    });
  await expect(
    page.getByRole("heading", { name: "Orders", level: 1 }),
  ).toBeAttached();

  // The drawer opens over the page without moving or marking the column.
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  await expect(page.locator(".shell-nav-drawer")).toBeVisible();
  await expect(page.locator(".app-shell-col")).not.toHaveAttribute(
    "data-active",
  );
  await expect(page.locator(".app-shell-col")).toHaveCSS("transform", "none");
  await page.keyboard.press("Escape");
  await expect(page.locator(".shell-nav-drawer")).toBeHidden();
});

test("wide to phone resize keeps an open work layer mounted", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "wide", "Wide layout only");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".shell-nav-drawer")).toHaveCount(1);
  await expect(form).toBeVisible();
  // The window has become a page.
  await expect(form).not.toHaveAttribute("data-slot", "dialog-content");
  await expect(page).toHaveURL(/\/orders\?task=new/);
});

test("wide to phone resize keeps the page content mounted and work tabs working", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "wide", "Wide layout only");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await expect(search).toBeVisible();
  await search.fill("ORD-1");
  await expect(
    page.locator(".data-table tbody tr[data-index]").first(),
  ).toContainText("ORD-1");
  await page.evaluate(() => {
    const pageNode = document.querySelector<HTMLElement>(
      ".shell-page-transition",
    );
    if (!pageNode) throw new Error("Missing the page transition stage");
    pageNode.dataset.probePage = "keep";
    (window as unknown as { __probePage?: HTMLElement }).__probePage = pageNode;
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".shell-tab-pane-phone")).toHaveCount(1);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const node = (window as unknown as { __probePage?: HTMLElement })
          .__probePage;
        return {
          connected: Boolean(node?.isConnected),
          marker: node?.dataset.probePage ?? null,
          phonePane: document.querySelectorAll(".shell-tab-pane-phone").length,
          workTabs: document.querySelectorAll(".work-tab").length,
        };
      }),
    )
    .toEqual({ connected: true, marker: "keep", phonePane: 1, workTabs: 0 });

  // Back to wide: the same page node and its search text survive.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(search).toHaveValue("ORD-1");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const node = (window as unknown as { __probePage?: HTMLElement })
          .__probePage;
        return {
          connected: Boolean(node?.isConnected),
          marker: node?.dataset.probePage ?? null,
          phonePane: document.querySelectorAll(".shell-tab-pane-phone").length,
        };
      }),
    )
    .toEqual({ connected: true, marker: "keep", phonePane: 0 });

  // Work tabs still open and switch; the Orders tab keeps the same page node.
  await openTab(page, "Masters");
  await expect(page).toHaveURL(/\/masters/);
  await page.getByRole("tab", { name: "Orders", exact: true }).click();
  await expect(page).toHaveURL(/\/orders/);
  await expect(search).toHaveValue("ORD-1");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const node = (window as unknown as { __probePage?: HTMLElement })
          .__probePage;
        return Boolean(node?.isConnected);
      }),
    )
    .toBe(true);
});
