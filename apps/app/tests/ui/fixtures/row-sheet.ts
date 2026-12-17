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

/**
 * Where a row's fields live: the phone island opened from `editName`
 * (such as "Edit portion 2"), or the page form itself on wide layouts.
 * On phone every committed row is a summary card that opens the island,
 * so no row stays inline on the page form, not even the first one.
 */
export async function rowFields(
  page: Page,
  form: Locator,
  isMobile: boolean,
  editName: string,
) {
  if (!isMobile) return form;
  return openRowSheet(
    page,
    form.getByRole("button", { name: editName, exact: true }),
    editName,
  );
}
