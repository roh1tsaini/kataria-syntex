import type { Page } from "@playwright/test";

/**
 * Picks `option` from the combobox labelled `field`. A string picks the option
 * whose whole text matches; a RegExp picks the first option it matches, which
 * suits an option named after a record number.
 */
export async function choose(
  page: Page,
  field: string,
  option: string | RegExp,
) {
  await page.getByRole("combobox", { name: field, exact: true }).click();
  await page
    .getByRole("option", { name: option, exact: typeof option === "string" })
    .click();
}
