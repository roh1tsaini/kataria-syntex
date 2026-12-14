import type { Locator, Page } from "@playwright/test";
import {
  rawEntrySaveResultSchema,
  rawStockEvidencePageSchema,
  jobSendSchema,
  type RawEntry,
} from "@kataria-syntex/shared";
import {
  test,
  expect,
  newReceipt,
  receiptRows,
  searchAndSettle,
} from "./fixtures/app";
import { choose } from "./fixtures/choose";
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
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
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
  const found = await searchAndSettle(
    page,
    page.getByRole("searchbox"),
    receiptRows(page),
    lot,
  );
  const row = found.filter({ hasText: lot });
  const action = { name: `Stock for ${lot}`, exact: true };
  if ((page.viewportSize()?.width ?? 0) < 768) {
    await row.getByRole("button", { name: /^More actions for / }).click();
    await page.getByRole("button", action).click();
  } else await row.getByRole("button", action).click();
  const dialog = page.locator(`[data-work-page="receipt-stock"]`);
  await expect(fact(dialog, "On receipt")).toBeVisible();
  await expect(fact(dialog, "Already moved")).toBeVisible();
  await expect(fact(dialog, "Left here")).toBeVisible();
  return dialog;
}
const fact = (dialog: Locator, label: string) =>
  dialog.getByText(label, { exact: true }).locator("..").locator("dd");

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: correction, physical check and measured send retain separate balances`, async ({
    page,
    demoApi,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    const entry = await createReceipt(page, "CHECKED-REMAINDER");
    await measuredSend(demoApi, entry, 90);
    let dialog = await stockDialog(page, "CHECKED-REMAINDER");
    await dialog
      .getByRole("button", { name: "Fix receipt weight", exact: true })
      .click();
    const correction = page.locator(`[data-work-page="receipt-stock"]`);
    await expect(
      correction.getByLabel("Net weight", { exact: true }),
    ).toHaveValue("100");
    await correction.getByLabel("Net weight", { exact: true }).fill("80");
    await correction
      .getByLabel("Reason for correction", { exact: true })
      .fill("Supplier document corrected");
    await correction
      .getByRole("button", { name: "Save correction", exact: true })
      .click();
    dialog = page.locator(`[data-work-page="receipt-stock"]`);
    await expect(fact(dialog, "Paper balance")).toHaveText("-10 kg");
    await expect(fact(dialog, "On receipt")).toHaveText(/80\s*kg/);
    await expect(fact(dialog, "Already moved")).toHaveText(/90\s*kg/);
    await expect(fact(dialog, "Left here")).toHaveText("Count needed");
    await dialog
      .getByRole("button", { name: "Count what's left", exact: true })
      .click();
    const check = page.locator(`[data-work-page="receipt-stock"]`);
    await check.getByLabel("Remaining net weight", { exact: true }).fill("20");
    await check
      .getByRole("button", { name: "Save stock check", exact: true })
      .click();
    dialog = page.locator(`[data-work-page="receipt-stock"]`);
    await expect(fact(dialog, "Left here")).toHaveText(/20\s*kg/);
    await expect(fact(dialog, "Difference from paper")).toHaveText("+30 kg");
    await expect(
      dialog.getByText("Supplier document corrected", { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.goto("/send-to-job-worker");
    await page.getByRole("button", { name: "Send yarn", exact: true }).click();
    await choose(page, "Worker", "Surat Dye Works");
    await choose(page, "Yarn source", /CHECKED-REMAINDER/);
    const send = page.locator('[data-work-page="job-send"]');
    await send.getByLabel("Gross weight", { exact: true }).fill("5");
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
    ).toContainText("15 kg");
    await review
      .getByRole("button", { name: "Issue challan and send", exact: true })
      .click();
    await expect(review).toBeHidden();
    await page.goto("/raw-material");
    dialog = await stockDialog(page, "CHECKED-REMAINDER");
    await expect(fact(dialog, "Left here")).toHaveText(/15\s*kg/);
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
    .getByRole("button", { name: "Count what's left", exact: true })
    .click();
  const check = page.locator(`[data-work-page="receipt-stock"]`);
  const weight = check.getByLabel("Remaining net weight", { exact: true });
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
    fact(page.locator(`[data-work-page="receipt-stock"]`), "Left here"),
  ).toHaveText(/95\s*kg/);
});

test("a lost check reply is reconciled without refilling later-moved stock", async ({
  page,
  demoApi,
}) => {
  const entry = await createReceipt(page, "LOST-CHECK-REPLY");
  let posts = 0;
  await page.route(
    `**/api/raw-material/${entry.id}/physical-check*`,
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
    .getByRole("button", { name: "Count what's left", exact: true })
    .click();
  const check = page.locator(`[data-work-page="receipt-stock"]`);
  await check.getByLabel("Remaining net weight", { exact: true }).fill("20");
  await check
    .getByRole("button", { name: "Save stock check", exact: true })
    .click();
  await expect(
    check.getByRole("button", { name: "Check save status", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeDisabled();
  await measuredSend(demoApi, entry, 5);
  await check
    .getByRole("button", { name: "Check save status", exact: true })
    .click();
  await expect(
    fact(page.locator(`[data-work-page="receipt-stock"]`), "Left here"),
  ).toHaveText(/15\s*kg/);
  expect(posts).toBe(1);
  const current = rawStockEvidencePageSchema.parse(
    await (await demoApi.request(`/api/raw-material/${entry.id}/stock`)).json(),
  );
  expect(current.records).toHaveLength(1);
  expect(current.stock.availableKg).toBe(15);
});

test("browser back and forward step cleanly through stock check and weight correction", async ({
  page,
}) => {
  const entry = await createReceipt(page, "STOCK-HISTORY-NAV");
  const stock = await stockDialog(page, "STOCK-HISTORY-NAV");
  await expect(
    page.getByRole("heading", { name: "Receipt stock", exact: true }),
  ).toBeVisible();

  await stock
    .getByRole("button", { name: "Count what's left", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Count what's left", exact: true }),
  ).toBeVisible();
  expect(page.url()).toContain(`stockAction=physical-check.${entry.id}`);

  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Receipt stock", exact: true }),
  ).toBeVisible();
  expect(page.url()).not.toContain("stockAction=");

  await page.goForward();
  await expect(
    page.getByRole("heading", { name: "Count what's left", exact: true }),
  ).toBeVisible();

  await page.goBack();
  await stock
    .getByRole("button", { name: "Fix receipt weight", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Fix receipt weight", exact: true }),
  ).toBeVisible();
  expect(page.url()).toContain(`stockAction=weight-correction.${entry.id}`);

  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Receipt stock", exact: true }),
  ).toBeVisible();

  await page.goForward();
  await expect(
    page.getByRole("heading", { name: "Fix receipt weight", exact: true }),
  ).toBeVisible();

  await page.goBack();
  await page.goBack();
  await expect(stock).toBeHidden();
});

test("physical check rejects invalid input in plain English and accepts zero remaining", async ({
  page,
}) => {
  const entry = await createReceipt(page, "ZERO-REMAINING");
  let posts = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname.endsWith(
        `/api/raw-material/${entry.id}/physical-check`,
      )
    )
      posts++;
  });
  const stock = await stockDialog(page, "ZERO-REMAINING");
  await stock
    .getByRole("button", { name: "Count what's left", exact: true })
    .click();

  await stock
    .getByRole("button", { name: "Save stock check", exact: true })
    .click();
  await expect(
    stock.getByText(
      "Enter the actual remaining net weight, including 0 if none remains.",
      { exact: true },
    ),
  ).toBeVisible();

  const remaining = stock.getByLabel("Remaining net weight", {
    exact: true,
  });
  await remaining.fill("-2");
  await stock
    .getByRole("button", { name: "Save stock check", exact: true })
    .click();
  await expect(
    stock.getByText("Enter a valid non-negative remaining weight.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(posts).toBe(0);

  await remaining.fill("0");
  await stock
    .getByRole("button", { name: "Save stock check", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Receipt stock", exact: true }),
  ).toBeVisible();
  await expect(fact(stock, "Left here")).toHaveText(/0\s*kg/);
  await expect(fact(stock, "Paper balance")).toHaveText(/100\s*kg/);
  expect(posts).toBe(1);
});

test("weight correction validates plain English errors, derives net, and retries an uncertain save", async ({
  page,
}) => {
  const entry = await createReceipt(page, "WEIGHT-RETRY");
  let attempts = 0;
  const seenIds: string[] = [];
  await page.route(
    `**/api/raw-material/${entry.id}/weight-correction*`,
    async (route) => {
      attempts++;
      const opId = route.request().headers()["x-operation-id"];
      if (opId) seenIds.push(opId);
      if (attempts === 1) {
        await route.abort("failed");
        return;
      }
      await route.fallback();
    },
  );

  const stock = await stockDialog(page, "WEIGHT-RETRY");
  await stock
    .getByRole("button", { name: "Fix receipt weight", exact: true })
    .click();

  await stock
    .getByRole("button", { name: "Save correction", exact: true })
    .click();
  await expect(
    stock.getByText("Enter a reason for the correction.", { exact: true }),
  ).toBeVisible();

  await stock
    .getByLabel("Reason for correction", { exact: true })
    .fill("Checking weigh slip");
  await stock
    .getByRole("button", { name: "Save correction", exact: true })
    .click();
  await expect(
    stock.getByText("The measurements are unchanged.", { exact: true }),
  ).toBeVisible();

  const net = stock.getByLabel("Net weight", { exact: true });
  await net.fill("");
  await stock.getByLabel("Gross weight", { exact: true }).fill("115");
  await stock.getByLabel("Tare weight", { exact: true }).fill("10");
  await expect(net).toHaveValue("105");
  await expect(net).toHaveAttribute("readonly", "");
  await stock
    .getByLabel("Reason for correction", { exact: true })
    .fill("Recounted gross and tare");

  await stock
    .getByRole("button", { name: "Save correction", exact: true })
    .click();
  const retry = stock.getByRole("button", {
    name: "Retry original save",
    exact: true,
  });
  await expect(retry).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeDisabled();

  await retry.click();
  await expect(
    page.getByRole("heading", { name: "Receipt stock", exact: true }),
  ).toBeVisible();
  await expect(fact(stock, "On receipt")).toHaveText(/105\s*kg/);
  await expect(
    stock.getByText("Recounted gross and tare", { exact: true }),
  ).toBeVisible();
  expect(attempts).toBe(2);
  expect(seenIds).toHaveLength(2);
  expect(seenIds[0]).toBe(seenIds[1]);
});

test("an owner name stays on one line in its own column", async ({ page }) => {
  // The wide table gives the owner its own track from a 62rem container up, so
  // a company name never splits while the labels beside it take the spare
  // width instead.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/raw-material");
  const owner = page
    .locator(".data-table td.register-owner-cell .record-owner-name")
    .first();
  await expect(owner).toBeVisible();
  const measured = await owner.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const tops = new Set(
      [...range.getClientRects()].map((rect) => Math.round(rect.top)),
    );
    return {
      text: element.textContent ?? "",
      lines: tops.size,
      clipped: element.scrollWidth > element.clientWidth + 1,
    };
  });
  expect(measured.lines, `${measured.text} stays on one line`).toBe(1);
  expect(measured.clipped, `${measured.text} is not cut by its column`).toBe(
    false,
  );
});

/**
 * A receipt's packing phrase is two facts, `20 bags` and `× 42.8 kg`, and a
 * break between them left `×` at the end of a line and grew every row that
 * carried one. Each count keeps one line of its own, so a row's height comes
 * from its text and not from a split phrase.
 */
test("a raw receipt keeps each packing count on one line", async ({ page }) => {
  test.skip(
    (page.viewportSize()?.width ?? 0) < 768,
    "Phone shows the counts on its own card",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/raw-material");
  await expect(receiptRows(page).first()).toBeVisible();
  const counts = page.locator(
    ".raw-material-table tbody td:nth-child(2) p span.whitespace-nowrap",
  );
  await expect(counts.filter({ hasText: "bags" }).first()).toBeVisible();
  const measured = await counts.evaluateAll((spans) =>
    spans.map((span) => {
      const range = document.createRange();
      range.selectNodeContents(span);
      return {
        text: span.textContent ?? "",
        lines: new Set(
          [...range.getClientRects()].map((rect) => Math.round(rect.top)),
        ).size,
        whiteSpace: getComputedStyle(span).whiteSpace,
      };
    }),
  );
  expect(measured.length, "the register shows packing counts").toBeGreaterThan(
    0,
  );
  for (const count of measured) {
    expect(count.lines, `${count.text} stays on one line`).toBe(1);
    expect(count.whiteSpace, `${count.text} asks for no break`).toBe("nowrap");
  }
  // One packed receipt: bags with the weight of each bag, the phrase that used
  // to break after its multiplication sign.
  expect(
    measured.some((count) => /bags? × [\d.,]+ kg/.test(count.text)),
    "a bags line carries its bag weight",
  ).toBe(true);
});
