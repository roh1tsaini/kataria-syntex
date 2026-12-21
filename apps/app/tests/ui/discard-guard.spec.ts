import { expect, test } from "./fixtures/app";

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
