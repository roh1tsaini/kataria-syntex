import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/app";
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
  options: { requireEnabled?: boolean; requireFilterEnabled?: boolean } = {},
) {
  const requireEnabled = options.requireEnabled ?? true;
  const requireFilterEnabled = options.requireFilterEnabled ?? requireEnabled;
  const expected: Record<string, unknown> = {
    more: "true",
    filter: "true",
    moreInHost: true,
    capsuleInHost: true,
  };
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

test("phone: the More circle never overlaps the Filter circle on Job work and Challans", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Phone layout only");
  const cases = [
    { path: "/job-work", width: 375, label: "New send" },
    { path: "/job-work", width: 390, label: "New send" },
    { path: "/job-work", width: 414, label: "New send" },
    { path: "/job-work?tab=received", width: 375, label: "New receive" },
    { path: "/job-work?tab=received", width: 390, label: "New receive" },
    { path: "/job-work?tab=received", width: 414, label: "New receive" },
    { path: "/challans", width: 320, label: "New challan" },
    { path: "/challans", width: 390, label: "New challan" },
  ];
  for (const { path, width, label } of cases) {
    const where = `${path} at ${width}px`;
    await page.setViewportSize({ width, height: 844 });
    await page.goto(path);
    await waitForFloatingFabs(page);
    const geometry = await fabGeometry(page);
    expect(geometry.more, `${where}: More circle is present`).not.toBeNull();
    expect(
      geometry.filter,
      `${where}: Filter circle is present`,
    ).not.toBeNull();
    expect(geometry.capsule, `${where}: capsule is present`).not.toBeNull();
    expect(
      geometry.search,
      `${where}: Search circle is present`,
    ).not.toBeNull();
    const more = geometry.more!;
    const filter = geometry.filter!;
    const capsule = geometry.capsule!;
    const search = geometry.search!;
    expect(
      more.x,
      `${where}: More sits clear of the Filter circle`,
    ).toBeGreaterThanOrEqual(filter.right);
    expect(
      more.x,
      `${where}: More sits clear of the Search circle`,
    ).toBeGreaterThanOrEqual(search.right);
    expect(
      capsule.x - more.right,
      `${where}: More sits one 8px gap left of the capsule`,
    ).toBeCloseTo(8, 0);
    expect(geometry.filterDisabled, `${where}: the Filter circle is live`).toBe(
      false,
    );
    expect(
      geometry.filterHit,
      `${where}: the Filter center tap hits Filter`,
    ).toBe("Filter and sort");
    expect(geometry.moreHit, `${where}: the More center tap hits More`).toMatch(
      /^More (job work|challan) actions$/,
    );
    expect(geometry.capsuleLabel, `${where}: phone action label`).toBe(label);
    if (width >= 375) {
      expect(
        geometry.capsuleFold,
        `${where}: the short phone label keeps the capsule expanded`,
      ).toBeNull();
    }
  }
});

test("phone: the More circle stays hidden over the drawer, Calculator page and Search", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Phone layout only");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/job-work");
  await waitForFloatingFabs(page);
  await expect
    .poll(async () => (await moreVisibility(page))?.opacity)
    .toBe("1");

  // Drawer open: More fades out with the capsule and stops taking taps.
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-drawer-open",
    "true",
  );
  await expect
    .poll(async () => (await moreVisibility(page))?.opacity)
    .toBe("0");
  let state = await moreVisibility(page);
  expect(state?.pointerEvents, "More stops taking taps over the drawer").toBe(
    "none",
  );
  expect(
    state?.hit,
    "the drawer footer is reachable at the More spot",
  ).not.toBe("More job work actions");
  expect(state?.capsuleOpacity, "the capsule fades with More").toBe("0");
  await page
    .getByRole("button", { name: "Close navigation", exact: true })
    .click();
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
  state = await moreVisibility(page);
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
  await page.locator(".mobile-search-circle").click();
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

  // Boot frame: hold the lazy Job work page chunk so the route skeleton paints.
  await page.route("**/assets/job-work-*.js", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.continue();
  });
  await page.goto("/job-work", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("status", { name: "Loading job work…" }),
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
  ).not.toBe("More job work actions");
  await page.unroute("**/assets/job-work-*.js");

  // Error state: the register fails, the header actions stay.
  await page.route("**/api/job-work/**", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal_server_error" }),
    }),
  );
  for (const [path, label, notice] of [
    [
      "/job-work",
      "New send",
      "Could not load the send register. Check your connection and try again.",
    ],
    [
      "/job-work?tab=received",
      "New receive",
      "Could not load the receive register. Check your connection and try again.",
    ],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("alert")).toContainText(notice);
    await waitForFloatingFabs(page, { requireFilterEnabled: false });
    geometry = await fabGeometry(page);
    expect(geometry.more, `${path}: More circle is present`).not.toBeNull();
    expect(geometry.filter, `${path}: Filter circle is present`).not.toBeNull();
    expect(
      geometry.more!.x,
      `${path}: More sits clear of the Filter circle`,
    ).toBeGreaterThanOrEqual(geometry.filter!.right);
    expect(
      geometry.filterHit,
      `${path}: More never covers the Filter center`,
    ).not.toBe("More job work actions");
    expect(geometry.moreHit, `${path}: the More center tap hits More`).toBe(
      "More job work actions",
    );
    expect(geometry.capsuleLabel, `${path}: phone action label`).toBe(label);
  }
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
  await page.setViewportSize({ width: 390, height: 844 });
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
  await page
    .getByRole("button", { name: "Close navigation", exact: true })
    .click();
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
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await expect(search).toBeVisible();
  await search.fill("ORD-1");
  await expect(
    page.getByRole("button", { name: /^Details for ORD-1/ }).first(),
  ).toBeVisible();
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
