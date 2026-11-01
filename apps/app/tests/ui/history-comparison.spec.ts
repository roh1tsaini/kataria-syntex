import { test, expect, newReceipt, receiptRows } from "./fixtures/app";
for (const theme of ["light", "dark"] as const) {
  test(`${theme}: history comparison layout and restore`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    const form = await newReceipt(page, "<b>escaped</b>");
    await form.getByRole("button", { name: "Add entry", exact: true }).click();
    await page
      .getByRole("searchbox", { name: "Search raw material entries" })
      .fill("<b>escaped</b>");
    const row = receiptRows(page);
    await row.getByRole("button", { name: /^Edit / }).click();
    const edit = page.getByRole("dialog", { name: "Edit receipt" });
    await edit.getByLabel("Net weight", { exact: true }).fill("15");
    await edit.getByRole("button", { name: "Save changes" }).click();
    await row.getByRole("button", { name: /^History for / }).click();
    const history = page.getByRole("dialog", { name: "Entry history" });
    await expect(
      history.getByText("<b>escaped</b>", { exact: true }),
    ).toBeVisible();
    await expect(history.locator(".history-diff-values b")).toHaveCount(0);
    const comparison = history.locator(".history-diff").first();
    await comparison.getByRole("button", { name: "Stacked" }).click();
    await expect(
      comparison.locator('[data-slot="sliding-choice-indicator"]'),
    ).toHaveCount(1);
    await expect(
      comparison.getByRole("button", { name: "Stacked" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      comparison.locator(".history-diff-values").first(),
    ).toHaveClass(/stacked/);
    await comparison.getByRole("button", { name: "Side by side" }).click();
    await expect(
      comparison.getByRole("button", { name: "Side by side" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      comparison.locator(".history-diff-values").first(),
    ).toHaveClass(/side-by-side/);
    await history.getByRole("button", { name: "Restore version 1" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Restore version", exact: true })
      .click();
    await expect(
      history.getByRole("button", { name: "Restore version 2" }),
    ).toBeVisible();
  });
}
test("legacy changes disclose missing evidence while creation remains visible", async ({
  page,
  demoApi,
}) => {
  const form = await newReceipt(page);
  await form.getByRole("button", { name: "Add entry", exact: true }).click();
  await page
    .getByRole("searchbox", { name: "Search raw material entries" })
    .fill("E2E-LOT");
  const row = receiptRows(page);
  await row.getByRole("button", { name: /^Edit / }).click();
  const edit = page.getByRole("dialog", { name: "Edit receipt" });
  await edit.getByLabel("Net weight", { exact: true }).fill("15");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await page.route("**/api/raw-material/*/history", async (route) => {
    const response = await demoApi.request(route.request().url());
    const payload = await response.json();
    delete payload.versions[0].before;
    await route.fulfill({ json: payload });
  });
  await row.getByRole("button", { name: /^History for / }).click();
  const history = page.getByRole("dialog", { name: "Entry history" });
  await expect(history.getByText(/Comparison is unavailable/)).toBeVisible();
  await expect(history.getByText("E2E-LOT", { exact: true })).toBeVisible();
  await expect(
    history.getByRole("button", { name: "Restore version 1" }),
  ).toBeVisible();
});
