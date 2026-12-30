import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

const COMPANY = "test-company";

type ApiClient = {
  request: (url: string, init?: RequestInit) => Response | Promise<Response>;
};

async function apiJson<T>(
  sampleApi: ApiClient,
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

async function seedJourney(sampleApi: ApiClient) {
  const tag = crypto.randomUUID().slice(0, 6);
  const partyA = await apiJson<{ record: { id: string; name: string } }>(
    sampleApi,
    "/api/masters/party",
    "POST",
    {
      kind: "party",
      name: `Journey Party A ${tag}`,
      locations: [
        { id: crypto.randomUUID(), address: "Plot 1, Ring Road, Surat" },
      ],
    },
  );
  const partyB = await apiJson<{ record: { id: string; name: string } }>(
    sampleApi,
    "/api/masters/party",
    "POST",
    {
      kind: "party",
      name: `Journey Party B ${tag}`,
      locations: [
        { id: crypto.randomUUID(), address: "Plot 2, Varachha, Surat" },
      ],
    },
  );
  const worker = await apiJson<{ record: { id: string; name: string } }>(
    sampleApi,
    "/api/masters/party",
    "POST",
    {
      kind: "party",
      name: `Journey Dyeing ${tag}`,
      locations: [],
    },
  );
  const quality = await apiJson<{ record: { id: string; name: string } }>(
    sampleApi,
    "/api/masters/quality",
    "POST",
    { kind: "quality", name: `160/${tag}` },
  );
  const red = await apiJson<{ record: { id: string; name: string } }>(
    sampleApi,
    "/api/masters/color",
    "POST",
    { kind: "color", name: `Red ${tag}` },
  );
  const black = await apiJson<{ record: { id: string; name: string } }>(
    sampleApi,
    "/api/masters/color",
    "POST",
    { kind: "color", name: `Black ${tag}` },
  );

  const orderA = await apiJson<{
    order: { id: string; number: number; lines: { id: string }[] };
  }>(
    sampleApi,
    "/api/orders",
    "POST",
    {
      companyId: COMPANY,
      partyId: partyA.record.id,
      deliveryLocationId: null,
      date: "2026-12-26",
      dueDate: "2026-12-30",
      notes: "",
      lines: [
        {
          denier: quality.record.name,
          colorId: red.record.id,
          jobWorkerId: worker.record.id,
          targetCones: 50,
          targetKg: null,
        },
        {
          denier: quality.record.name,
          colorId: black.record.id,
          jobWorkerId: worker.record.id,
          targetCones: 200,
          targetKg: null,
        },
      ],
    },
    opHeaders(),
  );

  const orderB = await apiJson<{
    order: { id: string; number: number; lines: { id: string }[] };
  }>(
    sampleApi,
    "/api/orders",
    "POST",
    {
      companyId: COMPANY,
      partyId: partyB.record.id,
      deliveryLocationId: null,
      date: "2026-12-25",
      dueDate: "2026-12-30",
      notes: "",
      lines: [
        {
          denier: quality.record.name,
          colorId: red.record.id,
          jobWorkerId: worker.record.id,
          targetCones: 50,
          targetKg: null,
        },
      ],
    },
    opHeaders(),
  );

  return {
    partyA: partyA.record,
    partyB: partyB.record,
    worker: worker.record,
    quality: quality.record,
    red: red.record,
    black: black.record,
    orderA: orderA.order,
    orderB: orderB.order,
    lineARed: orderA.order.lines[0].id,
    lineABlack: orderA.order.lines[1].id,
    lineBRed: orderB.order.lines[0].id,
  };
}

async function openOrdersRowActions(
  page: Page,
  rowText: string,
  colorText: string,
  isMobile: boolean,
) {
  const rowSelector = isMobile
    ? ".order-row-card:not([aria-hidden])"
    : ".order-row-line:not([aria-hidden])";
  const row = page
    .locator(rowSelector)
    .filter({ hasText: rowText })
    .filter({ hasText: colorText })
    .first();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: /^More actions for / }).click();
  return page.locator('[role="menuitem"], .ui-field-sheet button');
}

async function narrowToQuality(
  page: Page,
  qualityName: string,
  isMobile: boolean,
) {
  if (!isMobile) {
    await page
      .getByRole("searchbox", { name: "Search order rows" })
      .fill(qualityName);
  }
}

test("full yarn journey: combine two parties into one lot, return with shortage kept pending, split ready counts, deliver, mark lost, finish, re-dye, and match Tracker", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  test.setTimeout(90_000);
  const fx = await seedJourney(sampleApi);
  const rowSelector = isMobile
    ? ".order-row-card:not([aria-hidden])"
    : ".order-row-line:not([aria-hidden])";

  // 1. Open Orders (Rows view), ensure we are in Rows mode, tick both Red rows.
  await page.goto("/orders");
  await expect(
    page.getByRole("heading", { name: "Orders", exact: true, level: 1 }),
  ).toBeVisible();
  const rowsBtn = page
    .getByRole("group", { name: "Rows or orders", exact: true })
    .getByRole("button", { name: "Rows", exact: true });
  await expect(rowsBtn).toBeVisible();
  if ((await rowsBtn.getAttribute("aria-pressed")) !== "true") {
    await rowsBtn.click();
  }
  await expect(page.locator(rowSelector).first()).toBeVisible();

  // Filter on wide so only our 3 rows show; on phone the newest orders sit at the top.
  await narrowToQuality(page, fx.quality.name, isMobile);
  if (!isMobile) {
    await expect(page.locator(rowSelector)).toHaveCount(3);
  }

  if (isMobile) {
    await page.getByRole("button", { name: "Select", exact: true }).click();
  }
  const rowARed = page
    .locator(rowSelector)
    .filter({ hasText: fx.partyA.name })
    .filter({ hasText: fx.red.name });
  const rowBRed = page
    .locator(rowSelector)
    .filter({ hasText: fx.partyB.name })
    .filter({ hasText: fx.red.name });
  await rowARed.locator('input[type="checkbox"]').click();
  await rowBRed.locator('input[type="checkbox"]').click();

  // 2. Send both Red rows together as ONE lot of 100 with typed gross and tare.
  await page
    .getByRole("region", { name: "Selected order rows actions" })
    .getByRole("button", { name: "Send to job work", exact: true })
    .click();

  const jwForm = page.locator('[data-work-page="job-work-form"]');
  await expect(jwForm).toBeVisible();
  await expect(jwForm.locator("[data-jw-lot]")).toHaveCount(1);
  await expect(jwForm).toContainText("100 of 100 cones");

  if (isMobile) {
    const decimals = jwForm.locator('.br-card input[inputmode="decimal"]');
    await decimals.nth(0).fill("105");
    await decimals.nth(1).fill("5");
  } else {
    await jwForm.getByLabel("Gross weight, lot 1, box 1").fill("105");
    await jwForm.getByLabel("Packing tare, lot 1, box 1").fill("5");
    await expect(jwForm.locator(".br-net").first()).toHaveText("100");
  }
  await jwForm
    .getByRole("button", { name: "Save challan", exact: true })
    .click();
  await expect(jwForm).toBeHidden();

  // Fetch the created lot id and lot number so we can cross-check API state honestly.
  const lotsAfterSend = await apiJson<{
    lots: {
      id: string;
      lotNo: string;
      recordId: string;
      state: string;
      sentCones: number | null;
      sentKg: number | null;
      pendingCones: number | null;
      lostCones: number;
      goodCones: number | null;
      rejectedCones: number;
    }[];
  }>(
    sampleApi,
    `/api/job-work/lots?company=${COMPANY}&q=${encodeURIComponent(fx.quality.name)}&state=all`,
  );
  expect(lotsAfterSend.lots).toHaveLength(1);
  const mainLot = lotsAfterSend.lots[0];
  expect(mainLot.sentCones).toBe(100);
  expect(mainLot.sentKg).toBe(100);
  expect(mainLot.state).toBe("out");

  // 3. One-tap return on Job Work -> Add count: 97 back, 10 rejected, "3 still with job worker".
  await page.goto("/job-work");
  await expect(page.locator(".jw-page")).toBeVisible();
  const lotCard = page
    .locator("tr, .receipt-card")
    .filter({ hasText: `Lot ${mainLot.lotNo}` })
    .first();
  await expect(lotCard).toBeVisible();
  await lotCard.getByRole("button", { name: "Mark returned" }).click();
  await expect(
    page
      .locator(".toast-title")
      .filter({ hasText: `Lot ${mainLot.lotNo} returned` }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add count" }).click();

  const countDialog = page.locator('[data-slot="dialog-content"]');
  await expect(countDialog).toBeVisible();
  await countDialog.getByLabel("Cones back").fill("97");
  await countDialog.getByLabel("Rejected").fill("10");
  await countDialog.getByLabel("Weight (kg)").fill("96");
  await expect(countDialog.getByText("3 still with job worker")).toBeVisible();
  await expect(countDialog.getByText("3 lost")).toBeVisible();
  await countDialog.getByText("3 still with job worker").click();
  await countDialog.getByRole("button", { name: "Save return" }).click();
  await expect(
    page
      .locator(".toast-title")
      .filter({ hasText: `Lot ${mainLot.lotNo} count saved` }),
  ).toBeVisible();

  // Verify the Add count missing-cone choice fix: 3 pending, 0 lost, lot stays partial!
  const lotsAfterCount = await apiJson<{
    lots: {
      id: string;
      state: string;
      goodCones: number | null;
      rejectedCones: number;
      pendingCones: number | null;
      lostCones: number;
      returns?: {
        cones: number | null;
        rejectedCones: number;
        rest?: string;
      }[];
    }[];
  }>(
    sampleApi,
    `/api/job-work/lots?company=${COMPANY}&q=${encodeURIComponent(fx.quality.name)}&state=all`,
  );
  const countedLot = lotsAfterCount.lots.find((l) => l.id === mainLot.id);
  expect(countedLot).toBeDefined();
  expect(countedLot?.state).toBe("partial");
  expect(countedLot?.pendingCones).toBe(3);
  expect(countedLot?.lostCones).toBe(0);
  expect(countedLot?.goodCones).toBe(87);
  expect(countedLot?.rejectedCones).toBe(10);

  // 4. Both Red rows on Orders show 44 and 43 ready, 5 and 5 rejected.
  const rowsAfterCount = await apiJson<{
    rows: {
      id: string;
      partyName: string;
      colorName: string | null;
      stage: string;
      progress: {
        sentCones: number;
        goodCones: number;
        readyCones: number | null;
        rejectedCones: number;
        lostCones: number;
        deliveredCones: number;
        hasOpenLot: boolean;
      };
    }[];
  }>(
    sampleApi,
    `/api/orders/rows?company=${COMPANY}&q=${encodeURIComponent(fx.quality.name)}`,
  );
  const aRedData = rowsAfterCount.rows.find((r) => r.id === fx.lineARed);
  const bRedData = rowsAfterCount.rows.find((r) => r.id === fx.lineBRed);
  expect(aRedData?.progress.readyCones).toBe(44);
  expect(aRedData?.progress.rejectedCones).toBe(5);
  expect(aRedData?.progress.hasOpenLot).toBe(true);
  expect(bRedData?.progress.readyCones).toBe(43);
  expect(bRedData?.progress.rejectedCones).toBe(5);
  expect(bRedData?.progress.hasOpenLot).toBe(true);

  await page.goto("/orders");
  await narrowToQuality(page, fx.quality.name, isMobile);
  if (!isMobile) {
    await expect(page.locator(rowSelector)).toHaveCount(3);
  }
  const uiRowA = page
    .locator(rowSelector)
    .filter({ hasText: fx.partyA.name })
    .filter({ hasText: fx.red.name });
  const uiRowB = page
    .locator(rowSelector)
    .filter({ hasText: fx.partyB.name })
    .filter({ hasText: fx.red.name });
  await expect(uiRowA).toContainText("44");
  await expect(uiRowA).toContainText("5");
  await expect(uiRowB).toContainText("43");
  await expect(uiRowB).toContainText("5");

  // 5. Deliver Party A's 44 cones -> row must NOT be finished while 3 cones are still out.
  const menuA = await openOrdersRowActions(
    page,
    fx.partyA.name,
    fx.red.name,
    isMobile,
  );
  await menuA.filter({ hasText: "Make delivery challan" }).first().click();

  const dcForm = page.locator('[data-work-page="challan-form"]');
  await expect(dcForm).toBeVisible();
  const group = dcForm.locator(".dc-group-card").first();
  await expect(group).toContainText(`Lot ${mainLot.lotNo}`);
  await group.locator('input[data-dc-field="cones"]').first().fill("44");
  await group.locator('input[data-dc-field="grossKg"]').first().fill("46");
  await group.locator('input[data-dc-field="packingTareKg"]').first().fill("2");
  await expect(group).toContainText("44 of 44 cones ready");
  // Because 3 cones are still out with the job worker, Row finished stays OFF!
  await expect(group.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await dcForm
    .getByRole("button", { name: "Save challan", exact: true })
    .click();
  await expect(dcForm).toBeHidden();

  const rowsAfterDeliver = await apiJson<{
    rows: { id: string; stage: string; progress: { deliveredCones: number } }[];
  }>(
    sampleApi,
    `/api/orders/rows?company=${COMPANY}&q=${encodeURIComponent(fx.quality.name)}`,
  );
  const aAfterDeliver = rowsAfterDeliver.rows.find((r) => r.id === fx.lineARed);
  expect(aAfterDeliver?.progress.deliveredCones).toBe(44);
  expect(aAfterDeliver?.stage).not.toBe("finished");

  // 6. Mark the last 3 cones lost on the lot detail page.
  await page.goto(`/job-work?task=view:${mainLot.recordId}`);
  const jwDetail = page.locator('[data-work-page="job-work-detail"]');
  await expect(jwDetail).toBeVisible();
  await jwDetail.getByRole("button", { name: "Return with count" }).click();
  const lossDialog = page
    .locator('[data-slot="dialog-content"]')
    .filter({ has: page.getByLabel("Cones back") });
  await expect(lossDialog).toBeVisible();
  await lossDialog.getByLabel("Cones back").fill("0");
  await expect(lossDialog.getByText("3 still with job worker")).toBeVisible();
  await expect(lossDialog.getByText("3 lost")).toBeVisible();
  await lossDialog.getByText("3 lost").click();
  await lossDialog.getByRole("button", { name: "Save return" }).click();
  await expect(lossDialog).toBeHidden();
  await expect(jwDetail).toContainText("3 cones");

  // Verify lot is now returned with 3 lost and 0 pending.
  const lotsAfterLoss = await apiJson<{
    lots: {
      id: string;
      state: string;
      lostCones: number;
      pendingCones: number | null;
      goodCones: number | null;
      rejectedCones: number;
    }[];
  }>(
    sampleApi,
    `/api/job-work/lots?company=${COMPANY}&q=${encodeURIComponent(fx.quality.name)}&state=all`,
  );
  const closedLot = lotsAfterLoss.lots.find((l) => l.id === mainLot.id);
  expect(closedLot?.state).toBe("returned");
  expect(closedLot?.lostCones).toBe(3);
  expect(closedLot?.pendingCones).toBe(0);
  expect(closedLot?.goodCones).toBe(87);
  expect(closedLot?.rejectedCones).toBe(10);

  // Finish Party A's Red row by hand (all delivered, nothing left at job worker).
  await page.goto("/orders");
  await narrowToQuality(page, fx.quality.name, isMobile);
  const finishMenu = await openOrdersRowActions(
    page,
    fx.partyA.name,
    fx.red.name,
    isMobile,
  );
  await finishMenu.filter({ hasText: "Finish row" }).first().click();
  await expect(
    page
      .locator(".toast-title, .toast-description")
      .filter({ hasText: /finished/i })
      .first(),
  ).toBeVisible();

  // 7. Re-dye the 10 rejects as a new lot.
  await page.goto("/job-work");
  const rejChip = page.getByRole("button", { name: /^Rejected/ });
  await rejChip.evaluate((el) =>
    el.scrollIntoView({ inline: "center", block: "nearest" }),
  );
  await rejChip.click();
  const rejectRow = page
    .locator(".jw-reject-row")
    .filter({ hasText: mainLot.lotNo });
  await expect(rejectRow.getByText("10 rejected")).toBeVisible();
  await rejectRow.locator(".jw-reject-check input").click();
  await page.getByRole("button", { name: "Send for re-dyeing" }).click();
  const redyeForm = page.locator('[data-work-page="job-work-form"]');
  await expect(redyeForm).toBeVisible();
  await expect(
    redyeForm.getByText(
      new RegExp(`Re-dye from Lot ${mainLot.lotNo}.*10 cones`),
    ),
  ).toBeVisible();
  await redyeForm
    .getByRole("button", { name: "Save challan", exact: true })
    .click();
  await expect(redyeForm).toBeHidden();

  // 8. Compare Orders, Job Work, and Tracker numbers.
  const [finalOpenOrders, finalFinishedOrders, finalWorkers, trackerOrders] =
    await Promise.all([
      apiJson<{
        rows: {
          id: string;
          stage: string;
          progress: {
            sentCones: number;
            goodCones: number;
            rejectedCones: number;
            lostCones: number;
            deliveredCones: number;
          };
        }[];
      }>(
        sampleApi,
        `/api/orders/rows?company=${COMPANY}&q=${encodeURIComponent(fx.quality.name)}`,
      ),
      apiJson<{
        rows: {
          id: string;
          stage: string;
          progress: {
            sentCones: number;
            goodCones: number;
            rejectedCones: number;
            lostCones: number;
            deliveredCones: number;
          };
        }[];
      }>(
        sampleApi,
        `/api/orders/rows?company=${COMPANY}&q=${encodeURIComponent(fx.quality.name)}&needs=finished`,
      ),
      apiJson<{
        workers: {
          jobWorkerId: string;
          jobWorkerName: string;
          sentCones: number;
          goodCones: number;
          rejectedCones: number;
          lostCones: number;
          pendingCones: number;
        }[];
      }>(sampleApi, `/api/job-work/workers?company=${COMPANY}`),
      apiJson<{
        totals: {
          orderedCones: number;
          sentCones: number;
          goodCones: number;
          rejectedCones: number;
          lostCones: number;
          deliveredCones: number;
          leftCones: number | null;
        };
        entries: {
          id: string;
          orderedCones: number | null;
          sentCones: number;
          goodCones: number;
          rejectedCones: number;
          lostCones: number;
          deliveredCones: number;
          leftCones: number | null;
        }[];
      }>(
        sampleApi,
        `/api/tracker?company=${COMPANY}&tab=orders&q=${encodeURIComponent(fx.quality.name)}`,
      ),
    ]);

  const finalOrderRows = [...finalOpenOrders.rows, ...finalFinishedOrders.rows];
  const orderARedFinal = finalOrderRows.find((r) => r.id === fx.lineARed);
  const orderBRedFinal = finalOrderRows.find((r) => r.id === fx.lineBRed);
  const orderABlackFinal = finalOrderRows.find((r) => r.id === fx.lineABlack);
  expect(orderARedFinal?.stage).toBe("finished");
  expect(orderARedFinal?.progress.deliveredCones).toBe(44);
  expect(orderBRedFinal?.progress.goodCones).toBe(43);
  expect(orderABlackFinal?.progress.sentCones).toBe(0);

  // Every cone of the job worker adds up; Tracker reads the same endpoint (100 sent + 10 re-dye = 110; 10 still there).
  const jwWorker = finalWorkers.workers.find(
    (w) => w.jobWorkerId === fx.worker.id,
  );
  expect(jwWorker).toBeDefined();
  expect(jwWorker?.sentCones).toBe(110);
  expect(jwWorker?.goodCones).toBe(87);
  expect(jwWorker?.rejectedCones).toBe(10);
  expect(jwWorker?.lostCones).toBe(3);
  expect(jwWorker?.pendingCones).toBe(10);

  // Tracker By order totals match Orders rows (ordered 300, sent 100, good 87, rejected 10, lost 3, delivered 44).
  expect(trackerOrders.totals.orderedCones).toBe(300);
  expect(trackerOrders.totals.sentCones).toBe(100);
  expect(trackerOrders.totals.goodCones).toBe(87);
  expect(trackerOrders.totals.rejectedCones).toBe(10);
  expect(trackerOrders.totals.lostCones).toBe(3);
  expect(trackerOrders.totals.deliveredCones).toBe(44);

  const trackerARed = trackerOrders.entries.find((e) => e.id === fx.lineARed);
  expect(trackerARed?.leftCones).toBeNull();
  const trackerBRed = trackerOrders.entries.find((e) => e.id === fx.lineBRed);
  expect(trackerBRed?.leftCones).toBe(50);

  // Verify the Tracker UI shows our rows and worker numbers cleanly.
  await page.goto("/tracker");
  await expect(
    page.getByRole("heading", { name: "Tracker", exact: true, level: 1 }),
  ).toBeVisible();
  if (!isMobile) {
    await page
      .getByRole("searchbox", { name: "Search tracker" })
      .fill(fx.quality.name);
    await expect(page.locator(".tracker-table tbody tr")).toHaveCount(3);
    await expect(page.locator(".tracker-totals")).toContainText("300");
    await expect(page.locator(".tracker-totals")).toContainText("87");
    await expect(page.locator(".tracker-totals")).toContainText("44");
    await page.getByRole("searchbox", { name: "Search tracker" }).fill("");
  }
  await page
    .getByRole("group", { name: "Tracker view", exact: true })
    .getByRole("button", { name: "By job worker", exact: true })
    .click();
  await expect(page.getByText(fx.worker.name).first()).toBeVisible();
});
