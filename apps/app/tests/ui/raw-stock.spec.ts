import type { Locator, Page } from "@playwright/test";
import {
  rawEntrySaveResultSchema,
  rawStockEvidencePageSchema,
  jobSendSchema,
  type RawEntry,
} from "@kataria-syntex/shared";
import { test, expect, newReceipt, receiptRows } from "./fixtures/app";
import type { createDemoApi } from "../../scripts/demo/api";

test.setTimeout(60_000);
type DemoApi = ReturnType<typeof createDemoApi>;

async function createReceipt(page: Page, lot: string) {
  const form = await newReceipt(page, lot);
  await form.getByLabel("Net weight", { exact: false }).fill("100");
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/api/raw-material"),
  );
  await form.getByRole("button", { name: "Add entry", exact: true }).click();
  const entry = rawEntrySaveResultSchema.parse(
    await (await saved).json(),
  ).entry;
  await expect(form).toBeHidden();
  return entry;
}

async function measuredSend(api: DemoApi, entry: RawEntry, kg: number) {
  const response = await api.request("/api/job-work/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(
      jobSendSchema.parse({
        id: crypto.randomUUID(),
        companyId: "demo-company",
        workerId: "demo-worker",
        sourceBatchId: entry.id,
        date: entry.date,
        material: "raw",
        grossKg: kg,
        manualLessKg: 0,
        cones: null,
        bags: 0,
        allMaterialMoved: false,
        tubeTareId: null,
        bagTareId: null,
        colorIds: [null],
        remarks: null,
      }),
    ),
  });
  expect(response.status).toBe(201);
}
async function stockDialog(page: Page, lot: string) {
  await page.getByRole("searchbox").fill(lot);
  await receiptRows(page)
    .getByRole("button", { name: `Stock for ${lot}`, exact: true })
    .click();
  const dialog = page.locator(`[data-work-page="receipt-stock"]`);
  await expect(
    dialog.getByText("Available now", { exact: true }),
  ).toBeVisible();
  return dialog;
}
const fact = (dialog: Locator, label: string) =>
  dialog
    .getByText(label, { exact: true })
    .locator("..")
    .locator("dd, .stock-summary-value");
async function choose(page: Page, label: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page
    .getByRole("option", { name: option, exact: typeof option === "string" })
    .click();
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: correction, physical check and measured send retain separate balances`, async ({
    page,
    demoApi,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    const entry = await createReceipt(page, "CHECKED-REMAINDER");
    await measuredSend(demoApi, entry, 90);
    let dialog = await stockDialog(page, "CHECKED-REMAINDER");
    await dialog
      .getByRole("button", { name: "Correct weight", exact: true })
      .click();
    const correction = page.locator(`[data-work-page="receipt-stock"]`);
    await expect(
      correction.getByLabel("Net weight", { exact: true }),
    ).toHaveValue("100");
    await correction.getByLabel("Net weight", { exact: true }).fill("80");
    await correction
      .getByLabel("Reason for correction", { exact: true })
      .fill("Supplier document corrected");
    await page.screenshot({
      path: `../../tmp/raw-stock-correction-${info.project.name}-${theme}.png`,
    });
    await correction
      .getByRole("button", { name: "Save correction", exact: true })
      .click();
    dialog = page.locator(`[data-work-page="receipt-stock"]`);
    await expect(fact(dialog, "Paper balance")).toHaveText("-10 kg");
    await expect(fact(dialog, "Available now")).toHaveText("0 kg");
    await dialog
      .getByRole("button", { name: "Check remaining stock", exact: true })
      .click();
    const check = page.locator(`[data-work-page="receipt-stock"]`);
    await check
      .getByLabel("Remaining net weight (kg)", { exact: true })
      .fill("20");
    await page.screenshot({
      path: `../../tmp/raw-stock-check-${info.project.name}-${theme}.png`,
    });
    await check
      .getByRole("button", { name: "Save stock check", exact: true })
      .click();
    dialog = page.locator(`[data-work-page="receipt-stock"]`);
    await expect(fact(dialog, "Available now")).toHaveText("20 kg");
    await expect(fact(dialog, "Difference from paper")).toHaveText("+30 kg");
    await expect(
      dialog.getByText("Supplier document corrected", { exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: `../../tmp/raw-stock-${info.project.name}-${theme}.png`,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.goto("/send-to-job-worker");
    await page.getByRole("button", { name: "Send yarn", exact: true }).click();
    await choose(page, "Job worker", "Surat Dye Works");
    await choose(page, "Source yarn", /CHECKED-REMAINDER/);
    const send = page.locator('[data-work-page="job-send"]');
    await send.getByLabel("Gross (kg)", { exact: true }).fill("5");
    await send.getByLabel("Enter less manually").check();
    await send.getByLabel("Less (kg)", { exact: true }).fill("0");
    await send
      .getByRole("button", { name: "Review send-out", exact: true })
      .click();
    const review = page.locator('[data-work-page="job-send"]');
    await expect(
      review
        .getByText("Factory balance after send", { exact: true })
        .locator(".."),
    ).toContainText("15 kg");
    await review
      .getByRole("button", { name: "Issue challan and send", exact: true })
      .click();
    await expect(review).toBeHidden();
    await page.goto("/raw-material");
    dialog = await stockDialog(page, "CHECKED-REMAINDER");
    await expect(fact(dialog, "Available now")).toHaveText("15 kg");
    await expect(fact(dialog, "Paper balance")).toHaveText("-15 kg");
    await expect(fact(dialog, "Difference from paper")).toHaveText("+30 kg");
  });
}

test("a stale stock check discards its old quantity before a fresh reading", async ({
  page,
  demoApi,
}) => {
  const entry = await createReceipt(page, "STALE-CHECK");
  const dialog = await stockDialog(page, "STALE-CHECK");
  await dialog
    .getByRole("button", { name: "Check remaining stock", exact: true })
    .click();
  const check = page.locator(`[data-work-page="receipt-stock"]`);
  const weight = check.getByLabel("Remaining net weight (kg)", { exact: true });
  await weight.fill("100");
  await measuredSend(demoApi, entry, 5);
  await check
    .getByRole("button", { name: "Save stock check", exact: true })
    .click();
  await expect(
    check.getByRole("button", {
      name: "Reload stock and re-enter",
      exact: true,
    }),
  ).toBeVisible();
  await expect(weight).toHaveValue("");
  await expect(weight).toBeDisabled();
  await check
    .getByRole("button", { name: "Reload stock and re-enter", exact: true })
    .click();
  await expect(weight).toBeEnabled();
  await expect(weight).toHaveValue("");
  await weight.fill("95");
  await check
    .getByRole("button", { name: "Save stock check", exact: true })
    .click();
  await expect(
    fact(page.locator(`[data-work-page="receipt-stock"]`), "Available now"),
  ).toHaveText("95 kg");
});

test("a lost check reply is reconciled without refilling later-moved stock", async ({
  page,
  demoApi,
}) => {
  const entry = await createReceipt(page, "LOST-CHECK-REPLY");
  let posts = 0;
  await page.route(
    `**/api/raw-material/${entry.id}/physical-check`,
    async (route) => {
      posts++;
      const request = route.request();
      const response = await demoApi.request(request.url(), {
        method: "POST",
        headers: request.headers(),
        body: request.postData() ?? undefined,
      });
      expect(response.status).toBe(200);
      await route.abort("failed");
    },
  );
  const dialog = await stockDialog(page, "LOST-CHECK-REPLY");
  await dialog
    .getByRole("button", { name: "Check remaining stock", exact: true })
    .click();
  const check = page.locator(`[data-work-page="receipt-stock"]`);
  await check
    .getByLabel("Remaining net weight (kg)", { exact: true })
    .fill("20");
  await check
    .getByRole("button", { name: "Save stock check", exact: true })
    .click();
  await expect(
    check.getByRole("button", { name: "Check save status", exact: true }),
  ).toBeVisible();
  await expect(
    check.getByRole("button", { name: "Back to stock", exact: true }),
  ).toBeDisabled();
  await measuredSend(demoApi, entry, 5);
  await check
    .getByRole("button", { name: "Check save status", exact: true })
    .click();
  await expect(
    fact(page.locator(`[data-work-page="receipt-stock"]`), "Available now"),
  ).toHaveText("15 kg");
  expect(posts).toBe(1);
  const current = rawStockEvidencePageSchema.parse(
    await (await demoApi.request(`/api/raw-material/${entry.id}/stock`)).json(),
  );
  expect(current.records).toHaveLength(1);
  expect(current.stock.availableKg).toBe(15);
});
