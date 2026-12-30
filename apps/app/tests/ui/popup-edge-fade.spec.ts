import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import { openRegisterFilterChoice } from "./fixtures/choose";

/**
 * Menus and popovers that are taller than the window scroll their own list, so
 * every row stays reachable while the pinned parts stay put.
 */

function scrollState(locator: Locator) {
  return locator.evaluate((node) => ({
    overflow: node.scrollHeight - node.clientHeight,
    scroll: node.scrollTop,
  }));
}

test("a cut-off filter submenu scrolls under its pinned search field", async ({
  page,
  isMobile,
  sampleApi,
}) => {
  test.skip(Boolean(isMobile), "Phone opens the option sheet instead");
  // The test ships 6 parties plus All parties (7 options); seed two more so
  // the submenu passes the 9-option search threshold and its list overflows
  // the short viewport.
  for (const name of ["Extra Party One", "Extra Party Two"]) {
    const created = await sampleApi.request(
      "http://test.test/api/masters/party",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "party", name, locations: [] }),
      },
    );
    expect(created.status).toBe(201);
  }
  // A short window leaves the long option list taller than the viewport.
  await page.setViewportSize({ width: 1440, height: 360 });
  await page.goto("/orders");
  await expect(page.locator(".app-shell-root")).toBeVisible();

  await openRegisterFilterChoice(page, "Party");
  const popup = page.locator(".register-filter-submenu:visible").first();
  await expect(popup).toBeVisible();
  const list = popup.locator(".ui-popup-scroll");
  const search = popup.locator(".register-filter-submenu-search");
  await expect(search).toBeVisible();

  await expect
    .poll(async () => (await scrollState(list)).overflow)
    .toBeGreaterThan(0);

  // The search field stays where it was while the rows move under it.
  const searchTop = await search.evaluate(
    (node) => node.getBoundingClientRect().top,
  );
  // On a busy machine the list can still be opening at the first scroll.
  await expect(async () => {
    await list.evaluate((node) => {
      (node as HTMLElement).scrollTop = (node as HTMLElement).scrollHeight;
    });
    await page.waitForTimeout(50);
    expect(
      (await scrollState(list)).scroll,
      "the rows really scrolled",
    ).toBeGreaterThan(0);
  }).toPass();
  expect(
    await search.evaluate((node) => node.getBoundingClientRect().top),
    "the search stays pinned above the rows",
  ).toBeCloseTo(searchTop, 0);
  expect(
    await popup.evaluate((node) => (node as HTMLElement).scrollTop),
    "scrolling the rows never scrolls the popup",
  ).toBe(0);
});

test("a short window keeps every filter row and Clear filters reachable", async ({
  page,
  isMobile,
}) => {
  test.skip(Boolean(isMobile), "Phone opens the filter sheet instead");
  // Enlarged text in a short window makes the filter panel taller than the
  // space under its trigger, which is the cut this viewport exists for.
  await page.addInitScript(() => {
    window.localStorage.setItem("threads-text-size.v1", "20");
  });
  await page.setViewportSize({ width: 1440, height: 240 });
  await page.goto("/orders");
  await expect(page.locator(".app-shell-root")).toBeVisible();
  await page.getByRole("button", { name: "Filters" }).first().click();

  const popover = page.locator(".register-filter-menu");
  await expect(popover).toBeVisible();
  const viewport = popover.locator(".ui-popup-scroll");
  await expect(viewport).toBeVisible();
  expect(
    await viewport.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    "the compact filter menu never scrolls sideways",
  ).toBe(true);
  await expect
    .poll(async () => (await scrollState(viewport)).overflow)
    .toBeGreaterThan(0);

  const clear = popover.getByRole("menuitem", { name: "Clear filters" });
  await viewport.evaluate((node) => {
    (node as HTMLElement).scrollTop = (node as HTMLElement).scrollHeight;
  });
  expect(
    (await scrollState(viewport)).scroll,
    "the filter rows really scrolled",
  ).toBeGreaterThan(0);
  await expect(clear).toBeInViewport();
});

test("the calendar popover scrolls when the window is short", async ({
  page,
  isMobile,
}) => {
  test.skip(Boolean(isMobile), "Phone opens the calendar sheet instead");
  // Enlarged text in a short window is the case where the calendar and its
  // shortcuts run past the popover's cap.
  await page.addInitScript(() => {
    window.localStorage.setItem("threads-text-size.v1", "20");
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
  await expect
    .poll(async () => (await scrollState(viewport)).overflow)
    .toBeGreaterThan(0);
  await viewport.evaluate((node) => {
    node.scrollTop = 40;
  });
  expect(
    (await scrollState(viewport)).scroll,
    "the grid really scrolled",
  ).toBeGreaterThan(0);
});
