import type { Page } from "@playwright/test";
import { expect, test, showDetails } from "./fixtures/app";

/** What Select all picks up, the way Ctrl+A does. */
const selectAll = (page: Page) =>
  page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    document.execCommand("selectAll");
    const picked = getSelection()?.toString().trim() ?? "";
    getSelection()?.removeAllRanges();
    return picked;
  });

test("Select all picks up nothing on the lists", async ({ page }) => {
  for (const path of [
    "/masters",
    "/orders",
    "/challans",
    "/job-work",
    "/logs",
  ]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(await selectAll(page), path).toBe("");
  }
});

test("typed text and an opened record's values can still be copied", async ({
  page,
}) => {
  await page.goto("/challans");
  const search = page.getByRole("searchbox").first();
  if (await search.isVisible()) {
    await search.fill("DC1");
    await search.selectText();
    expect(
      await search.evaluate((node: HTMLInputElement) =>
        node.value.slice(node.selectionStart ?? 0, node.selectionEnd ?? 0),
      ),
    ).toBe("DC1");
    await search.fill("");
  }
  await page.getByRole("button", { name: /^Details for DC1-1/ }).click();
  const detail = page.locator('[data-work-page="challan-detail"]');
  await expect(detail).toBeVisible();
  await showDetails(detail);
  const picked = await selectAll(page);
  expect(picked).toContain("DC1-1");
  expect(picked).not.toContain("Edit");
  expect(picked).not.toContain("Total net");
});
