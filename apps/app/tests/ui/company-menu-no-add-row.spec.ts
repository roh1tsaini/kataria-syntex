import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/**
 * The company switcher lists companies only: the sidebar menu on wide and the
 * drawer's choice sheet on phone offer no row that adds a company. Adding a
 * company stays on Masters > Companies.
 */

async function openCompanyMenu(page: Page) {
  if (
    (page.viewportSize()?.width ?? 1440) < 768 &&
    !(await page.locator(".shell-nav-drawer").isVisible())
  ) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  }
  await page.locator(".company-switcher:visible").click();
  const menu = page.locator('[data-slot="select-content"]');
  await expect(menu).toBeVisible();
  return menu;
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test(`the company menu lists only companies with no add row in ${colorScheme} mode`, async ({
      page,
    }) => {
      await page.goto("/orders");
      const menu = await openCompanyMenu(page);
      await expect(menu.getByRole("option")).toHaveCount(2);
      await expect(
        menu.getByRole("button", { name: "Add company", exact: true }),
      ).toHaveCount(0);
      await expect(menu.locator(".ui-menu-add-row")).toHaveCount(0);
      await expect(menu.getByText("Add company", { exact: true })).toHaveCount(
        0,
      );
    });
  });
}
