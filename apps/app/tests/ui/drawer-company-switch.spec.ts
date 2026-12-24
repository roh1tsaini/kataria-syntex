import { expect, test } from "./fixtures/app";

/**
 * The phone drawer's company switcher (spec.md, Own firms): the drawer's
 * company pill opens the choice sheet above the drawer, the sheet lists
 * companies only with no add row, and picking a company closes the drawer over
 * the switched register.
 */

test.skip(({ isMobile }) => !isMobile, "Phone drawer flow");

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
  await expect(
    sheet.getByRole("button", { name: "Add company", exact: true }),
  ).toHaveCount(0);
  await sheet
    .getByRole("option", { name: "Second demo company", exact: true })
    .click();

  await expect(drawer).toBeHidden();
  // The second company holds no orders, so its register shows its empty state.
  await expect(page.getByText("No orders yet", { exact: true })).toBeVisible();
});
