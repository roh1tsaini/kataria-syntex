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
  await expect(headers.nth(3)).toHaveText("Cones");
  await expect(headers.nth(4)).toHaveText("Rough weight (kg)");
  await expect(headers.nth(5)).toHaveText("Job worker");
  await expect(
    table.getByRole("columnheader", { name: "Item note" }),
  ).toHaveCount(0);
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
  await expect(page.getByLabel("Cones")).toHaveValue("");
  await expect(page.getByLabel("Rough weight")).toHaveValue("");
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
      name: "Gross (kg)",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    table.getByRole("columnheader", { name: "Tare (kg)", exact: true }),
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

async function entryTableFit(page: import("@playwright/test").Page) {
  return page.locator(".entry-table").evaluate((table) => {
    const wrap = table.parentElement;
    const headers = [...table.querySelectorAll<HTMLElement>("thead th")].filter(
      (th) => th.getClientRects().length > 0,
    );
    const baseTare = headers.find(
      (th) => th.textContent?.trim() === "Base tare (kg)",
    );
    let baseTareLines: number | null = null;
    if (baseTare) {
      const range = document.createRange();
      range.selectNodeContents(baseTare);
      baseTareLines = [...range.getClientRects()].filter(
        (rect) => rect.width > 0,
      ).length;
    }
    const inputs = [
      ...table.querySelectorAll<HTMLInputElement>("tbody tr.entry-row input"),
    ];
    const clipped = inputs.flatMap((input) => {
      if (!input.placeholder) return [];
      const style = getComputedStyle(input);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      if (!context) return [];
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const textWidth = context.measureText(input.placeholder).width;
      const contentWidth =
        input.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight);
      return textWidth > contentWidth + 0.5
        ? [{ placeholder: input.placeholder, textWidth, contentWidth }]
        : [];
    });
    return {
      wrapWidth: wrap?.clientWidth ?? 0,
      scrollWidth: wrap?.scrollWidth ?? 0,
      baseTareLines,
      clipped,
      placeholders: inputs.slice(0, 2).map((input) => input.placeholder),
    };
  });
}

test("wide entry tables keep Base tare on one line and their placeholders whole", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide entry tables only");
  for (const [path, name] of [
    ["/challans?task=new", "Challan"],
    ["/job-work?task=new", "Job Work Challan"],
    ["/job-work?tab=received&task=new", "Job Work Receive"],
  ] as const) {
    await page.goto(path);
    const table = page.locator(".entry-table");
    await expect(table, `${name} table is visible`).toBeVisible();
    const fit = await entryTableFit(page);
    expect(fit.placeholders, `${name} Box and Lot placeholders`).toEqual([
      "e.g. 12",
      "e.g. KS-1",
    ]);
    expect(fit.clipped, `${name} placeholders are not clipped`).toEqual([]);
    expect(
      fit.scrollWidth,
      `${name} table fits its frame without sideways scroll`,
    ).toBeLessThanOrEqual(fit.wrapWidth + 1);
    if (name !== "Job Work Challan") {
      expect(
        fit.baseTareLines,
        `${name} Base tare header stays on one line`,
      ).toBe(1);
    }
  }
});
