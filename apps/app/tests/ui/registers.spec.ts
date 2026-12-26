import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";
import { serveDemoApi } from "./fixtures/demo-api";
import { choose, openRegisterFilterChoice } from "./fixtures/choose";
import { hold } from "./fixtures/hold";

function visibleRows(page: Page) {
  return page.locator(
    (page.viewportSize()?.width ?? 0) < 768
      ? ".receipt-card"
      : ".data-table tbody tr",
  );
}

function isPhoneViewport(page: Page) {
  return (page.viewportSize()?.width ?? 1440) < 768;
}

function filterLabel(page: Page, active = 0, compact = true) {
  const base = compact && isPhoneViewport(page) ? "Filter and sort" : "Filters";
  return active > 0 ? `${base}, ${active} active` : base;
}

function filterTrigger(page: Page, active = 0, compact = true) {
  return page.getByRole("button", {
    name: filterLabel(page, active, compact),
    exact: true,
  });
}

/**
 * The register itself stays on screen behind an open filter surface. Wide
 * shows its own search field there, and phone keeps the rows it reads instead,
 * because the field it used to show on phone is now the shell's Search page.
 */
async function expectRegisterInContext(page: Page, search: Locator) {
  if (isPhoneViewport(page)) {
    await expect(visibleRows(page).first()).toBeVisible();
    return;
  }
  await expect(search).toBeVisible();
}

async function chooseSort(page: Page, option: string, compact = true) {
  if (compact && isPhoneViewport(page)) {
    await page.getByRole("button", { name: /^Filter and sort/ }).click();
    await choose(page, "Sort by", option);
    await closeFilters(page);
  } else {
    await choose(page, "Sort records", option);
  }
}

async function expectSort(page: Page, expected: string) {
  if (isPhoneViewport(page)) {
    await page.getByRole("button", { name: /^Filter and sort/ }).click();
    await expect(
      page.getByRole("combobox", { name: "Sort by", exact: true }),
    ).toContainText(expected);
    await closeFilters(page);
  } else {
    await expect(
      page.getByRole("combobox", { name: "Sort records", exact: true }),
    ).toContainText(expected);
  }
}

function filterSurface(page: Page) {
  return isPhoneViewport(page)
    ? page.locator('[data-slot="field-action-sheet-content"]:visible')
    : page.locator(".register-filter-menu:visible");
}

async function closeFilters(page: Page) {
  const surface = filterSurface(page);
  const done = surface.getByRole("button", { name: "Done", exact: true });
  if (await done.isVisible()) {
    await done.click();
  } else {
    for (let layer = 0; layer < 3 && (await surface.count()); layer += 1) {
      await page.keyboard.press("Escape");
    }
  }
  await expect(surface).toHaveCount(0);
}

async function expectNoOverflow(page: Page) {
  const issues = await page
    .locator(
      ".ui-register, .ui-register td, .register-toolbar, .register-filter-chip, .register-server-end, .register-filter-panel [data-slot=select-trigger]",
    )
    .evaluateAll((elements) =>
      elements.flatMap((element) => {
        if (!element.getClientRects().length) return [];
        const node = element as HTMLElement;
        return node.scrollWidth > node.clientWidth + 1
          ? [
              {
                text: node.innerText,
                width: node.clientWidth,
                content: node.scrollWidth,
                overflowingChildren: Array.from(node.querySelectorAll("*"))
                  .filter(
                    (child) =>
                      child.getClientRects().length &&
                      child.getBoundingClientRect().right >
                        node.getBoundingClientRect().right + 1,
                  )
                  .map((child) => ({
                    className: child.getAttribute("class"),
                    text: child.textContent?.slice(0, 100) ?? "",
                    width: child.clientWidth,
                    right: child.getBoundingClientRect().right,
                  }))
                  .slice(0, 12),
              },
            ]
          : [];
      }),
    );
  expect(issues).toEqual([]);
}

let demoApi: ReturnType<typeof createDemoApi>;

test.beforeEach(async ({ page }) => {
  demoApi = createDemoApi();
  await serveDemoApi(page, demoApi);
});

test("wide filters use compact keyboard-accessible cascading rows", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Wide menu presentation");
  await page.goto("/challans");
  await filterTrigger(page).click();
  const filters = filterSurface(page);
  await expect(filters).toBeVisible();
  await expect(
    filters.getByText("Filter records", { exact: true }),
  ).toHaveCount(0);
  await expect(filters.getByRole("button", { name: "Done" })).toHaveCount(0);
  const parent = filters.getByRole("menuitem", { name: /^Challan type:/ });
  await expect(parent.locator(".register-filter-parent-chevron")).toBeVisible();
  await expect(
    filters.getByRole("menuitem", { name: "Clear filters" }),
  ).toHaveAttribute("data-disabled");
  await parent.focus();
  await parent.press("ArrowRight");
  await expect(parent).toHaveAttribute("aria-expanded", "true");
  const selected = page.getByRole("menuitemradio", {
    name: "All types",
    exact: true,
  });
  await expect(selected).toHaveAttribute("aria-checked", "true");
  await expect(selected).toHaveAttribute("data-selected", "");
  await expect(
    selected.locator(".register-filter-option-check svg"),
  ).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".register-filter-submenu:visible")).toHaveCount(0);
  await expect(parent).toBeFocused();
  await parent.hover();
  await expect(selected).toBeVisible();
  await choose(page, "Challan type", "Custom challan");
  await expect(filters).toBeVisible();
  await expect(page.locator(".register-filter-submenu:visible")).toHaveCount(0);
  const clearFilters = filters.getByRole("menuitem", {
    name: "Clear filters",
    exact: true,
  });
  await expect(clearFilters).toBeEnabled();
  await clearFilters.click();
  await expect(filters).toBeVisible();
  await expect(clearFilters).toHaveAttribute("data-disabled");
  await expect(filterTrigger(page)).toBeVisible();
  await closeFilters(page);
});

test("wide filters stay open while choosing several options in one visit", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Wide menu presentation");
  await page.goto("/orders");
  await expect(visibleRows(page)).toHaveCount(4);
  await filterTrigger(page).click();
  const filters = filterSurface(page);
  await expect(filters).toBeVisible();
  await choose(page, "Status", "Open");
  await expect(filters).toBeVisible();
  await expect(page.locator(".register-filter-submenu:visible")).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Remove Status: Open filter",
      exact: true,
    }),
  ).toBeVisible();
  await choose(page, "Party", "Shah Textiles");
  await expect(filters).toBeVisible();
  await expect(page.locator(".register-filter-submenu:visible")).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Remove Party: Shah Textiles filter",
      exact: true,
    }),
  ).toBeVisible();
  await choose(page, "Denier", "150/48");
  await expect(filters).toBeVisible();
  await expect(page.locator(".register-filter-submenu:visible")).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Remove Denier: 150/48 filter",
      exact: true,
    }),
  ).toBeVisible();
  await expect(filterTrigger(page, 3)).toBeVisible();
  await expect(visibleRows(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(filterSurface(page)).toHaveCount(0);
});

test("wide submenus clear the parent on right, left and bottom", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Wide menu presentation");
  // The demo ships 6 parties plus All job workers (7 options); seed two more
  // so the submenu passes the 9-option search threshold.
  for (const name of ["Extra Party One", "Extra Party Two"]) {
    const created = await demoApi.request("http://localhost/api/parties", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    expect(created.status).toBe(201);
  }
  const filters = filterSurface(page);
  const menu = page.locator(".register-filter-submenu:visible");
  const openJobWorker = async (width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.goto("/job-work");
    await filterTrigger(page).click();
    const submenu = await openRegisterFilterChoice(page, "Job worker");
    await expect(submenu).toBeVisible();
  };
  const checkPlacement = async (
    viewport: { width: number; height: number },
    expectedSide: string,
  ) => {
    await expect(menu).toHaveAttribute("data-side", expectedSide);
    const filterBox = await filters.boundingBox();
    const menuBox = await menu.boundingBox();
    if (!filterBox || !menuBox)
      throw new Error("The filter menu and submenu must both be painted");
    const overlapWidth = Math.max(
      0,
      Math.min(filterBox.x + filterBox.width, menuBox.x + menuBox.width) -
        Math.max(filterBox.x, menuBox.x),
    );
    const overlapHeight = Math.max(
      0,
      Math.min(filterBox.y + filterBox.height, menuBox.y + menuBox.height) -
        Math.max(filterBox.y, menuBox.y),
    );
    expect(overlapWidth * overlapHeight).toBe(0);
    expect(menuBox.x).toBeGreaterThanOrEqual(0);
    expect(menuBox.y).toBeGreaterThanOrEqual(0);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(viewport.width);
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(viewport.height);
  };

  await openJobWorker(1440, 900);
  await expect(
    page.getByRole("searchbox", { name: "Search options" }),
  ).toBeVisible();
  await checkPlacement({ width: 1440, height: 900 }, "right");
  await openJobWorker(1280, 720);
  await checkPlacement({ width: 1280, height: 720 }, "right");

  // Force the anchor against the right viewport edge to verify the left flip.
  // The move has to happen while the menu is shut: a fixed-position button
  // left the open popover behind, so the click that followed landed on the
  // detached trigger and the run flaked. Escape first, then park the trigger.
  await closeFilters(page);
  await filterTrigger(page).evaluate((element) => {
    const button = element as HTMLElement;
    button.style.position = "fixed";
    button.style.right = "12px";
    button.style.top = "318px";
    button.style.zIndex = "45";
  });
  await filterTrigger(page).click();
  const submenu = await openRegisterFilterChoice(page, "Job worker");
  await expect(submenu).toBeVisible();
  await checkPlacement({ width: 1280, height: 720 }, "left");

  // A fresh document clears the forced position. With the sidebar open at
  // 768px the parent menu sits far enough left for the submenu to fit on its
  // right, so the natural placement stays right.
  await openJobWorker(768, 1024);
  await checkPlacement({ width: 768, height: 1024 }, "right");

  // Park the trigger near the middle so neither side has room; the submenu
  // falls below the parent instead of covering it or leaving the viewport.
  await closeFilters(page);
  await filterTrigger(page).evaluate((element) => {
    const button = element as HTMLElement;
    button.style.position = "fixed";
    button.style.left = "440px";
    button.style.top = "318px";
    button.style.zIndex = "45";
  });
  await filterTrigger(page).click();
  const bottomSubmenu = await openRegisterFilterChoice(page, "Job worker");
  await expect(bottomSubmenu).toBeVisible();
  await checkPlacement({ width: 768, height: 1024 }, "bottom");
});

test("wide date submenus apply and clear inclusive custom ranges", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone keeps its existing date fields");
  await page.goto("/challans");
  await filterTrigger(page).click();
  await choose(page, "Challan date", "Custom range…");
  await closeFilters(page);
  await expect(filterTrigger(page)).toBeVisible();
  await filterTrigger(page).click();
  await choose(page, "Challan date", "Custom range…");
  await page.getByLabel("From date", { exact: true }).fill("01/01/2026");
  await page.getByLabel("To date", { exact: true }).fill("31/12/2026");
  await expect(page.locator(".register-filter-custom-dates")).toBeVisible();
  await closeFilters(page);
  await expect(
    page.getByRole("button", {
      name: "Remove Date: 01/01/2026 to 31/12/2026 filter",
      exact: true,
    }),
  ).toBeVisible();
  await filterTrigger(page, 1).click();
  const filters = filterSurface(page);
  await expect(filters).toBeVisible();
  const clearFilters = filters.getByRole("menuitem", {
    name: "Clear filters",
    exact: true,
  });
  await clearFilters.click();
  await expect(filters).toBeVisible();
  await expect(clearFilters).toHaveAttribute("data-disabled");
  await expect(filterTrigger(page)).toBeVisible();
  await choose(page, "Challan date", "Custom range…");
  await expect(page.locator(".register-filter-custom-dates")).toBeVisible();
  await choose(page, "Challan date", "Any date");
  await expect(filters).toBeVisible();
  await expect(page.locator(".register-filter-submenu:visible")).toHaveCount(0);
  await expect(filterTrigger(page)).toBeVisible();
  await closeFilters(page);
});

test("every filter-bearing register opens the shared cascading menu", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Wide menu presentation");
  const ordersResponse = await demoApi.request(
    "http://localhost/api/orders?company=demo-company",
  );
  const { orders } = (await ordersResponse.json()) as {
    orders: { id: string; revision: number }[];
  };
  const order = orders[0];
  if (!order) throw new Error("Missing demo order");
  const deleted = await demoApi.request(
    `http://localhost/api/orders/${order.id}?company=demo-company`,
    {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: order.revision }),
    },
  );
  expect(deleted.ok).toBe(true);
  const cases = [
    { route: "/orders", field: "Status" },
    { route: "/challans", field: "Challan type" },
    { route: "/job-work", field: "Job worker" },
    { route: "/analysis", field: "Period" },
    { route: "/recycle-bin", field: "Deleted date" },
  ];
  for (const { route, field } of cases) {
    await page.goto(route);
    await filterTrigger(page).click();
    const filters = filterSurface(page);
    await expect(filters).toBeVisible();
    await openRegisterFilterChoice(page, field);
    await expect(page.locator(".register-filter-submenu:visible")).toHaveCount(
      1,
    );
    await expect(
      filters.getByRole("menuitem", { name: /^Clear filters$/ }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  }
  // Masters sorts and searches but has no filter fields, so it does not show
  // the filter action or an empty filter menu.
  await page.goto("/masters");
  await expect(
    page.getByRole("button", { name: "Filters", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: "Sort records", exact: true }),
  ).toBeVisible();
});

test("Clear filters uses the destructive action styling", async ({ page }) => {
  await page.goto("/challans");
  await filterTrigger(page).click();
  const filters = filterSurface(page);
  await expect(filters).toBeVisible();
  await choose(page, "Challan type", "Custom challan");
  const clear = isPhoneViewport(page)
    ? filters.getByRole("button", { name: "Clear filters", exact: true })
    : filters.getByRole("menuitem", { name: "Clear filters", exact: true });
  await expect(clear).toBeEnabled();
  if (isPhoneViewport(page)) {
    await expect(clear).toHaveAttribute("data-variant", "destructive");
  }
  const readColors = () =>
    clear.evaluate((element) => {
      const probe = document.createElement("div");
      probe.style.cssText =
        "position:fixed;left:-9999px;color:var(--destructive);background-color:var(--destructive-soft)";
      document.body.append(probe);
      const tokens = getComputedStyle(probe);
      const expected = {
        color: tokens.color,
        background: tokens.backgroundColor,
      };
      probe.remove();
      const style = getComputedStyle(element);
      return {
        expected,
        color: style.color,
        background: style.backgroundColor,
      };
    });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    if (scheme === "dark") {
      await expect(page.locator("html")).toHaveClass(/dark/);
    } else {
      await expect(page.locator("html")).not.toHaveClass(/dark/);
    }
    const rest = await readColors();
    expect(rest.color).toBe(rest.expected.color);
    if (isPhoneViewport(page)) {
      expect(rest.background).toBe(rest.expected.background);
    } else {
      await clear.hover();
      await expect
        .poll(async () => (await readColors()).background)
        .toBe(rest.expected.background);
      await page.mouse.move(0, 0);
    }
  }
});

test("search and filters combine, chips remove filters, and empty results can be reset", async ({
  page,
}) => {
  test.skip(
    isPhoneViewport(page),
    "Phone no longer narrows a register in place; its search is a page of its own",
  );
  await page.goto("/orders");
  await expect(visibleRows(page)).toHaveCount(4);
  const search = page.getByRole("searchbox", {
    name: "Search orders",
    includeHidden: true,
  });
  await search.fill("150/48");
  await expect(visibleRows(page)).toHaveCount(2);
  await filterTrigger(page).click();
  const filters = filterSurface(page);
  await expect(filters).toBeVisible();
  await expect(page.locator('[data-work-page="register-filters"]')).toHaveCount(
    0,
  );
  // The register stays visible in context behind the filter popup/island.
  await expectRegisterInContext(page, search);
  await expect(visibleRows(page)).toHaveCount(2);
  await choose(page, "Status", "Open");
  await choose(page, "Party", "Shah Textiles");
  await choose(page, "Denier", "150/48");
  await closeFilters(page);
  await expect(visibleRows(page)).toHaveCount(1);
  await expect(filterTrigger(page, 3)).toBeVisible();
  await expectNoOverflow(page);
  await page
    .getByRole("button", { name: "Remove Denier: 150/48 filter", exact: true })
    .click();
  await expect(filterTrigger(page, 2)).toBeVisible();
  await search.fill("unmatched order");
  await expect(
    page.getByText("No matching records", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Clear all", exact: true }),
  ).toHaveCount(1);
  await page
    .locator('[data-slot="empty"]')
    .getByRole("button", { name: "Clear all", exact: true })
    .click();
  await expect(visibleRows(page)).toHaveCount(4);
  await expect(search).toHaveValue("");
  await expect(filterTrigger(page)).toBeVisible();
});

test("heading sorting and the shared sort picker order dates and order numbers", async ({
  page,
}) => {
  await page.goto("/orders");
  await expect(visibleRows(page)).toHaveCount(4);
  if ((page.viewportSize()?.width ?? 0) >= 768) {
    await page
      .getByRole("button", { name: "Sort by Dates", exact: true })
      .click();
    await expect(page.locator('th[aria-sort="ascending"]')).toHaveText("Dates");
    await expect(visibleRows(page).first()).toContainText("ORD-1");
    await page
      .getByRole("button", { name: "Sort by Dates", exact: true })
      .press("Enter");
    await expect(page.locator('th[aria-sort="descending"]')).toHaveText(
      "Dates",
    );
  } else {
    await chooseSort(page, "Date: oldest first");
    await expect(visibleRows(page).first()).toContainText("ORD-1");
    await chooseSort(page, "Date: newest first");
  }
  await expect(visibleRows(page).first()).toContainText("ORD-4");
  await expectSort(page, "Date: newest first");
  await chooseSort(page, "Order number: A to Z");
  await expect(visibleRows(page).first()).toContainText("ORD-1");
  await chooseSort(page, "Order number: Z to A");
  await expect(visibleRows(page).first()).toContainText("ORD-4");
});

test("company switching clears criteria and restores the default order", async ({
  page,
}) => {
  const phone = isPhoneViewport(page);
  await page.goto("/orders");
  const search = page.getByRole("searchbox");
  // Phone keeps no typed criteria on the register itself, so only wide shows
  // that the words go with the company.
  if (!phone) await search.fill("shah");
  await filterTrigger(page).click();
  await choose(page, "Denier", "150/48");
  await closeFilters(page);
  await chooseSort(page, "Order number: A to Z");
  if (phone) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  }
  await page
    .locator(
      ".shell-nav-drawer .company-switcher:visible, .shell-sidebar .company-switcher:visible",
    )
    .click();
  await page
    .getByRole("option", { name: "Second demo company", exact: true })
    .click();
  if (phone && (await page.locator(".shell-nav-drawer").isVisible())) {
    await page
      .getByRole("button", { name: "Close navigation", exact: true })
      .click();
    await expect(page.locator(".shell-nav-drawer")).toBeHidden();
  }
  // The second company holds no orders, so its register shows its empty state.
  await expect(visibleRows(page)).toHaveCount(0);
  await expect(page.getByText("No orders yet", { exact: true })).toBeVisible();
  // Criteria clear with the company, including the wide register's search.
  if (!phone) await expect(search).toHaveValue("");
  await expect(filterTrigger(page)).toBeVisible();
});

test("recycle bin combines date filters and retains a working restore action", async ({
  page,
}) => {
  let restoreUrl = "";
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().includes("/api/recycle-bin/order/")
    )
      restoreUrl = request.url();
  });
  const ordersResponse = await demoApi.request(
    "http://localhost/api/orders?company=demo-company",
  );
  const { orders } = (await ordersResponse.json()) as {
    orders: { id: string; number: number; revision: number }[];
  };
  const order = orders[0];
  if (!order) throw new Error("Missing demo order");
  const deleted = await demoApi.request(
    `http://localhost/api/orders/${order.id}?company=demo-company`,
    {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: order.revision }),
    },
  );
  expect(deleted.ok).toBe(true);

  await page.goto("/recycle-bin");
  await expect(visibleRows(page)).toHaveCount(1);
  const search = page.getByRole("searchbox", {
    name: "Search deleted records",
    includeHidden: true,
  });
  // Only wide narrows the bin in place; phone reads the same rows unfiltered.
  if (!isPhoneViewport(page)) await search.fill(`ORD-${order.number}`);
  await expect(visibleRows(page)).toHaveCount(1);
  await expect(page.getByRole("note")).toContainText(
    "Deleted records are listed here for 30 days and can be restored during that time. Older records stay stored until deleted.",
  );
  if (isPhoneViewport(page)) {
    await expect(
      page.getByText(/^Listed until \d{2}\/\d{2}\/\d{4}$/).first(),
    ).toBeVisible();
  } else {
    await expect(
      page.getByRole("button", { name: "Sort by Listed until", exact: true }),
    ).toBeVisible();
  }
  await chooseSort(page, "Listed until: soonest first");
  await filterTrigger(page).click();
  await expect(filterSurface(page)).toBeVisible();
  await expect(page.locator('[data-work-page="register-filters"]')).toHaveCount(
    0,
  );
  await expectRegisterInContext(page, search);
  await choose(page, "Listed until", "Within 7 days");
  await closeFilters(page);
  const listedChip = page.getByRole("button", {
    name: "Remove Listed until: Within 7 days filter",
    exact: true,
  });
  await expect(listedChip).toBeVisible();
  // The order was deleted today, so its 30-day listing ends in 30 days, not
  // within 7: the filter hides it until the filter is removed.
  await expect(visibleRows(page)).toHaveCount(0);
  await listedChip.click();
  await expect(visibleRows(page)).toHaveCount(1);
  await filterTrigger(page).click();
  await expect(filterSurface(page)).toBeVisible();
  await expectRegisterInContext(page, search);
  await choose(page, "Deleted date", "Last 7 days");
  await closeFilters(page);
  await expect(
    page.getByRole("button", {
      name: "Remove Deleted: Last 7 days filter",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Remove Deleted: Last 7 days filter",
      exact: true,
    })
    .click();
  await expect(visibleRows(page)).toHaveCount(1);
  // Every row action lives inside the row's three-dot menu now: open it
  // first, then choose Restore from the menu (wide) or the sheet (phone).
  await visibleRows(page)
    .first()
    .getByRole("button", { name: /^More actions for / })
    .click();
  await page
    .getByRole("menuitem", { name: /^Restore / })
    .or(page.getByRole("button", { name: /^Restore / }))
    .first()
    .click();
  await expect(
    page.getByText("Nothing in the bin", { exact: true }),
  ).toBeVisible();
  expect(new URL(restoreUrl).searchParams.get("company")).toBe("demo-company");
});

test("registers and filter panels fit all skins, modes and enlarged text", async ({
  page,
}) => {
  await page.goto("/orders");
  await expect(visibleRows(page)).toHaveCount(4);
  // The skeleton holds four placeholder rows too; wait for the loaded
  // register so the toolbar and filter controls are the real ones.
  await expect(filterTrigger(page)).toBeEnabled();
  for (const skin of ["tokyo", "solar-blue", "matcha", "nord", "graphite"]) {
    for (const dark of [false, true]) {
      await page.evaluate(
        ({ skin, dark }) => {
          document.documentElement.dataset.skin = skin;
          document.documentElement.classList.toggle("dark", dark);
        },
        { skin, dark },
      );
      await expectNoOverflow(page);
    }
  }
  const initialViewport = page.viewportSize();
  if (initialViewport && initialViewport.width >= 768) {
    for (const width of [768, 820, 1024]) {
      await page.setViewportSize({ ...initialViewport, width });
      // The wide sidebar defaults open at every wide width; wait for the
      // shell to commit that layout before measuring the toolbar.
      await expect(page.locator(".app-shell-root")).toHaveAttribute(
        "data-sidebar",
        "open",
      );
      const toolbar = page.locator(".register-toolbar");
      const centers = await toolbar
        .locator(
          ".register-search, .register-filter-button, .register-sort-picker, .register-view-control",
        )
        .evaluateAll((controls) =>
          controls.map((control) => {
            const bounds = control.getBoundingClientRect();
            return Math.round(bounds.top + bounds.height / 2);
          }),
        );
      const [searchCenter, ...otherCenters] = centers;
      if (width < 1024) {
        // With the sidebar open, 768px and 820px leave the tools container
        // below the 34rem breakpoint: search takes its own line and Filters,
        // sort and List or board stay together on the next.
        expect(new Set(centers).size).toBe(2);
        expect(new Set(otherCenters).size).toBe(1);
        expect(searchCenter).not.toBe(otherCenters[0]);
      } else {
        expect(new Set(centers).size).toBe(1);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await expectNoOverflow(page);
    }
    await page.setViewportSize(initialViewport);
  }
  await filterTrigger(page).click();
  await expect(filterSurface(page)).toBeVisible();
  await choose(page, "Party", "Shah Textiles");
  await expectNoOverflow(page);
  await closeFilters(page);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "32px";
  });
  await expectNoOverflow(page);
  await filterTrigger(page, 1).click();
  await expect(filterSurface(page)).toBeVisible();
  await expectNoOverflow(page);
  await closeFilters(page);
});

test("pending register toolbar uses the loaded sort trigger geometry", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide register toolbar only");
  const gate: { release?: () => void } = {};
  const held = new Promise<void>((resolve) => {
    gate.release = resolve;
  });
  await page.route(
    (url) => url.pathname === "/api/orders",
    async (route) => {
      await held;
      await route.fallback();
    },
  );
  await page.goto("/orders");
  await expect(
    page.locator('[role="status"][aria-label="Loading app…"]'),
  ).toHaveCount(0);
  const sort = page.locator(".register-sort-picker");
  await expect(sort).toBeVisible();
  await expect(sort).toHaveClass(/ui-select-trigger/);
  const pending = await sort.evaluate((button) => {
    const box = button.getBoundingClientRect();
    const filter = button
      .closest(".register-toolbar")
      ?.querySelector(".register-filter-button")
      ?.getBoundingClientRect();
    return {
      top: box.top,
      bottom: box.bottom,
      height: box.height,
      filterTop: filter?.top,
      filterBottom: filter?.bottom,
      value: button.querySelector('[data-slot="select-value"]')?.className,
      whiteSpace: getComputedStyle(button).whiteSpace,
    };
  });
  expect(pending.value).toContain("ui-select-value");
  expect(pending.top).toBeCloseTo(pending.filterTop ?? -1, 0);
  expect(pending.bottom).toBeCloseTo(pending.filterBottom ?? -1, 0);
  expect(pending.height).toBeGreaterThanOrEqual(36);
  expect(pending.whiteSpace).toBe("nowrap");
  gate.release?.();
  await expect(
    page.getByRole("searchbox", { name: "Search orders" }),
  ).toBeEnabled();
});

test("recycle bin bounds cache to five pages and restores earlier rows on upward scroll", async ({
  page,
}) => {
  const nowMs = Date.now();
  const allItems = Array.from({ length: 264 }, (_, index) => {
    const deletedAt = new Date(nowMs - index * 60_000).toISOString();
    return {
      entity: "order" as const,
      id: `bin-${String(index + 1).padStart(3, "0")}`,
      title: `Order ORD-${1000 + index} · Shah Textiles`,
      description: `100 kg · deleted 26/11/2026`,
      companyName: index % 2 === 0 ? "Kataria Syntex" : "Second demo company",
      deletedAt,
      purgeAt: new Date(Date.parse(deletedAt) + 30 * 86_400_000).toISOString(),
    };
  });

  await page.route("**/api/recycle-bin?*", async (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get("company")).toBe("demo-company");
    const cursorRaw = url.searchParams.get("cursor");
    const cursor = cursorRaw
      ? (JSON.parse(cursorRaw) as { id: string; edge?: "prev" })
      : null;
    const reverse = cursor?.edge === "prev";
    const foundIndex = cursor
      ? allItems.findIndex((row) => row.id === cursor.id)
      : -1;
    const end = reverse
      ? Math.max(0, foundIndex)
      : Math.min(
          allItems.length,
          (foundIndex === -1 ? 0 : foundIndex + 1) + 50,
        );
    const start = reverse
      ? Math.max(0, end - 50)
      : foundIndex === -1
        ? 0
        : foundIndex + 1;
    const items = allItems.slice(start, end);
    const first = items[0];
    const last = items.at(-1);
    const scope = "s".repeat(43);
    await route.fulfill({
      json: {
        items,
        summary: { count: allItems.length, total: allItems.length },
        nextCursor:
          last && end < allItems.length
            ? {
                scope,
                entity: last.entity,
                id: last.id,
                deletedAt: last.deletedAt,
              }
            : null,
        prevCursor:
          first && start > 0
            ? {
                scope,
                entity: first.entity,
                id: first.id,
                deletedAt: first.deletedAt,
                edge: "prev",
              }
            : null,
      },
    });
  });

  await page.goto("/recycle-bin");
  const end = page.locator(".register-server-end");
  await expect(end).toHaveAttribute("data-shown", "50");
  await expect(end).toHaveAttribute("data-total", "264");
  // The register states no total at its end: the heading pill owns the count.
  await expect(page.locator(".register-reveal-end")).toHaveCount(0);
  await expect(end).toHaveText("");
  await expect(page.getByText(/Showing (?:all )?\d+/)).toHaveCount(0);
  const scrollRegion = page.locator(".shell-scroll:visible").first();
  for (const shown of ["100", "150", "200", "250", "214"]) {
    await scrollRegion.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect(end).toHaveAttribute("data-shown", shown);
    await expect(end).toHaveAttribute("data-total", "264");
  }
  const prevResponse = page.waitForResponse(
    (res) =>
      res.url().includes("/api/recycle-bin") &&
      res.url().includes("edge") &&
      res.status() === 200,
  );
  await scrollRegion.evaluate((node) => {
    node.scrollTop = 0;
  });
  await prevResponse;
  await expect(end).toHaveAttribute("data-shown", "250");
});

test("a register without filter fields names its phone toolbar button Sort", async ({
  page,
}) => {
  test.skip(!isPhoneViewport(page), "Phone toolbar button");
  for (const path of ["/masters"]) {
    await page.goto(path);
    await expect(
      page.getByRole("button", { name: "Filter and sort", exact: true }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Sort", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Sort", exact: true });
    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByRole("combobox", { name: "Sort by", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
  }
});

/**
 * The pinned action column, the trigger it shows and its trailing hairline at
 * one route and width. Every row action lives inside one three-dot trigger
 * now, so the cell paints exactly that control and no labelled button beside
 * it.
 */
async function actionsAt(
  page: Page,
  path: string,
  width: number,
  height: number,
) {
  await page.setViewportSize({ width, height });
  await page.goto(path);
  // The skeleton holds the same columns, so the loaded rows and the frame's
  // own overflow answer are what the measurements below describe.
  const scroller = page.locator(".register-table-scroll");
  await expect(scroller).toHaveAttribute("data-overflow", /^(fit|scroll)$/);
  await expect(
    page.locator(".register-table-scroll tbody tr[data-index]").first(),
  ).toBeVisible();
  return scroller.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const rows = [...element.querySelectorAll("tbody tr[data-index]")];
    const cells = [...element.querySelectorAll("tbody td[data-actions]")];
    const first = cells[0];
    const edge = first ? getComputedStyle(first) : null;
    const alpha = (color: string) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext("2d");
      if (!context) return 0;
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3];
    };
    const painted = (cell: Element) => {
      const rect = cell.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    // A data cell that ends past the pinned column's leading edge has its
    // figure under that column at rest, which is the defect this rule owns.
    const coveredFigures = rows.flatMap((row) => {
      const actions = row.querySelector("td[data-actions]");
      if (!actions) return [];
      const actionLeft = actions.getBoundingClientRect().left;
      return [...row.querySelectorAll("td:not([data-actions])")]
        .filter(
          (cell) =>
            painted(cell) &&
            /\d/.test(cell.textContent ?? "") &&
            cell.getBoundingClientRect().right > actionLeft + 0.5,
        )
        .map((cell) => (cell.textContent ?? "").trim().slice(0, 20));
    });
    return {
      scrollLeft: element.scrollLeft,
      right: box.right,
      overflow: element.getAttribute("data-overflow"),
      pageOverflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
      shades: element.querySelectorAll(".register-table-shade").length,
      edge: edge
        ? {
            width: Number.parseFloat(edge.borderInlineStartWidth) || 0,
            alpha: alpha(edge.borderInlineStartColor),
          }
        : null,
      coveredFigures,
      cells: cells.map((cell) => {
        const rect = cell.getBoundingClientRect();
        const buttons = [
          ...cell.querySelectorAll(".register-row-actions > .ui-button"),
        ].filter(painted);
        return {
          right: rect.right,
          width: rect.width,
          buttons: buttons.length,
          lines: new Set(
            buttons.map((button) =>
              Math.round(button.getBoundingClientRect().top),
            ),
          ).size,
        };
      }),
    };
  });
}

test("a wide register keeps its row actions at the trailing edge on one line", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone shows each record as a card");
  // At 1024 by 768 with the sidebar open the scroller is 708px wide, so a row
  // paints its one three-dot trigger with every action inside it, and the
  // action column asks for exactly that trigger's width: no floor, and no
  // figure under the pinned column wherever the table fits there.
  for (const path of ["/orders"] as const) {
    const at1024 = await actionsAt(page, path, 1024, 768);
    expect(at1024.scrollLeft, `${path}: the table starts unscrolled`).toBe(0);
    expect(
      at1024.pageOverflow,
      `${path}: the page never scrolls sideways`,
    ).toBeLessThanOrEqual(1);
    expect(
      at1024.overflow,
      `${path}: the table fits only where its own columns fit the scroller`,
    ).toBe("fit");
    expect(
      at1024.cells.length,
      `${path}: the table shows rows`,
    ).toBeGreaterThan(0);
    expect(
      at1024.coveredFigures,
      `${path}: every figure column is whole at rest`,
    ).toEqual([]);
    for (const cell of at1024.cells) {
      expect(
        at1024.right - cell.right,
        `${path}: the actions cell ends at the scroller's trailing edge`,
      ).toBeLessThanOrEqual(1);
      expect(
        cell.width,
        `${path}: the trigger takes its own width instead of a 15rem floor`,
      ).toBeLessThan(240);
      expect(
        cell.buttons,
        `${path}: the one three-dot trigger paints, no stray inline action button`,
      ).toBe(1);
      expect(cell.lines, `${path}: the trigger keeps one line`).toBe(1);
    }
    // A table wider than its scroller paints the crisp hairline on the pinned
    // cell, so the column sliding beneath it reads as passing beneath an edge.
    expect(at1024.shades, `${path}: no shade strip element exists`).toBe(0);
    expect(at1024.edge?.width, `${path}: the hairline keeps its width`).toBe(1);
    expect(
      (at1024.edge?.alpha ?? 0) > 0,
      `${path}: the hairline follows the table's own overflow`,
    ).toBe(at1024.overflow === "scroll");
  }

  // At 1440 the same single trigger paints, and the actions still end at the
  // edge without a sideways scroll.
  for (const path of ["/orders"]) {
    const at1440 = await actionsAt(page, path, 1440, 900);
    expect(at1440.overflow, `${path}: the table fits at 1440`).toBe("fit");
    expect(
      at1440.edge?.alpha,
      `${path}: a fitting table draws no hairline`,
    ).toBe(0);
    expect(at1440.shades, `${path}: a fitting table draws no shade`).toBe(0);
    expect(
      at1440.coveredFigures,
      `${path}: every figure column is whole at rest`,
    ).toEqual([]);
    for (const cell of at1440.cells) {
      expect(
        at1440.right - cell.right,
        `${path}: the actions stay at the trailing edge`,
      ).toBeLessThanOrEqual(1);
      expect(
        cell.buttons,
        `${path}: the one three-dot trigger paints, no stray inline action button`,
      ).toBe(1);
      expect(cell.lines, `${path}: the trigger keeps one line`).toBe(1);
    }
  }
});

/**
 * The visible table's action column in four numbers. `column` is the cell's
 * content box, which is the column's own width once the cell's inline padding
 * has given its content clear space. `trigger` is the widest painted span of
 * the one three-dot trigger a row holds. `header` is the Actions header
 * cell's own content box: a column width is shared by its header and its
 * cells, so the wider of the two drives it. `lines` counts a trigger row that
 * folded onto a second line.
 */
type ActionColumn = {
  column: number;
  trigger: number;
  header: number;
  lines: number;
  buttons: number;
};

async function actionColumnAt(page: Page): Promise<ActionColumn | null> {
  return page.evaluate(() => {
    const scroller = [
      ...document.querySelectorAll(".register-table-scroll"),
    ].find((node) => node.getClientRects().length > 0);
    if (!scroller) return null;
    const painted = (node: Element) => node.getClientRects().length > 0;
    const round = (value: number) => Math.round(value * 10) / 10;
    const contentWidth = (cell: Element) => {
      const style = getComputedStyle(cell);
      return (
        cell.getBoundingClientRect().width -
        Number.parseFloat(style.paddingInlineStart) -
        Number.parseFloat(style.paddingInlineEnd)
      );
    };
    const cell = [...scroller.querySelectorAll("tbody td[data-actions]")].find(
      painted,
    );
    if (!cell) return null;
    const column = contentWidth(cell);
    const head = [...scroller.querySelectorAll("thead th")].find((th) =>
      th.classList.contains("register-col-actions"),
    );
    const header = head && painted(head) ? contentWidth(head) : 0;
    let widest = 0;
    let lines = 0;
    let buttons = 0;
    for (const row of scroller.querySelectorAll("tbody tr")) {
      const painted_buttons = [
        ...row.querySelectorAll(".register-row-actions > .ui-button"),
      ].filter(painted);
      if (!painted_buttons.length) continue;
      buttons = Math.max(buttons, painted_buttons.length);
      const boxes = painted_buttons.map((button) =>
        button.getBoundingClientRect(),
      );
      const group = row
        .querySelector("td[data-actions]")
        ?.querySelector(".register-row-actions");
      const tallest = Math.max(...boxes.map((box) => box.height));
      widest = Math.max(
        widest,
        Math.max(...boxes.map((box) => box.right)) -
          Math.min(...boxes.map((box) => box.left)),
      );
      // A flex row keeps every button on one line, so its own height is the
      // tallest button's; a taller row is a group that folded.
      if (group && group.getBoundingClientRect().height > tallest + 1)
        lines += 1;
    }
    return {
      column: round(column),
      trigger: round(widest),
      header: round(header),
      lines,
      buttons,
    };
  });
}

test("the action column hugs its three-dot trigger and header label", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone shows each record as a card");
  // At 1280 by 800 with the sidebar open the scroller is 964px wide. Every row
  // action lives inside the one three-dot trigger now, so the cell paints
  // exactly that control. The column used to take a share of the table's
  // leftover width, which left a gap between the last figure and the actions
  // (design.md, Register chrome). It now hugs its own content, the trigger or
  // the Actions header label whichever is wider, and the frame that loads
  // the same rows starts at that width instead of the loaded one shrinking.
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const [path, request] of [["/orders", "**/api/orders?**"]] as const) {
    // One first load: the read is held so the frame stays up long enough to
    // measure, then released, so the frame and the rows it covers are read in
    // the same session and the same container width.
    const held = hold();
    const handler = async (route: Route) => {
      await held.promise;
      await route.fallback();
    };
    await page.route(request, handler);
    await page.goto(path);
    await expect(
      page.locator(".register-loading .register-table-scroll"),
    ).toBeVisible();
    const skeleton = await actionColumnAt(page);
    held.release();
    await page.unroute(request, handler);
    expect(
      skeleton,
      `${path}: the loading frame paints its own table`,
    ).not.toBeNull();
    await expect(page.locator(".register-loading")).toHaveCount(0);
    await expect(
      page.locator(".register-table-scroll tbody tr[data-index]").first(),
    ).toBeVisible();
    const loaded = await actionColumnAt(page);
    expect(loaded, `${path}: the loaded rows paint their table`).not.toBeNull();
    if (!loaded) continue;
    expect(
      loaded.buttons,
      `${path}: the one three-dot trigger paints, no stray inline action button`,
    ).toBe(1);
    expect(
      Math.abs(loaded.column - Math.max(loaded.trigger, loaded.header)),
      `${path}: the column is ${loaded.column}px around a ${loaded.trigger}px trigger and a ${loaded.header}px header`,
    ).toBeLessThanOrEqual(1);
    expect(loaded.lines, `${path}: the trigger keeps one line`).toBe(0);
    if (!skeleton) continue;
    expect(
      skeleton.buttons,
      `${path}: the frame paints the same one trigger`,
    ).toBe(1);
    expect(
      Math.abs(loaded.column - skeleton.column),
      `${path}: the frame's ${skeleton.column}px column lands at the loaded ${loaded.column}px`,
    ).toBeLessThanOrEqual(1);
  }
});

test("an orders row keeps its due date and its items line whole", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone shows each record as a card");
  for (const [width, height] of [
    [1024, 768],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/orders");
    // The loading skeleton paints the same column classes over cells that hold
    // no paragraph, so the measurements below wait for the loaded rows, and
    // for the loading frame to leave, before they read one.
    await expect(
      page
        .locator(".register-table-scroll tbody td.register-col-date > p")
        .first(),
    ).toBeVisible();
    await expect(page.locator(".register-loading")).toHaveCount(0);
    const measured = await page
      .locator(".register-table-scroll")
      .evaluate((element) => {
        const lines = (node: Element) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return new Set(
            [...range.getClientRects()].map((rect) => Math.round(rect.top)),
          ).size;
        };
        const dates = [...element.querySelectorAll("td.register-col-date > p")];
        const items = [
          ...element.querySelectorAll("td.register-col-items > p"),
        ];
        return {
          dates: dates.map((node) => ({
            text: node.textContent ?? "",
            lines: lines(node),
          })),
          items: items.map((node) => {
            const text = node.textContent ?? "";
            const first = node.firstChild;
            const starts: string[] = [];
            if (first) {
              const range = document.createRange();
              let top = Number.NaN;
              for (let index = 0; index < text.length; index += 1) {
                range.setStart(first, index);
                range.setEnd(first, index + 1);
                const rect = range.getBoundingClientRect();
                if (!rect.height) continue;
                if (Number.isNaN(top) || Math.abs(rect.top - top) > 2) {
                  top = rect.top;
                  starts.push(text[index]);
                }
              }
            }
            const style = getComputedStyle(node);
            return {
              text,
              starts,
              clamp: style.webkitLineClamp,
              lineHeight: Number.parseFloat(style.lineHeight),
              lines: lines(node),
              height: node.clientHeight,
              maskImage: style.maskImage,
              factFade:
                Number.parseFloat(style.getPropertyValue("--fact-fade")) || 0,
            };
          }),
        };
      });
    expect(
      measured.dates.length,
      `${width}: the dates column has rows`,
    ).toBeGreaterThan(0);
    for (const date of measured.dates) {
      if (!date.text.startsWith("Due")) continue;
      expect(date.lines, `${width}: ${date.text} stays on one line`).toBe(1);
    }
    expect(
      measured.items.length,
      `${width}: the items column has rows`,
    ).toBeGreaterThan(0);
    for (const item of measured.items) {
      expect(
        item.starts.filter((character) => character === "·"),
        `${width}: ${item.text} never opens a line with a separator dot`,
      ).toEqual([]);
      // The line stops at two lines without a clamp, so the browser never
      // prints an ellipsis after the last whole fact, and the cut is a clean
      // clip with no feather mask.
      expect(
        item.clamp,
        `${width}: the items line prints no clamp ellipsis`,
      ).toBe("none");
      expect(
        item.height / item.lineHeight,
        `${width}: the items line keeps to two lines`,
      ).toBeLessThanOrEqual(2.05);
      expect(
        item.maskImage,
        `${width}: the items line paints no feather mask`,
      ).toBe("none");
      expect(
        item.factFade,
        `${width}: the items line carries no fact fade`,
      ).toBe(0);
    }
  }
});

test("a reference line keeps proportional figures while an amount column keeps tabular figures", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone shows each record as a card");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  await expect(visibleRows(page).first()).toBeVisible();
  // `ORD-1` beside a date reads with proportional figures, so the hyphen
  // keeps its own width inside the code.
  await expect(
    page.locator(".data-table tbody td .table-secondary").first(),
  ).toHaveCSS("font-variant-numeric", "proportional-nums");

  // A date under an order lines up in tabular figures.
  await expect(
    page.locator(".data-table tbody td.tabular-nums").first(),
  ).toHaveCSS("font-variant-numeric", "tabular-nums");
});

test("an empty register state sits centred inside its card", async ({
  page,
}) => {
  test.skip(
    isPhoneViewport(page),
    "Phone draws the same card with other insets",
  );
  // The demo seeds challans, so the empty state is staged by answering the
  // register read with no records; sub-resources still reach the demo API.
  await page.route("**/api/challans**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== "/api/challans") return route.fallback();
    await route.fulfill({
      json: {
        records: [],
        summary: { total: 0, count: 0, totalRows: 0, totalNetKg: 0 },
        next: null,
      },
    });
  });
  for (const [width, height] of [
    [1024, 768],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/challans");
    const empty = page.locator('.ui-register [data-slot="empty"]');
    await expect(empty).toBeVisible();
    const box = await empty.evaluate((element) => {
      const card = element.closest(".ui-register");
      if (!card) throw new Error("The empty state needs its register card.");
      const inner = element.getBoundingClientRect();
      const outer = card.getBoundingClientRect();
      return {
        left: inner.left - outer.left,
        right: outer.right - inner.right,
        overflow: inner.right - outer.right,
      };
    });
    expect(
      Math.abs(box.left - box.right),
      `${width}: the empty state keeps equal margins`,
    ).toBeLessThanOrEqual(1);
    expect(
      box.overflow,
      `${width}: no edge of the empty state is clipped`,
    ).toBeLessThanOrEqual(0);
  }
});

test("every wide register takes only the width its content needs", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone shows each record as a card");
  // A column floor or a single-line rule may never add width where the content
  // already fits: 1440 by 900 with the sidebar open is 1118px of table, and
  // 1920 by 1080 caps at the same page width.
  for (const [width, height] of [
    [1440, 900],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const path of ["/orders", "/masters"]) {
      await page.goto(path);
      // A page can hold several registers, and each states its own overflow
      // once its rows have laid out.
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const scrollers = [
                ...document.querySelectorAll<HTMLElement>(
                  ".register-table-scroll",
                ),
              ];
              if (!scrollers.length) return null;
              if (!scrollers.every((node) => node.dataset.overflow))
                return null;
              return scrollers.length;
            }),
          { message: `${path} states each register's overflow` },
        )
        .not.toBeNull();
      const tables = await page.evaluate(() => {
        const scrollers = [
          ...document.querySelectorAll<HTMLElement>(".register-table-scroll"),
        ];
        return scrollers.map((element) => ({
          client: element.clientWidth,
          scroll: element.scrollWidth,
          rows: element.querySelectorAll("tbody td[data-actions]").length,
        }));
      });
      for (const table of tables) {
        // An empty register paints no rows, so it has no width to judge.
        if (table.rows === 0) continue;
        expect(
          table.scroll,
          `${path} at ${width}: the table fits its scroller`,
        ).toBeLessThanOrEqual(table.client + 1);
      }
    }
  }
});

test("the list-or-board switch restates its choice under forced colors", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone uses section chips instead");
  await page.emulateMedia({ forcedColors: "active" });
  // Both presentations carry the one group, so each has to state its pressed
  // segment on its own.
  for (const [width, height] of [[1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/orders");
    const group = page.locator(".segmented-choice").first();
    await expect(group).toBeVisible();
    // The loading frame draws the same switch with disabled segments, so the
    // checks below wait for the loaded one to own the group.
    await expect(
      group.locator('[data-choice-item][aria-pressed="true"]'),
    ).toBeEnabled();
    const measured = await group.evaluate((element) => {
      const pressed = element.querySelector(
        '[data-choice-item][aria-pressed="true"]',
      );
      const indicator = element.querySelector(
        '[data-slot="sliding-choice-indicator"]',
      );
      const probe = document.createElement("div");
      probe.style.background = "Highlight";
      probe.style.color = "HighlightText";
      document.body.append(probe);
      const probeStyle = getComputedStyle(probe);
      const system = {
        fill: probeStyle.backgroundColor,
        ink: probeStyle.color,
      };
      probe.remove();
      const pressedStyle = pressed ? getComputedStyle(pressed) : null;
      return {
        system,
        fill: pressedStyle?.backgroundColor,
        ink: pressedStyle?.color,
        indicator: indicator ? getComputedStyle(indicator).display : "missing",
        outline: getComputedStyle(element).outlineStyle,
      };
    });
    expect(
      measured.fill,
      `${width}: the selected segment takes the system highlight fill`,
    ).toBe(measured.system.fill);
    expect(
      measured.ink,
      `${width}: the selected segment takes the system highlight ink`,
    ).toBe(measured.system.ink);
    expect(
      measured.indicator,
      `${width}: the sliding thumb steps aside under forced colors`,
    ).toBe("none");
    expect(
      measured.outline,
      `${width}: the group keeps its outline as the segment's edge`,
    ).toBe("solid");
  }
});

test("the phone card's stretched focus ring follows the frame's corner", async ({
  page,
}) => {
  test.skip(!isPhoneViewport(page), "Phone draws the stretched card ring");
  await page.goto("/orders");
  const cards = page.locator(".receipt-card:not(.register-loading-card)");
  await expect(cards.first()).toBeVisible();
  const measured = await cards.evaluateAll((nodes) => {
    const radii = (card: Element) => {
      const title = card.querySelector(
        "button.receipt-title, a.record-link, button.record-link",
      );
      if (!title) return null;
      const style = getComputedStyle(title, "::after");
      return {
        top: Number.parseFloat(style.borderTopLeftRadius),
        bottom: Number.parseFloat(style.borderBottomLeftRadius),
      };
    };
    const frame = document.querySelector(".ui-register");
    return {
      frame: frame
        ? Number.parseFloat(getComputedStyle(frame).borderTopLeftRadius)
        : 0,
      first: radii(nodes[0]),
      last: radii(nodes[nodes.length - 1]),
      count: nodes.length,
    };
  });
  expect(measured.count, "the list has cards").toBeGreaterThan(1);
  expect(measured.first, "the first card paints a ring").not.toBeNull();
  expect(measured.last, "the last card paints a ring").not.toBeNull();
  if (!measured.first || !measured.last) return;
  // The ring runs along the card's own edge, so the frame's corner curve would
  // cut it: the outer corners of the first and last card take that curve, and
  // no corner takes more than the frame gives.
  expect(
    measured.first.top,
    "the first card's ring curves inside the frame's top corner",
  ).toBeGreaterThan(0);
  expect(measured.first.bottom, "a middle edge stays square").toBe(0);
  expect(
    measured.last.bottom,
    "the last card's ring curves inside the frame's bottom corner",
  ).toBeGreaterThan(0);
  expect(measured.last.top, "a middle edge stays square").toBe(0);
  expect(
    Math.max(measured.first.top, measured.last.bottom),
    "no ring corner is wider than the frame's own corner",
  ).toBeLessThanOrEqual(measured.frame);
});

test("phone section chip strips keep balanced air above and below everywhere", async ({
  page,
}) => {
  test.skip(!isPhoneViewport(page), "Phone chip strip spacing");
  // Every phone screen that leads with a chip strip: Orders, Analysis, Home,
  // Job Work and Masters. On all of them the strip sits above the register
  // card, never inside .ui-register, and keeps balanced air above its first
  // chip and below its last one, from the box above (the page header, the
  // register toolbar or note) to the first card below; a focused chip's ring
  // must never be clipped by an ancestor or the scrolling row.
  const screens = [
    { path: "/orders", name: "Orders", role: "group", label: "Order sections" },
    {
      path: "/analysis",
      name: "Analysis",
      role: "group",
      label: "Analysis views",
    },
    { path: "/", name: "Home", role: "group", label: "Overview sections" },
    {
      path: "/job-work",
      name: "Job Work",
      role: "group",
      label: "Job work section",
    },
    {
      path: "/masters",
      name: "Masters",
      role: "navigation",
      label: "Master lists",
    },
  ] as const;
  for (const { path, name, role, label } of screens) {
    await page.goto(path);
    await expect(
      page.getByRole(role, { name: label, exact: true }),
    ).toBeVisible();
    // Measure only the loaded screen, never its loading skeleton.
    await expect(
      page.locator(".receipt-card:not(.register-loading-card)").first(),
    ).toBeVisible();
    const measured = await page
      .locator(".section-chips")
      .first()
      .evaluate((row) => {
        const firstChip = row.querySelector(".section-chip");
        const chips = row.querySelectorAll(".section-chip");
        const lastChip = chips[chips.length - 1];
        if (!firstChip || !lastChip) return null;
        const firstRect = firstChip.getBoundingClientRect();
        const lastRect = lastChip.getBoundingClientRect();
        const stripRect = row.getBoundingClientRect();

        // The strip sits above the register card on every screen, so the box
        // above it is the nearest preceding sibling box (the page header, the
        // register toolbar or note) or the page column's top edge. A sibling
        // that overlaps the row vertically sits beside it, such as the count
        // pill in the side-by-side layout, so it is not the box above.
        let reference: number | null = null;
        let node: Element | null = row;
        while (node && reference === null) {
          let sibling = node.previousElementSibling;
          while (sibling) {
            const rect = sibling.getBoundingClientRect();
            if (
              rect.height > 0 &&
              rect.width > 0 &&
              rect.bottom <= stripRect.top + 1
            ) {
              reference = rect.bottom;
              break;
            }
            sibling = sibling.previousElementSibling;
          }
          node = node.parentElement;
        }
        const layout = row.closest(".page-layout");
        if (reference === null && layout) {
          reference = layout.getBoundingClientRect().top;
        }
        const above = firstRect.top - (reference ?? firstRect.top);

        // The first box below the strip, walking up the same way.
        let below: number | null = null;
        node = row;
        while (node && below === null) {
          let sibling = node.nextElementSibling;
          while (sibling) {
            const rect = sibling.getBoundingClientRect();
            if (rect.height > 0 && rect.width > 0) {
              below = rect.top - lastRect.bottom;
              break;
            }
            sibling = sibling.nextElementSibling;
          }
          node = node.parentElement;
        }

        // A focused chip's ring extends outline-width + outline-offset past
        // its border box; every clipping ancestor must contain it whole.
        const chipStyle = getComputedStyle(firstChip);
        const ring = {
          top:
            firstRect.top -
            (parseFloat(chipStyle.getPropertyValue("--focus-outline-w")) || 0) -
            (parseFloat(chipStyle.getPropertyValue("--focus-outline-offset")) ||
              0),
          left:
            firstRect.left -
            (parseFloat(chipStyle.getPropertyValue("--focus-outline-w")) || 0) -
            (parseFloat(chipStyle.getPropertyValue("--focus-outline-offset")) ||
              0),
        };
        const clippers: { name: string; top: number; left: number }[] = [];
        let ancestor = row.parentElement;
        while (ancestor) {
          const style = getComputedStyle(ancestor);
          if (style.overflow !== "visible") {
            const rect = ancestor.getBoundingClientRect();
            clippers.push({
              name:
                typeof ancestor.className === "string"
                  ? ancestor.className
                  : ancestor.tagName,
              top: rect.top + parseFloat(style.borderTopWidth),
              left: rect.left + parseFloat(style.borderLeftWidth),
            });
          }
          ancestor = ancestor.parentElement;
        }
        // The row itself scrolls, so it clips too.
        const rowStyle = getComputedStyle(row);
        const rowRect = row.getBoundingClientRect();
        clippers.push({
          name: "row",
          top: rowRect.top + parseFloat(rowStyle.borderTopWidth),
          left: rowRect.left + parseFloat(rowStyle.borderLeftWidth),
        });

        return {
          insideCard: row.closest(".ui-register") !== null,
          above,
          below,
          ring,
          clippers,
        };
      });
    expect(measured, `${name}: the strip measures`).not.toBeNull();
    if (!measured) continue;
    expect(
      measured.insideCard,
      `${name}: the strip sits above the card, not inside .ui-register`,
    ).toBe(false);
    expect(
      measured.above,
      `${name}: air above the first chip`,
    ).toBeGreaterThanOrEqual(10);
    expect(measured.below, `${name}: air below the last chip`).not.toBeNull();
    expect(
      measured.below as number,
      `${name}: air below the last chip`,
    ).toBeGreaterThanOrEqual(10);
    expect(
      Math.abs(measured.above - (measured.below as number)),
      `${name}: the air above and below is balanced`,
    ).toBeLessThanOrEqual(2);
    for (const clipper of measured.clippers) {
      expect(
        measured.ring.top,
        `${name}: the focus ring clears the top of ${clipper.name}`,
      ).toBeGreaterThanOrEqual(clipper.top);
      expect(
        measured.ring.left,
        `${name}: the focus ring clears the left of ${clipper.name}`,
      ).toBeGreaterThanOrEqual(clipper.left);
    }
  }
});
