import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import {
  NO_FILL,
  primaryColor,
  rowColors,
  rowStyle,
} from "./fixtures/row-colors";

/**
 * A list menu's add row (design.md, Add rows in list menus): the row that adds
 * a new record reads in the menu's primary text at rest and takes the same
 * accent fill and accent text a highlighted company row shows, on hover, press
 * and keyboard focus, in both color modes on wide and phone.
 */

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

/** The add row shows the reference fill, its text and its plus icon. */
async function expectAddRow(
  add: Locator,
  highlight: { background: string; color: string },
) {
  expect(await rowColors(add)).toEqual(highlight);
  expect(await rowStyle(add.locator("svg"), "color")).toBe(highlight.color);
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test(`the company menu's add row matches a highlighted company row in ${colorScheme} mode`, async ({
      page,
      isMobile,
    }) => {
      await page.goto("/orders");
      if (!isMobile) {
        // The pill truncates a long name, so the shell's styled label carries
        // the full one and the control keeps no native `title`.
        const pill = page.locator(".company-switcher:visible");
        await expect(pill).not.toHaveAttribute("title");
        await pill.hover();
        await expect(page.locator(".ui-tooltip")).toHaveText(/^Company: .+$/);
        await page.mouse.move(0, 0);
        await expect(page.locator(".ui-tooltip")).toHaveCount(0);
      }
      const menu = await openCompanyMenu(page);
      const add = menu.getByRole("button", {
        name: "Add company",
        exact: true,
      });
      await expect(add).toBeVisible();

      // At rest the add row reads as an action in the menu's primary color,
      // with no fill of its own.
      expect(await rowStyle(add, "background-color")).toBe(NO_FILL);
      expect(await rowStyle(add, "color")).toBe(await primaryColor(add));

      if (isMobile) {
        // The sheet opens on the selected company, so its highlight is the
        // reference; one Tab step lands on the add row.
        const reference = menu.getByRole("option", { selected: true });
        await expect(reference).toBeFocused();
        const highlight = await rowColors(reference);
        expect(highlight.background).not.toBe(NO_FILL);

        await tabToAddRow(page, add);
        await expectAddRow(add, highlight);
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
      expect(highlight.background).not.toBe(NO_FILL);

      await add.hover();
      await expectAddRow(add, highlight);
      await page.mouse.down();
      await expectAddRow(add, highlight);
      await page.mouse.up();

      // The press opened the Add company form; close it and reopen the menu
      // from the keyboard for its focus state.
      const form = page.locator('[data-work-page="master-form"]');
      await expect(form).toBeVisible();
      await expect(
        form.getByRole("heading", { name: "Add company", exact: true }),
      ).toBeVisible();
      for (const label of [
        "Name",
        "Address",
        "Phone number 1",
        "Email",
        "Website",
        "GST number",
        "PAN number",
      ]) {
        await expect(form.getByLabel(label, { exact: true })).toBeVisible();
      }
      // A company keeps its phone list only, with no separate mobile field.
      await expect(
        form.getByLabel("Mobile number", { exact: true }),
      ).toHaveCount(0);
      await form.getByRole("button", { name: "Close", exact: true }).click();
      await expect(form).toBeHidden();

      await page.locator(".company-switcher:visible").focus();
      await page.keyboard.press("Enter");
      await expect(menu).toBeVisible();
      await tabToAddRow(page, add);
      await expectAddRow(add, highlight);
    });
  });
}
