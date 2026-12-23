import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Phone work forms show each row as a summary card and edit it in a bottom
 * island. Activates `trigger` (a row's Edit or the form's Add button) and
 * returns the island titled `title`.
 */
export async function openRowSheet(
  page: Page,
  trigger: Locator,
  title: string,
) {
  await trigger.click();
  const sheet = page.getByRole("dialog", { name: title, exact: true });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Commits the open row island with its primary action and waits for it to close. */
export async function saveRowSheet(sheet: Locator, action: string) {
  await sheet.getByRole("button", { name: action, exact: true }).click();
  await expect(sheet).toBeHidden();
}
