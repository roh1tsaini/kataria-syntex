import { expect, newOrder, test } from "./fixtures/app";

test("order form closes cleanly when unchanged and confirms discard after edits", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();

  // Unchanged form leaves at once without prompting.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  const discardDialog = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toHaveCount(0);

  // Reopen, enter an order, and verify keep-editing vs discard choices.
  await newOrder(page, "40");
  const entered = isMobile
    ? form.getByText(/40 cones/).first()
    : form.getByRole("textbox", { name: /^Cones/ }).first();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(discardDialog).toBeVisible();

  await discardDialog
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toBeVisible();
  if (isMobile) await expect(entered).toBeVisible();
  else await expect(entered).toHaveValue("40");

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(discardDialog).toBeVisible();
  await discardDialog
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toHaveCount(0);
});
