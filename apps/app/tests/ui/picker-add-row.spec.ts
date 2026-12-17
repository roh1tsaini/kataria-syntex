import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import {
  NO_FILL,
  primaryColor,
  rowColors,
  rowStyle,
} from "./fixtures/row-colors";

/**
 * The picker's add row (design.md, Add rows in list menus): the Add "name" row
 * at the end of a choice list reads in the primary text at rest and takes the
 * same accent fill and accent text a highlighted option row shows, on hover,
 * press and keyboard focus, in both color modes on wide and phone. It keeps its
 * hairline divider while other rows sit above it and starts highlighted, on
 * the same colours, when it is the only row.
 */

/** The packing form and the customer field that can add a new name. */
async function openPackingForm(page: Page) {
  await page.goto("/packing");
  await page.getByRole("button", { name: "New packing", exact: true }).click();
  const form = page.locator('[data-work-page="packing-form"]');
  await expect(form).toBeVisible();
  return form;
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test(`the picker's add row matches a highlighted option row in ${colorScheme} mode`, async ({
      page,
    }) => {
      const form = await openPackingForm(page);
      const customer = form.getByRole("combobox", {
        name: "Customer",
        exact: true,
      });
      await customer.fill("Shah");

      const add = page.getByRole("option", { name: /^Add “Shah”/ });
      const option = page
        .getByRole("option")
        .filter({ hasText: "Shah Textiles" });
      await expect(add).toBeVisible();
      await expect(option).toBeVisible();

      // The first match is highlighted: that row is the reference.
      await expect(option).toHaveAttribute("data-highlighted", "");
      const highlight = await rowColors(option);
      expect(highlight.background).not.toBe(NO_FILL);

      // At rest the add row is an action in the primary text, with no fill,
      // and its plus icon follows the row's text.
      const rest = { background: NO_FILL, color: await primaryColor(add) };
      expect(await rowColors(add)).toEqual(rest);
      await expect(add.locator("svg")).toHaveAttribute("aria-hidden", "true");
      expect(await rowStyle(add.locator("svg"), "color")).toBe(rest.color);

      // With rows above it, the add row keeps the hairline drawn over it.
      expect(await rowStyle(add, "content", "::before")).toBe('""');

      // The pointer's hover, then the press under it, show the reference fill.
      await option.hover();
      await expect.poll(() => rowColors(option)).toEqual(highlight);
      await add.hover();
      await expect.poll(() => rowColors(add)).toEqual(highlight);
      await page.mouse.down();
      await expect.poll(() => rowColors(add)).toEqual(highlight);
      // Leave the row before releasing, so the press does not add a name.
      await page.mouse.move(0, 0);
      await page.mouse.up();
      await expect(add).toBeVisible();
      await expect.poll(() => rowColors(add)).toEqual(rest);

      // Arrow keys on the field reach the add row and highlight it.
      for (let step = 0; step < 3; step += 1) {
        if (await add.evaluate((row) => row.hasAttribute("data-highlighted")))
          break;
        await page.keyboard.press("ArrowDown");
      }
      await expect(add).toHaveAttribute("data-highlighted", "");
      await expect.poll(() => rowColors(add)).toEqual(highlight);

      // A name nobody carries leaves the add row alone in the list: it starts
      // highlighted, on the same colours, with no divider above it.
      await page.keyboard.press("Escape");
      await expect(add).toBeHidden();
      await customer.fill("A customer nobody carries");
      const only = page.getByRole("option", { name: /^Add “A customer/ });
      await expect(only).toHaveCount(1);
      await expect(only).toHaveAttribute("data-only-option", "true");
      await expect(only).toHaveAttribute("data-highlighted", "");
      await expect.poll(() => rowColors(only)).toEqual(highlight);
      expect(await rowStyle(only, "content", "::before")).toBe("none");
    });

    test(`the dye picker's add row follows the same recipe in ${colorScheme} mode`, async ({
      page,
      isMobile,
    }) => {
      // Only the phone island offers the typed name as its own row; the wide
      // dye list keeps the suggestions alone.
      test.skip(!isMobile, "The dye picker's add row exists only on phone.");
      await page.goto("/color-recipes");
      await page
        .getByRole("button", { name: "New recipe", exact: true })
        .click();
      const form = page.locator('[data-work-page="color-recipe-form"]');
      // A new recipe on phone starts with no ingredient cards: the first
      // ingredient comes from the Add button's row sheet.
      await form
        .getByRole("button", { name: "Add ingredient", exact: true })
        .click();
      const ingredient = page.getByRole("dialog", {
        name: "Add ingredient",
        exact: true,
      });
      await expect(ingredient).toBeVisible();
      await ingredient
        .getByRole("combobox", { name: "Dye / chemical", exact: true })
        .click();
      const sheet = page.getByRole("dialog", {
        name: "Dye / chemical",
        exact: true,
      });
      await expect(sheet).toBeVisible();
      const search = page.getByRole("combobox", {
        name: "Search dye / chemical",
        exact: true,
      });
      await search.fill("coralite bl");

      const add = sheet.getByRole("button", { name: /^Use “coralite bl”/ });
      const suggestion = page.getByRole("option").first();
      await expect(add).toBeVisible();
      const rest = { background: NO_FILL, color: await primaryColor(add) };
      expect(await rowColors(add)).toEqual(rest);

      await suggestion.hover();
      await expect(suggestion).toHaveAttribute("data-highlighted", "");
      const highlight = await rowColors(suggestion);
      expect(highlight.background).not.toBe(NO_FILL);

      // A touch leaves no fill behind; the press shows the reference fill.
      await add.hover();
      await expect.poll(() => rowColors(add)).toEqual(rest);
      await page.mouse.down();
      await expect.poll(() => rowColors(add)).toEqual(highlight);
      await page.mouse.move(0, 0);
      await page.mouse.up();
      await expect.poll(() => rowColors(add)).toEqual(rest);

      // One Tab from the search field lands on the add row, focused.
      await search.click();
      await page.keyboard.press("Tab");
      await expect(add).toBeFocused();
      await expect.poll(() => rowColors(add)).toEqual(highlight);
    });
  });
}
