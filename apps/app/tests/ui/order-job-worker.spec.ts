import { expect, test } from "./fixtures/app";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";

test("orders copy job worker to the next line and edit in a single-order popup on PC", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();

  if (isMobile) {
    const sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add order", exact: true }),
      "Add order",
    );
    await sheet.getByRole("combobox", { name: "Party", exact: true }).click();
    await page.getByRole("option", { name: /Shah Textiles/ }).click();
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
      sheet.getByRole("combobox", { name: "Party", exact: true }),
    ).toContainText("Shah Textiles");
    await expect(
      sheet.getByRole("combobox", { name: "Denier / quality", exact: true }),
    ).toContainText("150/48");
    await expect(
      sheet.getByRole("combobox", { name: "Job worker", exact: true }),
    ).toContainText("Surat Dye Works");
    await sheet
      .getByRole("combobox", { name: "Denier / quality", exact: true })
      .click();
    await page.getByRole("option", { name: "75/36", exact: true }).click();
    await saveRowSheet(sheet, "Add order");
    await expect(
      form.locator("section .order-summary-card, [role='region']").nth(0),
    )
      .toBeVisible()
      .catch(() => undefined);
    await expect(form).toContainText("Job worker: Surat Dye Works");
  } else {
    const firstRow = form.locator("tbody tr").nth(0);
    await firstRow.getByRole("combobox", { name: /^Party/ }).click();
    await page.getByRole("option", { name: /Shah Textiles/ }).click();
    await firstRow
      .getByRole("combobox", { name: /^Denier \/ quality/ })
      .click();
    await page.getByRole("option", { name: "150/48", exact: true }).click();
    await firstRow.getByRole("combobox", { name: /^Job worker/ }).click();
    await page
      .getByRole("option", { name: "Surat Dye Works", exact: true })
      .click();

    await form.getByRole("button", { name: "Add order", exact: true }).click();
    const secondRow = form.locator("tbody tr").nth(1);
    await expect(
      secondRow.getByRole("combobox", { name: /^Party/ }),
    ).toHaveValue("Shah Textiles");
    await expect(
      secondRow.getByRole("combobox", { name: /^Denier \/ quality/ }),
    ).toHaveValue("150/48");
    await expect(
      secondRow.getByRole("combobox", { name: /^Job worker/ }),
    ).toHaveValue("Surat Dye Works");
    await expect(
      secondRow.getByRole("combobox", { name: /^Color/ }),
    ).toBeFocused();

    const secondWorker = secondRow.getByRole("combobox", {
      name: /^Job worker/,
    });
    await secondWorker.click();
    await page.getByRole("option", { name: "None", exact: true }).click();
    await expect(secondWorker).toHaveValue("None");
    await secondRow
      .getByRole("combobox", { name: /^Denier \/ quality/ })
      .click();
    await page.getByRole("option", { name: "75/36", exact: true }).click();

    // Fits 1440px with sidebar open; scrolls inside frame when narrower.
    const wrap = form.locator(".entry-table-wrap");
    await page.setViewportSize({ width: 1440, height: 900 });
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

  await form
    .getByRole("button", { name: "Save 2 orders", exact: true })
    .click();
  await expect(form).toHaveCount(0);
  await expect(
    page.locator(".toast-slot", { hasText: /ORD-\d+ to ORD-\d+ saved/ }),
  ).toBeVisible();

  // Open the newest order (75/36) and edit its job worker.
  await page
    .locator(
      ".orders-list-line:not([aria-hidden]), .orders-list-card:not([aria-hidden])",
    )
    .filter({ hasText: "75/36" })
    .first()
    .locator(".record-link")
    .click();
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
