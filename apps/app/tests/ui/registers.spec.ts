import { expect, test, type Page } from "@playwright/test";
import type { RawEntry } from "@kataria-syntex/shared";
import { createDemoApi } from "../../scripts/demo/api";

function visibleRows(page: Page) {
  return page.locator(
    (page.viewportSize()?.width ?? 0) < 768
      ? ".receipt-card"
      : ".data-table tbody tr",
  );
}

async function choose(page: Page, field: string, option: string) {
  await page.getByRole("combobox", { name: field, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function expectNoOverflow(page: Page) {
  const issues = await page
    .locator(
      ".ui-register, .ui-register td, .register-toolbar, .register-filter-chip, .register-page-controls, .register-filter-panel [data-slot=select-trigger]",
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
  });
  await search.fill("  mahavir  SHAH  ");
  await expect(visibleRows(page)).toHaveCount(2);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await choose(page, "Supplier", "Mahavir Polyester and Yarn Trading");
  await choose(page, "Owner", "Shah Textiles");
  await choose(page, "Denier", "300/96");
  await choose(page, "Received date", "Last 7 days");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(visibleRows(page)).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Filters, 4 active" }),
  ).toBeVisible();
  await expectNoOverflow(page);
  await page
    .getByRole("button", { name: "Remove Denier: 300/96 filter", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Filters, 3 active" }),
  ).toBeVisible();
  await search.fill("unmatched challan");
  await expect(
    page.getByText("No matching records", { exact: true }),
  ).toBeVisible();
  await page
    .locator('[data-slot="empty"]')
    .getByRole("button", { name: "Clear all", exact: true })
    .click();
  await expect(visibleRows(page)).toHaveCount(8);
  await expect(search).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Filters", exact: true }),
  ).toBeVisible();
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
    await choose(page, "Sort records", "Net kg: low to high");
    await expect(visibleRows(page).first()).toContainText("418.125");
    await choose(page, "Sort records", "Net kg: high to low");
  }
  await expect(visibleRows(page).first()).toContainText("2,130.75");
  await expect(
    page.getByRole("combobox", { name: "Sort records", exact: true }),
  ).toContainText("Net kg: high to low");
  await choose(page, "Sort records", "Supplier: A to Z");
  await expect(visibleRows(page).first()).toContainText("Arihant Textiles");
  await choose(page, "Sort records", "Supplier: Z to A");
  await expect(visibleRows(page).first()).toContainText("Shreeji Yarns");
});

test("paging keeps totals stable and resets after sorting, search and page-size changes", async ({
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
      lotNo: `LOT-${index + 1}`,
      denier: "150/48",
      challanNo: `CH-${index + 1}`,
      createdAt: new Date(2026, 9, 28, 12, index).toISOString(),
    }));
    await route.fulfill({ json: { entries } });
  });
  await page.goto("/raw-material");
  await expect(visibleRows(page)).toHaveCount(25);
  await expect(page.locator(".register-range")).toHaveText(
    "1–25 of 65 records",
  );
  const totals = await page.locator(".metric-strip").innerText();
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(page.locator(".register-range")).toHaveText(
    "26–50 of 65 records",
  );
  await expect(page.locator(".metric-strip")).toHaveText(totals, {
    useInnerText: true,
  });
  await choose(page, "Sort records", "Net kg: low to high");
  await expect(page.locator(".register-range")).toHaveText(
    "1–25 of 65 records",
  );
  await expect(visibleRows(page).first()).toContainText("LOT-1");
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await page.getByRole("searchbox").fill("LOT-65");
  await expect(visibleRows(page)).toHaveCount(1);
  await expect(page.locator(".register-range")).toHaveText("1–1 of 1 records");
  await page.getByRole("button", { name: "Clear search", exact: true }).click();
  await expect(page.locator(".register-range")).toHaveText(
    "1–25 of 65 records",
  );
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await choose(page, "Records per page", "50 per page");
  await expect(visibleRows(page)).toHaveCount(50);
  await expect(page.locator(".register-range")).toHaveText(
    "1–50 of 65 records",
  );
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(visibleRows(page)).toHaveCount(15);
  await expect(
    page.getByRole("button", { name: "Next page", exact: true }),
  ).toBeDisabled();
});

test("company switching clears criteria and restores the default order", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await page.getByRole("searchbox").fill("shreeji");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await choose(page, "Denier", "150/48");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await choose(page, "Sort records", "Net kg: low to high");
  const phone = (page.viewportSize()?.width ?? 1440) < 768;
  if (phone) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  }
  await page
    .locator(
      ".shell-nav-drawer .company-switcher:visible, .shell-topbar .company-switcher:visible",
    )
    .click();
  await page
    .getByRole("option", { name: "Second demo company", exact: true })
    .click();
  if (phone) {
    await page
      .getByRole("button", { name: "Close navigation", exact: true })
      .click();
    await expect(page.locator(".shell-nav-drawer")).toBeHidden();
  }
  await expect(visibleRows(page)).toHaveCount(1);
  await expect(page.getByRole("searchbox")).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Filters", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Sort records", exact: true }),
  ).toContainText("Newest first");
});

test("recycle bin combines date/deadline filters and retains a working restore action", async ({
  page,
}) => {
  await page.goto("/recycle-bin");
  await expect(visibleRows(page)).toHaveCount(1);
  await page
    .getByRole("searchbox", { name: "Search deleted records" })
    .fill("kataria  ks-");
  await expect(visibleRows(page)).toHaveCount(1);
  await choose(page, "Sort records", "Expiring soonest");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await choose(page, "Deleted date", "Last 7 days");
  await choose(page, "Restore deadline", "Within 7 days");
  await page.getByRole("button", { name: "Done", exact: true }).click();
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
      await expect(
        page.locator(".raw-material-table .record-initial").first(),
      ).toBeHidden();
      await expectNoOverflow(page);
    }
    await page.setViewportSize(initialViewport);
  }
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await choose(page, "Supplier", "Mahavir Polyester and Yarn Trading");
  await expectNoOverflow(page);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "32px";
  });
  await expectNoOverflow(page);
  await page
    .getByRole("button", { name: "Filters, 1 active", exact: true })
    .click();
  await expectNoOverflow(page);
  await page.getByRole("button", { name: "Done", exact: true }).click();
});
