import {
  boardCards,
  expect,
  newReceipt,
  searchAndSettle,
  test,
} from "./fixtures/app";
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
  matchingStatus: "matched" | "needs_matching" = "needs_matching",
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
          matchingStatus,
          measurements,
          recovered: false,
          qcStatus,
          lotNo: null,
          denier: null,
          colorId: null,
          bags: null,
          cones: null,
          sourceLinks:
            matchingStatus === "matched"
              ? [
                  {
                    sendId: send.id,
                    netKg: null,
                    cones: null,
                    coneRelation: "unknown",
                  },
                ]
              : [],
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

async function openColumn(
  page: import("@playwright/test").Page,
  isMobile: boolean,
  name: string,
) {
  const board = page.getByRole("region", { name: "Company process board" });
  if (isMobile) {
    await page.getByRole("tab", { name: new RegExp(`^${name}\\b`) }).click();
    return board.getByRole("tabpanel", { name, exact: true });
  }
  return board.getByRole("region", { name, exact: true });
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: Home combines the sources and keeps criteria in Board and List`, async ({
    page,
    demoApi,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    const { send, arrival } = await seedProcess(
      demoApi,
      "failed",
      "needs_matching",
    );
    await page.goto("/?extra=keep");
    const board = page.getByRole("region", { name: "Company process board" });
    await expect(board).toBeVisible();
    const stockCol = await openColumn(page, isMobile, "Factory stock");
    await expect(stockCol).toContainText("Available:");
    await expect(
      stockCol.getByRole("link", {
        name: "See all factory stock",
        exact: true,
      }),
    ).toBeVisible();
    const jobCol = await openColumn(page, isMobile, "Job work");
    const sendCard = jobCol.locator(`[data-record-id="send:${send.id}"]`);
    await expect(sendCard).toContainText("Surat Dye Works");
    await expect(sendCard).toContainText("Pending: 100 kg");
    const returnsCol = await openColumn(page, isMobile, "Returns");
    const returnCard = returnsCol.locator(
      `[data-record-id="arrival:${arrival.arrival.id}"]`,
    );
    await expect(returnCard).toContainText("OVERVIEW-RETURN");
    await expect(returnCard).toContainText("1 failed");
    await page.getByRole("button", { name: "Why?", exact: true }).click();
    await expect(
      page.getByText(
        /Sales and dispatch are not recorded yet, and orders do not reserve or deduct stock yet\./,
      ),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    const search = page.getByRole("searchbox", {
      name: "Search process overview",
    });
    // Phone has no overview field any more: its bottom-left circle opens the
    // shell's own Search page, which narrows nothing here. Only wide can show
    // the board following the field.
    if (!isMobile) {
      await search.fill("Surat Dye Works");
      await expect(await openColumn(page, isMobile, "Job work")).toContainText(
        send.number,
      );
      await expect(await openColumn(page, isMobile, "Returns")).toContainText(
        "OVERVIEW-RETURN",
      );
      await expect(
        await openColumn(page, isMobile, "Factory stock"),
      ).not.toContainText("Available:");
    }
    await page.getByRole("button", { name: "List", exact: true }).click();
    await expect(page).toHaveURL(/view=list/);
    if (!isMobile) await expect(search).toHaveValue("Surat Dye Works");
    const list = page.getByRole("region", { name: "Company process list" });
    await expect(list).toContainText(send.number);
    await expect(list).toContainText("OVERVIEW-RETURN");
    await page.getByRole("button", { name: "Board", exact: true }).click();
    await expect(await openColumn(page, isMobile, "Job work")).toContainText(
      send.number,
    );
    await expect(await openColumn(page, isMobile, "Returns")).toContainText(
      "OVERVIEW-RETURN",
    );
    await expect(page).toHaveURL(/extra=keep/);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}

test("Home names its queue, states the count and swaps in one no-match state", async ({
  page,
  isMobile,
}) => {
  test.skip(
    isMobile,
    "Phone overview search is the shell's own page; it has no in-place field",
  );
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Needs action", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator(".process-overview .register-heading .register-result-count"),
  ).toBeVisible();
  const board = page.getByRole("region", { name: "Company process board" });
  await expect(board).toBeVisible();
  const search = page.getByRole("searchbox", {
    name: "Search process overview",
  });
  await search.fill("NO-SUCH-PROCESS-RECORD");
  // The shared no-match state stands in for the board, so columns never read
  // "No records here" beside a second message saying the search found nothing.
  await expect(
    page.getByText("No matching records", { exact: true }),
  ).toBeVisible();
  // Home has no filter fields, so the wording never offers to remove a filter.
  await expect(
    page.getByText("Try a different search to see more records.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(board).toHaveCount(0);
  await page.getByRole("button", { name: "Clear all", exact: true }).click();
  await expect(board).toBeVisible();
  await expect(search).toHaveValue("");
});

test("an actionable return awaiting QC keeps its independent pending reason while matched returns stay under See all", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const { arrival } = await seedProcess(demoApi, "unchecked", "needs_matching");
  const { arrival: matched } = await seedProcess(
    demoApi,
    "unchecked",
    "matched",
  );
  await page.goto("/");
  const returnsCol = await openColumn(page, isMobile, "Returns");
  const card = returnsCol.locator(
    `[data-record-id="arrival:${arrival.arrival.id}"]`,
  );
  await expect(card).toContainText("Needs matching");
  await expect(card).toContainText("1 awaiting QC");
  await expect(card).not.toContainText("failed");
  await expect(
    returnsCol.locator(`[data-record-id="arrival:${matched.arrival.id}"]`),
  ).toHaveCount(0);
  // Phone has no overview field any more, so it cannot narrow the list in
  // place. Only wide can show the list following the field.
  if (!isMobile) {
    await page.getByRole("button", { name: "List", exact: true }).click();
    const list = page.getByRole("region", { name: "Company process list" });
    await page
      .getByRole("searchbox", { name: "Search process overview" })
      .fill("awaiting QC");
    await expect(list).toContainText("OVERVIEW-RETURN");
    await expect(list).toContainText("1 awaiting QC");
    await expect(list).not.toContainText("With worker");
  }
});

test("a partial send uses the receipt's actual batch, survives reload and returns to the retained overview", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const receipt = await newReceipt(page, "OVERVIEW-SEND");
  await receipt.getByLabel("Net weight", { exact: false }).fill("100");
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/api/raw-material"),
  );
  await receipt
    .getByRole("button", { name: "Save receipt", exact: true })
    .click();
  const { entry } = (await (await created).json()) as { entry: RawEntry };
  const batchId = "distinct-overview-batch";
  await page.route("**/api/job-work/stock?**", async (route) => {
    const result = (await (
      await demoApi.request(route.request().url())
    ).json()) as { stock: JobWorkData["stock"] };
    await route.fulfill({
      json: {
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
  const stockCol = await openColumn(page, isMobile, "Factory stock");
  await searchAndSettle(page, search, boardCards(stockCol), "OVERVIEW-SEND");
  const card = page.locator(`[data-record-id="raw:${entry.id}"]`);
  await expect(card).toContainText("Available: 100 kg");
  await card.getByRole("button", { name: /^Send / }).click();
  let form = page.locator('[data-work-page="job-send"]');
  await expect(form.getByRole("combobox", { name: "Yarn source" })).toHaveValue(
    /OVERVIEW-SEND/,
  );
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("task") === `send:${entry.id}`,
  );
  await page.getByRole("button", { name: "Back", exact: true }).click();
  // The retained search is a wide reading; phone never filled the field.
  if (!isMobile) await expect(search).toHaveValue("OVERVIEW-SEND");
  expect(sends).toBe(0);
  await openColumn(page, isMobile, "Factory stock");
  await card.getByRole("button", { name: /^Send / }).click();
  await page.reload();
  form = page.locator('[data-work-page="job-send"]');
  await expect(form.getByRole("combobox", { name: "Yarn source" })).toHaveValue(
    /OVERVIEW-SEND/,
  );
  await page.getByRole("button", { name: "Back", exact: true }).click();
  expect(sends).toBe(0);
  await openColumn(page, isMobile, "Factory stock");
  await searchAndSettle(page, search, boardCards(stockCol), "OVERVIEW-SEND");
  await card.getByRole("button", { name: /^Send / }).click();
  await form.getByRole("combobox", { name: "Worker" }).click();
  await page
    .getByRole("option", { name: "Surat Dye Works", exact: true })
    .click();
  await form.getByLabel("Gross weight", { exact: true }).fill("40");
  await form.getByRole("button", { name: "Packaging tare and bags" }).click();
  await form.getByLabel("Enter tare manually").check();
  await form.getByLabel("Tare weight", { exact: true }).fill("0");
  await form
    .getByRole("button", { name: "Review send-out", exact: true })
    .click();
  await form
    .getByRole("button", { name: "Issue challan and send", exact: true })
    .click();
  await expect(form).toBeHidden();
  if (!isMobile) await expect(search).toHaveValue("OVERVIEW-SEND");
  await openColumn(page, isMobile, "Factory stock");
  await expect(card).toContainText("Available: 60 kg");
  await expect(await openColumn(page, isMobile, "Job work")).toContainText(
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
  isMobile,
}) => {
  const { send } = await seedProcess(demoApi, "failed", "matched");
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
  const jobCol = await openColumn(page, isMobile, "Job work");
  const card = jobCol.locator(`[data-record-id="send:${send.id}"]`);
  await expect(card).toContainText("Pending: 60 kg");
  await expect(
    page.getByRole("button", {
      name: /^Move |^Drag |^Send |^Receive |^Review |^Match |^Change status /,
    }),
  ).toHaveCount(0);
  expect(rawReads).toBe(0);
});

test("receiving from an open send opens the ordinary seeded form without a write on Back", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const { send } = await seedProcess(demoApi, "failed", "matched");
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
  const jobCol = await openColumn(page, isMobile, "Job work");
  await searchAndSettle(page, search, boardCards(jobCol), send.number);
  const card = jobCol.locator(`[data-record-id="send:${send.id}"]`);
  await card.getByRole("button", { name: /^Receive / }).click();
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
    form.getByRole("combobox", { name: "Original send" }),
  ).toHaveValue(new RegExp(send.number));
  await page.getByRole("button", { name: "Back", exact: true }).click();
  expect(writes).toBe(0);
  await openColumn(page, isMobile, "Job work");
  await expect(card).toContainText("Pending: 60 kg");
});

test("confirmed completion removes the closed send from Home while keeping it closed in the register", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const { send } = await seedProcess(demoApi, "failed", "matched");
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
  const jobCol = await openColumn(page, isMobile, "Job work");
  await searchAndSettle(page, search, boardCards(jobCol), send.number);
  const card = jobCol.locator(`[data-record-id="send:${send.id}"]`);
  await expect(card).toContainText("Pending: 60 kg");
  await card.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("button", { name: /^Review completion for / }).click();
  const review = page.locator('[data-work-page="job-send-details"]');
  await review
    .getByRole("button", { name: "Mark fully returned", exact: true })
    .click();
  await expect(review).toHaveCount(0);
  // The retained search is a wide reading; phone never filled the field.
  if (!isMobile) await expect(search).toHaveValue(send.number);
  await openColumn(page, isMobile, "Job work");
  await expect(card).toHaveCount(0);
  expect(writes).toBe(1);
});

test("held and unknown stock remain distinct from empty stock", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const overview = (await (
    await demoApi.request("/api/overview?company=demo-company")
  ).json()) as import("@kataria-syntex/shared").OverviewResponse;
  const baseEntries = overview.raw!.entries;
  const entries = ["HELD", "UNKNOWN"].map((name, index) => ({
    ...baseEntries[index],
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
  await page.route("**/api/overview?**", (route) =>
    route.fulfill({
      json: {
        ...overview,
        summary: {
          ...overview.summary,
          raw: {
            total: 2,
            actionable: 2,
            knownKg: 100,
            unweighedCount: 1,
            supplierCount: 1,
          },
        },
        raw: {
          entries,
          stock: {
            [entries[0].id]: summary(0, true),
            [entries[1].id]: summary(1, false),
          },
          nextCursor: null,
          prevCursor: null,
        },
      },
    }),
  );
  await page.goto("/");
  const stockCol = await openColumn(page, isMobile, "Factory stock");
  const held = stockCol.locator('[data-record-id="raw:overview-HELD"]');
  const unknown = stockCol.locator('[data-record-id="raw:overview-UNKNOWN"]');
  await expect(held).toContainText("Check stock before moving");
  await expect(held).not.toContainText("Available: 0 kg");
  await expect(unknown).toContainText("Available: Unknown");
});

test("an invalid stock response reports failure and retries without displaying zero stock", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const overview = (await (
    await demoApi.request("/api/overview?company=demo-company")
  ).json()) as import("@kataria-syntex/shared").OverviewResponse;
  let fail = true;
  await page.route("**/api/overview?**", (route) =>
    route.fulfill({
      json:
        fail && overview.raw
          ? { ...overview, raw: { ...overview.raw, stock: {} } }
          : overview,
    }),
  );
  await page.goto("/");
  await expect(
    page.getByText("Could not load receipts and stock."),
  ).toBeVisible();
  if (isMobile) {
    await expect(
      page.getByRole("tab", { name: /^Factory stock\b/ }),
    ).toHaveCount(0);
  } else {
    await expect(
      page.getByRole("region", { name: "Factory stock" }),
    ).toHaveCount(0);
  }
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(await openColumn(page, isMobile, "Factory stock")).toBeVisible();
});

test("a stale or held receipt never falls back to a blank send", async ({
  page,
  demoApi,
}) => {
  const job = (await (
    await demoApi.request("/api/job-work/stock?company=demo-company")
  ).json()) as { stock: JobWorkData["stock"] };
  const source = job.stock[0];
  await page.route("**/api/job-work/stock?**", (route) =>
    route.fulfill({
      json: {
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
  isMobile,
}) => {
  await seedProcess(demoApi, "failed", "needs_matching");
  const baseOverview = (await (
    await demoApi.request("/api/overview?company=demo-company")
  ).json()) as import("@kataria-syntex/shared").OverviewResponse;
  const source = baseOverview.returns!.arrivals[0];
  const rows = Array.from({ length: 50 }, (_, index) => ({
    ...source,
    id: crypto.randomUUID(),
    challanNo: `LOADED-${index}`,
    matchingStatus: "needs_matching" as const,
  }));
  const later = {
    ...source,
    id: crypto.randomUUID(),
    challanNo: "RETRY-ARRIVAL",
    matchingStatus: "needs_matching" as const,
  };
  const scope = "s".repeat(43);
  let nextRequests = 0;
  await page.route("**/api/overview?**", async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("lane") !== "returns") {
      return route.fulfill({
        json: {
          ...baseOverview,
          summary: {
            ...baseOverview.summary,
            returnsCount: 51,
          },
          returns: {
            arrivals: rows,
            workerNames: baseOverview.returns?.workerNames ?? {},
            nextCursor: {
              scope,
              lane: "returns",
              date: source.date,
              id: rows[49].id,
            },
            prevCursor: null,
          },
        },
      });
    }
    nextRequests += 1;
    if (nextRequests === 1)
      return route.fulfill({ status: 503, json: { error: "unavailable" } });
    return route.fulfill({
      json: {
        lane: "returns",
        count: 51,
        returns: {
          arrivals: [later],
          workerNames: baseOverview.returns?.workerNames ?? {},
          nextCursor: null,
          prevCursor: {
            scope,
            lane: "returns",
            date: later.date,
            id: later.id,
            edge: "prev",
          },
        },
      },
    });
  });
  await page.goto("/");
  const lane = await openColumn(page, isMobile, "Returns");
  await expect(lane.getByLabel("51 records")).toBeVisible();
  await page.getByRole("button", { name: "Why?", exact: true }).click();
  await expect(page.getByText(/more items load as you scroll/)).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await lane.locator("[data-record-id]").count()).toBeLessThan(50);
  const scrollRegion = page.locator(".shell-scroll:visible").first();
  const scrollToBottom = () =>
    scrollRegion.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
  await scrollToBottom();
  const end = page.locator(".register-reveal-end");
  const serverEnd = page.locator(".register-server-end");
  await expect(end.getByRole("button", { name: "Try again" })).toBeVisible();
  // The failed page kept the rows it already had, so the count is unchanged.
  const shownBefore = Number(await serverEnd.getAttribute("data-shown"));
  const totalBefore = (await serverEnd.getAttribute("data-total")) ?? "";
  await end.getByRole("button", { name: "Try again" }).click();
  // The retry loaded the last page: the end band is gone, the appended arrival
  // is in the list, and the overview states no total of its own at the bottom.
  await expect(end).toHaveCount(0);
  await expect(serverEnd).toHaveAttribute(
    "data-shown",
    String(shownBefore + 1),
  );
  await expect(serverEnd).toHaveAttribute("data-total", totalBefore);
  await expect(serverEnd).toHaveText("");
  await expect(page.getByText(/Showing (?:all )?\d+/)).toHaveCount(0);
  await scrollToBottom();
  // Scoped to the Returns lane's own list and scrolled into view first, so a
  // neighbouring column that grows taller cannot decide whether the appended
  // card is on screen.
  const appended = lane
    .locator(".register-board-list")
    .getByText("RETRY-ARRIVAL");
  await appended.scrollIntoViewIfNeeded();
  await expect(appended).toBeVisible();
  expect(nextRequests).toBe(2);
});

test("overview search runs server-side across all company items and List view bounds cache to five pages", async ({
  page,
  demoApi,
  isMobile,
}) => {
  test.skip(
    isMobile,
    "Phone narrows nothing in place; its search is the shell's own page",
  );
  const baseOverview = (await (
    await demoApi.request("/api/overview?company=demo-company")
  ).json()) as import("@kataria-syntex/shared").OverviewResponse;
  const templateOrder = (
    await (await demoApi.request("/api/orders?company=demo-company")).json()
  ).orders[0] as import("@kataria-syntex/shared").OrderRecord;
  const manyOrders = Array.from({ length: 264 }, (_, index) => ({
    ...templateOrder,
    id: `ord-virt-${String(index + 1).padStart(3, "0")}`,
    number: 900 - index,
    date: `2026-10-${String((index % 28) + 1).padStart(2, "0")}`,
    status: "open" as const,
    partyReference: `OV-REF-${index + 1}`,
  }));
  const scope = "s".repeat(43);
  await page.route("**/api/overview?**", async (route) => {
    const url = new URL(route.request().url());
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const lane = url.searchParams.get("lane");
    const cursorRaw = url.searchParams.get("cursor");
    const cursor = cursorRaw
      ? (JSON.parse(cursorRaw) as { id: string; edge?: "prev" })
      : null;
    const matching = q
      ? manyOrders.filter((o) =>
          `${o.partyName} ${o.partyReference ?? ""}`.toLowerCase().includes(q),
        )
      : manyOrders;
    const limit = lane ? 50 : 20;
    const reverse = cursor?.edge === "prev";
    const foundIndex = cursor
      ? matching.findIndex((o) => o.id === cursor.id)
      : -1;
    const end = reverse
      ? Math.max(0, foundIndex)
      : Math.min(
          matching.length,
          (foundIndex === -1 ? 0 : foundIndex + 1) + limit,
        );
    const start = reverse
      ? Math.max(0, end - limit)
      : foundIndex === -1
        ? 0
        : foundIndex + 1;
    const slice = matching.slice(start, end);
    const first = slice[0];
    const last = slice.at(-1);
    const ordersPayload = {
      items: slice,
      nextCursor:
        (reverse
          ? end < matching.length && Boolean(last)
          : end < matching.length && Boolean(last)) && last
          ? { scope, lane: "orders" as const, date: last.date, id: last.id }
          : null,
      prevCursor:
        (reverse
          ? start > 0 && Boolean(first)
          : Boolean(cursor) && Boolean(first)) && first
          ? {
              scope,
              lane: "orders" as const,
              date: first.date,
              id: first.id,
              edge: "prev" as const,
            }
          : null,
    };
    if (lane === "orders") {
      return route.fulfill({
        json: { lane: "orders", count: matching.length, orders: ordersPayload },
      });
    }
    return route.fulfill({
      json: {
        ...baseOverview,
        summary: {
          raw: {
            total: 0,
            actionable: 0,
            knownKg: 0,
            unweighedCount: 0,
            supplierCount: 0,
          },
          ordersCount: matching.length,
          jobCount: 0,
          returnsCount: 0,
          missingBalances: 0,
        },
        orders: ordersPayload,
        raw: { entries: [], stock: {}, nextCursor: null, prevCursor: null },
        job: { sends: [], balances: {}, nextCursor: null, prevCursor: null },
        returns: {
          arrivals: [],
          workerNames: {},
          nextCursor: null,
          prevCursor: null,
        },
      },
    });
  });

  await page.goto("/?view=list");
  const end = page.locator(".register-server-end");
  await expect(end).toHaveAttribute("data-shown", "20");
  await expect(end).toHaveAttribute("data-total", "264");
  // The list states no total at its end: the heading pill owns the count.
  await expect(page.locator(".register-reveal-end")).toHaveCount(0);
  await expect(end).toHaveText("");
  await expect(page.getByText(/Showing (?:all )?\d+/)).toHaveCount(0);

  const search = page.getByRole("searchbox", {
    name: "Search process overview",
  });
  await search.fill("OV-REF-260");
  await expect(end).toHaveAttribute("data-shown", "1");
  await expect(end).toHaveAttribute("data-total", "1");
  await expect(
    page.getByRole("region", { name: "Company process list" }),
  ).toContainText("OV-REF-260");
  await search.fill("");
  await expect(end).toHaveAttribute("data-shown", "20");

  const scrollRegion = page.locator(".shell-scroll:visible").first();
  for (const shown of ["70", "120", "170", "220", "244"]) {
    await scrollRegion.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect(end).toHaveAttribute("data-shown", shown);
    await expect(end).toHaveAttribute("data-total", "264");
  }
  const prevResponse = page.waitForResponse(
    (res) =>
      res.url().includes("/api/overview") &&
      res.url().includes("edge") &&
      res.status() === 200,
  );
  await scrollRegion.evaluate((node) => {
    node.scrollTop = 0;
  });
  await prevResponse;
  await expect(end).toHaveAttribute("data-shown", "220");
});
