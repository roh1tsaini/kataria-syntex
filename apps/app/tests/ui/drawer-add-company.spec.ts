import { expect, test } from "./fixtures/app";

/**
 * The phone drawer's company actions (spec.md, Own firms): the drawer's
 * company pill opens the choice sheet above the drawer, and both of its
 * actions leave the drawer behind. Add company closes the drawer and opens
 * the Company details form in the main screen, and picking a company closes
 * the drawer over the switched register. The Add company flow starts on
 * /masters deliberately: the shell closes the drawer on a pathname change
 * only, and Add company from /masters keeps the pathname, so the drawer has
 * to close on its own.
 */

test.skip(({ isMobile }) => !isMobile, "Phone drawer flow");

test("Add company from the phone drawer closes the drawer and opens the form in the main screen", async ({
  page,
}) => {
  await page.goto("/masters");
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  const drawer = page.locator(".shell-nav-drawer");
  await expect(drawer).toBeVisible();

  const pill = drawer.locator(".company-switcher");
  const sheet = page.locator('[data-slot="field-action-sheet-content"]');

  // Open the sheet once and close it, so the Add company tap below lands on
  // the second open: the trigger bookkeeping has already run once, which is
  // the state the drawer close used to miss.
  await pill.click();
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await expect(sheet).toBeHidden();

  await pill.click();
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Add company", exact: true }).click();

  await expect(drawer).toBeHidden();
  const form = page.locator('[data-work-page="master-form"]');
  await expect(form).toBeVisible();
  await expect(
    form.getByRole("heading", { name: "Add company", exact: true }),
  ).toBeVisible();
});

test("picking a company from the phone drawer closes the drawer over the switched register", async ({
  page,
}) => {
  await page.goto("/orders");
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  const drawer = page.locator(".shell-nav-drawer");
  await expect(drawer).toBeVisible();

  await drawer.locator(".company-switcher").click();
  const sheet = page.locator('[data-slot="field-action-sheet-content"]');
  await expect(sheet).toBeVisible();
  await sheet
    .getByRole("option", { name: "Second demo company", exact: true })
    .click();

  await expect(drawer).toBeHidden();
  // The second company holds no orders, so its register shows its empty state.
  await expect(page.getByText("No orders yet", { exact: true })).toBeVisible();
});
