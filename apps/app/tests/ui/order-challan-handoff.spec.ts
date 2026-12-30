import { expect, test } from "./fixtures/app";

test("Make delivery challan on an order row opens a challan holding that row", async ({
  page,
  sampleApi,
}) => {
  const result = (await (
    await sampleApi.request("/api/orders?company=test-company&status=open")
  ).json()) as {
    orders: {
      id: string;
      number: number;
      partyName: string;
      lines: { id: string; status: string }[];
    }[];
  };
  const order = result.orders.find((item) =>
    item.lines.some((line) => line.status === "completed"),
  );
  if (!order) throw new Error("Expected mixed order");

  await page.goto(`/orders?task=detail:${order.id}`);
  const detail = page.locator('[data-work-page="order-details"]');
  await expect(detail).toBeVisible();

  // A completed row shows Reopen row and cannot be cancelled until reopened.
  const firstRow = detail.locator(".order-detail-row-card").nth(0);
  await firstRow
    .getByRole("button", { name: "More actions for row 1", exact: true })
    .click();
  await expect(
    page
      .getByRole("menuitem", { name: "Reopen row", exact: true })
      .or(page.getByRole("button", { name: "Reopen row", exact: true }))
      // On a PC the row behind the menu has the same button.
      .first(),
  ).toBeVisible();
  await expect(
    page
      .getByRole("menuitem", { name: "Cancel row", exact: true })
      .or(page.getByRole("button", { name: "Cancel row", exact: true })),
  ).toHaveCount(0);
  await page
    .getByRole("menuitem", { name: "Make delivery challan", exact: true })
    .or(
      page.getByRole("button", { name: "Make delivery challan", exact: true }),
    )
    .click();
  // The challan opens already holding that order row.
  await expect(page).toHaveURL(/\/challans/);
  const form = page.locator('[data-work-page="challan-form"]');
  await expect(form.locator(".dc-group-card").first()).toContainText(
    `ORD-${order.number}`,
  );
});
