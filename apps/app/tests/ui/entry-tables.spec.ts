import { expect, test } from "./fixtures/app";

test("wide Order items table shows units in headings and aligns every control", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide entry tables only");
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const table = page.locator(".order-entry-table");
  await expect(table).toBeVisible();
  const headers = table.locator("thead th:visible");
  await expect(headers.nth(4)).toHaveText("Target weight (kg)");
  await expect(headers.nth(5)).toHaveText("Target cones");
  const unitSuffixes = await table
    .locator("tbody [data-slot='input-group-addon']")
    .evaluateAll((addons) =>
      addons.map((addon) => (addon.textContent ?? "").trim()).filter(Boolean),
    );
  expect(unitSuffixes).toEqual([]);
  const geometry = await table.evaluate((element) => {
    const headerCells = Array.from(
      element.querySelectorAll<HTMLElement>("thead th"),
    ).filter((cell) => cell.getClientRects().length > 0);
    const bodyCells = Array.from(
      element.querySelectorAll<HTMLElement>("tbody tr:first-child > td"),
    ).filter((cell) => cell.getClientRects().length > 0);
    return {
      headerLefts: headerCells.map((cell) =>
        Number(cell.getBoundingClientRect().left.toFixed(1)),
      ),
      cellLefts: bodyCells.map((cell) =>
        Number(cell.getBoundingClientRect().left.toFixed(1)),
      ),
      wrap: element.parentElement?.clientWidth ?? 0,
      scroll: element.parentElement?.scrollWidth ?? 0,
    };
  });
  expect(geometry.cellLefts).toEqual(geometry.headerLefts);
  expect(geometry.scroll).toBeLessThanOrEqual(geometry.wrap + 1);
  await expect(page.getByLabel("Target weight")).toHaveValue("");
  await expect(page.getByLabel("Target cones")).toHaveValue("");
});

test("wide Challan items table keeps units in headings and fits its frame", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide entry tables only");
  await page.goto("/challans");
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const table = page.locator(".challan-entry-table");
  await expect(table).toBeVisible();
  await expect(
    table.getByRole("columnheader", {
      name: "Gross weight (kg)",
      exact: false,
    }),
  ).toBeVisible();
  await expect(
    table.getByRole("columnheader", { name: "Tare weight (kg)", exact: false }),
  ).toBeVisible();
  const unitSuffixes = await table
    .locator("tbody [data-slot='input-group-addon']")
    .evaluateAll((addons) =>
      addons.map((addon) => (addon.textContent ?? "").trim()).filter(Boolean),
    );
  expect(unitSuffixes).toEqual([]);
  const geometry = await table.evaluate((element) => ({
    wrap: element.parentElement?.clientWidth ?? 0,
    scroll: element.parentElement?.scrollWidth ?? 0,
  }));
  expect(geometry.scroll).toBeLessThanOrEqual(geometry.wrap + 1);
});
