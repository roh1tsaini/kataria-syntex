import {
  test,
  expect,
  newReceipt,
  openReceiptEdit,
  openReceiptHistory,
  receiptRows,
  searchAndSettle,
  receiptDetailPage,
} from "./fixtures/app";
import type { Page } from "@playwright/test";
import type { JobWorkData } from "@kataria-syntex/shared";

async function choose(page: Page, field: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: field, exact: true }).click();
  await page
    .getByRole("option", { name: option, exact: typeof option === "string" })
    .click();
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: unweighed receipt keeps counts, unknown totals and editable measurements`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    const form = await newReceipt(page, "UNWEIGHED-COUNTS");
    await form.getByLabel("Net weight", { exact: false }).fill("");
    await form.getByLabel(/^Bags/).fill("0");
    await form.getByLabel(/^Cones/).fill("12");
    const saved = page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        request.url().endsWith("/api/raw-material"),
    );
    await form
      .getByRole("button", { name: "Save receipt", exact: true })
      .click();
    expect((await saved).postDataJSON()).toMatchObject({
      netKg: null,
      grossKg: null,
      tareKg: null,
      bags: 0,
      cones: 12,
    });
    await expect(form).toBeHidden();
    await expect(
      page.getByText("Known received", { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByText("1 receipt has unknown weight.", { exact: true })
        // Phone repeats summary notes on one line; the tile copy is hidden there.
        .filter({ visible: true }),
    ).toBeVisible();
    const row = await searchAndSettle(
      page,
      page.getByRole("searchbox"),
      receiptRows(page),
      "UNWEIGHED-COUNTS",
    );
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Unknown");
    await expect(row).toContainText("0 bags · 12 cones");
    await page.goto("/");
    await expect(
      page.getByText("Known received", { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByText("1 receipt has unknown weight.", { exact: true })
        // Phone repeats summary notes on one line; the tile copy is hidden there.
        .filter({ visible: true }),
    ).toBeVisible();
    if (isMobile) {
      await page.getByRole("tab", { name: /^Factory stock\b/ }).click();
    }
    const stockCard = page.getByRole("article").filter({
      has: page.getByRole("link", {
        name: "Lot UNWEIGHED-COUNTS",
        exact: true,
      }),
    });
    await expect(
      stockCard.getByText("Available: Unknown", { exact: true }),
    ).toBeVisible();
    await page.goto("/raw-material");
    await searchAndSettle(
      page,
      page.getByRole("searchbox"),
      receiptRows(page),
      "UNWEIGHED-COUNTS",
    );
    await openReceiptEdit(page, row);
    const edit = page.locator(`[data-work-page="receipt"]`);
    await expect(edit.getByLabel("Net weight", { exact: false })).toHaveValue(
      "",
    );
    await expect(edit.getByLabel(/^Bags/)).toHaveValue("0");
    await expect(edit.getByLabel(/^Cones/)).toHaveValue("12");
    await edit.getByLabel("Gross weight", { exact: false }).fill("10");
    await edit.getByLabel("Tare weight", { exact: false }).fill("0");
    await expect(edit.getByLabel("Net weight", { exact: false })).toHaveValue(
      "10",
    );
    await edit
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(edit).toBeHidden();
    // The save returns to the detail page, so step back to the register.
    await expect(receiptDetailPage(page)).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(receiptDetailPage(page)).toBeHidden();
    await expect(row).not.toContainText("Unknown");
    await openReceiptHistory(page, row);
    const history = page.locator(`[data-work-page="receipt-history"]`);
    const creation = history.getByRole("listitem").filter({
      has: page.getByText("Version 1", { exact: true }),
    });
    const editVersion = history.getByRole("listitem").filter({
      has: page.getByText("Version 2", { exact: true }),
    });
    const netChange = editVersion.locator(".history-diff-row").filter({
      has: page.getByText("Net", { exact: true }),
    });
    await creation.getByRole("button", { name: "Show details" }).click();
    await expect(
      creation.getByText("Weight unknown", { exact: true }),
    ).toBeVisible();
    await expect(
      netChange.locator(".history-diff-before").getByText("Weight unknown", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      netChange.locator(".history-diff-after").getByText("10 kg", {
        exact: true,
      }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });
}

test("an actual partial send keeps unknown availability until explicit final closure", async ({
  page,
  demoApi,
}) => {
  const form = await newReceipt(page, "UNWEIGHED-SEND");
  await form.getByLabel("Net weight", { exact: false }).fill("");
  await form.getByLabel(/^Bags/).fill("5");
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(form).toBeHidden();
  await page.goto("/send-to-job-worker");

  for (const final of [false, true]) {
    await page.getByRole("button", { name: "Send yarn", exact: true }).click();
    const send = page.locator('[data-work-page="job-send"]');
    await choose(page, "Worker", "Surat Dye Works");
    await choose(page, "Yarn source", /UNWEIGHED-SEND/);
    const close = send.getByRole("checkbox", {
      name: "All material moved",
      exact: true,
    });
    await expect(close).not.toBeChecked();
    await expect(close).toHaveAccessibleDescription(
      "Check only for the final send when all remaining material moves.",
    );
    if (!final) {
      await close.check();
      await choose(page, "Yarn source", /KS-1048/);
      await expect(close).toHaveCount(0);
      await choose(page, "Yarn source", /UNWEIGHED-SEND/);
      await expect(close).not.toBeChecked();
    } else await close.check();
    await send
      .getByLabel("Gross weight", { exact: true })
      .fill(final ? "60" : "40");
    await send.getByRole("button", { name: "Packaging tare and bags" }).click();
    await send.getByLabel("Enter tare manually").check();
    await send.getByLabel("Tare weight", { exact: true }).fill("0");
    await send
      .getByRole("button", { name: "Review send-out", exact: true })
      .click();
    const review = page.locator('[data-work-page="job-send"]');
    await expect(
      review
        .getByText("Factory balance after send", { exact: true })
        .locator(".."),
    ).toContainText(final ? "No material remaining" : "Unknown");
    await review
      .getByRole("button", { name: "Issue challan and send", exact: true })
      .click();
    await expect(review).toBeHidden();
    const details = page.locator('[data-work-page="job-send-details"]');
    await expect(details).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();

    const stockResponse = await demoApi.request(
      "http://demo/api/job-work/stock?company=demo-company",
    );
    const { stock } = (await stockResponse.json()) as JobWorkData;
    const sendsResponse = await demoApi.request(
      "http://demo/api/job-work/sends?company=demo-company",
    );
    const { sends } = (await sendsResponse.json()) as JobWorkData;
    const source = stock.find((item) => item.lotNo === "UNWEIGHED-SEND");
    if (final) expect(source).toBeUndefined();
    else expect(source).toMatchObject({ availableKg: null, bags: 5 });
    expect(
      sends.find(
        (item) =>
          item.lotNo === "UNWEIGHED-SEND" && item.allMaterialMoved === final,
      ),
    ).toBeDefined();
  }
});
