import { expect, pickRowAction, registerRows, test } from "./fixtures/app";
import type { Page } from "@playwright/test";

const COMPANY = "test-company";

async function apiJson<T>(
  sampleApi: {
    request: (url: string, init?: RequestInit) => Response | Promise<Response>;
  },
  path: string,
  method = "GET",
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const res = await sampleApi.request(`http://test.local${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(
      `${method} ${path} failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

function opHeaders() {
  return {
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  };
}

async function seedMasters(sampleApi: {
  request: (url: string, init?: RequestInit) => Response | Promise<Response>;
}) {
  const companies = await apiJson<{ records: { id: string; name: string }[] }>(
    sampleApi,
    "/api/masters/company",
  );
  const companyId = companies.records[0]?.id ?? COMPANY;
  const tag = crypto.randomUUID().slice(0, 6);
  const workerA = await apiJson<{ record: { id: string; name: string } }>(
    sampleApi,
    "/api/masters/party",
    "POST",
    {
      kind: "party",
      name: `Alpha Dye Works ${tag}`,
      locations: [
        { id: crypto.randomUUID(), address: "Plot 12, Pandesara GIDC, Surat" },
      ],
    },
  );
  const workerB = await apiJson<{ record: { id: string; name: string } }>(
    sampleApi,
    "/api/masters/party",
    "POST",
    {
      kind: "party",
      name: `Beta Dyeing ${tag}`,
      locations: [],
    },
  );
  const party = await apiJson<{ record: { id: string; name: string } }>(
    sampleApi,
    "/api/masters/party",
    "POST",
    {
      kind: "party",
      name: `Gamma Textiles ${tag}`,
      locations: [
        { id: crypto.randomUUID(), address: "Ring Road Market, Surat" },
      ],
    },
  );
  const quality = await apiJson<{ record: { id: string; name: string } }>(
    sampleApi,
    "/api/masters/quality",
    "POST",
    { kind: "quality", name: `200/${tag}` },
  );
  const red = await apiJson<{ record: { id: string; name: string } }>(
    sampleApi,
    "/api/masters/color",
    "POST",
    { kind: "color", name: `Crimson ${tag}` },
  );
  return {
    companyId,
    workerA: workerA.record,
    workerB: workerB.record,
    party: party.record,
    quality: quality.record,
    red: red.record,
  };
}

async function openJobWork(page: Page) {
  await page.goto("/job-work");
  await expect(page.locator(".jw-page")).toBeVisible();
}

async function pickMasterOption(page: Page, label: string, name: string) {
  const width = page.viewportSize()?.width ?? 1440;
  if (width >= 768) {
    await page.getByRole("combobox", { name: label }).fill(name);
    await page.getByRole("option", { name }).click();
  } else {
    const field = page
      .locator('[data-slot="field"]')
      .filter({ hasText: label })
      .first();
    await field.getByRole("button").click();
    await page.getByRole("option", { name }).click();
  }
}

test("empty state shows helpful message when no job work exists", async ({
  page,
}) => {
  await page.route("**/api/job-work/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/workers")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ workers: [] }),
      });
      return;
    }
    if (url.pathname.endsWith("/rejects")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ rejects: [] }),
      });
      return;
    }
    if (url.pathname.endsWith("/lots")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          lots: [],
          next: null,
          summary: {
            total: 0,
            count: 0,
            outCount: 0,
            openTotal: 0,
            partialCount: 0,
            returnedCount: 0,
          },
        }),
      });
      return;
    }
    await route.continue();
  });
  await openJobWork(page);
  await expect(page.getByText("Nothing with job workers")).toBeVisible();
  await expect(page.getByRole("button", { name: "New challan" })).toBeVisible();
});

test("send form: keyboard entry copies cones and tare, focuses gross, saves with automatic numbers", async ({
  page,
  sampleApi,
}) => {
  const { workerA, quality } = await seedMasters(sampleApi);
  await openJobWork(page);

  await page.getByRole("button", { name: "New challan" }).click();
  await expect(page.locator('[data-work-page="job-work-form"]')).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "New challan" }),
  ).toBeVisible();
  await expect(page.getByPlaceholder("Choose job worker first")).toBeVisible();

  await pickMasterOption(page, "Job worker", workerA.name);
  await pickMasterOption(page, "Denier", quality.name);

  const width = page.viewportSize()?.width ?? 1440;
  if (width >= 768) {
    const cones1 = page.getByLabel("Cones, lot 1, box 1");
    await cones1.fill("50");
    await cones1.press("Enter");
    const gross1 = page.getByLabel("Gross weight, lot 1, box 1");
    await expect(gross1).toBeFocused();
    await gross1.fill("104.5");
    await gross1.press("Enter");
    const tare1 = page.getByLabel("Packing tare, lot 1, box 1");
    await expect(tare1).toBeFocused();
    await tare1.fill("4.5");
    await expect(page.locator(".br-net").first()).toHaveText("100");

    // Enter on last field adds a box copying its cones, focuses gross
    await tare1.press("Enter");
    const cones2 = page.getByLabel("Cones, lot 1, box 2");
    const gross2 = page.getByLabel("Gross weight, lot 1, box 2");
    const tare2 = page.getByLabel("Packing tare, lot 1, box 2");
    await expect(gross2).toBeFocused();
    await expect(cones2).toHaveValue("50");
    await expect(tare2).toHaveValue("");
    await tare2.fill("4.5");
    await gross2.fill("104.2");
  } else {
    const cones = page.locator('.br-card input[inputmode="numeric"]').first();
    await cones.fill("50");
    const decimals = page.locator('.br-card input[inputmode="decimal"]');
    await decimals.nth(0).fill("104.5");
    await decimals.nth(1).fill("4.5");
  }

  // Sending without paper is one of the choices.
  await page.getByRole("combobox", { name: "Challan type" }).click();
  await page.getByRole("option", { name: "No challan", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "New challan No number" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save & print" })).toHaveCount(
    0,
  );

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".jw-page")).toBeVisible();
  await page
    .locator(
      ".data-table tbody tr[data-index], .receipt-card:not(.register-loading-card) button.receipt-title",
    )
    .filter({ hasText: workerA.name })
    .first()
    .click();
  await expect(page).toHaveURL(/\?worker=/);
  await expect(page.getByText(/Lot \d+/).first()).toBeVisible();
  await expect(page.getByText("No challan").first()).toBeVisible();
});

test("returns: one-tap mark returned with undo and add count editing same return, worker not counted, and shortage choice", async ({
  page,
  sampleApi,
}) => {
  const { companyId, workerA, quality, red } = await seedMasters(sampleApi);
  const created = await apiJson<{ id: string }>(
    sampleApi,
    "/api/job-work/records",
    "POST",
    {
      revision: null,
      reason: "",
      fields: {
        companyId,
        date: "2026-12-26",
        jobWorkerId: workerA.id,
        jobWorkerName: workerA.name,
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        remarks: "",
        makeChallan: true,
        typeId: "job_work",
        typeName: "Job Work Delivery Challan",
        lots: [
          {
            key: crypto.randomUUID(),
            lotNo: "501",
            denier: quality.name,
            colorId: red.id,
            colorLabel: red.name,
            allocations: [],
            redyeOf: [],
            boxes: [
              {
                key: crypto.randomUUID(),
                boxNo: "",
                cones: "100",
                grossKg: "204",
                packingTareKg: "4",
                skipTareIds: [],
                packType: "box",
              },
            ],
          },
        ],
      },
    },
    opHeaders(),
  );

  await openJobWork(page);
  await page
    .locator(
      ".data-table tbody tr[data-index], .receipt-card:not(.register-loading-card) button.receipt-title",
    )
    .filter({ hasText: workerA.name })
    .first()
    .click();
  await expect(page.getByText("Lot 501")).toBeVisible();

  const width = page.viewportSize()?.width ?? 1440;
  if (width >= 768) {
    await expect(
      page.locator(".data-table thead th", { hasText: "State" }),
    ).toHaveCount(0);
  }

  const lot501 = page
    .locator("tr, .receipt-card")
    .filter({ hasText: "Lot 501" })
    .first();

  // One-tap Mark returned saves IMMEDIATELY (no dialog)
  await pickRowAction(lot501, "Mark returned");
  await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0);
  await expect(
    page.locator(".toast-title").filter({ hasText: "Lot 501 returned" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add count" })).toBeVisible();

  // Undo toast puts it back at job worker
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(lot501).toBeVisible();

  // Mark returned one-tap again, then "Add count" edits that SAME return
  await pickRowAction(lot501, "Mark returned");
  await expect(
    page.locator(".toast-title").filter({ hasText: "Lot 501 returned" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add count" }).click();
  const countDialog = page.locator('[data-slot="dialog-content"]');
  await expect(countDialog).toBeVisible();
  // Behind the count, the Job workers chip already holds the uncounted cones,
  // so Sent against Good and Still there adds up.
  const workers = await page.evaluate(async () => {
    const answer = await fetch("/api/job-work/workers?company=test-company");
    return (await answer.json()) as {
      workers: { jobWorkerName: string; uncountedLots: number }[];
    };
  });
  expect(
    workers.workers.find((item) => item.jobWorkerName === workerA.name)
      ?.uncountedLots,
  ).toBe(1);
  await expect(countDialog.getByText(/100 cones.*sent/)).toBeVisible();
  await expect(countDialog.getByLabel("Cones back")).toBeVisible();
  await expect(
    countDialog.getByLabel("Rejected", { exact: true }),
  ).toBeVisible();
  await expect(countDialog.getByLabel("Weight (kg)")).toBeVisible();
  await expect(countDialog.getByLabel("Rejected weight (kg)")).toBeHidden();
  await countDialog.getByText("More", { exact: true }).click();
  await expect(countDialog.getByLabel("Rejected weight (kg)")).toBeVisible();

  await countDialog.getByLabel("Cones back").fill("97");
  await countDialog.getByRole("button", { name: "Save return" }).click();
  await expect(
    page.locator(".toast-title").filter({ hasText: "Lot 501 count saved" }),
  ).toBeVisible();

  const detail = await apiJson<{
    lotStates: {
      id: string;
      returns?: { id: string; cones: number | null }[];
    }[];
  }>(sampleApi, `/api/job-work/records/${created.id}?company=${companyId}`);
  expect(detail.lotStates[0].returns).toHaveLength(1);
  expect(detail.lotStates[0].returns?.[0].cones).toBe(97);
});

test("return with count menu opens sheet directly with shortage choice", async ({
  page,
  sampleApi,
}) => {
  const { companyId, workerA, quality, red } = await seedMasters(sampleApi);
  await apiJson(
    sampleApi,
    "/api/job-work/records",
    "POST",
    {
      revision: null,
      reason: "",
      fields: {
        companyId,
        date: "2026-12-26",
        jobWorkerId: workerA.id,
        jobWorkerName: workerA.name,
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        remarks: "",
        makeChallan: true,
        typeId: "job_work",
        typeName: "Job Work Delivery Challan",
        lots: [
          {
            key: crypto.randomUUID(),
            lotNo: "502",
            denier: quality.name,
            colorId: red.id,
            colorLabel: red.name,
            allocations: [],
            redyeOf: [],
            boxes: [
              {
                key: crypto.randomUUID(),
                boxNo: "",
                cones: "100",
                grossKg: "204",
                packingTareKg: "4",
                skipTareIds: [],
                packType: "box",
              },
            ],
          },
        ],
      },
    },
    opHeaders(),
  );

  await openJobWork(page);
  await page
    .locator(
      ".data-table tbody tr[data-index], .receipt-card:not(.register-loading-card) button.receipt-title",
    )
    .filter({ hasText: workerA.name })
    .first()
    .click();
  const lot502 = page
    .locator("tr, .receipt-card")
    .filter({ hasText: "Lot 502" })
    .first();
  await lot502
    .getByRole("button", { name: /More actions for Lot 502/ })
    .click();
  await page
    .locator('[role="menuitem"], .ui-field-sheet button')
    .filter({ hasText: /Return.*with count/ })
    .first()
    .click();

  const countDialog = page.locator('[data-slot="dialog-content"]');
  await expect(countDialog).toBeVisible();
  await countDialog.getByLabel("Cones back").fill("97");
  await expect(countDialog.getByText("3 still with job worker")).toBeVisible();
  await expect(countDialog.getByText("3 lost")).toBeVisible();
  await countDialog.getByText("3 lost").click();
  await countDialog.getByRole("button", { name: "Save return" }).click();
  await expect(
    page.locator(".toast-title").filter({ hasText: "Lot 502 return saved" }),
  ).toBeVisible();

  // Editing that return, even only its note, keeps the loss and stays closed.
  await page
    .getByRole("group", { name: "Filter job work" })
    .getByRole("button", { name: /^Returned/ })
    .click();
  await page
    .locator("tr, .receipt-card")
    .filter({ hasText: "Lot 502" })
    .locator(".record-link, button.receipt-title")
    .first()
    .click();
  const record = page.locator('[data-work-page="job-work-detail"]');
  await record
    .getByLabel("Returns", { exact: true })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await expect(countDialog.getByLabel("Cones back")).toHaveValue("97");
  await expect(
    countDialog.getByRole("radio", { name: "3 lost" }),
  ).toBeChecked();
  await countDialog.getByText("More", { exact: true }).click();
  await countDialog.getByLabel("Note").fill("Checked again");
  await countDialog.getByRole("button", { name: "Save return" }).click();
  await expect(
    page.locator(".toast-title").filter({ hasText: "Lot 502 count saved" }),
  ).toBeVisible();
  const { lots } = await apiJson<{
    lots: { lotNo: string; state: string; lostCones: number }[];
  }>(sampleApi, `/api/job-work/lots?company=${companyId}&state=returned`);
  expect(lots.find((lot) => lot.lotNo === "502")).toMatchObject({
    state: "returned",
    lostCones: 3,
  });
});

test("rejects list, remove with undo, and re-dye chain in both directions", async ({
  page,
  sampleApi,
}) => {
  const { companyId, workerA, workerB, quality, red } =
    await seedMasters(sampleApi);
  const created = await apiJson<{ id: string }>(
    sampleApi,
    "/api/job-work/records",
    "POST",
    {
      revision: null,
      reason: "",
      fields: {
        companyId,
        date: "2026-12-26",
        jobWorkerId: workerA.id,
        jobWorkerName: workerA.name,
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        remarks: "",
        makeChallan: true,
        typeId: "job_work",
        typeName: "Job Work Delivery Challan",
        lots: [
          {
            key: crypto.randomUUID(),
            lotNo: "598",
            denier: quality.name,
            colorId: red.id,
            colorLabel: red.name,
            allocations: [],
            redyeOf: [],
            boxes: [
              {
                key: crypto.randomUUID(),
                boxNo: "",
                cones: "80",
                grossKg: "160",
                packingTareKg: "0",
                skipTareIds: [],
                packType: "box",
              },
            ],
          },
        ],
      },
    },
    opHeaders(),
  );
  const detail = await apiJson<{ lotStates: { id: string }[] }>(
    sampleApi,
    `/api/job-work/records/${created.id}?company=${companyId}`,
  );
  const sourceLotId = detail.lotStates[0].id;
  await apiJson(
    sampleApi,
    `/api/job-work/lots/${sourceLotId}/returns?company=${companyId}`,
    "POST",
    {
      date: "2026-12-26",
      cones: 80,
      rejectedCones: 20,
      rest: "close",
    },
    opHeaders(),
  );

  await openJobWork(page);
  const rejChip = page.getByRole("button", { name: /^Rejected/ });
  await rejChip.evaluate((el) =>
    el.scrollIntoView({ inline: "center", block: "nearest" }),
  );
  await rejChip.click();
  const rejectRow = page.locator(".jw-reject-row").filter({ hasText: "598" });
  await expect(rejectRow.getByText("20 rejected")).toBeVisible();
  const width = page.viewportSize()?.width ?? 1440;
  const rejectSearch = page.getByRole("searchbox", { name: "Search lots" });
  await expect(rejectSearch).toBeVisible();
  await rejectSearch.fill("no-such-reject");
  await expect(page.getByText("No matching records")).toBeVisible();
  await rejectSearch.fill(`598 ${workerA.name.split(" ")[0]}`);
  await expect(rejectRow).toBeVisible();
  await rejectSearch.fill("");
  if (width >= 768) {
    await expect(rejectRow.getByText("20 rejected")).toBeVisible();
  }

  // Remove 5 with undo
  await rejectRow.getByRole("button", { name: "Remove" }).click();
  const remDialog = page.locator('[data-slot="dialog-content"]');
  await remDialog.locator('input[inputmode="numeric"]').fill("5");
  await remDialog.getByRole("button", { name: "Remove" }).click();
  await expect(rejectRow.getByText("15 rejected")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rejectRow.getByText("20 rejected")).toBeVisible();

  // Send rejects for re-dyeing to a different job worker
  await rejectRow.locator(".jw-reject-check input").click();
  await page.getByRole("button", { name: "Send for re-dyeing" }).click();
  await expect(page.getByText("Re-dye from Lot 598 · 20 cones")).toBeVisible();
  await pickMasterOption(page, "Job worker", workerB.name);
  await page.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(page.locator(".jw-page")).toBeVisible();

  // Check forward re-dye chain on original Lot 598 under Returned
  const returnedChip = page.getByRole("button", { name: /^Returned/ });
  await returnedChip.evaluate((el) =>
    el.scrollIntoView({ inline: "center", block: "nearest" }),
  );
  await returnedChip.click();
  await page
    .getByRole("button", { name: /Lot 598/ })
    .first()
    .click();
  await expect(
    page.locator('[data-work-page="job-work-detail"]'),
  ).toBeVisible();
  await expect(page.getByText(/Sent again as Lot/)).toBeVisible();

  // Delete is refused clearly when lot has returns/re-dye
  await page.getByRole("button", { name: "Delete job work" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(
    page
      .locator(".toast-title, .toast-description")
      .filter({
        hasText: /cannot be removed/i,
      })
      .first(),
  ).toBeVisible();
});

test("rows= handoff groups same denier/color/worker into one lot, uses remaining cones, and queues multiple workers", async ({
  page,
  sampleApi,
}) => {
  const { companyId, workerA, workerB, party, quality, red } =
    await seedMasters(sampleApi);
  const created = await apiJson<{
    orders: { id: string }[];
  }>(
    sampleApi,
    "/api/orders",
    "POST",
    {
      companyId,
      date: "2026-12-26",
      orders: [
        {
          partyId: party.id,
          deliveryLocationId: null,
          denier: quality.name,
          colorId: red.id,
          jobWorkerId: workerA.id,
          targetCones: 40,
          targetKg: 80,
          notes: null,
        },
        {
          partyId: party.id,
          deliveryLocationId: null,
          denier: quality.name,
          colorId: red.id,
          jobWorkerId: workerA.id,
          targetCones: 60,
          targetKg: 120,
          notes: null,
        },
        {
          partyId: party.id,
          deliveryLocationId: null,
          denier: quality.name,
          colorId: red.id,
          jobWorkerId: workerB.id,
          targetCones: 30,
          targetKg: 60,
          notes: null,
        },
      ],
    },
    opHeaders(),
  );
  const ids = created.orders.map((order) => order.id).join(",");

  await page.goto(
    `/challans?task=new&type=job_work&rows=${encodeURIComponent(ids)}`,
  );
  await expect(page.locator('[data-work-page="job-work-form"]')).toBeVisible();
  await expect(page.getByText("1 of 2")).toBeVisible();
  // First two rows merged into ONE lot of 100 cones
  await expect(page.locator(".dc-group-card")).toHaveCount(1);
  await expect(page.getByText("100 of 100 cones")).toBeVisible();

  // Save first challan -> advances to 2 of 2 (workerB, 30 cones)
  await page.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(page.getByText("2 of 2")).toBeVisible();
  await expect(page.getByText("30 of 30 cones")).toBeVisible();
});

test("opening a job worker supports ?worker=, browser Back, phone Back, tag removal, search from Job workers, and No order filter", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  const { companyId, workerA, party, quality, red } =
    await seedMasters(sampleApi);
  const createdOrder = await apiJson<{
    orders: { id: string }[];
  }>(
    sampleApi,
    "/api/orders",
    "POST",
    {
      companyId,
      date: "2026-12-26",
      orders: [
        {
          partyId: party.id,
          deliveryLocationId: null,
          denier: quality.name,
          colorId: red.id,
          jobWorkerId: workerA.id,
          targetCones: 50,
          targetKg: 100,
          notes: null,
        },
      ],
    },
    opHeaders(),
  );
  const firstOrder = createdOrder.orders[0];
  if (!firstOrder) throw new Error("Expected created order");
  const orderId = firstOrder.id;
  const createLot = (
    lotNo: string,
    allocations: { orderId: string; cones: number }[],
  ) =>
    apiJson<{ id: string }>(
      sampleApi,
      "/api/job-work/records",
      "POST",
      {
        revision: null,
        reason: "",
        fields: {
          companyId,
          date: "2026-12-26",
          jobWorkerId: workerA.id,
          jobWorkerName: workerA.name,
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "",
          makeChallan: true,
          typeId: "job_work",
          typeName: "Job Work Delivery Challan",
          lots: [
            {
              key: crypto.randomUUID(),
              lotNo,
              denier: quality.name,
              colorId: red.id,
              colorLabel: red.name,
              allocations,
              redyeOf: [],
              boxes: [
                {
                  key: crypto.randomUUID(),
                  boxNo: "",
                  cones: "50",
                  grossKg: "100",
                  packingTareKg: "0",
                  skipTareIds: [],
                  packType: "box",
                },
              ],
            },
          ],
        },
      },
      opHeaders(),
    );
  const linked = await createLot("701", [{ orderId, cones: 50 }]);
  const advance = await createLot("702", []);
  const retLinked = await createLot("703", [{ orderId, cones: 50 }]);
  const retAdvance = await createLot("704", []);
  for (const created of [retLinked, retAdvance]) {
    const detail = await apiJson<{ lotStates: { id: string }[] }>(
      sampleApi,
      `/api/job-work/records/${created.id}?company=${companyId}`,
    );
    await apiJson(
      sampleApi,
      `/api/job-work/lots/${detail.lotStates[0].id}/returns?company=${companyId}`,
      "POST",
      { date: "2026-12-26", cones: 50, rejectedCones: 0, rest: "close" },
      opHeaders(),
    );
  }
  expect(linked.id).toBeTruthy();
  expect(advance.id).toBeTruthy();

  await openJobWork(page);
  const chips = page.getByRole("group", { name: "Filter job work" });
  await expect(chips.getByRole("button")).toHaveText([
    /^Job workers/,
    /^Returned/,
    /^Rejected/,
  ]);
  await expect(
    chips.getByRole("button", { name: /^Job workers/ }),
  ).toHaveAttribute("aria-pressed", "true");

  // Search directly from Job workers lists matching open lots; clearing returns to workers.
  const search = page.getByRole("searchbox", { name: "Search lots" });
  await search.fill("702");
  await expect(page.getByText("Lot 702")).toBeVisible();
  await expect(page.getByText("Lot 701")).toHaveCount(0);
  await search.fill("");
  await expect(
    page
      .locator(
        ".data-table tbody tr[data-index], .receipt-card:not(.register-loading-card) button.receipt-title",
      )
      .filter({ hasText: workerA.name })
      .first(),
  ).toBeVisible();

  // Open worker -> ?worker=<id>, removable tag, both lots visible.
  await page
    .locator(
      ".data-table tbody tr[data-index], .receipt-card:not(.register-loading-card) button.receipt-title",
    )
    .filter({ hasText: workerA.name })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`\\?worker=${workerA.id}`));
  await expect(page.getByText("Lot 701")).toBeVisible();
  await expect(page.getByText("Lot 702")).toBeVisible();
  const workerTag = page
    .getByRole("group", { name: "Active filters" })
    .getByRole("button", {
      name: `Remove Job worker: ${workerA.name} filter`,
    });
  await expect(workerTag).toBeVisible();

  // Order filter: No order shows only unassigned lots inside worker view.
  const openOrderFilter = async () => {
    await page.getByRole("button", { name: /^Filter/ }).click();
    if (isMobile) {
      const sheet = page.getByRole("dialog", { name: /^Filter/ });
      await sheet.getByRole("combobox", { name: "Order", exact: true }).click();
      await page.getByRole("option", { name: "No order", exact: true }).click();
      await page.keyboard.press("Escape");
    } else {
      await page.getByRole("menuitem", { name: /^Order/ }).hover();
      await page.getByRole("menuitemradio", { name: "No order" }).click();
      await page.keyboard.press("Escape");
    }
  };
  await openOrderFilter();
  await expect(page.getByText("Lot 702")).toBeVisible();
  await expect(page.getByText("Lot 701")).toHaveCount(0);
  const orderTag = page
    .getByRole("group", { name: "Active filters" })
    .getByRole("button", { name: "Remove Order: No order filter" });
  await expect(orderTag).toBeVisible();
  await orderTag.click();
  await expect(page.getByText("Lot 701")).toBeVisible();

  // Browser Back returns to Job workers.
  await page.goBack();
  await expect(page).not.toHaveURL(/\?worker=/);
  await expect(
    page
      .locator(
        ".data-table tbody tr[data-index], .receipt-card:not(.register-loading-card) button.receipt-title",
      )
      .filter({ hasText: workerA.name })
      .first(),
  ).toBeVisible();

  // Open again via direct link and remove the tag to return to Job workers.
  await page.goto(`/job-work?worker=${workerA.id}`);
  await expect(page.getByText("Lot 701")).toBeVisible();
  await workerTag.click();
  await expect(page).not.toHaveURL(/\?worker=/);
  await expect(
    page
      .locator(
        ".data-table tbody tr[data-index], .receipt-card:not(.register-loading-card) button.receipt-title",
      )
      .filter({ hasText: workerA.name })
      .first(),
  ).toBeVisible();

  // Phone header Back returns to Job workers too.
  if (isMobile) {
    await page
      .locator(".receipt-card:not(.register-loading-card) button.receipt-title")
      .filter({ hasText: workerA.name })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`\\?worker=${workerA.id}`));
    await page.getByRole("button", { name: "Back to job workers" }).click();
    await expect(page).not.toHaveURL(/\?worker=/);
    await expect(
      page
        .locator(
          ".receipt-card:not(.register-loading-card) button.receipt-title",
        )
        .filter({ hasText: workerA.name })
        .first(),
    ).toBeVisible();
  }

  // Returned chip shows returned lots and supports Order: No order + Assign to order.
  await chips.getByRole("button", { name: /^Returned/ }).click();
  await expect(page.getByText("Lot 703")).toBeVisible();
  await expect(page.getByText("Lot 704")).toBeVisible();
  await openOrderFilter();
  await expect(page.getByText("Lot 704")).toBeVisible();
  await expect(page.getByText("Lot 703")).toHaveCount(0);
  const row704 = page
    .locator("tr, .receipt-card")
    .filter({ hasText: "Lot 704" })
    .first();
  await pickRowAction(row704, "Assign to order");
  await expect(
    page.getByRole("dialog").filter({ hasText: /order/i }).first(),
  ).toBeVisible();
});

test("focus stays at the row after one of its actions", async ({
  page,
  sampleApi,
}) => {
  await apiJson(
    sampleApi,
    "/api/job-work/records",
    "POST",
    {
      revision: null,
      reason: "",
      fields: {
        companyId: COMPANY,
        date: "2026-12-30",
        jobWorkerId: "test-worker",
        jobWorkerName: "Surat Dye Works",
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        remarks: "",
        makeChallan: false,
        typeId: null,
        typeName: "",
        tareItems: [],
        lots: ["901", "902", "903"].map((lotNo) => ({
          key: lotNo,
          lotNo,
          denier: "150/48",
          colorId: null,
          colorLabel: "",
          allocations: [],
          redyeOf: [],
          boxes: [
            {
              key: lotNo,
              boxNo: "",
              cones: "10",
              grossKg: "",
              packingTareKg: "",
              skipTareIds: [],
              packType: "box",
            },
          ],
        })),
      },
    },
    {
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
  );
  await page.goto("/job-work?worker=test-worker");
  const row = (lotNo: string) =>
    registerRows(page).filter({ hasText: `Lot ${lotNo}` });
  await pickRowAction(row("902"), "Edit");
  await expect(page.locator('[data-work-page="job-work-form"]')).toBeVisible();
  await page.goBack();
  await expect(
    row("902").getByRole("button", { name: /^More actions for/ }),
  ).toBeFocused();

  await pickRowAction(row("902"), "Mark returned");
  await expect(row("902")).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.activeElement?.closest("[data-index]")?.textContent ?? "",
      ),
    )
    .toMatch(/Lot 90[13]/);
});

test("a color chosen for a lot is not dropped without asking", async ({
  page,
}) => {
  await page.goto("/job-work?worker=test-worker");
  await pickRowAction(registerRows(page).first(), /Assign to order|Edit color/);
  const dialog = page.getByRole("dialog");
  const color = dialog.getByRole("combobox", { name: "Color", exact: true });
  await color.click();
  await page.getByRole("option", { name: "SKY", exact: true }).click();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  const question = page.getByRole("alertdialog");
  await question.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(registerRows(page).first()).toContainText("SKY");
});
