import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/**
 * Menu and popover lists take the shared scroll edge fade through an inner
 * viewport ([primitives.css](../src/main/ui/components/ui/primitives.css),
 * `.ui-popup-scroll`). A popup paints its own fill, glass, radius and shadow,
 * so the mask never rides the popup itself: it would feather that surface and
 * drop the blur of a glass child such as the option search. These checks read
 * the popup and the viewport on a real cut-off list, then the phone sheet,
 * which keeps its body as the only scroller.
 */

type FadeState = {
  start: number;
  end: number;
  mask: string;
  marker: string | null;
  overflow: number;
  scroll: number;
};

async function fadeOf(locator: Locator): Promise<FadeState> {
  return locator.evaluate((element) => {
    const node = element as HTMLElement;
    const style = getComputedStyle(node);
    const length = (name: string) =>
      Number.parseFloat(style.getPropertyValue(name)) || 0;
    return {
      start: length("--scroll-fade-start"),
      end: length("--scroll-fade-end"),
      mask: style.maskImage,
      marker: node.getAttribute("data-scroll-fade"),
      overflow: node.scrollHeight - node.clientHeight,
      scroll: node.scrollTop,
    };
  });
}

/** Waits for the scroll-driven animation to paint a frame at the new offset. */
async function settle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

test("a cut-off select list fades inside the popup and never fades its glass", async ({
  page,
  isMobile,
}) => {
  test.skip(Boolean(isMobile), "Phone opens the option sheet instead");
  // A short window leaves ten options taller than the space below the trigger.
  await page.setViewportSize({ width: 1440, height: 520 });
  await page.goto("/raw-material");
  await expect(page.locator(".app-shell-root")).toBeVisible();

  await page.locator(".register-sort-picker").first().click();
  const popup = page.locator('[data-slot="select-content"]:visible').first();
  await expect(popup).toBeVisible();
  const list = popup.locator('[role="listbox"]');
  const search = popup.locator(".ui-select-search");
  await expect(search).toBeVisible();

  // The popup keeps the whole surface and does no scrolling of its own.
  await expect(popup).toHaveCSS("overflow-y", "hidden");
  await expect(popup).toHaveCSS("mask-image", "none");
  await expect(popup).toHaveCSS("box-shadow", /rgba?\(/);
  await expect(popup).toHaveCSS("backdrop-filter", /blur\(/);
  expect(
    await popup.evaluate(
      (node) =>
        (node as HTMLElement).scrollHeight - (node as HTMLElement).clientHeight,
    ),
    "the popup itself holds no overflow",
  ).toBeLessThanOrEqual(1);
  await expect(search).toHaveCSS("mask-image", "none");

  // The list owns the scroll, so the fade feathers rows only.
  await expect(list).toHaveClass(/ui-popup-scroll/);
  await expect(list).toHaveClass(/scroll-edge-fade-y/);
  await expect
    .poll(async () => (await fadeOf(list)).overflow)
    .toBeGreaterThan(0);
  const start = await fadeOf(list);
  expect(start.start, "no start band at the start").toBe(0);
  expect(start.end, "the cut end keeps its band").toBeGreaterThan(0);
  expect(start.mask, "the list paints the shared mask").toContain(
    "linear-gradient",
  );
  expect(
    start.marker,
    "an overflowing list is not marked as fitted",
  ).toBeNull();

  // The search field stays where it was while the rows move under it.
  const searchTop = await search.evaluate(
    (node) => node.getBoundingClientRect().top,
  );
  await list.evaluate((node) => {
    (node as HTMLElement).scrollTop = (node as HTMLElement).scrollHeight;
  });
  await settle(page);
  const end = await fadeOf(list);
  expect(end.start, "the start band fills in at the end").toBeGreaterThan(0);
  expect(end.end, "nothing hides past the last row").toBe(0);
  expect(
    await search.evaluate((node) => node.getBoundingClientRect().top),
    "the search stays pinned above the rows",
  ).toBeCloseTo(searchTop, 0);
  expect(
    await popup.evaluate((node) => (node as HTMLElement).scrollTop),
    "scrolling the rows never scrolls the popup",
  ).toBe(0);
});

test("the filter popover feathers its panel and holds its title", async ({
  page,
  isMobile,
}) => {
  test.skip(Boolean(isMobile), "Phone opens the filter sheet instead");
  // Enlarged text in a short window makes the filter panel taller than the
  // space under its trigger, which is the cut this viewport exists for.
  await page.addInitScript(() => {
    window.localStorage.setItem("kataria-text-size.v1", "150");
  });
  await page.setViewportSize({ width: 1440, height: 520 });
  await page.goto("/raw-material");
  await expect(page.locator(".app-shell-root")).toBeVisible();
  await page.getByRole("button", { name: "Filters" }).first().click();

  const popover = page.locator(".register-filter-popover");
  await expect(popover).toBeVisible();
  const viewport = popover.locator(".ui-popup-scroll");
  await expect(viewport).toBeVisible();

  // The title is chrome, not a row: it stays above the viewport, unfaded.
  await expect(popover.locator('[data-slot="popover-title"]')).toHaveCount(1);
  await expect(viewport.locator('[data-slot="popover-title"]')).toHaveCount(0);
  await expect(popover).toHaveCSS("overflow-y", "hidden");
  await expect(popover).toHaveCSS("mask-image", "none");
  await expect(popover).toHaveCSS("box-shadow", /rgba?\(/);
  await expect(popover).toHaveCSS("backdrop-filter", /blur\(/);

  await expect(viewport).toHaveClass(/scroll-edge-fade-y/);
  await expect
    .poll(async () => (await fadeOf(viewport)).overflow)
    .toBeGreaterThan(0);
  const start = await fadeOf(viewport);
  expect(start.start, "no start band at the start").toBe(0);
  expect(start.end, "the cut end keeps its band").toBeGreaterThan(0);

  const titleTop = await popover
    .locator('[data-slot="popover-title"]')
    .evaluate((node) => node.getBoundingClientRect().top);
  await viewport.evaluate((node) => {
    (node as HTMLElement).scrollTop = (node as HTMLElement).scrollHeight;
  });
  await settle(page);
  const end = await fadeOf(viewport);
  expect(end.start, "the start band fills in at the end").toBeGreaterThan(0);
  expect(end.end, "nothing hides past the last row").toBe(0);
  expect(
    await popover
      .locator('[data-slot="popover-title"]')
      .evaluate((node) => node.getBoundingClientRect().top),
    "the title never moves with the rows",
  ).toBeCloseTo(titleTop, 0);
});

test("the phone option sheet keeps the sheet body as its only scroller", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone option sheet");
  await page.goto("/challans");
  await expect(page.locator(".app-shell-root")).toBeVisible();
  await page.getByRole("button", { name: "New challan" }).first().click();
  const trigger = page.locator(".ui-select-trigger").first();
  await expect(trigger).toBeVisible();
  await trigger.click();

  const list = page.locator('[role="listbox"]:visible').first();
  await expect(list).toBeVisible();
  // The sheet body scrolls, so the list stays a plain column: no second
  // scroller and no mask inside a sheet that already feathers its own edge.
  await expect(list).not.toHaveClass(/ui-popup-scroll/);
  await expect(list).not.toHaveClass(/scroll-edge-fade-y/);
  const body = page.locator(".ui-field-sheet-scroll:visible").first();
  await expect(body).toHaveClass(/scroll-edge-fade-y/);
});

test("the calendar popover feathers its grid instead of its own surface", async ({
  page,
  isMobile,
}) => {
  test.skip(Boolean(isMobile), "Phone opens the calendar sheet instead");
  // Enlarged text in a short window is the case where the calendar and its
  // shortcuts run past the popover's cap.
  await page.addInitScript(() => {
    window.localStorage.setItem("kataria-text-size.v1", "150");
  });
  await page.setViewportSize({ width: 1440, height: 430 });
  await page.goto("/challans");
  await expect(page.locator(".app-shell-root")).toBeVisible();
  await page.getByRole("button", { name: "New challan" }).first().click();
  const trigger = page
    .locator('button[aria-label^="Choose challan date"]')
    .first();
  await expect(trigger).toBeVisible();
  await trigger.click();

  const popover = page.locator(".date-picker-popover");
  await expect(popover).toBeVisible();
  const viewport = popover.locator(".ui-popup-scroll");
  await expect(viewport).toBeVisible();
  await expect(popover).toHaveCSS("overflow-y", "hidden");
  await expect(popover).toHaveCSS("mask-image", "none");
  await expect(popover).toHaveCSS("backdrop-filter", /blur\(/);
  await expect(viewport).toHaveCSS("scrollbar-width", "thin");

  await expect
    .poll(async () => (await fadeOf(viewport)).overflow)
    .toBeGreaterThan(0);
  const start = await fadeOf(viewport);
  expect(start.start, "no start band at the start").toBe(0);
  expect(start.end, "the cut end keeps its band").toBeGreaterThan(0);

  await viewport.evaluate((node) => {
    (node as HTMLElement).scrollTop = 40;
  });
  await settle(page);
  const end = await fadeOf(viewport);
  expect(end.start, "the start band fills in at the end").toBeGreaterThan(0);
});
