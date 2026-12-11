import type { Page } from "@playwright/test";

/**
 * Picks `view` beside Filter. List and Board sit on the page on phone too, so
 * one tap switches the register without opening the filter sheet.
 */
export async function switchView(page: Page, view: "Board" | "List") {
  await page.getByRole("button", { name: view, exact: true }).click();
}
