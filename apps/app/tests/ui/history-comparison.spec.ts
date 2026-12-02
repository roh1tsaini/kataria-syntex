import {
  test,
  expect,
  newReceipt,
  openReceiptEdit,
  openReceiptHistory,
  receiptDetailPage,
  receiptRows,
  searchAndSettle,
} from "./fixtures/app";

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: history comparison layout and restore`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    const form = await newReceipt(page, "<b>escaped</b>");
    await form
      .getByRole("button", { name: "Save receipt", exact: true })
      .click();
    // The field narrows the register on wide; phone keeps every row and reads
    // the new receipt by its own lot text, which is the row a person taps.
    const found = await searchAndSettle(
      page,
      page.getByRole("searchbox", { name: "Search raw material entries" }),
      receiptRows(page),
      "<b>escaped</b>",
    );
    const row = found.filter({ hasText: "<b>escaped</b>" });
    await openReceiptEdit(page, row);
    const edit = page.locator(`[data-work-page="receipt"]`);
    await edit.getByLabel("Net weight", { exact: false }).fill("15");
    await edit.getByRole("button", { name: "Save changes" }).click();
    // The save returns to the detail page, so step back to the register.
    await expect(edit).toBeHidden();
    await expect(receiptDetailPage(page)).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(receiptDetailPage(page)).toBeHidden();
    await openReceiptHistory(page, row);
    const history = page.locator(`[data-work-page="receipt-history"]`);

    const editVersion = history.getByRole("listitem").filter({
      has: page.getByText("Version 2", { exact: true }),
    });
    const createdVersion = history.getByRole("listitem").filter({
      has: page.getByText("Version 1", { exact: true }),
    });

    // Newest version starts open; older versions start collapsed.
    await expect(
      editVersion.getByRole("button", { name: "Hide details" }),
    ).toHaveAttribute("aria-expanded", "true");
    await expect(
      createdVersion.getByRole("button", { name: "Show details" }),
    ).toHaveAttribute("aria-expanded", "false");

    const comparison = editVersion.locator(".history-diff");
    await expect(comparison.locator(".history-diff-before")).toContainText(
      "12.345 kg",
    );
    await expect(comparison.locator(".history-diff-after")).toContainText(
      "15 kg",
    );
    await expect(
      comparison.getByRole("button", { name: /Side by side|Stacked/ }),
    ).toHaveCount(0);

    // Expand older created version and verify escaped text & filled-only fields.
    await createdVersion.getByRole("button", { name: "Show details" }).click();
    await expect(
      createdVersion.getByRole("button", { name: "Hide details" }),
    ).toHaveAttribute("aria-expanded", "true");
    await expect(
      createdVersion.getByText("<b>escaped</b>", { exact: true }),
    ).toBeVisible();
    await expect(createdVersion.locator(".history-diff-values b")).toHaveCount(
      0,
    );
    await expect(
      createdVersion.getByText("Not recorded", { exact: true }),
    ).toHaveCount(0);

    await createdVersion
      .getByRole("button", { name: "Restore version 1" })
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Restore version", exact: true })
      .click();
    const restoredVersion = history.getByRole("listitem").filter({
      has: page.getByText("Version 3", { exact: true }),
    });
    await expect(restoredVersion).toContainText("Restored");
    await expect(restoredVersion).toContainText("Current");
  });
}

test("legacy changes disclose missing evidence while creation remains visible", async ({
  page,
  demoApi,
}) => {
  const form = await newReceipt(page);
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(form).toBeHidden();
  // The field narrows the register on wide; phone keeps every row and reads
  // the new receipt by its own lot text, which is the row a person taps.
  const found = await searchAndSettle(
    page,
    page.getByRole("searchbox", { name: "Search raw material entries" }),
    receiptRows(page),
    "E2E-LOT",
  );
  const row = found.filter({ hasText: "E2E-LOT" });
  await openReceiptEdit(page, row);
  const edit = page.locator(`[data-work-page="receipt"]`);
  await edit.getByLabel("Net weight", { exact: false }).fill("15");
  await edit.getByRole("button", { name: "Save changes" }).click();
  // The save returns to the detail page, so step back to the register.
  await expect(edit).toBeHidden();
  await expect(receiptDetailPage(page)).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(receiptDetailPage(page)).toBeHidden();
  await page.route("**/api/raw-material/*/history", async (route) => {
    const response = await demoApi.request(route.request().url());
    const payload = await response.json();
    expect(payload.versions[0].before).toBeDefined();
    delete payload.versions[0].before;
    await route.fulfill({ json: payload });
  });
  await openReceiptHistory(page, row);
  const history = page.locator(`[data-work-page="receipt-history"]`);
  await expect(history.getByText(/Comparison is unavailable/)).toBeVisible();
  const createdVersion = history.getByRole("listitem").filter({
    has: page.getByText("Version 1", { exact: true }),
  });
  await createdVersion.getByRole("button", { name: "Show details" }).click();
  await expect(
    createdVersion.getByText("E2E-LOT", { exact: true }),
  ).toBeVisible();
  await expect(
    createdVersion.getByRole("button", { name: "Restore version 1" }),
  ).toBeVisible();
});
