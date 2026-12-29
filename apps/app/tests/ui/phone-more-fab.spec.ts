import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/app";
import { hold } from "./fixtures/hold";
import { openTab } from "./fixtures/work-tab";

type Box = {
  x: number;
  y: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
};

type FabGeometry = {
  rootMore: string | null;
  rootFilter: string | null;
  more: Box | null;
  capsule: Box | null;
  filter: Box | null;
  search: Box | null;
  moreHit: string | null;
  filterHit: string | null;
  filterDisabled: boolean | null;
  capsuleFold: string | null;
  capsuleLabel: string | null;
};

async function fabGeometry(page: Page): Promise<FabGeometry> {
  return page.evaluate(() => {
    const host = document.querySelector(".mobile-primary-action-host");
    const root = document.querySelector(".app-shell-root");
    const more = host?.querySelector<HTMLElement>(".more-menu-fab") ?? null;
    const capsule =
      host?.querySelector<HTMLElement>(".page-primary-action") ?? null;
    const filter = document.querySelector<HTMLElement>(".mobile-filter-circle");
    const search = document.querySelector<HTMLElement>(".mobile-search-circle");
    const box = (element: Element | null): Box | null => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        right: rect.right,
        bottom: rect.bottom,
      };
    };
    const hit = (element: Element | null): string | null => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      const target = document.elementFromPoint(
        rect.x + rect.width / 2,
        rect.y + rect.height / 2,
      );
      if (!(target instanceof Element)) return null;
      const button = target.closest("button");
      return (
        button?.getAttribute("aria-label") ??
        target.getAttribute("aria-label") ??
        target.tagName
      );
    };
    return {
      rootMore: root?.getAttribute("data-more-action") ?? null,
      rootFilter: root?.getAttribute("data-filter-action") ?? null,
      more: box(more),
      capsule: box(capsule),
      filter: box(filter),
      search: box(search),
      moreHit: hit(more),
      filterHit: hit(filter),
      filterDisabled:
        filter instanceof HTMLButtonElement ? filter.disabled : null,
      capsuleFold: capsule?.getAttribute("data-fab-fold") ?? null,
      capsuleLabel: capsule?.textContent ?? null,
    };
  });
}

async function waitForFloatingFabs(
  page: Page,
  options: {
    requireEnabled?: boolean;
    requireFilterEnabled?: boolean;
    hasFilter?: boolean;
  } = {},
) {
  const requireEnabled = options.requireEnabled ?? true;
  const hasFilter = options.hasFilter ?? true;
  const requireFilterEnabled =
    hasFilter && (options.requireFilterEnabled ?? requireEnabled);
  const expected: Record<string, unknown> = {
    more: "true",
    moreInHost: true,
    capsuleInHost: true,
  };
  if (hasFilter) expected.filter = "true";
  if (requireEnabled) {
    expected.moreEnabled = true;
    expected.capsuleEnabled = true;
  }
  if (requireFilterEnabled) expected.filterEnabled = true;
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const root = document.querySelector(".app-shell-root");
          const host = document.querySelector(".mobile-primary-action-host");
          const more =
            host?.querySelector<HTMLButtonElement>(".more-menu-fab") ?? null;
          const capsule =
            host?.querySelector<HTMLButtonElement>(".page-primary-action") ??
            null;
          const filter = document.querySelector<HTMLButtonElement>(
            ".mobile-filter-circle",
          );
          return {
            more: root?.getAttribute("data-more-action") ?? null,
            filter: root?.getAttribute("data-filter-action") ?? null,
            moreInHost: Boolean(more),
            capsuleInHost: Boolean(capsule),
            moreEnabled: Boolean(more && !more.disabled),
            capsuleEnabled: Boolean(capsule && !capsule.disabled),
            filterEnabled: Boolean(filter && !filter.disabled),
          };
        }),
      { message: "the More and Filter circles settle in the shell host" },
    )
    .toMatchObject(expected);
}

async function moreVisibility(page: Page) {
  return page.evaluate(() => {
    const more = document.querySelector<HTMLElement>(".more-menu-fab");
    const capsule = document.querySelector<HTMLElement>(
      ".mobile-primary-action-host .page-primary-action",
    );
    if (!more) return null;
    const style = getComputedStyle(more);
    const rect = more.getBoundingClientRect();
    const target = document.elementFromPoint(
      rect.x + rect.width / 2,
      rect.y + rect.height / 2,
    );
    const button = target?.closest("button");
    return {
      opacity: style.opacity,
      pointerEvents: style.pointerEvents,
      hit: button?.getAttribute("aria-label") ?? target?.tagName ?? null,
      capsuleOpacity: capsule ? getComputedStyle(capsule).opacity : null,
    };
  });
}

test("phone: the More circle never overlaps its neighbours on Job work and Challans", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Phone layout only");
  const cases = [
    { path: "/job-work", width: 320, label: "New challan", filter: false },
    { path: "/job-work", width: 390, label: "New challan", filter: false },
    { path: "/challans", width: 320, label: "New challan", filter: true },
    { path: "/challans", width: 390, label: "New challan", filter: true },
  ];
  for (const { path, width, label, filter } of cases) {
    const where = `${path} at ${width}px`;
    await page.setViewportSize({ width, height: 844 });
    await page.goto(path);
    await waitForFloatingFabs(page, { hasFilter: filter });
    const geometry = await fabGeometry(page);
    const { more, capsule, search } = geometry;
    if (!more || !capsule)
      throw new Error(`${where}: missing floating controls`);
    expect(search, `${where}: no floating Search circle`).toBeNull();
    expect(
      capsule.x,
      `${where}: More sits left of the capsule`,
    ).toBeGreaterThanOrEqual(more.right);
    expect(geometry.moreHit, `${where}: the More center tap hits More`).toMatch(
      /^More (job work|challan) actions$/,
    );
    expect(geometry.capsuleLabel, `${where}: phone action label`).toBe(label);
    if (filter) {
      expect(
        more.x,
        `${where}: More sits clear of the Filter circle`,
      ).toBeGreaterThanOrEqual(geometry.filter?.right ?? Infinity);
      expect(
        geometry.filterDisabled,
        `${where}: the Filter circle is live`,
      ).toBe(false);
      expect(
        geometry.filterHit,
        `${where}: the Filter center tap hits Filter`,
      ).toBe("Filter and sort");
    } else {
      expect(geometry.filter, `${where}: no Filter circle`).toBeNull();
    }
  }
});

test("phone: the More circle moves with the drawer card and hides over Calculator and Search", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Phone layout only");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/job-work");
  await waitForFloatingFabs(page, { hasFilter: false });
  await expect
    .poll(async () => (await moreVisibility(page))?.opacity)
    .toBe("1");
  const restColX = await page
    .locator(".app-shell-col")
    .evaluate((el) => el.getBoundingClientRect().x);
  const restMoreX = await page
    .locator(
      ".mobile-primary-action-host .more-action-trigger, .mobile-primary-action-host button",
    )
    .first()
    .evaluate((el) => el.getBoundingClientRect().x);

  // Drawer open: More stays inside the page card and travels sideways with it.
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-drawer-open",
    "true",
  );
  const drawerWidth = await page
    .locator(".shell-nav-drawer")
    .evaluate((el) => el.clientWidth);
  await expect
    .poll(() =>
      page
        .locator(".app-shell-col")
        .evaluate((el) => el.getBoundingClientRect().x),
    )
    .toBeCloseTo(drawerWidth, 0);
  await expect
    .poll(async () => (await moreVisibility(page))?.opacity)
    .toBe("1");
  const openColX = await page
    .locator(".app-shell-col")
    .evaluate((el) => el.getBoundingClientRect().x);
  const openMoreX = await page
    .locator(
      ".mobile-primary-action-host .more-action-trigger, .mobile-primary-action-host button",
    )
    .first()
    .evaluate((el) => el.getBoundingClientRect().x);
  expect(
    Math.abs(openMoreX - restMoreX - (openColX - restColX)),
  ).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".app-shell-root")).not.toHaveAttribute(
    "data-drawer-open",
    "true",
  );
  await expect
    .poll(async () => (await moreVisibility(page))?.opacity)
    .toBe("1");

  // Calculator page: More hides with the capsule over the keypad.
  await page.getByRole("button", { name: "Calculator", exact: true }).click();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-calculator-page-open",
    "true",
  );
  await expect
    .poll(async () => (await moreVisibility(page))?.opacity)
    .toBe("0");
  let state = await moreVisibility(page);
  expect(
    state?.pointerEvents,
    "More stops taking taps over the Calculator page",
  ).toBe("none");
  expect(state?.hit, "the keypad is reachable at the More spot").not.toBe(
    "More job work actions",
  );
  await page
    .getByRole("button", { name: "Close calculator", exact: true })
    .click();
  await expect(page.locator(".app-shell-root")).not.toHaveAttribute(
    "data-calculator-page-open",
    "true",
  );
  await expect
    .poll(async () => (await moreVisibility(page))?.opacity)
    .toBe("1");

  // Search open: More hides with the capsule behind the Search page.
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  await page
    .locator(".shell-drawer-bottom")
    .getByRole("button", { name: "Search", exact: true })
    .click();
  await expect(page.locator(".mobile-primary-action-host")).toHaveAttribute(
    "data-search-open",
    "true",
  );
  await expect
    .poll(async () => (await moreVisibility(page))?.opacity)
    .toBe("0");
  state = await moreVisibility(page);
  expect(
    state?.pointerEvents,
    "More stops taking taps behind the Search page",
  ).toBe("none");
  expect(state?.hit, "the Search page is reachable at the More spot").not.toBe(
    "More job work actions",
  );
  await page.getByRole("button", { name: "Close search" }).click();
  await expect(page.locator(".mobile-primary-action-host")).not.toHaveAttribute(
    "data-search-open",
    "true",
  );
  await expect
    .poll(async () => (await moreVisibility(page))?.opacity)
    .toBe("1");
});

test("phone: the More circle stays clear of the Filter circle in the boot frame and error state", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Phone layout only");
  await page.setViewportSize({ width: 390, height: 844 });

  // Boot frame: hold the lazy Challans page chunk so the route skeleton paints.
  const chunk = hold();
  await page.route("**/assets/challans-*.js", async (route) => {
    await chunk.promise;
    await route.continue();
  });
  await page.goto("/challans", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("status", { name: "Loading challans…" }),
  ).toBeVisible();
  await waitForFloatingFabs(page, { requireEnabled: false });
  let geometry = await fabGeometry(page);
  expect(geometry.more, "boot frame: More circle is present").not.toBeNull();
  expect(
    geometry.filter,
    "boot frame: Filter circle is present",
  ).not.toBeNull();
  expect(
    geometry.more!.x,
    "boot frame: More sits clear of the Filter circle",
  ).toBeGreaterThanOrEqual(geometry.filter!.right);
  expect(
    geometry.filterHit,
    "boot frame: More never covers the Filter center",
  ).not.toBe("More challan actions");
  chunk.release();
  await page.unroute("**/assets/challans-*.js");

  // Error state: the register fails, the page actions stay.
  await page.route(/\/api\/challans(\/drafts)?\?/, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal_server_error" }),
    }),
  );
  await page.goto("/challans");
  await expect(page.getByRole("alert")).toContainText(
    "Could not load the register. Check your connection and try again.",
  );
  await waitForFloatingFabs(page, { requireFilterEnabled: false });
  geometry = await fabGeometry(page);
  expect(geometry.more, "error: More circle is present").not.toBeNull();
  expect(geometry.filter, "error: Filter circle is present").not.toBeNull();
  expect(
    geometry.more!.x,
    "error: More sits clear of the Filter circle",
  ).toBeGreaterThanOrEqual(geometry.filter!.right);
  expect(geometry.moreHit, "error: the More center tap hits More").toBe(
    "More challan actions",
  );
  expect(geometry.capsuleLabel, "error: phone action label").toBe(
    "New challan",
  );
});

test("wide to phone resize keeps the shell and page mounted and the drawer works", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "wide", "Wide layout only");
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
    page.locator(".order-row-line[data-row-id]").first(),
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
  await expect(page.locator(".drawer-indent-probe")).toHaveCount(1);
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

  // The drawer still opens, marks the page column active and closes again.
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-drawer-open",
    "true",
  );
  await expect(page.locator(".app-shell-col")).toHaveAttribute(
    "data-active",
    "",
  );
  await expect(page.locator(".shell-nav-drawer")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".app-shell-root")).not.toHaveAttribute(
    "data-drawer-open",
    "true",
  );
  await expect(page.locator(".app-shell-col")).not.toHaveAttribute(
    "data-active",
    "",
  );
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
  await form.evaluate((element) => {
    (element as HTMLElement).dataset.probeForm = "keep";
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".drawer-indent-probe")).toHaveCount(1);
  await expect(form).toBeVisible();
  await expect(form).toHaveAttribute("data-probe-form", "keep");
  await expect(page).toHaveURL(/\/orders\?task=new/);
});

test("wide to phone resize keeps the page content mounted and work tabs working", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "wide", "Wide layout only");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  const search = page.getByRole("searchbox", { name: "Search order rows" });
  await expect(search).toBeVisible();
  await search.fill("ORD-1");
  await expect(
    page.locator(".order-row-line:not([aria-hidden])").first(),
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
