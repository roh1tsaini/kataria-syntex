import type { Page } from "@playwright/test";
import { expect, phoneLayout, test } from "./fixtures/app";

const view = (page: Page, id: string) =>
  page.locator(`[data-work-page="${id}"]`);
const expand = (page: Page) =>
  page.getByRole("button", { name: "Expand to full page", exact: true });
const collapse = (page: Page) =>
  page.getByRole("button", { name: "Collapse to window", exact: true });

async function openOrder(page: Page) {
  await page.goto("/orders");
  await page
    .getByRole("button", { name: /^Details for ORD-/ })
    .first()
    .click();
  await expect(view(page, "order-details")).toBeVisible();
}

for (const reducedMotion of ["reduce", "no-preference"] as const)
  test(`a record window expands to a page and collapses again (${reducedMotion})`, async ({
    page,
  }) => {
    test.skip(phoneLayout(page), "A phone always uses the whole screen");
    await page.emulateMedia({ reducedMotion });
    await openOrder(page);
    const order = view(page, "order-details");
    const scrim = page.locator('[data-slot="dialog-overlay"]');
    const window = await order.boundingBox();
    await expect(scrim).toHaveCount(1);

    await expand(page).click();
    await expect(scrim).toHaveCount(0);
    await expect(collapse(page)).toBeFocused();
    await expect(page.locator("html")).not.toHaveAttribute("data-view-morph");
    // It is a page in the app: the list is away, the sidebar is in reach.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(
      page.getByRole("searchbox", { name: "Search orders" }),
    ).toBeHidden();
    await expect(
      order.getByRole("button", { name: "Back", exact: true }),
    ).toBeVisible();
    expect((await order.boundingBox())?.width).toBeGreaterThan(
      window?.width ?? 0,
    );

    await collapse(page).click();
    await expect(scrim).toHaveCount(1);
    await expect(expand(page)).toBeFocused();
    await expect(page.locator("html")).not.toHaveAttribute("data-view-morph");
    await expect
      .poll(async () => (await order.boundingBox())?.width)
      .toBe(window?.width);
    // The list is back in view behind the window.
    await expect(page.locator(".register-table-scroll")).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(order).toHaveCount(0);
  });

test("Back from an expanded record returns to the list, and the next one is a window", async ({
  page,
}) => {
  test.skip(phoneLayout(page), "A phone always uses the whole screen");
  await openOrder(page);
  await expand(page).click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(view(page, "order-details")).toHaveCount(0);
  await expect(
    page.getByRole("searchbox", { name: "Search orders" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /^Details for ORD-/ })
    .first()
    .click();
  await expect(expand(page)).toBeVisible();
});

test("only a record to read can be expanded", async ({ page }) => {
  await page.goto("/orders?task=new");
  await expect(view(page, "order-form")).toBeVisible();
  await expect(expand(page)).toHaveCount(0);
  await page.goto("/settings?section=orders");
  await expect(page.getByLabel("Prefix", { exact: true })).toBeVisible();
  await expect(expand(page)).toHaveCount(0);
  if (!phoneLayout(page)) return;
  await openOrder(page);
  await expect(expand(page)).toHaveCount(0);
  await expect(collapse(page)).toHaveCount(0);
});
