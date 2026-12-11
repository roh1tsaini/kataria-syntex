import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import {
  selectRawEntries,
  summarizeReceiptWeights,
  type RawEntrySortKey,
} from "@kataria-syntex/app-core";
import {
  resolveRawStockSummary,
  type RawEntry,
  type RawStockSummary,
} from "@kataria-syntex/shared";
import { createDemoApi } from "../../scripts/demo/api";
import { serveDemoApi } from "./fixtures/demo-api";
import { choose } from "./fixtures/choose";

async function fulfillRawRegisterPage(
  route: Route,
  entries: RawEntry[],
  stock: Record<string, RawStockSummary>,
) {
  const url = new URL(route.request().url());
  const q = url.searchParams.get("q") ?? "";
  const supplierId = url.searchParams.get("supplier") ?? "";
  const ownerId = url.searchParams.get("owner") ?? "";
  const denier = url.searchParams.get("denier") ?? "";
  const first = url.searchParams.get("first");
  const last = url.searchParams.get("last");
  const sortKey = (url.searchParams.get("sort") ?? "date") as RawEntrySortKey;
  const direction =
    url.searchParams.get("direction") === "asc" ? "asc" : "desc";
  const cursorRaw = url.searchParams.get("cursor");
  const cursor = cursorRaw
    ? (JSON.parse(cursorRaw) as { id: string; edge?: "prev" })
    : null;
  const matching = selectRawEntries(
    entries.filter(
      (entry) =>
        (!first || entry.date >= first) && (!last || entry.date <= last),
    ),
    q,
    { supplierId, ownerId, denier, period: "all" },
    { key: sortKey, direction },
  );
  const reverse = cursor?.edge === "prev";
  const foundIndex = cursor
    ? matching.findIndex((entry) => entry.id === cursor.id)
    : -1;
  const end = reverse
    ? Math.max(0, foundIndex)
    : Math.min(matching.length, (foundIndex === -1 ? 0 : foundIndex + 1) + 50);
  const start = reverse
    ? Math.max(0, end - 50)
    : foundIndex === -1
      ? 0
      : foundIndex + 1;
  const page = matching.slice(start, end);
  const firstRow = page[0];
  const lastRow = page.at(-1);
  const names = (pairs: (readonly [string | null, string | null])[]) =>
    [...new Map(pairs)].flatMap(([id, name]) =>
      id && name ? [{ id, name }] : [],
    );
  const scope = "s".repeat(43);
  const cursorValue = (row: RawEntry) =>
    ({
      date: row.date,
      lotNo: row.lotNo,
      netKg: row.netKg,
      ownerName: row.ownerName,
      supplierName: row.supplierName,
    })[sortKey];
  await route.fulfill({
    json: {
      entries: page,
      stock: Object.fromEntries(
        page.map((entry) => [entry.id, stock[entry.id]]),
      ),
      summary: {
        ...summarizeReceiptWeights(matching),
        count: matching.length,
        total: entries.length,
        supplierCount: new Set(
          matching.flatMap((entry) =>
            entry.supplierId ? [entry.supplierId] : [],
          ),
        ).size,
      },
      facets: cursor
        ? undefined
        : {
            suppliers: names(
              entries.map((e) => [e.supplierId, e.supplierName]),
            ),
            owners: names(entries.map((e) => [e.ownerId, e.ownerName])),
            deniers: [
              ...new Set(entries.flatMap((e) => (e.denier ? [e.denier] : []))),
            ],
          },
      nextCursor:
        lastRow && end < matching.length
          ? {
              scope,
              id: lastRow.id,
              date: lastRow.date,
              createdAt: lastRow.createdAt,
              value: cursorValue(lastRow),
            }
          : null,
      prevCursor:
        firstRow && start > 0
          ? {
              scope,
              id: firstRow.id,
              date: firstRow.date,
              createdAt: firstRow.createdAt,
              value: cursorValue(firstRow),
              edge: "prev",
            }
          : null,
    },
  });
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

test.beforeEach(async ({ page }) => {
  await serveDemoApi(page, createDemoApi());
});

test("search and filters combine, chips remove filters, and empty results can be reset", async ({
  page,
}) => {
  test.skip(
    isPhoneViewport(page),
    "Phone no longer narrows a register in place; its search is a page of its own",
  );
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
  await expectRegisterInContext(page, search);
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
  const supplierNames = [
    "Long Supplier Alpha",
    "Long Supplier Beta",
    "Long Supplier Gamma",
    "Long Supplier Delta",
    "Long Supplier Epsilon",
  ];
  const entries: RawEntry[] = Array.from({ length: 10 }, (_, index) => ({
    id: `long-entry-${index}`,
    entryKind: "receipt",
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
    eachBagKg: null,
    cones: null,
    boxes: null,
    notes: null,
    lotNo: `LONG-${index + 1}`,
    denier: "150/48",
    doNo: null,
    challanNo: `LS-${index + 1}`,
    invoiceNo: null,
    creditNoteWithStock: false,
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
  await page.route("**/api/raw-material/register?**", async (route) =>
    fulfillRawRegisterPage(route, entries, stock),
  );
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
  await expectRegisterInContext(page, search);
  const sender = filters.getByRole("combobox", {
    name: "Sender",
    exact: true,
  });
  await sender.click();
  // Even with >4 options, the nested select renders as an in-context list
  // (wide popup or phone sheet choice), never a full-page choice view.
  await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
  await expectRegisterInContext(page, search);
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
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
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
      compact: true,
    },
    {
      path: "/recycle-bin",
      field: "Restore deadline",
      option: "Within 7 days",
      searchLabel: "Search deleted records",
      compact: true,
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
    await expectRegisterInContext(page, search);
    const trigger = filters.getByRole("combobox", { name: field, exact: true });
    const surface = selectSurface(page, field);
    await trigger.click();
    await expect(surface).toBeVisible();
    await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
    await expect(filters).toBeVisible();
    await expectRegisterInContext(page, search);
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
    // On phone, wait until the sheet has switched to the nested list, or
    // Escape would close the whole filter sheet.
    if (phone) {
      await expect(filters).toHaveAttribute("data-choosing", "true");
      // Escape belongs to the nested list once it holds focus.
      await expect
        .poll(() =>
          surface.evaluate((element) =>
            element.contains(document.activeElement),
          ),
        )
        .toBe(true);
    }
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
  const entries: RawEntry[] = Array.from({ length: 115 }, (_, index) => ({
    id: `paging-${index}`,
    entryKind: "receipt",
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
    eachBagKg: null,
    cones: null,
    boxes: null,
    notes: null,
    lotNo: `LOT-${index + 1}`,
    denier: "150/48",
    doNo: null,
    challanNo: `CH-${index + 1}`,
    invoiceNo: null,
    creditNoteWithStock: false,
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
  await page.route("**/api/raw-material/register?**", async (route) =>
    fulfillRawRegisterPage(route, entries, stock),
  );
  await page.goto("/raw-material");
  const end = page.locator(".register-server-end");
  const wide = (page.viewportSize()?.width ?? 0) >= 768;
  // The page scrolls the register on every layout.
  const scrollRegion = page.locator(".shell-scroll:visible").first();
  await expect(end).toHaveAttribute("data-shown", "50");
  await expect(end).toHaveAttribute("data-total", "115");
  // The register states no total at its end: the heading pill owns the count.
  await expect(page.locator(".register-reveal-end")).toHaveCount(0);
  await expect(end).toHaveText("");
  await expect(page.getByText(/Showing (?:all )?\d+/)).toHaveCount(0);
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

  // A fast wheel scroll still reaches the next batch through the row window.
  await scrollRegion.hover();
  await page.mouse.wheel(
    0,
    await scrollRegion.evaluate((element) => element.scrollHeight),
  );
  await expect(end).toHaveAttribute("data-shown", "100");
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
  await expect(end).toHaveAttribute("data-shown", "100");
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
  await expect(end).toHaveAttribute("data-shown", "115");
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
  await expect(end).toHaveAttribute("data-shown", "50");
  await expect(visibleRows(page).first()).toContainText("LOT-1");

  // Only the wide register narrows in place. Phone searches from a page of its
  // own, so its rows and the reveal window never react to typing.
  if (wide) {
    const search = page.getByRole("searchbox");
    await search.fill("LOT-115");
    await expect(visibleRows(page)).toHaveCount(1);
    await expect(end).toHaveAttribute("data-shown", "1");
    await expect(end).toHaveAttribute("data-total", "1");
    await page
      .getByRole("button", { name: "Clear search", exact: true })
      .click();
    await expect(end).toHaveAttribute("data-shown", "50");
  }
  await scrollRegion.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(end).toHaveAttribute("data-shown", "100");
  await scrollRegion.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(end).toHaveAttribute("data-shown", "115");
});

test("raw material bounds cache to five pages and restores evicted top batches on upward scroll", async ({
  page,
}) => {
  const entries: RawEntry[] = Array.from({ length: 264 }, (_, index) => ({
    id: `bound-${index}`,
    entryKind: "receipt",
    date: "2026-10-28",
    supplierId: "bound-supplier",
    supplierName: "Bound supplier",
    ownerId: "demo-company",
    ownerType: "company",
    ownerName: "Kataria Syntex",
    netKg: 264 - index,
    grossKg: null,
    tareKg: null,
    bags: null,
    eachBagKg: null,
    cones: null,
    boxes: null,
    notes: null,
    lotNo: `LOT-${index + 1}`,
    denier: "150/48",
    doNo: null,
    challanNo: `BD-${index + 1}`,
    invoiceNo: null,
    creditNoteWithStock: false,
    createdAt: new Date(2026, 9, 28, 12, 0, index).toISOString(),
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
  await page.route("**/api/raw-material/register?**", async (route) =>
    fulfillRawRegisterPage(route, entries, stock),
  );
  await page.goto("/raw-material");
  const end = page.locator(".register-server-end");
  await expect(end).toHaveAttribute("data-shown", "50");
  await expect(end).toHaveAttribute("data-total", "264");
  // The register states no total at its end: the heading pill owns the count.
  await expect(page.locator(".register-reveal-end")).toHaveCount(0);
  await expect(end).toHaveText("");
  await expect(page.getByText(/Showing (?:all )?\d+/)).toHaveCount(0);
  const scrollRegion = page.locator(".shell-scroll:visible").first();
  for (const shown of ["100", "150", "200", "250", "214"]) {
    await scrollRegion.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(end).toHaveAttribute("data-shown", shown);
    await expect(end).toHaveAttribute("data-total", "264");
  }
  const previousResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/raw-material/register") &&
      response.url().includes("edge") &&
      response.status() === 200,
  );
  await scrollRegion.evaluate((element) => {
    element.scrollTop = 0;
  });
  await previousResponse;
  await expect(end).toHaveAttribute("data-shown", "250");
});

test("company switching clears criteria and restores the default order", async ({
  page,
}) => {
  const phone = isPhoneViewport(page);
  await page.goto("/raw-material");
  const search = page.getByRole("searchbox");
  // Phone keeps no typed criteria on the register itself, so only wide shows
  // that the words go with the company.
  if (!phone) await search.fill("shreeji");
  await filterTrigger(page).click();
  await choose(page, "Denier", "150/48");
  await closeFilters(page);
  await chooseSort(page, "Received net kg: low to high");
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
  // Criteria clear with the company, including the wide register's search.
  if (!phone) await expect(search).toHaveValue("");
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
  // Only wide narrows the bin in place; phone reads the same rows unfiltered.
  if (!isPhoneViewport(page)) await search.fill("shreeji  ks-");
  await expect(visibleRows(page)).toHaveCount(1);
  await chooseSort(page, "Restore until: soonest first");
  await filterTrigger(page).click();
  await expect(filterSurface(page)).toBeVisible();
  await expect(page.locator('[data-work-page="register-filters"]')).toHaveCount(
    0,
  );
  await expectRegisterInContext(page, search);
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

test("recycle bin bounds cache to five pages and restores earlier rows on upward scroll", async ({
  page,
}) => {
  const nowMs = Date.now();
  const allItems = Array.from({ length: 264 }, (_, index) => {
    const deletedAt = new Date(nowMs - index * 60_000).toISOString();
    return {
      entity: "raw_entry" as const,
      id: `bin-${String(index + 1).padStart(3, "0")}`,
      title: `Shreeji Yarns · Lot RB-${1000 + index}`,
      description: `100 kg · entered 26 Nov 2026`,
      companyName: index % 2 === 0 ? "Kataria Syntex" : "Second demo company",
      deletedAt,
      purgeAt: new Date(Date.parse(deletedAt) + 30 * 86_400_000).toISOString(),
    };
  });

  await page.route("**/api/recycle-bin?*", async (route) => {
    const url = new URL(route.request().url());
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

  await page.route("**/api/recycle-bin", async (route) => {
    if (route.request().url().includes("?")) return route.continue();
    const items = allItems.slice(0, 50);
    const last = items.at(-1)!;
    const scope = "s".repeat(43);
    await route.fulfill({
      json: {
        items,
        summary: { count: allItems.length, total: allItems.length },
        nextCursor: {
          scope,
          entity: last.entity,
          id: last.id,
          deletedAt: last.deletedAt,
        },
        prevCursor: null,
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
  for (const path of ["/pvc-tubes", "/masters"]) {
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
 * A register long enough to scroll the page and, at a narrow wide-layout
 * window, wide enough to scroll the table sideways.
 */
function wideRegisterEntries(count: number): RawEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `wide-${index}`,
    entryKind: "receipt",
    date: "2026-10-28",
    supplierId: "wide-supplier",
    supplierName: "Shreeji Yarns",
    ownerId: "demo-company",
    ownerType: "company",
    ownerName: "Kataria Syntex",
    netKg: index + 1,
    grossKg: null,
    tareKg: null,
    bags: null,
    eachBagKg: null,
    cones: null,
    boxes: null,
    notes: null,
    lotNo: `LOT-${index + 1}`,
    denier: "150/48",
    doNo: null,
    challanNo: `CH-${index + 1}`,
    invoiceNo: null,
    creditNoteWithStock: false,
    createdAt: new Date(2026, 9, 28, 12, index).toISOString(),
  }));
}

function wideRegisterStock(entries: RawEntry[]) {
  return Object.fromEntries(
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
}

/** The transition durations the table's cells apply right now. */
function cellDurations(scroller: Locator) {
  return scroller.evaluate((element) => {
    const duration = (selector: string) => {
      const cell = element.querySelector(selector);
      return cell ? getComputedStyle(cell).transitionDuration : "";
    };
    return {
      body: duration("tbody td:last-child"),
      divider: duration("tbody td:first-child"),
    };
  });
}

const FAST_FADE = { body: "0.1s", divider: "0.1s, 0.1s" };

test("a sideways table scroll keeps the divider fade, and a page scroll stands the fades down", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone renders register cards, not a table");
  // The suite runs with reduced motion, which drops every transition app-wide.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 800, height: 900 });
  const entries = wideRegisterEntries(40);
  await page.route("**/api/raw-material/register?**", async (route) =>
    fulfillRawRegisterPage(route, entries, wideRegisterStock(entries)),
  );
  await page.goto("/raw-material");
  const scroller = page.locator(".register-table-scroll");
  await expect(scroller).toHaveAttribute("data-overflow", "scroll");
  await expect(visibleRows(page).first()).toBeVisible();
  expect(await cellDurations(scroller)).toEqual(FAST_FADE);

  // A sideways scroll fades the divider in with the shade, so the cells keep
  // their timing while the table states its own scrolled edge.
  const sideways = await scroller.evaluate(async (element) => {
    const frame = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    element.scrollLeft = 60;
    await frame();
    await frame();
    return {
      scrolled: element.hasAttribute("data-scrolled"),
      scrolling: element.hasAttribute("data-scrolling"),
    };
  });
  expect(sideways).toEqual({ scrolled: true, scrolling: false });
  expect(await cellDurations(scroller)).toEqual(FAST_FADE);

  // A page scroll keeps rows from restarting a fade on each scroll frame. Each
  // scrolling frame is sampled, so the check holds however the frames land.
  const samples = await scroller.evaluate(async (element) => {
    const page = element.closest<HTMLElement>(".shell-tab-pane, .shell-scroll");
    if (!page) throw new Error("The register needs a page scroller.");
    const cell = element.querySelector("tbody td:last-child");
    const frame = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const sample = () => ({
      scrolling: element.hasAttribute("data-scrolling"),
      duration: cell ? getComputedStyle(cell).transitionDuration : "",
    });
    const seen: ReturnType<typeof sample>[] = [];
    for (let step = 0; step < 6; step += 1) {
      page.scrollTop += 60;
      await frame();
      seen.push(sample());
    }
    return seen;
  });
  const scrollingFrames = samples.filter((sample) => sample.scrolling);
  expect(scrollingFrames.length).toBeGreaterThan(0);
  for (const sample of scrollingFrames) expect(sample.duration).toBe("0s");

  // The state trails the last scroll frame by two frames, so a resting pointer
  // meets a fade again as soon as the page stops.
  await expect(scroller).not.toHaveAttribute("data-scrolling", "");
  expect(await cellDurations(scroller)).toEqual(FAST_FADE);
});

test("new criteria bring a scrolled-past table back to its top", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "The phone header never scrolls past");
  await page.setViewportSize({ width: 800, height: 900 });
  const entries = wideRegisterEntries(60);
  await page.route("**/api/raw-material/register?**", async (route) =>
    fulfillRawRegisterPage(route, entries, wideRegisterStock(entries)),
  );
  await page.goto("/raw-material");
  const scroller = page.locator(".register-table-scroll");
  await expect(scroller).toHaveAttribute("data-overflow", "scroll");
  await expect(visibleRows(page).first()).toBeVisible();

  // Scroll the page 300 px past the table top, and wait for the scroll frames
  // that record that offset.
  const scrolled = await scroller.evaluate(async (element) => {
    const page = element.closest<HTMLElement>(".shell-tab-pane, .shell-scroll");
    if (!page) throw new Error("The register needs a page scroller.");
    page.scrollTop += 300;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    return page.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(0);

  // Sorting is a new criteria set: the register brings a scrolled-past table
  // back to its own top, measured live so a notice or a line that disappeared
  // above it cannot leave the correction skipped.
  await page
    .getByRole("button", { name: "Sort by Net kg", exact: true })
    .click();
  await expect
    .poll(() =>
      scroller.evaluate((element) => {
        const page = element.closest<HTMLElement>(
          ".shell-tab-pane, .shell-scroll",
        );
        if (!page) throw new Error("The register needs a page scroller.");
        return Math.round(
          element.getBoundingClientRect().top -
            page.getBoundingClientRect().top -
            page.clientTop,
        );
      }),
    )
    .toBe(0);
});
