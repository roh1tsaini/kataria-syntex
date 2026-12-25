import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures/app";

const REGISTERS = [
  { path: "/orders", name: "Orders" },
  { path: "/job-work", name: "Job work" },
  { path: "/challans", name: "Challans" },
  { path: "/analysis", name: "Analysis" },
  { path: "/masters", name: "Masters" },
  { path: "/color-recipes", name: "Color recipes" },
  { path: "/recycle-bin", name: "Recycle bin" },
  { path: "/", name: "Home" },
] as const;

const COUNT_TEXT = /^\d[\d,]* results?( out of \d[\d,]*)?$/;

async function waitForCount(page: Page): Promise<Locator> {
  const count = page.locator(".register-result-count");
  await expect(count).toBeVisible();
  await expect(count.locator(".ui-skeleton")).toHaveCount(0);
  const pill = count.locator("span").first();
  await expect(pill).toHaveText(COUNT_TEXT);
  return pill;
}

async function measureRegister(page: Page) {
  return page.evaluate(() => {
    const visible = (el: Element | null): el is HTMLElement => {
      if (!(el instanceof HTMLElement)) return false;
      const rect = el.getBoundingClientRect();
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        getComputedStyle(el).visibility !== "hidden"
      );
    };
    const box = (el: Element | null) => {
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        w: rect.width,
        h: rect.height,
        right: rect.right,
        bottom: rect.bottom,
      };
    };
    const pick = (selector: string) =>
      [...document.querySelectorAll(selector)].find(visible) ?? null;
    const count = pick(".register-result-count");
    const heading = count?.closest(".register-heading") ?? null;
    const card = pick(".ui-register");
    const toolbar = pick(".register-toolbar");
    const chips = pick(".section-chips");
    const chipEls = chips
      ? [...chips.querySelectorAll(".section-chip")].filter(visible)
      : [];
    const countBox = box(count);
    const cardBox = box(card);
    const chipsBox = box(chips);
    const toolbarBox = box(toolbar);
    const headingBox = box(heading);
    const pill = count?.querySelector("span") ?? null;
    let pillLines = 0;
    if (pill && pill.firstChild) {
      const range = document.createRange();
      range.selectNodeContents(pill);
      pillLines = range.getClientRects().length;
    }
    return {
      countBox,
      cardBox,
      chipsBox,
      toolbarBox,
      headingBox,
      titleHidden: heading?.getAttribute("data-title-hidden") === "true",
      chipOverlaps:
        countBox && chipEls.length
          ? chipEls
              .filter((el) => {
                const rect = el.getBoundingClientRect();
                return !(
                  countBox.right <= rect.x + 0.5 ||
                  countBox.x >= rect.right - 0.5 ||
                  countBox.bottom <= rect.y + 0.5 ||
                  countBox.y >= rect.bottom - 0.5
                );
              })
              .map((el) => el.textContent?.trim() ?? "")
          : [],
      cardOverlap:
        countBox && cardBox
          ? !(
              countBox.right <= cardBox.x + 0.5 ||
              countBox.x >= cardBox.right - 0.5 ||
              countBox.bottom <= cardBox.y + 0.5 ||
              countBox.y >= cardBox.bottom - 0.5
            )
          : false,
      toolbarOverlap:
        countBox && toolbarBox
          ? !(
              countBox.right <= toolbarBox.x + 0.5 ||
              countBox.x >= toolbarBox.right - 0.5 ||
              countBox.bottom <= toolbarBox.y + 0.5 ||
              countBox.y >= toolbarBox.bottom - 0.5
            )
          : false,
      chipsOverlap:
        countBox && chipsBox
          ? !(
              countBox.right <= chipsBox.x + 0.5 ||
              countBox.x >= chipsBox.right - 0.5 ||
              countBox.bottom <= chipsBox.y + 0.5 ||
              countBox.y >= chipsBox.bottom - 0.5
            )
          : false,
      strip: chips
        ? {
            overflowX: getComputedStyle(chips).overflowX,
            clientWidth: chips.clientWidth,
            scrollWidth: chips.scrollWidth,
          }
        : null,
      pillLines,
      pillHeight: pill ? pill.getBoundingClientRect().height : 0,
      docWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  });
}

test("phone count line sits above chips and cards without blocking chip scroll", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone layout");
  for (const { path, name } of REGISTERS) {
    await page.goto(path);
    await waitForCount(page);
    const layout = await measureRegister(page);
    expect(layout.countBox, `${name}: count box`).not.toBeNull();
    expect(layout.cardBox, `${name}: card box`).not.toBeNull();
    if (!layout.countBox || !layout.cardBox) continue;
    expect(layout.cardOverlap, `${name}: count never overlaps the card`).toBe(
      false,
    );
    expect(
      layout.countBox.bottom,
      `${name}: count sits above the card`,
    ).toBeLessThanOrEqual(layout.cardBox.y + 1);
    if (layout.chipsBox) {
      expect(
        layout.chipsOverlap,
        `${name}: count never overlaps the chip strip`,
      ).toBe(false);
      expect(
        layout.chipOverlaps,
        `${name}: count never overlaps a chip`,
      ).toEqual([]);
      expect(
        layout.countBox.bottom,
        `${name}: count sits above the chip strip`,
      ).toBeLessThanOrEqual(layout.chipsBox.y + 1);
      expect(layout.strip?.overflowX, `${name}: chips scroll sideways`).toMatch(
        /auto|scroll/,
      );
      if (
        layout.strip &&
        layout.strip.scrollWidth > layout.strip.clientWidth + 1
      ) {
        const moved = await page.evaluate(() => {
          const strip = [
            ...document.querySelectorAll<HTMLElement>(".section-chips"),
          ].find((el) => el.getBoundingClientRect().width > 0);
          if (!strip) return null;
          strip.scrollLeft = strip.scrollWidth;
          return strip.scrollLeft;
        });
        expect(moved, `${name}: chips scroll horizontally`).toBeGreaterThan(0);
      }
    }
    if (layout.titleHidden) {
      expect(
        Math.abs(layout.countBox.x - layout.cardBox.x),
        `${name}: count aligns with the page gutter`,
      ).toBeLessThanOrEqual(1);
    } else if (layout.headingBox) {
      expect(
        Math.abs(layout.headingBox.x - layout.cardBox.x),
        `${name}: heading aligns with the page gutter`,
      ).toBeLessThanOrEqual(1);
    }
    expect(
      layout.docWidth,
      `${name}: no sideways page overflow`,
    ).toBeLessThanOrEqual(layout.innerWidth);
  }
});

test("wide count stays in the heading row without overlap or wrap at 1440, 1024 and 768", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide layout");
  for (const width of [1440, 1024, 768]) {
    await page.setViewportSize({ width, height: 900 });
    for (const { path, name } of REGISTERS) {
      await page.goto(path);
      await waitForCount(page);
      const layout = await measureRegister(page);
      expect(layout.countBox, `${name} @${width}: count box`).not.toBeNull();
      expect(layout.cardBox, `${name} @${width}: card box`).not.toBeNull();
      expect(
        layout.headingBox,
        `${name} @${width}: heading box`,
      ).not.toBeNull();
      if (!layout.countBox || !layout.cardBox || !layout.headingBox) continue;
      expect(
        layout.toolbarOverlap,
        `${name} @${width}: count never overlaps the toolbar`,
      ).toBe(false);
      expect(
        layout.pillLines,
        `${name} @${width}: count wording stays on one line`,
      ).toBe(1);
      expect(
        layout.pillHeight,
        `${name} @${width}: count pill keeps one line height`,
      ).toBeLessThanOrEqual(30);
      expect(
        layout.countBox.x,
        `${name} @${width}: count stays inside the register`,
      ).toBeGreaterThanOrEqual(layout.cardBox.x - 1);
      expect(
        layout.countBox.right,
        `${name} @${width}: count stays inside the register`,
      ).toBeLessThanOrEqual(layout.cardBox.right + 1);
      expect(
        layout.countBox.bottom,
        `${name} @${width}: count sits above the card`,
      ).toBeLessThanOrEqual(layout.cardBox.y + 1);
      expect(
        layout.countBox.y,
        `${name} @${width}: count sits in the heading row`,
      ).toBeGreaterThanOrEqual(layout.headingBox.y - 1);
      expect(
        layout.countBox.bottom,
        `${name} @${width}: count sits in the heading row`,
      ).toBeLessThanOrEqual(layout.headingBox.bottom + 1);
      expect(
        layout.docWidth,
        `${name} @${width}: no sideways page overflow`,
      ).toBeLessThanOrEqual(layout.innerWidth);
    }
  }
});

test("count wording reads results and results out of total", async ({
  page,
  isMobile,
  demoApi,
}) => {
  let pill: Locator;
  if (isMobile) {
    await page.goto("/orders");
    pill = await waitForCount(page);
    await expect(pill).toHaveText(/^\d[\d,]* results$/);
    const sections = page.getByRole("group", {
      name: "Order sections",
      exact: true,
    });
    await sections.getByRole("button", { name: /^Open/ }).click();
    await expect(pill).toHaveText(/^1 result out of \d+$/);
    const filtered = await measureRegister(page);
    expect(filtered.chipsOverlap).toBe(false);
    expect(filtered.chipOverlaps).toEqual([]);
    await sections.getByRole("button", { name: /^All/ }).click();
    await expect(pill).toHaveText(/^\d[\d,]* results$/);
  } else {
    await page.goto("/orders");
    pill = await waitForCount(page);
    await expect(pill).toHaveText(/^\d[\d,]* results$/);
    const search = page.getByRole("searchbox", { name: "Search orders" });
    await search.fill("ORD-1");
    await expect(pill).toHaveText(/^1 result out of \d+$/);
    await search.fill("zzzz-no-order");
    await expect(pill).toHaveText(/^0 results out of \d+$/);
    await search.fill("");
    await expect(pill).toHaveText(/^\d[\d,]* results$/);

    await page.goto("/job-work");
    pill = await waitForCount(page);
    await expect(pill).toHaveText("3 results");
    const jobWorkSearch = page.getByRole("searchbox", {
      name: "Search job work challans",
    });
    await jobWorkSearch.fill("JW1-2");
    await expect(pill).toHaveText("1 result out of 3");
    await jobWorkSearch.fill("");
    await expect(pill).toHaveText("3 results");

    await page.goto("/masters?list=color");
    pill = await waitForCount(page);
    await expect(pill).toHaveText("6 results");
    const masterSearch = page.getByRole("searchbox");
    await masterSearch.fill("zzzz-no-color");
    await expect(pill).toHaveText("0 results out of 6");
  }

  // One matching record in the whole register reads singular, not "1 results".
  const base = (await (
    await demoApi.request("/api/masters/company/register")
  ).json()) as { records: unknown[]; count: number; total: number };
  await page.route("**/api/masters/company/register**", (route) =>
    route.fulfill({
      json: {
        ...base,
        records: base.records.slice(0, 1),
        count: 1,
        total: 1,
      },
    }),
  );
  await page.goto("/masters?list=company");
  pill = await waitForCount(page);
  await expect(pill).toHaveText("1 result");
});
