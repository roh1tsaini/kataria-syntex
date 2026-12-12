import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import { rowColors } from "./fixtures/row-colors";

/**
 * Forced colors (design.md, Add rows in list menus): the system flattens a
 * highlighted row in a list, so an add row and the option rows beside it mark
 * themselves the same way, and an add row at rest paints no fill of its own.
 */

/** The staff form's work role list, as a wide popup or a phone sheet. */
async function openRoleList(page: Page) {
  await page.goto("/settings?section=security");
  await page.getByRole("button", { name: "Add staff", exact: true }).click();
  await expect(page.locator('[data-work-page="staff-form"]')).toBeVisible();
  await page.getByRole("combobox", { name: "Work role", exact: true }).click();
  const list = page.locator('[data-slot="select-content"]');
  await expect(list).toBeVisible();
  return list;
}

/**
 * The company list menu: the sidebar picker on wide, the drawer's pill on
 * phone, which opens the same list inside a choice sheet.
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

/** Tabs from the option list to the footer's add row, which follows it. */
async function tabToAddRow(page: Page, add: Locator) {
  for (let step = 0; step < 12; step += 1) {
    if (await add.evaluate((element) => element === document.activeElement))
      break;
    await page.keyboard.press("Tab");
  }
  await expect(add).toBeFocused();
}

test.describe("forced colors", () => {
  test.use({ forcedColors: "active" });

  test("a highlighted add row and a highlighted option row mark themselves alike", async ({
    page,
  }) => {
    const list = await openRoleList(page);
    const add = list.getByRole("option", { name: /Add work role/ });
    const first = list.getByRole("option").first();
    const plain = list.getByRole("option").nth(1);
    // The list opens on its first role, highlighted: the mark an add row has
    // to match.
    await expect(first).toHaveAttribute("data-highlighted", "");
    const highlight = await rowColors(first);

    // At rest the add row paints no fill of its own, exactly as a role row
    // beside it that nothing has reached.
    const rest = await rowColors(add);
    expect(rest).toEqual(await rowColors(plain));
    expect(rest.background).not.toBe(highlight.background);

    // Arrow keys walk from the first role to the add row.
    for (let step = 0; step < 3; step += 1) {
      if (await add.evaluate((row) => row.hasAttribute("data-highlighted")))
        break;
      await page.keyboard.press("ArrowDown");
    }
    await expect(add).toHaveAttribute("data-highlighted", "");
    await expect.poll(() => rowColors(add)).toEqual(highlight);
  });

  test("the company menu's add button takes the mark of a highlighted company row", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/raw-material");
    const menu = await openCompanyMenu(page);
    const add = menu.getByRole("button", { name: "Add company", exact: true });
    await expect(add).toBeVisible();

    if (isMobile) {
      // The sheet opens on the selected company, so its highlight is the
      // reference; one Tab step lands on the add row in the footer.
      const reference = menu.getByRole("option", { selected: true });
      await expect(reference).toBeFocused();
      const highlight = await rowColors(reference);

      await tabToAddRow(page, add);
      await expect.poll(() => rowColors(add)).toEqual(highlight);
      return;
    }

    // Wide: the pointer's hover on a company row is the reference highlight.
    const company = menu.getByRole("option", {
      name: "Second demo company",
      exact: true,
    });
    await company.hover();
    await expect(company).toHaveAttribute("data-highlighted", "");
    const highlight = await rowColors(company);

    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await page.locator(".company-switcher:visible").focus();
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    await tabToAddRow(page, add);
    await expect.poll(() => rowColors(add)).toEqual(highlight);
  });
});
