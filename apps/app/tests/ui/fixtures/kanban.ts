import type { Page } from "@playwright/test";

/**
 * Picks `view` beside Filter. List and Board sit on the page on phone too, so
 * one tap switches the register without opening the filter sheet.
 */
export async function switchView(page: Page, view: "Board" | "List") {
  await page.getByRole("button", { name: view, exact: true }).click();
}

/**
 * One board column, by its heading name. Phone shows a single column behind
 * the tab strip, so there the column is the matching tab panel.
 */
export async function openColumn(
  page: Page,
  isMobile: boolean,
  boardName: string,
  name: string,
) {
  const board = page.getByRole("region", { name: boardName, exact: true });
  if (isMobile) {
    await page.getByRole("tab", { name: new RegExp(`^${name}\\b`) }).click();
    return board.getByRole("tabpanel", { name, exact: true });
  }
  return board.getByRole("region", { name, exact: true });
}
