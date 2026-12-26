import { expect, test } from "./fixtures/app";

test("Make challan keeps the order while the form is still loading", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const result = (await (
    await demoApi.request("/api/orders?company=demo-company&status=in_progress")
  ).json()) as { orders: { id: string; number: number; partyName: string }[] };
  const [order] = result.orders;
  // Hold the lazy form back so the address is cleaned before it mounts.
  await page.route(/challan-form[^/]*\.js/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue();
  });
  await page.goto(`/orders?task=detail:${order.id}`);
  const detail = page.locator('[data-work-page="order-details"]');

  // A completed item must be reopened before it can be cancelled.
  if (isMobile) {
    const completedItem = detail.locator(".job-batch").nth(0);
    await expect(
      completedItem.getByRole("button", { name: "Reopen", exact: true }),
    ).toBeVisible();
    await expect(
      completedItem.getByRole("button", { name: "Cancel", exact: true }),
    ).toHaveCount(0);
  } else {
    await detail
      .getByRole("button", { name: "More actions for item 1", exact: true })
      .click();
    await expect(
      page.getByRole("menuitem", { name: "Reopen", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Cancel", exact: true }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
  }

  await detail
    .getByRole("button", { name: "Make challan", exact: true })
    .click();
  await expect(page).toHaveURL(/\/challans/);
  await expect(page).not.toHaveURL(/orderId=/);
  const party = page.getByRole("combobox", { name: "Party", exact: true });
  const linked = page.getByRole("combobox", { name: "Order", exact: true });
  const text = (node: HTMLElement) =>
    node instanceof HTMLInputElement ? node.value : (node.textContent ?? "");
  await expect.poll(() => party.evaluate(text)).toContain(order.partyName);
  await expect
    .poll(() => linked.evaluate(text))
    .toContain(`ORD-${order.number}`);
});
