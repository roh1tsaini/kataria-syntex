import {
  jobSendRequestHash,
  jobSendSchema,
  resolveRawStockSummary,
  type JobWorkData,
  type RawEntry,
  type RawStockRegister,
} from "@kataria-syntex/shared";
import { test, expect, newReceipt } from "./fixtures/app";

test("board and list keep criteria and show recorded stock states", async ({
  page,
  demoApi,
}) => {
  const response = await demoApi.request(
    "/api/raw-material?company=demo-company",
  );
  const original = (await response.json()) as RawStockRegister;
  const entries: RawEntry[] = ["AVAILABLE", "UNKNOWN", "HELD", "EMPTY"].map(
    (lot, index) => ({
      ...original.entries[0],
      id: `board-${index}`,
      lotNo: `BOARD-${lot}`,
      netKg: index === 1 ? null : 100,
    }),
  );
  const stock = Object.fromEntries(
    entries.map((entry, index) => [
      entry.id,
      resolveRawStockSummary({
        stockRevision: 1,
        receiptKg: entry.netKg,
        allocatedKg: index === 0 ? 40 : index === 3 ? 100 : 0,
        allMaterialMoved: false,
        quantityReviewRequired: index === 2,
        latestCheck: null,
      }),
    ]),
  );
  await page.route("**/api/raw-material?**", (route) =>
    route.fulfill({ json: { entries, stock } }),
  );
  await page.goto("/raw-material?extra=retained");
  await page.getByRole("button", { name: "Board", exact: true }).click();
  const board = page.getByRole("region", { name: "Raw material board" });
  const available = board.getByRole("region", {
    name: "Available",
    exact: true,
  });
  await expect(available).toContainText("2");
  await expect(available).toContainText("Available: 60 kg");
  await expect(available).toContainText("Available: Unknown");
  await expect(
    board.getByRole("region", { name: "Stock check needed" }),
  ).toContainText("Check stock before moving");
  await expect(
    board.getByRole("region", { name: "No remaining stock" }),
  ).toContainText("Available: 0 kg");
  const search = page.getByRole("searchbox", {
    name: "Search raw material entries",
  });
  await search.fill("BOARD-UNKNOWN");
  await expect(available).toContainText("1");
  await expect(available).toContainText("BOARD-UNKNOWN");
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(search).toHaveValue("BOARD-UNKNOWN");
  await expect(
    page.locator(
      ".receipt-card:visible, .data-table tbody tr:not(.register-virtual-spacer):visible",
    ),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page).toHaveURL(/extra=retained.*view=board/);
  await expect(available).toContainText("BOARD-UNKNOWN");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("a missing stock summary reports an error instead of inventing availability", async ({
  page,
  demoApi,
}) => {
  const response = await demoApi.request(
    "/api/raw-material?company=demo-company",
  );
  const original = (await response.json()) as RawStockRegister;
  await page.route("**/api/raw-material?**", (route) =>
    route.fulfill({ json: { entries: original.entries, stock: {} } }),
  );
  await page.goto("/raw-material?view=board");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Move / })).toHaveCount(0);
});

test("a held receipt opens the physical check without writing", async ({
  page,
  demoApi,
}) => {
  const raw = (await (
    await demoApi.request("/api/raw-material?company=demo-company")
  ).json()) as RawStockRegister;
  const entry = raw.entries[0];
  const held = resolveRawStockSummary({
    stockRevision: 1,
    receiptKg: entry.netKg,
    allocatedKg: 0,
    allMaterialMoved: false,
    quantityReviewRequired: true,
    latestCheck: null,
  });
  await page.route("**/api/raw-material?**", (route) =>
    route.fulfill({
      json: { entries: raw.entries, stock: { ...raw.stock, [entry.id]: held } },
    }),
  );
  let writes = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /\/api\/(raw-material|job-work)/.test(request.url())
    )
      writes += 1;
  });
  await page.goto("/raw-material?view=board");
  const lane = page.getByRole("region", { name: "Stock check needed" });
  await lane.getByRole("button", { name: /^Move / }).click();
  const check = page.locator('[data-work-page="receipt-stock"]');
  await expect(
    check.getByRole("heading", { name: "Check remaining stock" }),
  ).toBeVisible();
  await expect(check.getByLabel("Remaining net weight (kg)")).toBeVisible();
  await check.getByRole("button", { name: "Back", exact: true }).click();
  expect(writes).toBe(0);
});

test("a stale source stays unavailable through task reload and Back", async ({
  page,
  demoApi,
}) => {
  const raw = (await (
    await demoApi.request("/api/raw-material?company=demo-company")
  ).json()) as RawStockRegister;
  const job = (await (
    await demoApi.request("/api/job-work?company=demo-company")
  ).json()) as JobWorkData;
  const source = job.stock[0];
  expect(source).toBeDefined();
  await page.route("**/api/job-work?**", (route) =>
    route.fulfill({
      json: {
        ...job,
        stock: job.stock.filter((item) => item.receiptId !== source.receiptId),
      },
    }),
  );
  await page.goto(`/raw-material?view=board&task=send.${source.receiptId}`);
  await expect(
    page.getByText(/This receipt is no longer available to send/),
  ).toBeVisible();
  await expect(page.locator('[data-work-page="job-send"]')).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByText(/This receipt is no longer available to send/),
  ).toBeVisible();
  await page
    .locator('[data-work-page="raw-send-loading"]')
    .getByRole("button", { name: "Back", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Raw material board" }),
  ).toBeVisible();
  expect(raw.entries.some((entry) => entry.id === source.receiptId)).toBe(true);
});

test("a receipt resolves its distinct source, cancel writes nothing, and a partial send refreshes", async ({
  page,
  demoApi,
}) => {
  const form = await newReceipt(page, "BOARD-SEND");
  await form.getByLabel("Net weight", { exact: false }).fill("100");
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/api/raw-material"),
  );
  await form.getByRole("button", { name: "Add entry", exact: true }).click();
  const { entry } = (await (await created).json()) as { entry: RawEntry };
  const batchId = "distinct-batch-for-board";
  let sends = 0;
  let submittedSource = "";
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
  await page.route("**/api/job-work/send", async (route) => {
    sends += 1;
    const body = route.request().postDataJSON() as Record<string, unknown>;
    submittedSource = String(body.sourceBatchId);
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
  await page
    .getByRole("searchbox", { name: "Search raw material entries" })
    .fill("BOARD-SEND");
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Raw material board" }),
  ).toBeVisible();
  const move = page.getByRole("button", { name: "Move Lot BOARD-SEND" });
  await move.focus();
  await page.keyboard.press("Enter");
  let send = page.locator('[data-work-page="job-send"]');
  await expect(send).toBeVisible();
  await expect(send.getByRole("combobox", { name: "Source yarn" })).toHaveValue(
    /BOARD-SEND/,
  );
  await expect(page).toHaveURL(new RegExp(`task=send\\.${entry.id}`));
  await send.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Raw material board" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/view=board/);
  expect(sends).toBe(0);
  await expect(
    page.getByRole("searchbox", { name: "Search raw material entries" }),
  ).toHaveValue("BOARD-SEND");
  await move.click();
  send = page.locator('[data-work-page="job-send"]');
  await send.getByRole("combobox", { name: "Job worker" }).click();
  await page
    .getByRole("option", { name: "Surat Dye Works", exact: true })
    .click();
  await send.getByLabel("Gross (kg)", { exact: true }).fill("40");
  await send.getByLabel("Enter less manually").check();
  await send.getByLabel("Less (kg)", { exact: true }).fill("0");
  await send
    .getByRole("button", { name: "Review send-out", exact: true })
    .click();
  await send
    .getByRole("button", { name: "Issue challan and send", exact: true })
    .click();
  await expect(send).toBeHidden();
  await expect(
    page.getByRole("region", { name: "Available", exact: true }),
  ).toContainText("Available: 60 kg");
  expect(sends).toBe(1);
  expect(submittedSource).toBe(batchId);
});

test("drag requests the normal send form and unsupported drops do nothing", async ({
  page,
}) => {
  test.skip(
    (page.viewportSize()?.width ?? 0) < 768,
    "Touch uses the Move action",
  );
  await page.goto("/raw-material?view=board");
  const available = page.getByRole("region", {
    name: "Available",
    exact: true,
  });
  const handle = available.getByRole("button", { name: /^Drag / }).first();
  await expect(handle).toBeVisible();
  await handle.dragTo(
    page
      .getByRole("region", { name: "Stock check needed" })
      .getByRole("heading"),
  );
  await expect(page.locator('[data-work-page="job-send"]')).toHaveCount(0);
  await handle.dragTo(
    page
      .getByRole("region", { name: "No remaining stock" })
      .getByRole("heading"),
  );
  await expect(page.locator('[data-work-page="job-send"]')).toBeVisible();
});

test("an uncertain send stays on the guarded form without a second write", async ({
  page,
}) => {
  let writes = 0;
  await page.route("**/api/job-work/send", (route) => {
    writes += 1;
    return route.fulfill({ status: 503, json: { error: "unavailable" } });
  });
  await page.goto("/raw-material?view=board");
  await page
    .getByRole("region", { name: "Available", exact: true })
    .getByRole("button", { name: /^Move / })
    .first()
    .click();
  const send = page.locator('[data-work-page="job-send"]');
  await expect(send).toBeVisible();
  await send.getByRole("combobox", { name: "Job worker" }).click();
  await page
    .getByRole("option", { name: "Surat Dye Works", exact: true })
    .click();
  await send.getByLabel("Gross (kg)", { exact: true }).fill("1");
  await send.getByLabel("Enter less manually").check();
  await send.getByLabel("Less (kg)", { exact: true }).fill("0");
  await send
    .getByRole("button", { name: "Review send-out", exact: true })
    .click();
  await send
    .getByRole("button", { name: "Issue challan and send", exact: true })
    .click();
  await expect(
    send.getByRole("button", { name: "Check save status" }),
  ).toBeVisible();
  await expect(
    send.getByRole("button", { name: "Back", exact: true }),
  ).toBeDisabled();
  await send.getByRole("button", { name: "Check save status" }).click();
  await expect(
    send.getByRole("button", { name: "Check save status" }),
  ).toBeVisible();
  expect(writes).toBe(1);
});

test("stock viewers cannot move or open a send through a task URL", async ({
  page,
  demoApi,
}) => {
  const { user } = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  const raw = (await (
    await demoApi.request("/api/raw-material?company=demo-company")
  ).json()) as RawStockRegister;
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...user,
          role: "staff",
          workRole: {
            id: "3ac64d03-2cf6-4f9b-89ca-3d36acbc24c0",
            name: "Stock viewer",
            permissions: ["stock.view"],
            allWorkPermissions: false,
            version: 1,
          },
        },
      },
    }),
  );
  await page.goto("/raw-material?view=board");
  await expect(
    page.getByRole("region", { name: "Raw material board" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Move / })).toHaveCount(0);
  await page.goto(`/raw-material?view=board&task=send.${raw.entries[0].id}`);
  await expect(
    page.getByText(
      "This send is unavailable with your current access or company.",
    ),
  ).toBeVisible();
  await expect(page.locator('[data-work-page="job-send"]')).toHaveCount(0);
});

test("large boards keep mounted cards bounded and retain a focused card", async ({
  page,
  demoApi,
}) => {
  const raw = (await (
    await demoApi.request("/api/raw-material?company=demo-company")
  ).json()) as RawStockRegister;
  const entries = Array.from({ length: 600 }, (_, index) => ({
    ...raw.entries[0],
    id: `bulk-${index}`,
    lotNo: `BULK-${index}`,
    netKg: 100,
  }));
  const summary = resolveRawStockSummary({
    stockRevision: 1,
    receiptKg: 100,
    allocatedKg: 0,
    allMaterialMoved: false,
    quantityReviewRequired: false,
    latestCheck: null,
  });
  await page.route("**/api/raw-material?**", (route) =>
    route.fulfill({
      json: {
        entries,
        stock: Object.fromEntries(entries.map((entry) => [entry.id, summary])),
      },
    }),
  );
  await page.goto("/raw-material?view=board");
  const available = page.getByRole("region", {
    name: "Available",
    exact: true,
  });
  await expect(available).toContainText("600");
  const focused = available.getByRole("button", { name: /^Move / }).first();
  await focused.focus();
  const scroll = page
    .locator(".shell-tab-pane.shell-scroll:visible, .shell-scroll:visible")
    .first();
  const reveal = page.locator(".register-reveal-end");
  for (const target of [50, 75, 100]) {
    await scroll.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect
      .poll(async () =>
        Number((await reveal.textContent())?.match(/Showing (\d+)/)?.[1]),
      )
      .toBeGreaterThanOrEqual(target);
  }
  await expect(focused).toBeFocused();
  expect(await page.locator(".register-board-item").count()).toBeLessThan(40);
});
