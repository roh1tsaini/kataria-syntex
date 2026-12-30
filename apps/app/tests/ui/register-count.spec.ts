import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/app";

const N = String.raw`\d[\d,]*`;
/** Each register counts in its own words, never as generic results. */
const REGISTERS = [
  { path: "/orders", words: "open order rows?" },
  { path: "/job-work", words: "lots? with (?:a job worker|job workers)" },
  {
    path: "/challans",
    words: "challans? · [\\d,]+(?:\\.\\d+)? kg · \\d[\\d,]* box(?:es)?",
  },
  { path: "/tracker", words: "order rows?" },
  { path: "/masters", words: "(?:company|companies)" },
  { path: "/masters?list=party", words: "(?:party|parties)" },
  { path: "/masters?list=color", words: "colors?" },
  { path: "/masters?list=quality", words: "deniers?" },
  { path: "/masters?list=tare_item", words: "tare items?" },
  { path: "/color-recipes", words: "color recipes?" },
  { path: "/recycle-bin", words: "deleted records?" },
] as const;

const countOf = (page: Page) =>
  page.locator(".register-result-count").filter({ visible: true });

/** What sits right under the count line, and whether anything else is between
 *  the toolbar and the rows after it. */
async function measureLine(page: Page) {
  return page.evaluate(() => {
    const lines = [
      ...document.querySelectorAll<HTMLElement>(".register-status-line"),
    ].filter((element) => element.getBoundingClientRect().width > 0);
    const line = lines[0];
    if (!line) throw new Error("Missing count line");
    const box = line.getBoundingClientRect();
    const above = [
      ...document.querySelectorAll<HTMLElement>(
        ".register-lead, .register-toolbar, .register-figures",
      ),
    ].filter((element) => element.getBoundingClientRect().height > 0);
    const owner = line.closest(".register-tools") ?? line;
    const next = owner.nextElementSibling?.getBoundingClientRect();
    return {
      lines: lines.length,
      height: line.clientHeight,
      top: box.top,
      bottom: box.bottom,
      aboveBottom: Math.max(
        0,
        ...above.map((element) => element.getBoundingClientRect().bottom),
      ),
      nextTop: next?.top ?? -1,
      docWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  });
}

test("every register counts in its own words on one line above its rows", async ({
  page,
  isMobile,
}) => {
  const widths = isMobile ? [null] : [1440, 800];
  for (const width of widths) {
    if (width) await page.setViewportSize({ width, height: 900 });
    for (const { path, words } of REGISTERS) {
      const name = `${path} @${width ?? "phone"}`;
      await page.goto(path);
      await expect(countOf(page), name).toHaveText(
        new RegExp(`^${N} ${words}$`),
      );
      const line = await measureLine(page);
      expect(line.lines, `${name}: one count line`).toBe(1);
      // The box carries 6px of focus room on every side.
      expect(
        line.top + 6,
        `${name}: the line follows the toolbar and tabs`,
      ).toBeGreaterThanOrEqual(line.aboveBottom - 1);
      expect(
        line.bottom - 6,
        `${name}: the line sits above the rows`,
      ).toBeLessThanOrEqual(line.nextTop + 1);
      expect(
        line.nextTop - line.bottom,
        `${name}: nothing stands between the line and the rows`,
      ).toBeLessThanOrEqual(24);
      expect(line.height, `${name}: one text line`).toBeLessThanOrEqual(60);
      expect(line.docWidth, `${name}: no sideways page`).toBeLessThanOrEqual(
        line.innerWidth,
      );
    }
  }
});

test("filters join the count on the same line and leave the rows in place", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  const count = countOf(page);
  await expect(count).toHaveText(/^\d+ open order rows?$/);
  const before = await measureLine(page);
  await page
    .getByRole("group", { name: "Order row filters" })
    .getByRole("button", { name: /^Not sent/ })
    .click();
  // The highlighted chip already says it, so nothing repeats the choice.
  const active = page.getByRole("group", { name: "Active filters" });
  await expect(count).toHaveText(/^\d+ order rows?$/);
  await expect(active).toHaveCount(0);
  if (isMobile) return;
  await expect
    .poll(async () => (await measureLine(page)).nextTop)
    .toBeCloseTo(before.nextTop, 0);
  await page
    .getByRole("searchbox", { name: "Search order rows" })
    .fill("zzzz-no-order");
  await expect(count).toHaveText(/^Showing 0 of \d+ order rows$/);
  const chip = active.getByRole("button", {
    name: "Remove Search: zzzz-no-order filter",
  });
  await expect(chip).toBeVisible();
  const countBox = await count.boundingBox();
  const chipBox = await chip.boundingBox();
  if (!countBox || !chipBox) throw new Error("Missing count line parts");
  expect(
    Math.abs(
      countBox.y + countBox.height / 2 - (chipBox.y + chipBox.height / 2),
    ),
  ).toBeLessThanOrEqual(2);
  await expect
    .poll(async () => (await measureLine(page)).nextTop)
    .toBeCloseTo(before.nextTop, 0);
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(active).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /^Not sent/ }),
    "clearing keeps the chosen chip",
  ).toHaveAttribute("aria-pressed", "true");
});

test("a chosen Job work chip adds no filter for the same thing", async ({
  page,
}) => {
  await page.goto("/job-work");
  const chips = page.getByRole("group", { name: "Filter job work" });
  for (const name of [
    /^Returned/,
    /^All/,
    /^Rejected/,
    /^Job workers/,
    /^With job worker/,
  ]) {
    await chips.getByRole("button", { name }).click();
    await expect(countOf(page)).toHaveText(/^\d+ /);
    await expect(
      page.getByRole("group", { name: "Active filters" }),
    ).toHaveCount(0);
  }
});

test("a single record reads in the singular", async ({ page, sampleApi }) => {
  const base = (await (
    await sampleApi.request("/api/masters/company/register")
  ).json()) as { records: unknown[]; count: number; total: number };
  await page.route("**/api/masters/company/register**", (route) =>
    route.fulfill({
      json: { ...base, records: base.records.slice(0, 1), count: 1, total: 1 },
    }),
  );
  await page.goto("/masters?list=company");
  await expect(countOf(page)).toHaveText("1 company");
});

test("the tracker never prints one figure over another in a small window", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide windows");
  for (const width of [768, 1024, 1279, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/tracker");
    await expect(countOf(page)).toBeVisible();
    const spills = await page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          ".tracker-table :is(th, td), .tracker-card-stat",
        ),
      ]
        .filter((cell) => {
          const box = cell.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(cell);
          return (
            !cell.matches(":first-child") &&
            [...range.getClientRects()].some(
              (text) => text.left < box.left - 1 || text.right > box.right + 1,
            )
          );
        })
        .map((cell) => cell.textContent),
    );
    expect(spills, `tracker @${width}`).toEqual([]);
  }
});
