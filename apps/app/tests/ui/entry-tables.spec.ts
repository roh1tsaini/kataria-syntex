import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures/app";

test("wide New order table shows units in headings, fits 1440px and aligns every control", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide entry tables only");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const table = page.locator(".order-entry-table");
  await expect(table).toBeVisible();
  const headers = table.locator("thead th:visible");
  await expect(headers.nth(0)).toHaveText("No.");
  await expect(headers.nth(1)).toHaveText("Party");
  await expect(headers.nth(2)).toHaveText("Address");
  await expect(headers.nth(3)).toHaveText("Denier / quality");
  await expect(headers.nth(4)).toHaveText("Color");
  await expect(headers.nth(5)).toHaveText("Cones");
  await expect(headers.nth(6)).toHaveText("Rough weight (kg)");
  await expect(headers.nth(7)).toHaveText("Job worker");
  await expect(table.getByText("Delivery date")).toHaveCount(0);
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
  await expect(page.getByLabel(/^Cones,/)).toHaveValue("");
  await expect(page.getByLabel(/^Rough weight,/)).toHaveValue("");
});

/** What a person would notice on a wide entry table: width, headings, hints. */
async function entryTableFit(table: Locator) {
  return table.evaluate((element) => {
    const wrap = element.parentElement;
    const wrappedHeadings = [...element.querySelectorAll("thead th")].flatMap(
      (th) => {
        if (th.querySelector(".sr-only") || !th.getClientRects().length)
          return [];
        const range = document.createRange();
        range.selectNodeContents(th);
        const lines = new Set(
          [...range.getClientRects()]
            .filter((rect) => rect.width > 0)
            .map((rect) => Math.round(rect.top)),
        );
        return lines.size > 1 ? [th.textContent?.trim()] : [];
      },
    );
    const clippedHints = [
      ...element.querySelectorAll<HTMLInputElement>("tbody input"),
    ].flatMap((input) => {
      if (!input.placeholder || !input.getClientRects().length) return [];
      const style = getComputedStyle(input);
      const context = document.createElement("canvas").getContext("2d");
      if (!context) return [];
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const room =
        input.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight);
      return context.measureText(input.placeholder).width > room + 0.5
        ? [input.placeholder]
        : [];
    });
    return {
      sidewaysScroll: (wrap?.scrollWidth ?? 0) - (wrap?.clientWidth ?? 0),
      wrappedHeadings,
      clippedHints,
    };
  });
}

test("wide Challan and Job Work tables keep units in headings and fit their frame", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide entry tables only");
  const challan = page.locator('[data-work-page="challan-form"]');
  const forms = [
    {
      name: "Delivery challan",
      open: () => page.goto("/challans?task=new"),
      table: page
        .getByRole("group", { name: "Yarn and boxes" })
        .getByRole("table"),
      headings: ["Gross kg", "Packing tare", "Net kg"],
    },
    {
      name: "Custom challan",
      open: async () => {
        await page.goto("/challans?task=new");
        await challan.getByRole("combobox", { name: "Challan type" }).click();
        await page.getByRole("option", { name: "Custom challan" }).click();
      },
      table: page.locator(".challan-entry-table"),
      headings: ["Gross (kg)", "Packing tare", "Net (kg)"],
    },
    {
      name: "Job Work Challan",
      open: () => page.goto("/challans?task=new&type=job_work"),
      table: page
        .getByRole("group", { name: "Lots and boxes" })
        .getByRole("table"),
      headings: ["Gross kg", "Packing tare", "Net kg"],
    },
  ];
  for (const { name, open, table, headings } of forms) {
    await open();
    await expect(table, `${name} table is visible`).toBeVisible();
    for (const heading of headings) {
      await expect(
        table.getByRole("columnheader", { name: heading, exact: true }),
      ).toBeVisible();
    }
    const unitSuffixes = await table
      .locator("tbody [data-slot='input-group-addon']")
      .evaluateAll((addons) =>
        addons.map((addon) => (addon.textContent ?? "").trim()).filter(Boolean),
      );
    expect(unitSuffixes, `${name} cells carry no unit suffix`).toEqual([]);
    expect.soft(await entryTableFit(table), `${name} table fits`).toEqual({
      sidewaysScroll: 0,
      wrappedHeadings: [],
      clippedHints: [],
    });
  }
});
