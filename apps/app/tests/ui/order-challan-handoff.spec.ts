import { expect, test } from "./fixtures/app";

test("Make delivery challan on an order opens a challan holding that order", async ({
  page,
  sampleApi,
}) => {
  const result = (await (
    await sampleApi.request("/api/orders?company=test-company&status=open")
  ).json()) as {
    orders: {
      id: string;
      orderNo: string;
      partyName: string;
      status: string;
    }[];
  };
  const order = result.orders[0];
  if (!order) throw new Error("Expected open order");

  await page.goto(`/orders?task=detail:${order.id}`);
  const detail = page.locator('[data-work-page="order-details"]');
  await expect(detail).toBeVisible();

  const primaryDeliver = detail.getByRole("button", {
    name: "Make delivery challan",
    exact: true,
  });
  if (await primaryDeliver.isVisible().catch(() => false)) {
    await primaryDeliver.click();
  } else {
    await detail
      .getByRole("button", { name: "More order actions", exact: true })
      .click();
    await page
      .getByRole("menuitem", { name: "Make delivery challan", exact: true })
      .or(
        page
          .getByRole("dialog", { name: "More order actions", exact: true })
          .getByRole("button", {
            name: "Make delivery challan",
            exact: true,
          }),
      )
      .click();
  }

  await expect(page).toHaveURL(/\/challans/);
  const form = page.locator('[data-work-page="challan-form"]');
  await expect(form.locator(".dc-group-card").first()).toContainText(
    order.orderNo,
  );
});
