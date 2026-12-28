import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { createSampleApi } from "../fixtures/sample-api";
import { serveSampleApi } from "./fixtures/serve-api";
import { choose, openRegisterFilterChoice } from "./fixtures/choose";
import { hold } from "./fixtures/hold";

/** The Orders register in its full-order view. */
const ORDERS = "/orders?view=orders";

/** Full orders: grid lines from 1280px, cards below. */
function orderRows(page: Page) {
  return page.locator(".orders-full-line:visible, .order-row-card:visible");
}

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
async function expectRegisterInContext(
  page: Page,
  search: Locator,
  rows: Locator,
) {
  if (isPhoneViewport(page)) {
    await expect(rows.first()).toBeVisible();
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
  // A resize or a new text size settles over a frame or two before the
  // register picks its layout. Overflow that stays still fails.
  const issues = () =>
    page
      .locator(
        ".ui-register, .ui-register td, .orders-full-line, .order-row-card, .register-toolbar, .register-filter-chip, .register-server-end, .register-filter-panel [data-slot=select-trigger]",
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
  await expect.poll(issues).toEqual([]);
}

let sampleApi: ReturnType<typeof createSampleApi>;

test.beforeEach(async ({ page }) => {
  sampleApi = createSampleApi();
  await serveSampleApi(page, sampleApi);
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
  await page.goto(ORDERS);
  await expect(orderRows(page)).toHaveCount(4);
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
  await expect(orderRows(page)).toHaveCount(2);
  await expect(orderRows(page).filter({ hasText: /ORD-[12]/ })).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(filterSurface(page)).toHaveCount(0);
});

test("wide submenus clear the parent on right, left and bottom", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Wide menu presentation");
  // The test ships 7 parties plus All parties; seed two more so the submenu
  // passes the option search threshold.
  for (const name of ["Extra Party One", "Extra Party Two"]) {
    const created = await sampleApi.request("http://localhost/api/parties", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    expect(created.status).toBe(201);
  }
  const filters = filterSurface(page);
  const menu = page.locator(".register-filter-submenu:visible");
  const openParty = async (width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.goto(ORDERS);
    const submenu = await openRegisterFilterChoice(page, "Party");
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

  await openParty(1440, 900);
  await expect(
    page.getByRole("searchbox", { name: "Search options" }),
  ).toBeVisible();
  await checkPlacement({ width: 1440, height: 900 }, "right");
  await openParty(1280, 720);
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
  const submenu = await openRegisterFilterChoice(page, "Party");
  await expect(submenu).toBeVisible();
  await checkPlacement({ width: 1280, height: 720 }, "left");

  // A fresh document clears the forced position. With the sidebar open at
  // 768px the parent menu sits far enough left for the submenu to fit on its
  // right, so the natural placement stays right.
  await openParty(768, 1024);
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
  const bottomSubmenu = await openRegisterFilterChoice(page, "Party");
  await expect(bottomSubmenu).toBeVisible();
  await checkPlacement({ width: 768, height: 1024 }, "bottom");
});

test("wide date submenus apply and clear inclusive custom ranges", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone keeps its existing date fields");
  await page.goto("/challans");
  await choose(page, "Challan date", "Custom range…");
  await closeFilters(page);
  await expect(filterTrigger(page)).toBeVisible();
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
  const ordersResponse = await sampleApi.request(
    "http://localhost/api/orders?company=test-company",
  );
  const { orders } = (await ordersResponse.json()) as {
    orders: { id: string; revision: number }[];
  };
  const order = orders[0];
  if (!order) throw new Error("Missing test order");
  const deleted = await sampleApi.request(
    `http://localhost/api/orders/${order.id}?company=test-company`,
    {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: order.revision }),
    },
  );
  expect(deleted.ok).toBe(true);
  const cases = [
    { route: "/orders", field: "Party" },
    { route: ORDERS, field: "Status" },
    { route: "/challans", field: "Challan type" },
    { route: "/tracker", field: "Period" },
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
  await page.goto(ORDERS);
  await expect(orderRows(page)).toHaveCount(4);
  const search = page.getByRole("searchbox", {
    name: "Search orders",
    includeHidden: true,
  });
  await search.fill("150/48");
  await expect(orderRows(page)).toHaveCount(2);
  await filterTrigger(page).click();
  const filters = filterSurface(page);
  await expect(filters).toBeVisible();
  await expect(page.locator('[data-work-page="register-filters"]')).toHaveCount(
    0,
  );
  // The register stays visible in context behind the filter popup/island.
  await expectRegisterInContext(page, search, orderRows(page));
  await expect(orderRows(page)).toHaveCount(2);
  await choose(page, "Status", "Open");
  await choose(page, "Party", "Shah Textiles");
  await choose(page, "Denier", "150/48");
  await closeFilters(page);
  await expect(orderRows(page)).toHaveCount(2);
  await expect(orderRows(page).filter({ hasText: /ORD-[12]/ })).toHaveCount(2);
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
  await expect(orderRows(page)).toHaveCount(4);
  await expect(search).toHaveValue("");
  await expect(filterTrigger(page)).toBeVisible();
});

test("the shared sort picker orders dates and order numbers", async ({
  page,
}) => {
  await page.goto(ORDERS);
  await expect(orderRows(page)).toHaveCount(4);
  await chooseSort(page, "Date: oldest first");
  await expect(orderRows(page).first()).toContainText("ORD-1");
  await chooseSort(page, "Date: newest first");
  await expect(orderRows(page).first()).toContainText("ORD-4");
  await expectSort(page, "Date: newest first");
  await chooseSort(page, "Order number: A to Z");
  await expect(orderRows(page).first()).toContainText("ORD-1");
  await chooseSort(page, "Order number: Z to A");
  await expect(orderRows(page).first()).toContainText("ORD-4");
});

test("a register heading sorts by date from a click and from the keyboard", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone sorts from its sheet");
  await page.goto("/challans");
  const heading = page.getByRole("button", {
    name: "Sort by Type / Date",
    exact: true,
  });
  const sorted = page.locator("th[aria-sort]");
  await heading.click();
  await expect(sorted).toHaveAttribute("aria-sort", "ascending");
  await expect(visibleRows(page).first()).toContainText("DC1-1");
  await heading.press("Enter");
  await expect(sorted).toHaveAttribute("aria-sort", "descending");
  await expect(visibleRows(page).first()).toContainText("DC1-2");
});

test("company switching clears criteria and restores the default order", async ({
  page,
}) => {
  const phone = isPhoneViewport(page);
  await page.goto(ORDERS);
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
    .getByRole("option", { name: "Second test company", exact: true })
    .click();
  if (phone && (await page.locator(".shell-nav-drawer").isVisible())) {
    await page
      .getByRole("button", { name: "Close navigation", exact: true })
      .click();
    await expect(page.locator(".shell-nav-drawer")).toBeHidden();
  }
  // The second company holds no orders, so its register shows its empty state.
  await expect(orderRows(page)).toHaveCount(0);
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
  const ordersResponse = await sampleApi.request(
    "http://localhost/api/orders?company=test-company",
  );
  const { orders } = (await ordersResponse.json()) as {
    orders: { id: string; number: number; revision: number }[];
  };
  const order = orders[0];
  if (!order) throw new Error("Missing test order");
  const deleted = await sampleApi.request(
    `http://localhost/api/orders/${order.id}?company=test-company`,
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
  await expect(filterSurface(page)).toBeVisible();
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
  expect(new URL(restoreUrl).searchParams.get("company")).toBe("test-company");
});

test("registers and filter panels fit all skins, modes and enlarged text", async ({
  page,
}) => {
  await page.goto(ORDERS);
  await expect(orderRows(page)).toHaveCount(4);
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
      // Search, Filters, sort and the Rows or orders switch never overlap.
      const overlaps = await page
        .locator(".register-toolbar")
        .locator(
          ".register-search, .register-filter-button, .register-sort-picker, .register-view-control",
        )
        .evaluateAll((controls) => {
          const boxes = controls.map((control) =>
            control.getBoundingClientRect(),
          );
          return boxes.flatMap((a, index) =>
            boxes
              .slice(index + 1)
              .filter(
                (z) =>
                  a.left < z.right - 1 &&
                  z.left < a.right - 1 &&
                  a.top < z.bottom - 1 &&
                  z.top < a.bottom - 1,
              )
              .map(() => `${a.left},${a.top}`),
          );
        });
      expect(overlaps, `${width}: toolbar controls stay apart`).toEqual([]);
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

test("the register toolbar does not move when the orders arrive", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide register toolbar only");
  const held = hold();
  await page.route(
    (url) => url.pathname === "/api/orders",
    async (route) => {
      await held.promise;
      await route.fallback();
    },
  );
  await page.goto(ORDERS);
  const sort = page.getByRole("combobox", { name: "Sort records" });
  const filters = page.getByRole("button", { name: "Filters", exact: true });
  await expect(sort).toBeVisible();
  const pending = [await sort.boundingBox(), await filters.boundingBox()];
  held.release();
  await expect(orderRows(page)).toHaveCount(4);
  await expect
    .poll(async () => [await sort.boundingBox(), await filters.boundingBox()])
    .toEqual(pending);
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
      companyName: index % 2 === 0 ? "Kataria Syntex" : "Second test company",
      deletedAt,
      purgeAt: new Date(Date.parse(deletedAt) + 30 * 86_400_000).toISOString(),
    };
  });

  await page.route("**/api/recycle-bin?*", async (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get("company")).toBe("test-company");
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

/** The pinned action column and its three-dot triggers at one width. */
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
    const rows = [...element.querySelectorAll("tbody tr[data-index]")];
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
      right: element.getBoundingClientRect().right,
      pageOverflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
      coveredFigures,
      cells: [...element.querySelectorAll("tbody td[data-actions]")].map(
        (cell) => ({
          right: cell.getBoundingClientRect().right,
          buttons: [
            ...cell.querySelectorAll(".register-row-actions > .ui-button"),
          ].filter(painted).length,
        }),
      ),
    };
  });
}

test("a wide register keeps its row actions at the trailing edge on one line", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone shows each record as a card");
  for (const [width, height] of [
    [1024, 768],
    [1440, 900],
  ] as const) {
    const measured = await actionsAt(page, "/challans", width, height);
    expect(measured.scrollLeft, `${width}: the table starts unscrolled`).toBe(
      0,
    );
    expect(
      measured.pageOverflow,
      `${width}: the page never scrolls sideways`,
    ).toBeLessThanOrEqual(1);
    expect(
      measured.cells.length,
      `${width}: the table shows rows`,
    ).toBeGreaterThan(0);
    expect(
      measured.coveredFigures,
      `${width}: every figure column is whole at rest`,
    ).toEqual([]);
    for (const cell of measured.cells) {
      expect(
        measured.right - cell.right,
        `${width}: the actions cell ends at the table's trailing edge`,
      ).toBeLessThanOrEqual(1);
      expect(cell.buttons, `${width}: one three-dot trigger per row`).toBe(1);
    }
  }
});

test("an empty register state sits centred inside its card", async ({
  page,
}) => {
  test.skip(
    isPhoneViewport(page),
    "Phone draws the same card with other insets",
  );
  // The test seeds challans, so the empty state is staged by answering the
  // register read with no records; sub-resources still reach the test API.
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

test("no wide register scrolls sideways when its content fits", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone shows each record as a card");
  for (const [width, height] of [
    [1440, 900],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const path of ["/orders", ORDERS, "/challans", "/masters"]) {
      await page.goto(path);
      await expect(
        page
          .locator(
            ".order-row-line, .orders-full-line, .register-table-scroll tbody tr[data-index]",
          )
          .first(),
      ).toBeVisible();
      await expect
        .poll(
          () =>
            page.evaluate(
              () =>
                [
                  document.documentElement,
                  ...document.querySelectorAll<HTMLElement>(
                    ".register-table-scroll, .order-rows-list-frame",
                  ),
                ].filter((node) => node.scrollWidth > node.clientWidth + 1)
                  .length,
            ),
          { message: `${path} at ${width}: nothing scrolls sideways` },
        )
        .toBe(0);
    }
  }
});

test("the Rows or orders switch shows its choice under forced colors", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Wide toolbar switch");
  await page.emulateMedia({ forcedColors: "active" });
  await page.setViewportSize({ width: 1440, height: 900 });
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
    "the selected segment takes the system highlight fill",
  ).toBe(measured.system.fill);
  expect(
    measured.ink,
    "the selected segment takes the system highlight ink",
  ).toBe(measured.system.ink);
  expect(
    measured.indicator,
    "the sliding thumb steps aside under forced colors",
  ).toBe("none");
  expect(
    measured.outline,
    "the group keeps its outline as the segment's edge",
  ).toBe("solid");
});

test("the phone card's stretched focus ring follows the frame's corner", async ({
  page,
}) => {
  test.skip(!isPhoneViewport(page), "Phone draws the stretched card ring");
  await page.goto("/challans");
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

test("phone section chips sit above the card and never clip a focused chip's ring", async ({
  page,
}) => {
  test.skip(!isPhoneViewport(page), "Phone chip strips");
  const screens = [
    { path: ORDERS, role: "group", label: "Order sections" },
    { path: "/job-work", role: "group", label: "Filter job work" },
    { path: "/masters", role: "navigation", label: "Master lists" },
  ] as const;
  for (const { path, role, label } of screens) {
    await page.goto(path);
    await expect(
      page.getByRole(role, { name: label, exact: true }),
    ).toBeVisible();
    // Measure only the loaded screen, never its loading skeleton.
    await expect(
      page
        .locator(".receipt-card:not(.register-loading-card), .order-row-card")
        .first(),
    ).toBeVisible();
    const measured = await page
      .locator(".section-chips")
      .first()
      .evaluate((row) => {
        const chip = row.querySelector(".section-chip");
        if (!chip) return null;
        const rect = chip.getBoundingClientRect();
        const style = getComputedStyle(chip);
        const reach =
          (parseFloat(style.getPropertyValue("--focus-outline-w")) || 0) +
          (parseFloat(style.getPropertyValue("--focus-outline-offset")) || 0);
        // The row scrolls and so clips too, along with any clipping ancestor.
        const clipped: string[] = [];
        for (let node: Element | null = row; node; node = node.parentElement) {
          const nodeStyle = getComputedStyle(node);
          if (nodeStyle.overflow === "visible") continue;
          const box = node.getBoundingClientRect();
          if (
            rect.top - reach < box.top + parseFloat(nodeStyle.borderTopWidth) ||
            rect.left - reach < box.left + parseFloat(nodeStyle.borderLeftWidth)
          )
            clipped.push(String(node.className || node.tagName));
        }
        return { insideCard: row.closest(".ui-register") !== null, clipped };
      });
    expect.soft(measured, `${label}: the strip measures`).toEqual({
      insideCard: false,
      clipped: [],
    });
  }
});
