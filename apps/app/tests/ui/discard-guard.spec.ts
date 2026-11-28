import { expect, test } from "./fixtures/app";
import { openOrderDetails } from "./fixtures/order-form";

test("receipt form closes cleanly when unchanged and confirms discard after edits", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = page.locator('[data-work-page="receipt"]');
  await expect(form).toBeVisible();

  // Unchanged form leaves at once without prompting.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  const discardDialog = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toHaveCount(0);

  // Reopen, edit a field, and verify keep-editing vs discard choices.
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  await expect(form).toBeVisible();
  const netWeight = form.getByLabel("Net weight", { exact: false });
  await netWeight.fill("15.5");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(discardDialog).toBeVisible();

  await discardDialog
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toBeVisible();
  await expect(netWeight).toHaveValue("15.5");

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(discardDialog).toBeVisible();
  await discardDialog
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toHaveCount(0);
});

test("order form closes cleanly when unchanged and confirms discard after edits", async ({
  page,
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

  // Reopen, edit Notes, and verify keep-editing vs discard choices.
  await page.getByRole("button", { name: "New order", exact: true }).click();
  await expect(form).toBeVisible();
  await openOrderDetails(form);
  const notes = form.getByLabel("Notes", { exact: true });
  await notes.fill("Urgent dispatch");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(discardDialog).toBeVisible();

  await discardDialog
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toBeVisible();
  await expect(notes).toHaveValue("Urgent dispatch");

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(discardDialog).toBeVisible();
  await discardDialog
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toHaveCount(0);
});

test("staff edit form resets baseline to loaded record and guards unsaved edits", async ({
  page,
}) => {
  await page.goto("/settings?section=security");
  await page.getByRole("button", { name: /Packing operator/ }).click();
  const detail = page.locator('[data-work-page="staff-detail"]');
  await expect(detail).toBeVisible();

  await detail.getByRole("button", { name: "Edit staff", exact: true }).click();
  const form = page.locator('[data-work-page="staff-form"]');
  await expect(form).toBeVisible();
  const nameInput = form.getByLabel("Name", { exact: true });
  await expect(nameInput).toHaveValue("Packing operator");

  // Unchanged edit closes at once without prompting.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  const discardDialog = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toHaveCount(0);
  await expect(detail).toBeVisible();

  // Editing Name triggers discard confirmation on Back.
  await detail.getByRole("button", { name: "Edit staff", exact: true }).click();
  await expect(form).toBeVisible();
  await nameInput.fill("Packing lead");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(discardDialog).toBeVisible();

  await discardDialog
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toBeVisible();
  await expect(nameInput).toHaveValue("Packing lead");

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(discardDialog).toBeVisible();
  await discardDialog
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toHaveCount(0);
  await expect(detail).toBeVisible();
});

test("work role form guards unsaved permission changes", async ({ page }) => {
  await page.goto("/settings?section=security");
  await page
    .locator(".settings-list-row", { hasText: "Stock viewer" })
    .getByRole("button", { name: "Edit role", exact: true })
    .click();
  const form = page.locator('[data-work-page="work-role"]');
  await expect(form).toBeVisible();
  await expect(form.getByLabel("Role name", { exact: true })).toHaveValue(
    "Stock viewer",
  );

  await page.getByRole("button", { name: "Back", exact: true }).click();
  const discardDialog = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toHaveCount(0);

  await page
    .locator(".settings-list-row", { hasText: "Stock viewer" })
    .getByRole("button", { name: "Edit role", exact: true })
    .click();
  await expect(form).toBeVisible();
  const ordersView = form.getByLabel("View orders", { exact: true });
  await ordersView.check();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(discardDialog).toBeVisible();

  await discardDialog
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toBeVisible();
  await expect(ordersView).toBeChecked();

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(discardDialog).toBeVisible();
  await discardDialog
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toHaveCount(0);
});
