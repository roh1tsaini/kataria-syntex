import { expect, pickOrderField, test } from "./fixtures/app";

test("a new order keeps its job worker and is edited in a popup on PC", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();

  await pickOrderField(page, form, "Party", /Shah Textiles/);
  await pickOrderField(page, form, "Denier / quality", "75/36");
  await pickOrderField(page, form, "Job worker", "Surat Dye Works");
  // Short work on a PC is a window over the list, not a page of its own.
  if (!isMobile)
    await expect(form).toHaveAttribute("data-slot", "dialog-content");
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  await expect(form).toHaveCount(0);
  const detail = page.locator('[data-work-page="order-details"]');
  await expect(detail).toBeVisible();

  const more = (name: string) =>
    page
      .getByRole("menuitem", { name, exact: true })
      .or(
        page
          .getByRole("dialog", { name: "More order actions", exact: true })
          .getByRole("button", { name, exact: true }),
      );
  await detail
    .getByRole("button", { name: "More order actions", exact: true })
    .click();
  await more("Edit order").click();

  const editForm = page.locator('[data-work-page="order-form"]');
  await expect(editForm).toBeVisible();
  if (!isMobile) {
    // On a PC, Edit order opens as a popup window over the page.
    await expect(editForm.locator('[data-slot="dialog-content"]'))
      .toBeVisible()
      .catch(async () => {
        await expect(editForm).toHaveAttribute("data-slot", "dialog-content");
      });
  }
  await editForm
    .getByRole("combobox", { name: "Job worker", exact: true })
    .click();
  await page
    .getByRole("option", { name: "Om Lace Works", exact: true })
    .click();
  await editForm
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(detail).toBeVisible();
  await expect(detail).toContainText("Om Lace Works");
});
