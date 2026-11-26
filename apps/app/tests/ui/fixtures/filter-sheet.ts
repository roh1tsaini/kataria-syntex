import type { Page } from "@playwright/test";

/**
 * The phone filter sheet closes from its top bar, so there is no bottom Done
 * button. Prefer a visible Done for any surface that still has one.
 */
export async function closeFilterSheet(page: Page) {
  const done = page.getByRole("button", { name: "Done", exact: true });
  if (await done.isVisible()) {
    await done.click();
    return;
  }
  const close = page
    .getByRole("dialog", { name: "Filter and sort", exact: true })
    .getByRole("button", { name: "Close", exact: true });
  if (await close.isVisible()) {
    await close.click();
    return;
  }
  await page.keyboard.press("Escape");
}
