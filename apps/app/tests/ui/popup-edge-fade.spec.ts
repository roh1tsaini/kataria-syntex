import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import { openRegisterFilterChoice } from "./fixtures/choose";

/**
 * Menu and popover lists keep their own scroll containment through an inner
 * viewport ([primitives.css](../src/main/ui/components/ui/primitives.css),
 * `.ui-popup-scroll`). A popup paints its own solid fill, so the viewport
 * is the one scroller and the popup itself only clips. No popup or viewport
 * paints a vignette mask, a drop shadow or a backdrop blur any more; these
 * checks read both on a real cut-off list, then the phone sheet, which keeps
 * its body as the only scroller.
 */

type EdgeState = {
  mask: string;
  shadow: string;
  overflow: number;
  scroll: number;
};

async function edgeOf(locator: Locator): Promise<EdgeState> {
  return locator.evaluate((element) => {
    const node = element as HTMLElement;
    const style = getComputedStyle(node);
    return {
      mask: style.maskImage,
      shadow: style.boxShadow,
      overflow: node.scrollHeight - node.clientHeight,
      scroll: node.scrollTop,
    };
  });
}

test("a cut-off filter submenu scrolls inside the popup with no fade or shadow", async ({
  page,
  isMobile,
  demoApi,
}) => {
  test.skip(Boolean(isMobile), "Phone opens the option sheet instead");
  // The demo ships 7 parties plus All parties (8 options), under the 9-option
  // search threshold; seed two more so the submenu is searchable and its list
  // overflows the short viewport.
  for (const name of ["Extra Party One", "Extra Party Two"]) {
    const created = await demoApi.request("http://demo.test/api/parties", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    expect(created.status).toBe(201);
  }
  // A short window leaves the long option list taller than the viewport.
  await page.setViewportSize({ width: 1440, height: 360 });
  await page.goto("/orders");
  await expect(page.locator(".app-shell-root")).toBeVisible();

  await page.getByRole("button", { name: "Filters" }).first().click();
  await openRegisterFilterChoice(page, "Party");
  const popup = page.locator(".register-filter-submenu:visible").first();
  await expect(popup).toBeVisible();
  const list = popup.locator(".ui-popup-scroll");
  const search = popup.locator(".register-filter-submenu-search");
  await expect(search).toBeVisible();

  // The popup keeps the whole surface and does no scrolling of its own.
  await expect(popup).toHaveCSS("overflow-y", "hidden");
  await expect(popup).toHaveCSS("mask-image", "none");
  await expect(popup).toHaveCSS("box-shadow", "none");
  await expect(popup).toHaveCSS("backdrop-filter", "none");
  expect(
    await popup.evaluate(
      (node) =>
        (node as HTMLElement).scrollHeight - (node as HTMLElement).clientHeight,
    ),
    "the popup itself holds no overflow",
  ).toBeLessThanOrEqual(1);
  await expect(search).toHaveCSS("mask-image", "none");
  await expect(search).toHaveCSS("box-shadow", "none");

  // The list owns the scroll, and paints no mask or shadow of its own.
  await expect(list).toHaveClass(/ui-popup-scroll/);
  await expect(list).not.toHaveClass(/scroll-edge-fade/);
  await expect
    .poll(async () => (await edgeOf(list)).overflow)
    .toBeGreaterThan(0);
  const start = await edgeOf(list);
  expect(start.mask, "the list paints no mask").toBe("none");
  expect(start.shadow, "the list casts no drop shadow").toBe("none");

  // The search field stays where it was while the rows move under it.
  const searchTop = await search.evaluate(
    (node) => node.getBoundingClientRect().top,
  );
  await list.evaluate((node) => {
    (node as HTMLElement).scrollTop = (node as HTMLElement).scrollHeight;
  });
  const end = await edgeOf(list);
  expect(end.scroll, "the rows really scrolled").toBeGreaterThan(0);
  expect(end.mask, "the scrolled list still paints no mask").toBe("none");
  expect(end.shadow, "the scrolled list still casts no shadow").toBe("none");
  expect(
    await search.evaluate((node) => node.getBoundingClientRect().top),
    "the search stays pinned above the rows",
  ).toBeCloseTo(searchTop, 0);
  expect(
    await popup.evaluate((node) => (node as HTMLElement).scrollTop),
    "scrolling the rows never scrolls the popup",
  ).toBe(0);
});

test("the compact filter menu scrolls its rows with no fade or shadow", async ({
  page,
  isMobile,
}) => {
  test.skip(Boolean(isMobile), "Phone opens the filter sheet instead");
  // Enlarged text in a short window makes the filter panel taller than the
  // space under its trigger, which is the cut this viewport exists for.
  await page.addInitScript(() => {
    window.localStorage.setItem("kataria-text-size.v1", "150");
  });
  await page.setViewportSize({ width: 1440, height: 300 });
  await page.goto("/orders");
  await expect(page.locator(".app-shell-root")).toBeVisible();
  await page.getByRole("button", { name: "Filters" }).first().click();

  const popover = page.locator(".register-filter-menu");
  await expect(popover).toBeVisible();
  const viewport = popover.locator(".ui-popup-scroll");
  await expect(viewport).toBeVisible();
  await expect(viewport).toHaveCSS("overflow-x", "hidden");
  await expect(viewport).toHaveCSS("scrollbar-width", "none");
  expect(
    await viewport.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    "the compact filter menu never grows a horizontal scrollbar",
  ).toBe(true);

  // The compact menu has no separate heading or footer surface.
  await expect(
    popover.getByText("Filter records", { exact: true }),
  ).toHaveCount(0);
  await expect(popover).toHaveCSS("overflow-y", "hidden");
  await expect(popover).toHaveCSS("mask-image", "none");
  await expect(popover).toHaveCSS("box-shadow", "none");
  await expect(popover).toHaveCSS("backdrop-filter", "none");

  await expect(viewport).not.toHaveClass(/scroll-edge-fade/);
  await expect
    .poll(async () => (await edgeOf(viewport)).overflow)
    .toBeGreaterThan(0);
  const start = await edgeOf(viewport);
  expect(start.mask, "the viewport paints no mask").toBe("none");
  expect(start.shadow, "the viewport casts no drop shadow").toBe("none");

  const clear = popover.getByRole("menuitem", { name: "Clear filters" });
  await viewport.evaluate((node) => {
    (node as HTMLElement).scrollTop = (node as HTMLElement).scrollHeight;
  });
  const end = await edgeOf(viewport);
  expect(end.scroll, "the filter rows really scrolled").toBeGreaterThan(0);
  expect(end.mask, "the scrolled viewport still paints no mask").toBe("none");
  await expect(clear).toBeInViewport();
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
  // scroller and no mask inside a sheet.
  await expect(list).not.toHaveClass(/ui-popup-scroll/);
  await expect(list).not.toHaveClass(/scroll-edge-fade/);
  await expect(list).toHaveCSS("mask-image", "none");
  await expect(list).toHaveCSS("box-shadow", "none");
  const body = page.locator(".ui-field-sheet-scroll:visible").first();
  await expect(body).not.toHaveClass(/scroll-edge-fade/);
  await expect(body).toHaveCSS("mask-image", "none");
  await expect(body).toHaveCSS("box-shadow", "none");
});

test("the calendar popover keeps its grid scrolling with no fade or shadow", async ({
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
  await expect(popover).toHaveCSS("box-shadow", "none");
  await expect(popover).toHaveCSS("backdrop-filter", "none");
  await expect(viewport).toHaveCSS("scrollbar-width", "none");

  await expect
    .poll(async () => (await edgeOf(viewport)).overflow)
    .toBeGreaterThan(0);
  const start = await edgeOf(viewport);
  expect(start.mask, "the calendar viewport paints no mask").toBe("none");
  expect(start.shadow, "the calendar viewport casts no shadow").toBe("none");

  await viewport.evaluate((node) => {
    (node as HTMLElement).scrollTop = 40;
  });
  const end = await edgeOf(viewport);
  expect(end.scroll, "the grid really scrolled").toBeGreaterThan(0);
  expect(end.mask, "the scrolled grid still paints no mask").toBe("none");
  expect(end.shadow, "the scrolled grid still casts no shadow").toBe("none");
});
