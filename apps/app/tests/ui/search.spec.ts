import { expect, test } from "./fixtures/app";

test("search shows categories and quick actions", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const trigger = isMobile
    ? page
        .locator(".mobile-shell-header")
        .getByRole("button", { name: "Search" })
    : page.getByRole("button", { name: "Search", exact: true });
  await trigger.click();
  for (const name of [
    "All",
    "Orders",
    "Receipts",
    "Challans",
    "Arrivals",
    "Masters",
    "Settings",
  ]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByText("Quick actions", { exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: /New order/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /^Home/ })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Search" }).fill("Text size");
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
});

test("search filters settings and opens the first typed result with Enter", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  await page
    .getByRole("button", { name: "Search", exact: true })
    .filter({ visible: true })
    .click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("Text size");
  await expect(page.getByRole("option").first()).toContainText("Text size");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/settings\?section=appearance/);
});

test("phone search controls respond to clicks and the pill fits the header", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/raw-material");
    const menu = page.getByRole("button", {
      name: "Open navigation",
      exact: true,
    });
    const search = page.getByRole("button", { name: "Search", exact: true });
    await menu.click();
    await expect(
      page.getByRole("dialog", { name: "Main navigation" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    const menuBox = await menu.boundingBox();
    const searchBox = await search.boundingBox();
    if (!menuBox || !searchBox) throw new Error("Missing phone controls");
    await search.click();
    const pill = page.locator('[data-phone-search-pill="true"]');
    await expect(pill).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    const pillBox = await pill.boundingBox();
    const exit = page.getByRole("button", { name: "Exit search" });
    const exitBox = await exit.boundingBox();
    if (!pillBox || !exitBox) throw new Error("Missing search geometry");
    expect(Math.abs(pillBox.x - menuBox.x)).toBeLessThanOrEqual(2);
    await expect(pill.getByRole("button", { name: "Exit search" })).toHaveCount(
      0,
    );
    expect(Math.abs(pillBox.y - menuBox.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(pillBox.height - menuBox.height)).toBeLessThanOrEqual(2);
    expect(Math.abs(exitBox.x - searchBox.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(exitBox.y - searchBox.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(exitBox.width - searchBox.width)).toBeLessThanOrEqual(2);
    expect(
      Math.abs(exitBox.x - (pillBox.x + pillBox.width) - 10),
    ).toBeLessThanOrEqual(2);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await exit.click();
    await expect(pill).toBeHidden();
    await expect(search).toBeFocused();
  }
});

test("Escape closes search from a category chip", async ({ page }) => {
  await page.goto("/raw-material");
  await page
    .getByRole("button", { name: "Search", exact: true })
    .filter({ visible: true })
    .click();
  await page.getByRole("button", { name: "Settings", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "Search" })).toBeHidden();
});

test("history navigation and explicit dismissal handle forward differently", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const trigger = page
    .getByRole("button", { name: "Search", exact: true })
    .filter({ visible: true });
  const input = page.getByRole("combobox", { name: "Search" });
  await trigger.click();
  await expect(input).toBeVisible();
  await page.goBack();
  await expect(input).toBeHidden();
  await page.goForward();
  await expect(input).toBeVisible();
  if (isMobile) await page.getByRole("button", { name: "Exit search" }).click();
  else await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
  await page.goForward();
  await expect(input).toBeHidden();
});

test("rapid dismissal and reopen leaves search responsive", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const trigger = page
    .getByRole("button", { name: "Search", exact: true })
    .filter({ visible: true });
  await trigger.click();
  if (isMobile) await page.getByRole("button", { name: "Exit search" }).click();
  else await page.keyboard.press("Escape");
  await trigger.click();
  const input = page.getByRole("combobox", { name: "Search" });
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(input).toBeFocused();
  await input.fill("Text size");
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
});

test("phone search scrim and focus behavior", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Phone controls only");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/raw-material");
  const trigger = page
    .getByRole("button", { name: "Search", exact: true })
    .filter({ visible: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Search" });
  await expect(
    dialog
      .locator(".phone-search-bar")
      .getByRole("combobox", { name: "Search" }),
  ).toBeVisible();
  await expect(
    dialog
      .locator(".phone-search-bar")
      .getByRole("button", { name: "Exit search" }),
  ).toBeVisible();
  await expect(
    page.locator('.phone-search-overlay[data-phase="open"]'),
  ).toBeVisible();
  const pill = dialog.locator(".phone-search-pill");
  await expect(pill).toBeVisible();
  await expect
    .poll(async () =>
      pill.evaluate(
        (element) =>
          element.getBoundingClientRect().width /
          (element instanceof HTMLElement ? element.offsetWidth : 1),
      ),
    )
    .toBeGreaterThan(0.99);
  expect(
    await pill.evaluate(
      (element) =>
        element.getBoundingClientRect().width /
        (element instanceof HTMLElement ? element.offsetWidth : 1),
    ),
  ).toBeGreaterThan(0.99);
  await expect(page.locator(".phone-search-backdrop")).toHaveCSS(
    "backdrop-filter",
    "none",
  );
  await page
    .getByRole("button", { name: "Close search" })
    .click({ position: { x: 2, y: 600 } });
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.getByRole("combobox", { name: "Search" }).fill("Text size");
  await page.getByRole("option", { name: /Text size/ }).click();
  await expect(page).toHaveURL(/\/settings\?section=appearance/);
  await expect(trigger).not.toBeFocused();
});
