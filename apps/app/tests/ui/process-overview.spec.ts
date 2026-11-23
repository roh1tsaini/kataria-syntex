import { expect, newReceipt, test } from "./fixtures/app";
import {
  jobSendRecordSchema,
  jobSendRequestHash,
  jobSendSchema,
  resolveRawStockSummary,
  workerArrivalSaveResultSchema,
  type JobWorkData,
  type RawEntry,
  type RawStockRegister,
  type WorkerArrivalPage,
} from "@kataria-syntex/shared";
import type { createDemoApi } from "../../scripts/demo/api";
import { dragCard } from "./fixtures/pointer-drag";

type Demo = ReturnType<typeof createDemoApi>;

async function seedProcess(
  api: Demo,
  qcStatus: "failed" | "unchecked" = "failed",
) {
  const date = new Date().toISOString().slice(0, 10);
  const sendResponse = await api.request("/api/job-work/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: crypto.randomUUID(),
      companyId: "demo-company",
      workerId: "demo-worker",
      sourceBatchId: "demo-entry-1",
      date,
      material: "raw",
      grossKg: 100,
      manualLessKg: 0,
      cones: null,
      bags: 0,
      allMaterialMoved: false,
      tubeTareId: null,
      bagTareId: null,
      colorIds: [null],
      remarks: null,
    }),
  });
  expect(sendResponse.status).toBe(201);
  const send = jobSendRecordSchema.parse(
    ((await sendResponse.json()) as { send: unknown }).send,
  );
  const measurements = { grossKg: null, tareKg: null, netKg: 40 };
  const arrivalResponse = await api.request("/api/job-work/arrivals", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      id: crypto.randomUUID(),
      companyId: send.companyId,
      workerId: send.workerId,
      date,
      challanNo: "OVERVIEW-RETURN",
      notes: null,
      measurements,
      outputs: [
        {
          id: crypto.randomUUID(),
          matchingStatus: "matched",
          measurements,
          recovered: false,
          qcStatus,
          lotNo: null,
          denier: null,
          colorId: null,
          bags: null,
          cones: null,
          sourceLinks: [
            {
              sendId: send.id,
              netKg: null,
              cones: null,
              coneRelation: "unknown",
            },
          ],
        },
      ],
    }),
  });
  expect(arrivalResponse.status).toBe(201);
  return {
    send,
    arrival: workerArrivalSaveResultSchema.parse(await arrivalResponse.json())
      .record,
  };
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: Home combines the sources and keeps criteria in Board and List`, async ({
    page,
    demoApi,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    const { send, arrival } = await seedProcess(demoApi);
    await page.goto("/?extra=keep");
    const board = page.getByRole("region", { name: "Company process board" });
    await expect(board).toBeVisible();
    await expect(
      board.getByRole("region", { name: "Factory stock" }),
    ).toContainText("Available:");
    const sendCard = board.locator(`[data-record-id="send:${send.id}"]`);
    const returnCard = board.locator(
      `[data-record-id="arrival:${arrival.arrival.id}"]`,
    );
    await expect(sendCard).toContainText("Surat Dye Works");
    await expect(sendCard).toContainText("Pending: 60 kg");
    await expect(returnCard).toContainText("OVERVIEW-RETURN");
    await expect(returnCard).toContainText("1 failed portion");
    await expect(
      page.getByText(
        "Sales / dispatch are not recorded yet. Orders do not reserve or deduct stock yet.",
      ),
    ).toBeVisible();
    const search = page.getByRole("searchbox", {
      name: "Search process overview",
    });
    await search.fill("Surat Dye Works");
    await expect(sendCard).toBeVisible();
    await expect(returnCard).toBeVisible();
    await expect(
      board.getByRole("region", { name: "Factory stock" }),
    ).not.toContainText("Available:");
    await page.getByRole("button", { name: "List", exact: true }).click();
    await expect(page).toHaveURL(/view=list/);
    await expect(search).toHaveValue("Surat Dye Works");
    const list = page.getByRole("region", { name: "Company process list" });
    await expect(list).toContainText(send.number);
    await expect(list).toContainText("OVERVIEW-RETURN");
    await page.getByRole("button", { name: "Board", exact: true }).click();
    await expect(sendCard).toBeVisible();
    await expect(returnCard).toBeVisible();
    await expect(page).toHaveURL(/extra=keep/);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}

test("a matched return awaiting QC keeps its independent pending reason in both views", async ({
  page,
  demoApi,
}) => {
  const { arrival } = await seedProcess(demoApi, "unchecked");
  await page.goto("/");
  const card = page
    .getByRole("region", { name: "Company process board" })
    .locator(`[data-record-id="arrival:${arrival.arrival.id}"]`);
  await expect(card).toContainText("Matched");
  await expect(card).toContainText("1 portion awaiting QC");
  await expect(card).not.toContainText("failed portion");
  await page.getByRole("button", { name: "List", exact: true }).click();
  const list = page.getByRole("region", { name: "Company process list" });
  await page
    .getByRole("searchbox", { name: "Search process overview" })
    .fill("awaiting QC");
  await expect(list).toContainText("OVERVIEW-RETURN");
  await expect(list).toContainText("1 portion awaiting QC");
  await expect(list).not.toContainText("Worker responsibility open");
});

test("a partial send uses the receipt's actual batch, survives reload and returns to the retained overview", async ({
  page,
  demoApi,
}) => {
  const receipt = await newReceipt(page, "OVERVIEW-SEND");
  await receipt.getByLabel("Net weight", { exact: false }).fill("100");
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/api/raw-material"),
  );
  await receipt.getByRole("button", { name: "Add entry", exact: true }).click();
  const { entry } = (await (await created).json()) as { entry: RawEntry };
  const batchId = "distinct-overview-batch";
  await page.route("**/api/job-work?**", async (route) => {
    const result = (await (
      await demoApi.request(route.request().url())
    ).json()) as JobWorkData;
    await route.fulfill({
      json: {
        ...result,
        stock: result.stock.map((source) =>
          source.receiptId === entry.id ? { ...source, id: batchId } : source,
        ),
      },
    });
  });
  let sends = 0;
  let submitted = "";
  await page.route("**/api/job-work/send", async (route) => {
    sends += 1;
    const body = route.request().postDataJSON() as Record<string, unknown>;
    submitted = String(body.sourceBatchId);
    const response = await demoApi.request("/api/job-work/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, sourceBatchId: entry.id }),
    });
    const result = (await response.json()) as {
      send: Record<string, unknown>;
      [key: string]: unknown;
    };
    await route.fulfill({
      status: response.status,
      json: {
        ...result,
        requestHash: await jobSendRequestHash(jobSendSchema.parse(body)),
        send: { ...result.send, sourceBatchId: batchId },
      },
    });
  });
  await page.goto("/");
  const search = page.getByRole("searchbox", {
    name: "Search process overview",
  });
  await search.fill("OVERVIEW-SEND");
  const card = page.locator(`[data-record-id="raw:${entry.id}"]`);
  await expect(card).toContainText("Available: 100 kg");
  await card.getByRole("button", { name: /^Move / }).click();
  let form = page.locator('[data-work-page="job-send"]');
  await expect(form.getByRole("combobox", { name: "Source yarn" })).toHaveValue(
    /OVERVIEW-SEND/,
  );
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("task") === `send:${entry.id}`,
  );
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(search).toHaveValue("OVERVIEW-SEND");
  expect(sends).toBe(0);
  await card.getByRole("button", { name: /^Move / }).click();
  await page.reload();
  form = page.locator('[data-work-page="job-send"]');
  await expect(form.getByRole("combobox", { name: "Source yarn" })).toHaveValue(
    /OVERVIEW-SEND/,
  );
  await page.getByRole("button", { name: "Back", exact: true }).click();
  expect(sends).toBe(0);
  await search.fill("OVERVIEW-SEND");
  await card.getByRole("button", { name: /^Move / }).click();
  await form.getByRole("combobox", { name: "Job worker" }).click();
  await page
    .getByRole("option", { name: "Surat Dye Works", exact: true })
    .click();
  await form.getByLabel("Gross (kg)", { exact: true }).fill("40");
  await form.getByLabel("Enter less manually").check();
  await form.getByLabel("Less (kg)", { exact: true }).fill("0");
  await form
    .getByRole("button", { name: "Review send-out", exact: true })
    .click();
  await form
    .getByRole("button", { name: "Issue challan and send", exact: true })
    .click();
  await expect(form).toBeHidden();
  await expect(search).toHaveValue("OVERVIEW-SEND");
  await expect(card).toContainText("Available: 60 kg");
  await expect(page.getByRole("region", { name: "Job work" })).toContainText(
    "Pending: 40 kg",
  );
  expect(sends).toBe(1);
  expect(submitted).toBe(batchId);
});

test("dragging to job work opens the same send form and cancel makes no write", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Tests the wide board with both columns visible.");
  let sends = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/job-work/send"
    )
      sends += 1;
  });
  await page.goto("/");
  const board = page.getByRole("region", { name: "Company process board" });
  await dragCard(
    page,
    board
      .getByRole("region", { name: "Factory stock" })
      .locator("[data-pointer-draggable]")
      .first(),
    board.getByRole("region", { name: "Job work" }).getByRole("heading"),
  );
  const form = page.locator('[data-work-page="job-send"]');
  await expect(form).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(board).toBeVisible();
  expect(sends).toBe(0);
});

test("settlement access loads only authorized sources and has no mutation actions", async ({
  page,
  demoApi,
}) => {
  const { send } = await seedProcess(demoApi);
  const { user } = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...user,
          role: "staff",
          workRole: {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Settlement",
            permissions: ["job_work.settle"],
            allWorkPermissions: false,
            version: 1,
          },
        },
      },
    }),
  );
  let rawReads = 0;
  page.on("request", (request) => {
    if (
      request.method() === "GET" &&
      new URL(request.url()).pathname === "/api/raw-material"
    )
      rawReads += 1;
  });
  await page.goto("/");
  await expect(
    page.getByText(
      "Receipts and factory stock are unavailable with your access.",
    ),
  ).toBeVisible();
  const card = page.locator(`[data-record-id="send:${send.id}"]`);
  await expect(card).toContainText("Pending: 60 kg");
  await expect(page.getByRole("button", { name: /^Move |^Drag / })).toHaveCount(
    0,
  );
  expect(rawReads).toBe(0);
});

test("receiving from an open send opens the ordinary seeded form without a write on Back", async ({
  page,
  demoApi,
}) => {
  const { send } = await seedProcess(demoApi);
  let writes = 0;
  page.on("request", (request) => {
    if (
      request.method() !== "GET" &&
      new URL(request.url()).pathname.startsWith("/api/job-work/arrivals")
    )
      writes += 1;
  });
  await page.goto("/");
  const search = page.getByRole("searchbox", {
    name: "Search process overview",
  });
  await search.fill(send.number);
  const card = page.locator(`[data-record-id="send:${send.id}"]`);
  await card.getByRole("button", { name: /^Move / }).click();
  await page.getByRole("button", { name: "Receive yarn", exact: true }).click();
  const form = page.locator('[data-work-page="worker-arrival"]');
  await expect(form).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(form.locator(".page-title")).toBeFocused();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("task") === `receive:${send.id}`,
  );
  await page.reload();
  await expect(form).toBeVisible();
  await expect(
    form.getByRole("combobox", { name: "Portion 1 original send 1" }),
  ).toHaveValue(new RegExp(send.number));
  await page.getByRole("button", { name: "Back", exact: true }).click();
  expect(writes).toBe(0);
  await expect(card).toContainText("Pending: 60 kg");
});

test("confirmed completion returns to the overview with the recorded closed responsibility", async ({
  page,
  demoApi,
}) => {
  const { send } = await seedProcess(demoApi);
  let writes = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/job-work/complete"
    )
      writes += 1;
  });
  await page.goto("/");
  const search = page.getByRole("searchbox", {
    name: "Search process overview",
  });
  await search.fill(send.number);
  const card = page.locator(`[data-record-id="send:${send.id}"]`);
  await expect(card).toContainText("Pending: 60 kg");
  await card.getByRole("button", { name: /^Move / }).click();
  await page
    .getByRole("button", { name: "Review completion", exact: true })
    .click();
  const review = page.locator('[data-work-page="job-send-details"]');
  await review
    .getByRole("button", { name: "Confirm all returned", exact: true })
    .click();
  await expect(review).toHaveCount(0);
  await expect(search).toHaveValue(send.number);
  await expect(card).toContainText("Responsibility closed");
  await expect(card).toContainText("Pending: 0 kg");
  await expect(card.getByRole("button", { name: /^Move / })).toHaveCount(0);
  expect(writes).toBe(1);
});

test("held and unknown stock remain distinct from empty stock", async ({
  page,
  demoApi,
}) => {
  const raw = (await (
    await demoApi.request("/api/raw-material?company=demo-company")
  ).json()) as RawStockRegister;
  const entries = ["HELD", "UNKNOWN"].map((name, index) => ({
    ...raw.entries[index],
    id: `overview-${name}`,
    lotNo: `OVERVIEW-${name}`,
    netKg: index === 1 ? null : 100,
    grossKg: null,
    tareKg: null,
  }));
  const summary = (index: number, held: boolean) =>
    resolveRawStockSummary({
      stockRevision: 1,
      receiptKg: entries[index].netKg,
      allocatedKg: 0,
      allMaterialMoved: false,
      quantityReviewRequired: held,
      latestCheck: null,
    });
  await page.route("**/api/raw-material?**", (route) =>
    route.fulfill({
      json: {
        entries,
        stock: {
          [entries[0].id]: summary(0, true),
          [entries[1].id]: summary(1, false),
        },
      },
    }),
  );
  await page.goto("/");
  const held = page.locator('[data-record-id="raw:overview-HELD"]');
  const unknown = page.locator('[data-record-id="raw:overview-UNKNOWN"]');
  await expect(held).toContainText("Check stock before moving");
  await expect(held).not.toContainText("Available: 0 kg");
  await expect(unknown).toContainText("Available: Unknown");
});

test("an invalid stock response reports failure and retries without displaying zero stock", async ({
  page,
  demoApi,
}) => {
  const raw = (await (
    await demoApi.request("/api/raw-material?company=demo-company")
  ).json()) as RawStockRegister;
  let fail = true;
  await page.route("**/api/raw-material?**", (route) => {
    return route.fulfill({
      json: fail ? { entries: raw.entries, stock: {} } : raw,
    });
  });
  await page.goto("/");
  await expect(
    page.getByText(/Receipts and stock: Could not load/),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Factory stock" })).toHaveCount(
    0,
  );
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("region", { name: "Factory stock" }),
  ).toBeVisible();
});

test("a stale or held receipt never falls back to a blank send", async ({
  page,
  demoApi,
}) => {
  const job = (await (
    await demoApi.request("/api/job-work?company=demo-company")
  ).json()) as JobWorkData;
  const source = job.stock[0];
  await page.route("**/api/job-work?**", (route) =>
    route.fulfill({
      json: {
        ...job,
        stock: job.stock.filter((item) => item.receiptId !== source.receiptId),
      },
    }),
  );
  await page.goto(`/?task=send:${source.receiptId}`);
  await expect(
    page.getByText(/This receipt is no longer available to send/),
  ).toBeVisible();
  await expect(page.locator('[data-work-page="job-send"]')).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByText(/This receipt is no longer available to send/),
  ).toBeVisible();
});

test("arrival batches retain loaded rows on failure and retry without a false total", async ({
  page,
  demoApi,
}) => {
  await seedProcess(demoApi);
  const first = (await (
    await demoApi.request("/api/job-work/arrivals?company=demo-company")
  ).json()) as WorkerArrivalPage;
  const source = first.arrivals[0];
  const rows = Array.from({ length: 50 }, (_, index) => ({
    ...source,
    id: crypto.randomUUID(),
    challanNo: `LOADED-${index}`,
  }));
  const later = {
    ...source,
    id: crypto.randomUUID(),
    challanNo: "RETRY-ARRIVAL",
  };
  let nextRequests = 0;
  await page.route("**/api/job-work/arrivals?**", async (route) => {
    if (!new URL(route.request().url()).searchParams.has("beforeId"))
      return route.fulfill({
        json: {
          arrivals: rows,
          nextCursor: { date: source.date, id: rows[49].id },
        },
      });
    nextRequests += 1;
    if (nextRequests === 1)
      return route.fulfill({ status: 503, json: { error: "unavailable" } });
    return route.fulfill({ json: { arrivals: [later], nextCursor: null } });
  });
  await page.goto("/");
  const lane = page.getByRole("region", { name: "Returns", exact: true });
  await expect(lane.getByLabel("50 records")).toBeVisible();
  await expect(
    page.getByText(/more orders or arrivals load as you scroll/),
  ).toBeVisible();
  expect(await lane.locator("[data-record-id]").count()).toBeLessThan(50);
  await page
    .locator(".shell-scroll:visible")
    .first()
    .evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
  await expect(
    page.getByRole("button", { name: "Retry loading arrivals" }),
  ).toBeVisible();
  await expect(lane.getByLabel("50 records")).toBeVisible();
  await page.getByRole("button", { name: "Retry loading arrivals" }).click();
  await expect(lane.getByLabel("51 records")).toBeVisible();
  expect(nextRequests).toBe(2);
});
