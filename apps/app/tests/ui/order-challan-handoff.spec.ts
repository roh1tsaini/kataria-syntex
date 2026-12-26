import { expect, test } from "./fixtures/app";

test("Make delivery challan from an order row keeps row handoff URL", async ({
  page,
  demoApi,
}) => {
  const result = (await (
    await demoApi.request("/api/orders?company=demo-company&status=open")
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
      .or(page.getByRole("button", { name: "Reopen row", exact: true })),
  ).toBeVisible();
  await expect(
    page
      .getByRole("menuitem", { name: "Cancel row", exact: true })
      .or(page.getByRole("button", { name: "Cancel row", exact: true })),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  await firstRow
    .getByRole("button", { name: "More actions for row 1", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Make delivery challan", exact: true })
    .or(
      page.getByRole("button", { name: "Make delivery challan", exact: true }),
    )
    .click();
  await expect(page).toHaveURL(/\/challans/);
});
