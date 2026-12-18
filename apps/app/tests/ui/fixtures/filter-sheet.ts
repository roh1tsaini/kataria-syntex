import type { Page } from "@playwright/test";

/**
 * The phone filter sheet opens from the floating Filter / Sort circle beside
 * the bottom-left Search circle and closes from its top bar, so there is no
 * bottom Done button. The sheet is titled after its trigger: "Filter and sort"
 * for a register with filter fields, "Sort" for one that only sorts. Prefer a
 * visible Done for any surface that still has one.
 */
export async function closeFilterSheet(page: Page) {
  const done = page.getByRole("button", { name: "Done", exact: true });
  if (await done.isVisible()) {
    await done.click();
    return;
  }
  for (const name of ["Filter and sort", "Sort"]) {
    const close = page
      .getByRole("dialog", { name, exact: true })
      .getByRole("button", { name: "Close", exact: true });
    if (await close.isVisible()) {
      await close.click();
      return;
    }
  }
  await page.keyboard.press("Escape");
}
