import { expect, test } from "./fixtures/app";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: order rows carry an optional job worker`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/orders");
    await page.getByRole("button", { name: "New order", exact: true }).click();
    const form = page.locator('[data-work-page="order-form"]');
    await form.getByRole("combobox", { name: "Party", exact: true }).click();
    await page.getByRole("option", { name: /Shah Textiles/ }).click();

    if (isMobile) {
      let sheet = await openRowSheet(
        page,
        form.getByRole("button", { name: "Add item", exact: true }),
        "Add item",
      );
      await sheet
        .getByRole("combobox", { name: "Job worker", exact: true })
        .click();
      await page
        .getByRole("option", { name: "Surat Dye Works", exact: true })
        .click();
      await sheet
        .getByRole("combobox", { name: "Denier / quality", exact: true })
        .click();
      await page.getByRole("option", { name: "150/48", exact: true }).click();
      await sheet
        .getByRole("button", { name: "Add & next", exact: true })
        .click();
      await expect(
        sheet.getByRole("combobox", { name: "Job worker", exact: true }),
      ).toContainText("Surat Dye Works");
      await sheet
        .getByRole("combobox", { name: "Denier / quality", exact: true })
        .click();
      await page.getByRole("option", { name: "75/36", exact: true }).click();
      await saveRowSheet(sheet, "Add item");
      await expect(
        form.getByRole("region", { name: "Item 1", exact: true }),
      ).toContainText("Job worker: Surat Dye Works");
      await expect(
        form.getByRole("region", { name: "Item 2", exact: true }),
      ).toContainText("Job worker: Surat Dye Works");
    } else {
      const first = form
        .getByRole("row", { name: "Item 1", exact: true })
        .getByRole("combobox", { name: "Job worker", exact: true });
      await first.click();
      await page
        .getByRole("option", { name: "Surat Dye Works", exact: true })
        .click();
      await form
        .getByRole("row", { name: "Item 1", exact: true })
        .getByRole("combobox", { name: "Denier / quality", exact: true })
        .click();
      await page.getByRole("option", { name: "150/48", exact: true }).click();
      await form.getByRole("button", { name: "Add item", exact: true }).click();
      const second = form
        .getByRole("row", { name: "Item 2", exact: true })
        .getByRole("combobox", { name: "Job worker", exact: true });
      await expect(second).toHaveValue("Surat Dye Works");
      await second.click();
      await page.getByRole("option", { name: "None", exact: true }).click();
      await expect(second).toHaveValue("None");
      await form
        .getByRole("row", { name: "Item 2", exact: true })
        .getByRole("combobox", { name: "Denier / quality", exact: true })
        .click();
      await page.getByRole("option", { name: "75/36", exact: true }).click();
      const wrap = form.locator(".entry-table-wrap");
      expect(
        await wrap.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      ).toBe(true);
      await page.setViewportSize({ width: 1280, height: 900 });
      expect(
        await wrap.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      ).toBe(true);
      await page.setViewportSize({ width: 768, height: 900 });
      expect(
        await wrap.evaluate((node) => node.scrollWidth > node.clientWidth),
      ).toBe(true);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await page.setViewportSize({ width: 1440, height: 900 });
    }

    await form.getByRole("button", { name: "Save order", exact: true }).click();
    const detail = page.locator('[data-work-page="order-details"]');
    await expect(detail).toBeVisible();
    const firstItem = isMobile
      ? detail.locator(".job-batch").nth(0)
      : detail.locator(".order-details-items-table tbody tr").nth(0);
    const secondItem = isMobile
      ? detail.locator(".job-batch").nth(1)
      : detail.locator(".order-details-items-table tbody tr").nth(1);
    if (isMobile) {
      await expect(firstItem).toContainText("Job worker");
      await expect(firstItem).toContainText("Surat Dye Works");
      await expect(secondItem).toContainText("Job worker");
      await expect(secondItem).toContainText("Not set");
    } else {
      await expect(
        detail.locator(".order-details-items-table thead"),
      ).toContainText("Job worker");
      await expect(firstItem).toContainText("Surat Dye Works");
      await expect(secondItem).toContainText("Not set");
    }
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
    if (isMobile) {
      const sheet = await openRowSheet(
        page,
        editForm.getByRole("button", { name: "Edit item 2", exact: true }),
        "Edit item 2",
      );
      await sheet
        .getByRole("combobox", { name: "Job worker", exact: true })
        .click();
      await page
        .getByRole("option", { name: "Om Lace Works", exact: true })
        .click();
      await saveRowSheet(sheet, "Save changes");
    } else {
      await editForm
        .getByRole("row", { name: "Item 2", exact: true })
        .getByRole("combobox", { name: "Job worker", exact: true })
        .click();
      await page
        .getByRole("option", { name: "Om Lace Works", exact: true })
        .click();
    }
    await editForm
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(detail).toBeVisible();
    await expect(
      isMobile
        ? detail.locator(".job-batch").nth(1)
        : detail.locator(".order-details-items-table tbody tr").nth(1),
    ).toContainText("Om Lace Works");
    await detail
      .getByRole("button", { name: "More order actions", exact: true })
      .click();
    await more("Change history").click();
    const history = page.locator('[data-work-page="order-history"]');
    const edited = history.getByRole("listitem").filter({
      has: page.getByText("Version 2", { exact: true }),
    });
    await expect(edited).toContainText("Item 2 job worker");
    await expect(edited).toContainText("Om Lace Works");
  });
}
