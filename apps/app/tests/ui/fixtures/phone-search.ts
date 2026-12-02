import { expect, type Locator, type Page } from "@playwright/test";

/** True at the phone width that moves a page's search into the bottom bar. */
export function isPhonePage(page: Page) {
  return (page.viewportSize()?.width ?? 1440) < 768;
}

/** The bottom-left circle that owns every phone page search. */
function searchCircle(page: Page) {
  return page.locator(".mobile-search-circle:visible").first();
}

/** The bar's detached X, the phone's own way out of a page search. */
function cancelSearch(page: Page) {
  return page
    .locator(".phone-page-search-bar")
    .getByRole("button", { name: "Cancel search", exact: true });
}

/**
 * The control that carries a page's own search: the field on wide, and the
 * bottom-left circle on phone, where the field only exists while the bar is
 * open. Use it to assert the search is still available without opening it.
 */
export function pageSearchControl(page: Page, search: Locator) {
  return isPhonePage(page) ? searchCircle(page) : search;
}

/**
 * Phone keeps a page's own search in the shell's bottom bar, so the field a
 * test finds by its accessible name only exists once the bottom-left circle is
 * tapped. Returns the field, opening the bar when it is still folded away.
 */
export async function openRegisterSearch(page: Page, search: Locator) {
  if (await search.isVisible()) return search;
  await searchCircle(page).click();
  await expect(search).toBeVisible();
  return search;
}

/** Fills a page search, opening the phone bottom bar when it is folded away. */
export async function fillRegisterSearch(
  page: Page,
  search: Locator,
  text: string,
) {
  const field = await openRegisterSearch(page, search);
  await field.fill(text);
  return field;
}

/**
 * Clears a page search from the control a person uses: the bar's own Cancel
 * search on phone, which also folds the bar away, and Clear search on wide.
 */
export async function clearRegisterSearch(page: Page, search: Locator) {
  if (!isPhonePage(page)) {
    await page
      .getByRole("button", { name: "Clear search", exact: true })
      .click();
    await expect(search).toHaveValue("");
    return;
  }
  const cancel = cancelSearch(page);
  if (!(await cancel.isVisible())) await searchCircle(page).click();
  await cancel.click();
  await expect(cancel).toHaveCount(0);
}

/**
 * A phone user who typed a page search and then opened a work page comes back
 * to a filled circle with the bar folded away, so the saved filter is only one
 * tap from being read or changed.
 */
export async function reopenRegisterSearch(page: Page, search: Locator) {
  await searchCircle(page).click();
  return openRegisterSearch(page, search);
}
