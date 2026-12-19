import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import {
  NO_FILL,
  primaryColor,
  rowColors,
  rowStyle,
} from "./fixtures/row-colors";

/**
 * The staff edit form's work role list (design.md, Add rows in list menus):
 * its Add work role row carries a Plus icon, reads in the menu's primary text
 * at rest and takes the same accent fill and accent text a highlighted role
 * row shows, on hover, press and keyboard focus, in both color modes on wide
 * and phone. Registration is Telegram-only, so the form opens from an
 * existing staff row's Edit staff action.
 */

const packing = "11111111-1111-4111-8111-111111111111";

/** The staff edit form's work role list, as a wide popup or a phone sheet. */
async function openRoleList(page: Page) {
  await page.goto("/settings?section=security");
  await page.getByRole("button", { name: /Packing operator/ }).click();
  const detail = page.locator('[data-work-page="staff-detail"]');
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Edit staff", exact: true }).click();
  await expect(page.locator('[data-work-page="staff-form"]')).toBeVisible();
  await page.getByRole("combobox", { name: "Work role", exact: true }).click();
  const list = page.locator('[data-slot="select-content"]');
  await expect(list).toBeVisible();
  return list;
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test(`the staff form's Add work role row matches a highlighted role row in ${colorScheme} mode`, async ({
      page,
    }) => {
      const list = await openRoleList(page);
      const add = list.getByRole("option", { name: /Add work role/ });
      await expect(add).toBeVisible();

      // The wide popup opens with no highlighted option, because it hangs
      // from the trigger's own box instead of laying a row over it. One
      // ArrowDown reaches a role row on either form factor: that row is the
      // reference every add-row state has to match.
      await page.keyboard.press("ArrowDown");
      const reference = list.locator('[role="option"][data-highlighted]');
      await expect(reference).toHaveCount(1);
      const highlight = await rowColors(reference.first());
      expect(highlight.background).not.toBe(NO_FILL);

      // At rest the add row is an action in the menu's primary text, with no
      // fill, and its plus icon follows the row's text.
      const rest = { background: NO_FILL, color: await primaryColor(add) };
      expect(await rowColors(add)).toEqual(rest);
      expect(await rowStyle(add.locator("svg"), "color")).toBe(rest.color);
      await expect(add.locator("svg")).toHaveAttribute("aria-hidden", "true");

      // Picking a role still shows that role's name alone in the trigger, so
      // the icon on the add row never reaches the selected value.
      await list
        .getByRole("option", { name: "Stock viewer", exact: true })
        .click();
      const trigger = page.getByRole("combobox", {
        name: "Work role",
        exact: true,
      });
      await expect(trigger.locator('[data-slot="select-value"]')).toHaveText(
        "Stock viewer",
      );
      await expect(list).toBeHidden();

      // Reopened from the keyboard, the list highlights the chosen role: the
      // reference again.
      await trigger.focus();
      await page.keyboard.press("Enter");
      await expect(list).toBeVisible();
      const selected = list.getByRole("option", {
        name: "Stock viewer",
        exact: true,
      });
      await expect(selected).toHaveAttribute("data-highlighted", "");
      await expect.poll(() => rowColors(selected)).toEqual(highlight);

      // Arrow keys walk the list; the add row takes the same highlight.
      for (let step = 0; step < 3; step += 1) {
        if (await add.evaluate((row) => row.hasAttribute("data-highlighted")))
          break;
        await page.keyboard.press("ArrowDown");
      }
      await expect(add).toHaveAttribute("data-highlighted", "");
      await expect.poll(() => rowColors(add)).toEqual(highlight);

      // So does the pointer's hover, then the press under it.
      await selected.hover();
      await expect.poll(() => rowColors(selected)).toEqual(highlight);
      await add.hover();
      await expect.poll(() => rowColors(add)).toEqual(highlight);
      await page.mouse.down();
      await expect.poll(() => rowColors(add)).toEqual(highlight);
      // Leave the row before releasing, so the press does not pick it.
      await page.mouse.move(0, 0);
      await page.mouse.up();
      await expect(list).toBeVisible();
      await expect.poll(() => rowColors(add)).toEqual(rest);

      // The row still opens a new work role when it is picked.
      await add.click();
      await expect(page.locator('[data-work-page="work-role"]')).toBeVisible();
      await expect(page).toHaveURL(
        (url) =>
          url.searchParams.get("task") ===
          `staff-detail:${packing},staff-edit:${packing},role-new`,
      );
    });
  });
}
