import { expect, test, type Page } from "@playwright/test";
import { resolveRawStockSummary, type RawEntry } from "@kataria-syntex/shared";
import { createDemoApi } from "../../scripts/demo/api";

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
    : page.locator('[data-slot="popover-content"]:visible');
}

function selectSurface(page: Page, label: string) {
  return isPhoneViewport(page)
    ? page.getByRole("dialog", { name: label, exact: true })
    : page.locator('[data-slot="select-content"]:visible');
}

async function closeFilters(page: Page) {
  const surface = filterSurface(page);
  const done = surface.getByRole("button", { name: "Done", exact: true });
  if (await done.isVisible()) {
    await done.click();
  } else {
    await page.keyboard.press("Escape");
  }
  await expect(surface).toHaveCount(0);
}

async function choose(page: Page, field: string, option: string) {
  await page.getByRole("combobox", { name: field, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function expectNoOverflow(page: Page) {
  const issues = await page
    .locator(
      ".ui-register, .ui-register td, .register-toolbar, .register-filter-chip, .register-reveal-end, .register-filter-panel [data-slot=select-trigger]",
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

test.beforeEach(async ({ page }) => {
  const api = createDemoApi();
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const result = await api.request(request.url(), {
      method: request.method(),
      headers: { "Content-Type": "application/json" },
      body: request.postData() ?? undefined,
    });
    await route.fulfill({
      status: result.status,
      contentType: "application/json",
      body: await result.text(),
    });
  });
});

test("search and filters combine, chips remove filters, and empty results can be reset", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await expect(visibleRows(page)).toHaveCount(8);
  const search = page.getByRole("searchbox", {
    name: "Search raw material entries",
    includeHidden: true,
  });
  await search.fill("  mahavir  SHAH  ");
  await expect(visibleRows(page)).toHaveCount(2);
  await filterTrigger(page).click();
  const filters = filterSurface(page);
  await expect(filters).toBeVisible();
  await expect(page.locator('[data-work-page="register-filters"]')).toHaveCount(
    0,
  );
  // The register stays visible in context behind the filter popup/island.
  await expect(search).toBeVisible();
  await expect(visibleRows(page)).toHaveCount(2);
  await choose(page, "Sender", "Mahavir Polyester and Yarn Trading");
  await choose(page, "Owner", "Shah Textiles");
  await choose(page, "Denier", "300/96");
  await choose(page, "Received date", "Last 7 days");
  await closeFilters(page);
  await expect(visibleRows(page)).toHaveCount(2);
  await expect(filterTrigger(page, 4)).toBeVisible();
  await expectNoOverflow(page);
  await page
    .getByRole("button", { name: "Remove Denier: 300/96 filter", exact: true })
    .click();
  await expect(filterTrigger(page, 3)).toBeVisible();
  await search.fill("unmatched challan");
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
  await expect(visibleRows(page)).toHaveCount(8);
  await expect(search).toHaveValue("");
  await expect(filterTrigger(page)).toBeVisible();
});

test("long filter choices stay in nested lists without leaving the register context", async ({
  page,
}) => {
  // Seed deterministic records with >4 senders so the Sender select exercises a
  // long option list inside the anchored filter popover (wide) or phone island.
  await page.route("**/api/raw-material?**", async (route) => {
    const supplierNames = [
      "Long Supplier Alpha",
      "Long Supplier Beta",
      "Long Supplier Gamma",
      "Long Supplier Delta",
      "Long Supplier Epsilon",
    ];
    const entries: RawEntry[] = Array.from({ length: 10 }, (_, index) => ({
      id: `long-entry-${index}`,
      date: "2026-10-28",
      supplierId: `long-supplier-${(index % supplierNames.length) + 1}`,
      supplierName: supplierNames[index % supplierNames.length] ?? null,
      ownerId: "demo-company",
      ownerType: "company",
      ownerName: "Kataria Syntex",
      netKg: 1000 + index,
      grossKg: null,
      tareKg: null,
      bags: null,
      cones: null,
      notes: null,
      lotNo: `LONG-${index + 1}`,
      denier: "150/48",
      challanNo: `LS-${index + 1}`,
      createdAt: new Date(2026, 9, 28, 12, index).toISOString(),
    }));
    const stock = Object.fromEntries(
      entries.map((entry) => [
        entry.id,
        resolveRawStockSummary({
          stockRevision: 1,
          receiptKg: entry.netKg,
          allocatedKg: 0,
          allMaterialMoved: false,
          quantityReviewRequired: false,
          latestCheck: null,
        }),
      ]),
    );
    await route.fulfill({ json: { entries, stock } });
  });
  await page.goto("/raw-material");
  const phone = isPhoneViewport(page);
  const search = page.getByRole("searchbox", {
    name: "Search raw material entries",
    includeHidden: true,
  });
  await expect(page.locator(".register-result-count")).toHaveText(
    /10\s*matching records/,
  );
  await filterTrigger(page).click();
  const filters = filterSurface(page);
  await expect(filters).toBeVisible();
  await expect(page.locator('[data-work-page="register-filters"]')).toHaveCount(
    0,
  );
  await expect(search).toBeVisible();
  const sender = filters.getByRole("combobox", {
    name: "Sender",
    exact: true,
  });
  await sender.click();
  // Even with >4 options, the nested select renders as an in-context list
  // (wide popup or phone sheet choice), never a full-page choice view.
  await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
  await expect(search).toBeVisible();
  const nestedList = selectSurface(page, "Sender");
  await expect(nestedList).toBeVisible();
  await expect(page.getByRole("option")).toHaveCount(6);
  // Escape dismisses only the nested option list, returning focus to Sender
  // while keeping the parent filter surface open.
  await page.keyboard.press("Escape");
  await expect(filters).toBeVisible();
  if (phone) {
    await expect(filters).not.toHaveAttribute("data-choosing", "true");
  } else {
    await expect(nestedList).toBeHidden();
  }
  await expect(sender).toBeFocused();
  // Reopen, choose a sender, and verify immediate filtering with the register visible.
  await sender.click();
  await expect(nestedList).toBeVisible();
  await page
    .getByRole("option", {
      name: "Long Supplier Beta",
      exact: true,
    })
    .click();
  await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
  await expect(filters).toBeVisible();
  await expect(sender).toContainText("Long Supplier Beta");
  await expect(visibleRows(page)).toHaveCount(2);
  await expect(sender).toBeFocused();
  // Escape on the filter surface closes it and returns focus to the Filters trigger.
  await page.keyboard.press("Escape");
  await expect(filters).toHaveCount(0);
  const activeTrigger = filterTrigger(page, 1);
  await expect(activeTrigger).toBeFocused();
  // Substantial entry forms remain accessible from the filtered register.
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  const receiptForm = page.locator('[data-work-page="receipt"]');
  await expect(receiptForm).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(receiptForm).toBeHidden();
  await expect(activeTrigger).toBeVisible();
  await expect(visibleRows(page)).toHaveCount(2);
});

test("date presets open as nested lists inside the filter surface and keep the register visible", async ({
  page,
}) => {
  const phone = isPhoneViewport(page);
  for (const { path, field, option, searchLabel, compact } of [
    {
      path: "/raw-material",
      field: "Received date",
      option: "Last 7 days",
      searchLabel: "Search raw material entries",
      compact: true,
    },
    {
      path: "/recycle-bin",
      field: "Deleted date",
      option: "Last 7 days",
      searchLabel: "Search deleted records",
      compact: false,
    },
    {
      path: "/recycle-bin",
      field: "Restore deadline",
      option: "Within 7 days",
      searchLabel: "Search deleted records",
      compact: false,
    },
  ]) {
    await page.goto(path);
    const search = page.getByRole("searchbox", {
      name: searchLabel,
      includeHidden: true,
    });
    await filterTrigger(page, 0, compact).click();
    const filters = filterSurface(page);
    await expect(filters).toBeVisible();
    await expect(
      page.locator('[data-work-page="register-filters"]'),
    ).toHaveCount(0);
    await expect(search).toBeVisible();
    const trigger = filters.getByRole("combobox", { name: field, exact: true });
    const surface = selectSurface(page, field);
    await trigger.click();
    await expect(surface).toBeVisible();
    await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
    await expect(filters).toBeVisible();
    await expect(search).toBeVisible();
    await page.getByRole("option", { name: option, exact: true }).click();
    if (phone) {
      await expect(filters).not.toHaveAttribute("data-choosing", "true");
    } else {
      await expect(surface).toBeHidden();
    }
    await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
    await expect(filters).toBeVisible();
    await expect(trigger).toContainText(option);
    await expect(trigger).toBeFocused();
    // Escape dismisses the preset control without closing the filter surface.
    await trigger.click();
    await expect(surface).toBeVisible();
    await page.keyboard.press("Escape");
    if (phone) {
      await expect(filters).not.toHaveAttribute("data-choosing", "true");
    } else {
      await expect(surface).toBeHidden();
    }
    await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
    await expect(filters).toBeVisible();
    await expect(trigger).toBeFocused();
    // Second Escape closes the filter surface and restores focus to Filters.
    await page.keyboard.press("Escape");
    await expect(filters).toHaveCount(0);
    await expect(filterTrigger(page, 1, compact)).toBeFocused();
  }
});

test("heading sorting and the shared sort picker order weights and names", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await expect(visibleRows(page)).toHaveCount(8);
  if ((page.viewportSize()?.width ?? 0) >= 768) {
    await page
      .getByRole("button", { name: "Sort by Net kg", exact: true })
      .click();
    await expect(page.locator('th[aria-sort="ascending"]')).toHaveText(
      "Net kg",
    );
    await expect(visibleRows(page).first()).toContainText("418.125");
    await page
      .getByRole("button", { name: "Sort by Net kg", exact: true })
      .press("Enter");
    await expect(page.locator('th[aria-sort="descending"]')).toHaveText(
      "Net kg",
    );
  } else {
    await chooseSort(page, "Received net kg: low to high");
    await expect(visibleRows(page).first()).toContainText("418.125");
    await chooseSort(page, "Received net kg: high to low");
  }
  await expect(visibleRows(page).first()).toContainText("2,130.75");
  await expectSort(page, "Received net kg: high to low");
  await chooseSort(page, "Sender: A to Z");
  await expect(visibleRows(page).first()).toContainText("Arihant Textiles");
  await chooseSort(page, "Sender: Z to A");
  await expect(visibleRows(page).first()).toContainText("Shreeji Yarns");
});

test("automatic reveal loads near the scroll end, keeps totals and resets with criteria", async ({
  page,
}) => {
  await page.route("**/api/raw-material?**", async (route) => {
    const entries: RawEntry[] = Array.from({ length: 65 }, (_, index) => ({
      id: `paging-${index}`,
      date: "2026-10-28",
      supplierId: "paging-supplier",
      supplierName: "Paging supplier",
      ownerId: "demo-company",
      ownerType: "company",
      ownerName: "Kataria Syntex",
      netKg: index + 1,
      grossKg: null,
      tareKg: null,
      bags: null,
      cones: null,
      notes: null,
      lotNo: `LOT-${index + 1}`,
      denier: "150/48",
      challanNo: `CH-${index + 1}`,
      createdAt: new Date(2026, 9, 28, 12, index).toISOString(),
    }));
    const stock = Object.fromEntries(
      entries.map((entry) => [
        entry.id,
        resolveRawStockSummary({
          stockRevision: 1,
          receiptKg: entry.netKg,
          allocatedKg: 0,
          allMaterialMoved: false,
          quantityReviewRequired: false,
          latestCheck: null,
        }),
      ]),
    );
    await route.fulfill({ json: { entries, stock } });
  });
  await page.goto("/raw-material");
  const end = page.locator(".register-reveal-end p");
  const wide = (page.viewportSize()?.width ?? 0) >= 768;
  // The page scrolls the register on every layout.
  const scrollRegion = page.locator(".shell-scroll:visible").first();
  await expect(end).toHaveText("Showing 25 of 65 records");
  await expect(
    page.locator(
      ".ui-register .register-summary, .ui-register .register-toolbar",
    ),
  ).toHaveCount(0);
  // No page-size selector, page numbers or Previous/Next controls remain.
  await expect(
    page.locator(
      ".register-pagination, .register-page-controls, .register-page-number, .register-range",
    ),
  ).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: "Records per page" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Next page", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Previous page", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: /load more/i })).toHaveCount(0);
  const totals = await page.locator(".metric-strip").innerText();

  // Scrolling near the end of the revealed slice reveals the next batch.
  await scrollRegion.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(end).toHaveText("Showing 50 of 65 records");
  if (wide) {
    // The table header sticks to the top of the scrolling page.
    const heading = page
      .getByRole("region", { name: "Raw material records" })
      .locator("thead");
    const pageTop = (await scrollRegion.boundingBox())?.y;
    expect(pageTop).toBeDefined();
    expect((await heading.boundingBox())?.y).toBeCloseTo(pageTop ?? 0, 0);
  }
  await expect(page.locator(".metric-strip")).toHaveText(totals, {
    useInnerText: true,
  });

  // A hidden tab pauses the reveal observer until it is visible again.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await scrollRegion.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(end).toHaveText("Showing 50 of 65 records");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await scrollRegion.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(end).toHaveText("Showing all 65 records");
  await expect(page.locator(".metric-strip")).toHaveText(totals, {
    useInnerText: true,
  });

  // Criteria reset the reveal window to the first batch.
  await scrollRegion.evaluate((element) => {
    element.scrollTop = 0;
  });
  const firstAction = page
    .locator('.ui-register [data-index="0"]')
    .getByRole("button")
    .first();
  await firstAction.evaluate((element) => {
    element.setAttribute("data-register-focus", "retained");
    element.focus({ preventScroll: true });
  });
  await expect(page.locator('[data-register-focus="retained"]')).toBeFocused();
  await scrollRegion.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(page.locator('[data-register-focus="retained"]')).toBeFocused();
  expect(await page.locator(".ui-register [data-index]").count()).toBeLessThan(
    40,
  );
  await scrollRegion.evaluate((element) => {
    element.scrollTop = 0;
  });
  await chooseSort(page, "Received net kg: low to high");
  await expect(end).toHaveText("Showing 25 of 65 records");
  await expect(visibleRows(page).first()).toContainText("LOT-1");

  await page.getByRole("searchbox").fill("LOT-65");
  await expect(visibleRows(page)).toHaveCount(1);
  await expect(end).toHaveText("1 record");
  await page.getByRole("button", { name: "Clear search", exact: true }).click();
  await expect(end).toHaveText("Showing 25 of 65 records");
  await scrollRegion.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(end).toHaveText("Showing 50 of 65 records");
  await scrollRegion.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(end).toHaveText("Showing all 65 records");
});

test("company switching clears criteria and restores the default order", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await page.getByRole("searchbox").fill("shreeji");
  await filterTrigger(page).click();
  await choose(page, "Denier", "150/48");
  await closeFilters(page);
  await chooseSort(page, "Received net kg: low to high");
  const phone = isPhoneViewport(page);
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
  await expect(visibleRows(page)).toHaveCount(1);
  await expect(page.getByRole("searchbox")).toHaveValue("");
  await expect(filterTrigger(page)).toBeVisible();
  await expectSort(page, "Newest first");
});

test("recycle bin combines date/deadline filters and retains a working restore action", async ({
  page,
}) => {
  await page.goto("/recycle-bin");
  await expect(visibleRows(page)).toHaveCount(1);
  const search = page.getByRole("searchbox", {
    name: "Search deleted records",
    includeHidden: true,
  });
  await search.fill("kataria  ks-");
  await expect(visibleRows(page)).toHaveCount(1);
  await chooseSort(page, "Expiring soonest", false);
  await filterTrigger(page, 0, false).click();
  await expect(filterSurface(page)).toBeVisible();
  await expect(page.locator('[data-work-page="register-filters"]')).toHaveCount(
    0,
  );
  await expect(search).toBeVisible();
  await choose(page, "Deleted date", "Last 7 days");
  await choose(page, "Restore deadline", "Within 7 days");
  await closeFilters(page);
  await expect(
    page.getByText("No matching records", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Remove Restore deadline: Within 7 days filter",
      exact: true,
    })
    .click();
  await expect(visibleRows(page)).toHaveCount(1);
  await visibleRows(page)
    .first()
    .getByRole("button", { name: /^Restore / })
    .click();
  await expect(
    page.getByText("Nothing in the bin", { exact: true }),
  ).toBeVisible();
});

test("registers and filter panels fit all skins, modes and enlarged text", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await expect(visibleRows(page)).toHaveCount(8);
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
      expect(new Set(centers).size).toBe(1);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await expectNoOverflow(page);
    }
    await page.setViewportSize(initialViewport);
  }
  await filterTrigger(page).click();
  await expect(filterSurface(page)).toBeVisible();
  await choose(page, "Sender", "Mahavir Polyester and Yarn Trading");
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
