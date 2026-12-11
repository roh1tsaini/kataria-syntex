import { expect, type Page } from "@playwright/test";

/** Opens the page named `name` from the new-work-tab launcher. */
export async function openTab(page: Page, name: string) {
  await page.getByRole("button", { name: "New work tab", exact: true }).click();
  const launcher = page.getByRole("menu", { name: "New work tab pages" });
  await expect(launcher).toBeVisible();
  await launcher.getByRole("menuitem", { name, exact: true }).click();
  await expect(launcher).toBeHidden();
}
