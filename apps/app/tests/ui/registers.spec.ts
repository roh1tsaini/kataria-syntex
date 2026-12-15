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
import { hold } from "./fixtures/hold";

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

/**
 * The wide sidebar starts closed below 1024 pixels, so a test that measures a
 * narrow window opens it first, the way a person would.
 */
async function openWideSidebar(page: Page) {
  const open = page.getByRole("button", { name: "Open sidebar", exact: true });
  const close = page.getByRole("button", {
    name: "Close sidebar",
    exact: true,
  });
  await expect
    .poll(async () => (await close.isVisible()) || (await open.isVisible()))
    .toBe(true);
  if (await close.isVisible()) return;
  await open.click();
  await expect(close).toBeVisible();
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
  await expectSort(page, "Date: newest first");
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
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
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
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
  const scroller = page.locator(".register-table-scroll");
  await expect(scroller).toHaveAttribute("data-overflow", "scroll");
  await expect(visibleRows(page).first()).toBeVisible();

  // Scroll the page 300 px past the table top, from the offset the table
  // holds right now, and wait for the scroll frames that record that offset.
  // The summary strip above the table reserves its notes line, so the table
  // top starts below the page top by more than a fixed offset can cover, and
  // the register rightly stands down while the table top stays inside the
  // scroller.
  const scrolled = await scroller.evaluate(async (element) => {
    const page = element.closest<HTMLElement>(".shell-tab-pane, .shell-scroll");
    if (!page) throw new Error("The register needs a page scroller.");
    const offset = () =>
      element.getBoundingClientRect().top -
      page.getBoundingClientRect().top -
      page.clientTop;
    page.scrollTop += offset() + 300;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    return { offset: offset(), scrollTop: page.scrollTop };
  });
  expect(scrolled.scrollTop).toBeGreaterThan(0);
  // The premise the correction answers: the table top lies above the page
  // scroller, so a new criteria set has a scroll to correct.
  expect(scrolled.offset).toBeLessThan(0);

  // Sorting is a new criteria set: the register brings a scrolled-past table
  // back to its own top, measured live so a notice or a line that disappeared
  // above it cannot leave the correction skipped. The heading takes the
  // keyboard's Enter while the page sits scrolled, because a click first
  // scrolls its target into view and that scroll, not the register's own
  // correction, is what the offset would then measure.
  const sortByWeight = page.getByRole("button", {
    name: "Sort by Net kg",
    exact: true,
  });
  await sortByWeight.focus();
  await page.keyboard.press("Enter");
  await expect
    .poll(
      () =>
        scroller.evaluate((element) => {
          const page = element.closest<HTMLElement>(
            ".shell-tab-pane, .shell-scroll",
          );
          if (!page) throw new Error("The register needs a page scroller.");
          // A table that lands a sub-pixel above the page top rounds to
          // negative zero, which `toBe` separates from zero; the distance from
          // the page top is exact at zero, so the offset is compared as one.
          return Math.abs(
            Math.round(
              element.getBoundingClientRect().top -
                page.getBoundingClientRect().top -
                page.clientTop,
            ),
          );
        }),
      "the table sits exactly at the page top",
    )
    .toBe(0);
});

/**
 * The pinned action column, the group it shows and its trailing hairline at one
 * route and width. Each row carries both groups, so only the painted one is
 * measured and the hidden one is skipped.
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
  // At 1024 by 768 with the sidebar open the scroller is 708px wide, which is
  // under the 70rem cap, so a row paints its first action and one More menu and
  // the action column asks for exactly that pair's width: no floor, and no
  // figure under the pinned column wherever the table fits there. The six
  // labelled columns of the sent table need more than 708px on their own, so
  // that one still scrolls.
  for (const [path, fits] of [
    ["/job-work", false],
    ["/raw-material", true],
    ["/orders", true],
  ] as const) {
    const at1024 = await actionsAt(page, path, 1024, 768);
    expect(at1024.scrollLeft, `${path}: the table starts unscrolled`).toBe(0);
    expect(
      at1024.pageOverflow,
      `${path}: the page never scrolls sideways`,
    ).toBeLessThanOrEqual(1);
    expect(
      at1024.overflow,
      `${path}: the table fits only where its own columns fit the scroller`,
    ).toBe(fits ? "fit" : "scroll");
    expect(
      at1024.cells.length,
      `${path}: the table shows rows`,
    ).toBeGreaterThan(0);
    if (fits) {
      expect(
        at1024.coveredFigures,
        `${path}: every figure column is whole at rest`,
      ).toEqual([]);
    }
    for (const cell of at1024.cells) {
      expect(
        at1024.right - cell.right,
        `${path}: the actions cell ends at the scroller's trailing edge`,
      ).toBeLessThanOrEqual(1);
      expect(
        cell.width,
        `${path}: the compact pair takes its own width instead of a 15rem floor`,
      ).toBeLessThan(240);
      expect(
        cell.buttons,
        `${path}: the compact group paints one action and its More menu`,
      ).toBeLessThanOrEqual(2);
      expect(cell.lines, `${path}: the compact group keeps one line`).toBe(1);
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

  // At the content column's 70rem cap the row paints its full labelled group,
  // and its actions still end at the edge without a sideways scroll.
  for (const path of ["/job-work", "/raw-material", "/orders"]) {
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
        cell.lines,
        `${path}: the full labelled group keeps one line`,
      ).toBe(1);
    }
  }
});

/**
 * The visible table's action column in three numbers. `column` is the cell's
 * content box, which is the column's own width once the cell's inline padding
 * has given the group its clear space. `group` is the widest painted group of
 * buttons a row holds, so a row with fewer actions never widens the column.
 * `lines` counts a group that folded onto a second line.
 */
type ActionColumn = { column: number; group: number; lines: number };

async function actionColumnAt(page: Page): Promise<ActionColumn | null> {
  return page.evaluate(() => {
    const scroller = [
      ...document.querySelectorAll(".register-table-scroll"),
    ].find((node) => node.getClientRects().length > 0);
    if (!scroller) return null;
    const painted = (node: Element) => node.getClientRects().length > 0;
    const round = (value: number) => Math.round(value * 10) / 10;
    const cell = [...scroller.querySelectorAll("tbody td[data-actions]")].find(
      painted,
    );
    if (!cell) return null;
    const style = getComputedStyle(cell);
    const column =
      cell.getBoundingClientRect().width -
      Number.parseFloat(style.paddingInlineStart) -
      Number.parseFloat(style.paddingInlineEnd);
    let widest = 0;
    let lines = 0;
    for (const row of scroller.querySelectorAll("tbody tr")) {
      const buttons = [
        ...row.querySelectorAll(".register-row-actions > .ui-button"),
      ].filter(painted);
      if (!buttons.length) continue;
      const boxes = buttons.map((button) => button.getBoundingClientRect());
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
    return { column: round(column), group: round(widest), lines };
  });
}

test("the action column takes exactly its group's width under the cap", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone shows each record as a card");
  // At 1280 by 800 with the sidebar open the scroller is 964px wide, under the
  // content column's 70rem cap, so a row paints its first action and one More
  // menu. The column used to take a share of the table's leftover width, which
  // left a gap between the last figure and the group (design.md, Register
  // chrome). It now takes exactly that group's width, and the frame that loads
  // the same rows starts at that width instead of the loaded one shrinking.
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const [path, request] of [
    ["/raw-material", "**/api/raw-material/register?**"],
    ["/orders", "**/api/orders?**"],
  ] as const) {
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
      Math.abs(loaded.column - loaded.group),
      `${path}: the column is ${loaded.column}px around a ${loaded.group}px group`,
    ).toBeLessThanOrEqual(1);
    expect(loaded.lines, `${path}: the compact group keeps one line`).toBe(0);
    if (!skeleton) continue;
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
  await page.goto("/raw-material");
  await expect(visibleRows(page).first()).toBeVisible();
  // `Challan SY-268` beside a date reads with proportional figures, so the
  // hyphen keeps its own width inside the code.
  await expect(
    page.locator(".data-table tbody td .table-secondary").first(),
  ).toHaveCSS("font-variant-numeric", "proportional-nums");

  // An opening weight under a supplier lines up with the totals, so it keeps
  // tabular figures.
  await page.goto("/pvc-tubes");
  await expect(visibleRows(page).first()).toBeVisible();
  await expect(
    page.locator(".data-table tbody td .table-secondary.tabular-nums").first(),
  ).toHaveCSS("font-variant-numeric", "tabular-nums");
});

test("an empty register state sits centred inside its card", async ({
  page,
}) => {
  test.skip(
    isPhoneViewport(page),
    "Phone draws the same card with other insets",
  );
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
    for (const path of [
      "/raw-material",
      "/orders",
      "/job-work",
      "/job-work/color-program",
      "/job-work/reconciliation",
      "/color-recipes",
      "/pvc-tubes",
      "/masters",
    ]) {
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

test("a table container under 40rem unpins its identity column and keeps the action column pinned", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone shows each record as a card");
  // A 768 or 900 pixel window with the sidebar open keeps a 452 or 584 pixel
  // table, where the 176 pixel identity column would pin away a third of every
  // row. The identity column travels with the row instead, so the data columns
  // get the whole scroller once the table has moved.
  for (const width of [768, 900]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/job-work");
    await openWideSidebar(page);
    const scroller = page
      .locator(".register-table-scroll")
      .filter({ has: page.locator("tbody td[data-actions]") })
      .first();
    await expect(scroller).toHaveAttribute("data-overflow", "scroll");
    await expect(scroller.locator("tbody tr").first()).toBeVisible();
    const measured = await scroller.evaluate(async (element) => {
      const frame = () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const read = () => {
        const row = element.querySelector("tbody tr");
        const first = row?.children[0];
        const actions = row?.querySelector<HTMLElement>("td[data-actions]");
        if (!(first instanceof HTMLElement) || !actions)
          throw new Error(
            "The register needs a row, a first cell and actions.",
          );
        const box = element.getBoundingClientRect();
        const identityBefore = getComputedStyle(first, "::before");
        const actionStyle = getComputedStyle(actions);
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
        return {
          scroll: Math.round(element.scrollLeft),
          client: element.clientWidth,
          identity: getComputedStyle(first).position,
          actions: actionStyle.position,
          shades: element.querySelectorAll(".register-table-shade").length,
          identityPseudo:
            identityBefore.content !== "none" &&
            identityBefore.display !== "none",
          edgeAlpha: alpha(actionStyle.borderInlineStartColor),
          firstLeft: Math.round(first.getBoundingClientRect().left - box.left),
          firstRight: Math.round(
            first.getBoundingClientRect().right - box.left,
          ),
          actionsLeft: Math.round(
            actions.getBoundingClientRect().left - box.left,
          ),
          actionsWidth: Math.round(actions.getBoundingClientRect().width),
        };
      };
      const start = read();
      element.scrollLeft = element.scrollWidth;
      await frame();
      await frame();
      const end = read();
      element.scrollLeft = 0;
      await frame();
      await frame();
      const back = read();
      return { start, end, back };
    });
    expect(
      measured.start.identity,
      `${width}: the identity column stops pinning`,
    ).toBe("static");
    expect(
      measured.start.actions,
      `${width}: the action column stays pinned`,
    ).toBe("sticky");
    expect(
      measured.start.shades,
      `${width}: no shade strip element exists`,
    ).toBe(0);
    expect(
      measured.start.identityPseudo,
      `${width}: an unpinned identity column casts no strip`,
    ).toBe(false);
    expect(
      measured.start.edgeAlpha,
      `${width}: the action column marks its cut edge`,
    ).toBe(255);
    expect(
      measured.start.scroll,
      `${width}: the table starts at its start`,
    ).toBe(0);
    expect(
      measured.start.firstLeft,
      `${width}: the first column sits at the table's own start`,
    ).toBe(0);
    // The identity column is why the two pinned columns starve the table: it
    // takes more than a quarter of the scroller on its own.
    expect(
      measured.start.firstRight - measured.start.firstLeft,
      `${width}: the identity column takes a quarter of the table`,
    ).toBeGreaterThan(measured.start.client / 4);
    expect(
      measured.end.scroll,
      `${width}: the table scrolls sideways`,
    ).toBeGreaterThan(0);
    expect(
      measured.end.firstRight,
      `${width}: the identity column travels out of the scrollport`,
    ).toBeLessThan(0);
    // Every data column now has the whole scroller except the pinned column,
    // which is more room than the band it had while the identity column pinned.
    expect(
      measured.end.actionsLeft,
      `${width}: data columns reach the pinned column's inner edge`,
    ).toBeGreaterThanOrEqual(
      measured.end.client - measured.end.actionsWidth - 1,
    );
    expect(
      measured.end.actionsLeft,
      `${width}: travelling the identity column frees room for the figures`,
    ).toBeGreaterThan(measured.start.actionsLeft - measured.start.firstRight);
    expect(
      measured.back.firstLeft,
      `${width}: scrolling back reaches the first column`,
    ).toBe(0);
  }

  // From 40rem up the identity column pins as it always has: 1024 with the
  // sidebar open keeps a 708 pixel table.
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto("/job-work");
  await openWideSidebar(page);
  const wide = page
    .locator(".register-table-scroll")
    .filter({ has: page.locator("tbody td[data-actions]") })
    .first();
  await expect(wide).toHaveAttribute("data-overflow", "scroll");
  await expect(wide.locator("tbody tr").first()).toBeVisible();
  const pinned = await wide.evaluate((element) => {
    const row = element.querySelector("tbody tr");
    const first = row?.children[0];
    const actions = row?.querySelector("td[data-actions]");
    return {
      client: element.clientWidth,
      identity: first ? getComputedStyle(first).position : "",
      shades: element.querySelectorAll(".register-table-shade").length,
      edge: actions
        ? getComputedStyle(actions).borderInlineStartColor
        : "transparent",
    };
  });
  expect(
    pinned.client,
    "1024 with the sidebar open keeps a table wider than 40rem",
  ).toBeGreaterThanOrEqual(640);
  expect(pinned.identity, "from 40rem up the identity column pins").toBe(
    "sticky",
  );
  expect(pinned.shades, "the pinned columns keep no shade strip").toBe(0);
  expect(
    pinned.edge,
    "the pinned action column keeps its hairline edge",
  ).not.toBe("rgba(0, 0, 0, 0)");
});

test("the pinned action column clears its hairline at the table's sideways end", async ({
  page,
}) => {
  test.skip(isPhoneViewport(page), "Phone shows each record as a card");
  // At 1024 the send table is wider than its 708px scroller, so the pinned
  // action column marks the cut edge over the columns travelling beneath it.
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/job-work");
  const scroller = page
    .locator(".register-table-scroll")
    .filter({ has: page.locator("tbody td[data-actions]") })
    .first();
  await expect(scroller).toHaveAttribute("data-overflow", "scroll");
  await expect(scroller.locator("tbody tr[data-index]").first()).toBeVisible();
  const measured = await scroller.evaluate(async (element) => {
    const frame = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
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
    const read = () => {
      const cell = element.querySelector("tbody td[data-actions]");
      const before = cell ? getComputedStyle(cell, "::before") : null;
      return {
        shades: element.querySelectorAll(".register-table-shade").length,
        beforePainted: before
          ? before.content !== "none" && before.display !== "none"
          : false,
        edge: cell ? alpha(getComputedStyle(cell).borderInlineStartColor) : 0,
        atEnd: element.hasAttribute("data-scroll-end"),
      };
    };
    const rest = read();
    element.scrollLeft = 60;
    await frame();
    await frame();
    const middle = read();
    element.scrollLeft = element.scrollWidth;
    await frame();
    await frame();
    const end = read();
    element.scrollLeft = 0;
    await frame();
    await frame();
    const back = read();
    return { rest, middle, end, back };
  });
  // The hairline follows the travel: it is there while columns pass beneath
  // the pinned cell, and gone once the table sits on its last column.
  expect(measured.rest.shades, "no shade strip element exists").toBe(0);
  expect(measured.rest.beforePainted, "no ::before shade strip paints").toBe(
    false,
  );
  expect(measured.rest.edge, "the hairline paints at rest").toBe(255);
  expect(measured.middle.edge, "the hairline stays painted mid-scroll").toBe(
    255,
  );
  expect(measured.middle.atEnd, "mid-scroll is not the end").toBe(false);
  expect(measured.end.atEnd, "the scroller states its sideways end").toBe(true);
  expect(measured.end.edge, "the hairline clears at the end").toBe(0);
  expect(measured.back.edge, "the hairline returns with the columns").toBe(255);
  expect(measured.back.atEnd).toBe(false);
});

test("the list-or-board switch restates its choice under forced colors", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  // Both presentations carry the one group, so each has to state its pressed
  // segment on its own.
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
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
