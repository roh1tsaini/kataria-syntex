import type { Page } from "@playwright/test";
import { expect, test, showDetails } from "./fixtures/app";

/**
 * A box table is one grid. A lot detail, a heading or a box field that starts
 * or ends between two columns is what makes a table look broken.
 */
async function strayEdges(page: Page) {
  return page.evaluate(() => {
    const stray: string[] = [];
    for (const table of document.querySelectorAll(
      ".br-table, .br-saved-table",
    )) {
      if (!table.checkVisibility()) continue;
      const boxOf = (cell: Element) =>
        (
          cell.querySelector(
            '.pack-switch, [data-slot="input-group"], input, button, output',
          ) ?? cell
        ).getBoundingClientRect();
      const heads = [...table.querySelectorAll(".br-head-row")];
      const tracks = [...(heads[0]?.children ?? [])].map((cell) =>
        cell.getBoundingClientRect(),
      );
      const near = (value: number, edges: number[]) =>
        edges.some((edge) => Math.abs(edge - value) <= 1);
      for (const row of table.querySelectorAll(
        "tr:not(.br-lot-note-row, .entry-row-sub:not(.br-lot-row))",
      ))
        for (const cell of row.children) {
          const { left, right } = cell.getBoundingClientRect();
          if (
            !near(
              left,
              tracks.map((track) => track.left),
            ) ||
            !near(
              right,
              tracks.map((track) => track.right),
            )
          )
            stray.push(`${row.className} cell ${left}-${right}`);
        }
      // Lot fields end and start exactly where the box fields do.
      const first = table.querySelector(".br-head-row + tr");
      const fields = [...(first?.children ?? [])].map(boxOf);
      if (table.matches(".br-table"))
        for (const cell of table.querySelectorAll(
          ".br-lot-row:not(.br-lot-note-row) > td:not(.entry-cell-actions)",
        )) {
          if (!cell.querySelector('[data-slot="field"]')) continue;
          const { left, right } = boxOf(cell);
          if (!near(left, [...fields.map((f) => f.left)]))
            stray.push(`lot field starts at ${left}`);
          if (
            !near(
              right,
              fields.map((f) => f.right),
            ) &&
            (cell as HTMLTableCellElement).cellIndex > 0
          )
            stray.push(`lot field ends at ${right}`);
        }
    }
    return stray;
  });
}

test("two lots are two cards with clear space between them", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "Phones use cards.");
  await page.goto("/challans?task=new");
  const cards = page.locator(".br-lots > .entry-table-frame");
  await expect(cards).toHaveCount(1);
  await page.getByRole("button", { name: "Add yarn without an order" }).click();
  await expect(cards).toHaveCount(2);
  const first = await cards.nth(0).boundingBox();
  const second = await cards.nth(1).boundingBox();
  if (!first || !second) throw new Error("Missing lot cards");
  expect(second.y - (first.y + first.height)).toBeGreaterThanOrEqual(16);
  expect(second.x).toBe(first.x);
  expect(second.width).toBe(first.width);
});

test("every lot detail, heading and box field stands on the table's columns", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "Phones use cards.");
  for (const width of [1600, 1024])
    for (const type of ["Delivery Challan", "Job Work Challan"]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/challans?task=new");
      const picker = page.getByRole("combobox", { name: "Challan type" });
      await picker.click();
      await page.getByRole("option", { name: type }).first().click();
      const table = page.locator(".br-table");
      await expect(table.locator("input").first()).toBeVisible();
      await page
        .getByRole("button", { name: /^Add box/ })
        .first()
        .click();
      expect(await strayEdges(page), `${type} at ${width}`).toEqual([]);
      // The box headings stand right above the boxes, under the lot's details.
      await expect(table.locator(".br-lot-row + .br-head-row")).toHaveCount(1);
    }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/challans");
  await page.getByRole("button", { name: /^Details for DC1-1/ }).click();
  await showDetails(page.locator("[data-work-page]:visible").last());
  await expect(
    page.locator(".br-saved-table .br-lot-value").first(),
  ).toBeVisible();
  expect(await strayEdges(page), "a saved challan").toEqual([]);
});
