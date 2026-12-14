import {
  jobSendRequestHash,
  jobSendSchema,
  resolveRawStockSummary,
  type JobSource,
  type RawEntry,
  type RawStockRegister,
  type RawStockSummary,
} from "@kataria-syntex/shared";
import {
  selectRawEntries,
  summarizeReceiptWeights,
} from "@kataria-syntex/app-core";

function fulfillRawRegister(
  route: import("@playwright/test").Route,
  entries: RawEntry[],
  stock: Record<string, RawStockSummary>,
) {
  const url = new URL(route.request().url());
  const q = url.searchParams.get("q") ?? "";
  const cursorRaw = url.searchParams.get("cursor");
  const cursor = cursorRaw
    ? (JSON.parse(cursorRaw) as { id: string; edge?: "prev" })
    : null;
  const matching = selectRawEntries(
    entries,
    q,
    { supplierId: "", ownerId: "", denier: "", period: "all" },
    { key: "date", direction: "desc" },
  );
  const reverse = cursor?.edge === "prev";
  const foundIndex = cursor
    ? matching.findIndex((e) => e.id === cursor.id)
    : -1;
  const end = reverse
    ? Math.max(0, foundIndex)
    : Math.min(matching.length, (foundIndex === -1 ? 0 : foundIndex + 1) + 50);
  const start = reverse
    ? Math.max(0, end - 50)
    : foundIndex === -1
      ? 0
      : foundIndex + 1;
  const page = matching.slice(start, end);
  const firstRow = page[0];
  const lastRow = page.at(-1);
  const scope = "s".repeat(43);
  return route.fulfill({
    json: {
      entries: page,
      stock: Object.fromEntries(page.map((e) => [e.id, stock[e.id]])),
      summary: {
        ...summarizeReceiptWeights(matching),
        count: matching.length,
        total: entries.length,
        supplierCount: new Set(
          matching.flatMap((e) => (e.supplierId ? [e.supplierId] : [])),
        ).size,
      },
      facets: cursor ? undefined : { suppliers: [], owners: [], deniers: [] },
      nextCursor:
        lastRow && end < matching.length
          ? {
              scope,
              id: lastRow.id,
              date: lastRow.date,
              createdAt: lastRow.createdAt,
              value: lastRow.date,
            }
          : null,
      prevCursor:
        firstRow && start > 0
          ? {
              scope,
              id: firstRow.id,
              date: firstRow.date,
              createdAt: firstRow.createdAt,
              value: firstRow.date,
              edge: "prev",
            }
          : null,
    },
  });
}
import {
  test,
  expect,
  newReceipt,
  receiptRows,
  searchAndSettle,
} from "./fixtures/app";
import { cardDragOrigin, dragCard } from "./fixtures/pointer-drag";
import { openColumn as openBoardColumn, switchView } from "./fixtures/kanban";
import { signInAsStaff } from "./fixtures/staff-route";
import type { Page } from "@playwright/test";

/** Binds this board's name so call sites read the column by heading. */
const openColumn = (page: Page, isMobile: boolean, name: string) =>
  openBoardColumn(page, isMobile, "Raw material board", name);

test("board and list keep criteria and show recorded stock states", async ({
  page,
  demoApi,
  isMobile,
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
  await page.route("**/api/raw-material/register?**", (route) =>
    fulfillRawRegister(route, entries, stock),
  );
  await page.goto("/raw-material?extra=retained");
  await switchView(page, "Board");
  const available = await openColumn(page, isMobile, "Available");
  await expect(available).toContainText("2");
  await expect(available).toContainText("Available: 60 kg");
  await expect(available).toContainText("Available: Unknown");
  await expect(
    await openColumn(page, isMobile, "Stock check needed"),
  ).toContainText("Check stock before moving");
  await expect(
    await openColumn(page, isMobile, "No remaining stock"),
  ).toContainText("Available: 0 kg");
  // Phone has no register field any more, so typing cannot narrow this board
  // or its list in place. Only wide can show the columns and the list
  // following the field.
  if (!isMobile) {
    const search = page.getByRole("searchbox", {
      name: "Search raw material entries",
    });
    await search.fill("BOARD-UNKNOWN");
    const filteredAvailable = await openColumn(page, isMobile, "Available");
    await expect(filteredAvailable).toContainText("1");
    await expect(filteredAvailable).toContainText("BOARD-UNKNOWN");
    await switchView(page, "List");
    await expect(search).toHaveValue("BOARD-UNKNOWN");
    await expect(
      page.locator(
        ".receipt-card:visible, .data-table tbody tr:not(.register-virtual-spacer):visible",
      ),
    ).toHaveCount(1);
    await switchView(page, "Board");
  }
  await expect(page).toHaveURL(/extra=retained.*view=board/);
  await expect(await openColumn(page, isMobile, "Available")).toContainText(
    "BOARD-UNKNOWN",
  );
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
  await page.route("**/api/raw-material/register?**", (route) =>
    fulfillRawRegister(route, original.entries, {}),
  );
  await page.goto("/raw-material?view=board");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Move |^Send |^Check stock / }),
  ).toHaveCount(0);
});

test("a held receipt opens the physical check without writing", async ({
  page,
  demoApi,
  isMobile,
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
  await page.route("**/api/raw-material/register?**", (route) =>
    fulfillRawRegister(route, raw.entries, { ...raw.stock, [entry.id]: held }),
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
  const lane = await openColumn(page, isMobile, "Stock check needed");
  await lane.getByRole("button", { name: /^Check stock for / }).click();
  const check = page.locator('[data-work-page="receipt-stock"]');
  await expect(
    check.getByRole("heading", { name: "Count what's left" }),
  ).toBeVisible();
  await expect(check.getByLabel("Remaining net weight")).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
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
    await demoApi.request("/api/job-work/stock?company=demo-company")
  ).json()) as { stock: JobSource[] };
  const source = job.stock[0];
  expect(source).toBeDefined();
  await page.route("**/api/job-work/stock?**", (route) =>
    route.fulfill({
      json: {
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
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Raw material board" }),
  ).toBeVisible();
  expect(raw.entries.some((entry) => entry.id === source.receiptId)).toBe(true);
});

test("a receipt resolves its distinct source, cancel writes nothing, and a partial send refreshes", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const form = await newReceipt(page, "BOARD-SEND");
  await form.getByLabel("Net weight", { exact: false }).fill("100");
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/api/raw-material"),
  );
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  const { entry } = (await (await created).json()) as { entry: RawEntry };
  const batchId = "distinct-batch-for-board";
  let sends = 0;
  let submittedSource = "";
  await page.route("**/api/job-work/stock?**", async (route) => {
    const result = (await (
      await demoApi.request(route.request().url())
    ).json()) as { stock: JobSource[] };
    await route.fulfill({
      json: {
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
  await searchAndSettle(
    page,
    page.getByRole("searchbox", { name: "Search raw material entries" }),
    receiptRows(page),
    "BOARD-SEND",
  );
  await switchView(page, "Board");
  await expect(
    page.getByRole("region", { name: "Raw material board" }),
  ).toBeVisible();
  await openColumn(page, isMobile, "Available");
  const sendAction = page.getByRole("button", { name: "Send Lot BOARD-SEND" });
  await sendAction.focus();
  await page.keyboard.press("Enter");
  let send = page.locator('[data-work-page="job-send"]');
  await expect(send).toBeVisible();
  await expect(send.getByRole("combobox", { name: "Yarn source" })).toHaveValue(
    /BOARD-SEND/,
  );
  await expect(page).toHaveURL(new RegExp(`task=send\\.${entry.id}`));
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Raw material board" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/view=board/);
  expect(sends).toBe(0);
  // The retained field is a wide reading: phone never filled one, and the
  // board picks the new receipt out by its own lot instead.
  if (!isMobile)
    await expect(
      page.getByRole("searchbox", { name: "Search raw material entries" }),
    ).toHaveValue("BOARD-SEND");
  await sendAction.click();
  send = page.locator('[data-work-page="job-send"]');
  await send.getByRole("combobox", { name: "Worker" }).click();
  await page
    .getByRole("option", { name: "Surat Dye Works", exact: true })
    .click();
  await send.getByLabel("Gross weight", { exact: true }).fill("40");
  await send.getByRole("button", { name: "Packaging tare and bags" }).click();
  await send.getByLabel("Enter tare manually").check();
  await send.getByLabel("Tare weight", { exact: true }).fill("0");
  await send
    .getByRole("button", { name: "Review send-out", exact: true })
    .click();
  await send
    .getByRole("button", { name: "Issue challan and send", exact: true })
    .click();
  await expect(send).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Print challan", exact: true }),
  ).toBeVisible();
  const openSend = page.getByRole("button", { name: "Open send", exact: true });
  await expect(openSend).toBeVisible();
  await expect(await openColumn(page, isMobile, "Available")).toContainText(
    "Available: 60 kg",
  );
  await openSend.click();
  await expect(
    page.locator('[data-work-page="job-send-details"]'),
  ).toBeVisible();
  expect(sends).toBe(1);
  expect(submittedSource).toBe(batchId);
});

test("drag requests the normal send form and unsupported drops do nothing", async ({
  page,
}) => {
  test.skip(
    (page.viewportSize()?.width ?? 0) < 768,
    "This test uses a mouse with both destinations in view.",
  );
  await page.goto("/raw-material?view=board");
  const available = page.getByRole("region", {
    name: "Available",
    exact: true,
  });
  const card = available.locator("[data-pointer-draggable]").first();
  await dragCard(
    page,
    card,
    page
      .getByRole("region", { name: "Stock check needed" })
      .getByRole("heading"),
  );
  await expect(page.locator('[data-work-page="job-send"]')).toHaveCount(0);
  await dragCard(
    page,
    card,
    page
      .getByRole("region", { name: "No remaining stock" })
      .getByRole("heading"),
  );
  await expect(page.locator('[data-work-page="job-send"]')).toBeVisible();
});

test("the lifted card follows the mouse and Escape leaves the record at source", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Uses a mouse and wide columns.");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/raw-material?view=board");
  const available = page.getByRole("region", {
    name: "Available",
    exact: true,
  });
  const card = available.locator("[data-pointer-draggable]").first();
  const start = await cardDragOrigin(card);
  const preview = page.locator(".register-board-drag-preview");
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 4, start.y);
  await expect(preview).toHaveCount(0);
  await page.mouse.move(start.x + 20, start.y + 20);
  await expect(preview).toBeVisible();
  await expect(preview.locator(".register-board-record")).toHaveText(
    (await card.locator(".register-board-record").textContent()) ?? "",
  );
  await expect(preview).toHaveCSS(
    "width",
    await card.evaluate((node) => getComputedStyle(node).width),
  );
  await expect(card).toHaveAttribute("data-drag-source", "");
  const initial = await preview.boundingBox();
  if (!initial) throw new Error("Missing drag preview bounds.");
  await page.mouse.move(start.x + 120, start.y + 50);
  await expect
    .poll(async () => Math.round((await preview.boundingBox())?.x ?? 0))
    .toBe(Math.round(initial.x + 100));
  await expect
    .poll(async () => Math.round((await preview.boundingBox())?.y ?? 0))
    .toBe(Math.round(initial.y + 30));

  const destination = page.getByRole("region", { name: "No remaining stock" });
  const heading = await destination.getByRole("heading").boundingBox();
  if (!heading) throw new Error("Missing destination bounds.");
  await page.mouse.move(
    heading.x + heading.width / 2,
    heading.y + heading.height / 2,
  );
  await expect(destination).toHaveAttribute("data-drop-over", "");
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await page.mouse.up();
  await expect(card).not.toHaveAttribute("data-drag-source");
  await expect(card).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "Drag cancelled for" }),
  ).toBeAttached();
  await expect(page.locator('[data-work-page="job-send"]')).toHaveCount(0);
});

test("phone board uses column tabs with counts, shows one column at a time, and fades drag grips", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone board uses column tabs.");
  await page.goto("/raw-material?view=board");
  const tablist = page.getByRole("tablist", { name: "Raw material board" });
  await expect(tablist).toBeVisible();
  const availableTab = tablist.getByRole("tab", { name: /^Available\b/ });
  await expect(availableTab).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".register-board-column")).toHaveCount(1);
  // The selected tab already names the column and its count, and this register
  // has no See all, so the column carries no heading of its own.
  await expect(
    page.locator(".register-board-heading:not(.sr-only)"),
  ).toHaveCount(0);
  // A touch screen cannot hover, so a card that can move keeps its grip faintly
  // lit instead of hiding that the card moves at all, and a card that cannot
  // move paints no grip to clear its name.
  const grips = await page
    .locator(".register-board-grip")
    .evaluateAll((nodes) =>
      nodes.map((node) => ({
        opacity: Number.parseFloat(getComputedStyle(node).opacity),
        draggable:
          node
            .closest(".register-board-card")
            ?.hasAttribute("data-pointer-draggable") ?? false,
      })),
    );
  expect(grips.length).toBeGreaterThan(0);
  for (const grip of grips) {
    if (grip.draggable) {
      expect(grip.opacity).toBeGreaterThan(0);
      expect(grip.opacity).toBeLessThanOrEqual(0.5);
      continue;
    }
    expect(grip.opacity).toBe(0);
  }
  const emptyTab = tablist.getByRole("tab", {
    name: /^No remaining stock\b/,
  });
  await emptyTab.click();
  await expect(emptyTab).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("tabpanel", { name: "No remaining stock", exact: true }),
  ).toBeVisible();
  await emptyTab.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(availableTab).toHaveAttribute("aria-selected", "true");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("an uncertain send stays on the guarded form without a second write", async ({
  page,
  isMobile,
}) => {
  let writes = 0;
  await page.route("**/api/job-work/send", (route) => {
    writes += 1;
    return route.fulfill({ status: 503, json: { error: "unavailable" } });
  });
  await page.goto("/raw-material?view=board");
  const lane = await openColumn(page, isMobile, "Available");
  await lane
    .getByRole("button", { name: /^Send / })
    .first()
    .click();
  const send = page.locator('[data-work-page="job-send"]');
  await expect(send).toBeVisible();
  await send.getByRole("combobox", { name: "Worker" }).click();
  await page
    .getByRole("option", { name: "Surat Dye Works", exact: true })
    .click();
  await send.getByLabel("Gross weight", { exact: true }).fill("1");
  await send.getByRole("button", { name: "Packaging tare and bags" }).click();
  await send.getByLabel("Enter tare manually").check();
  await send.getByLabel("Tare weight", { exact: true }).fill("0");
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
    page.getByRole("button", { name: "Back", exact: true }),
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
  await signInAsStaff(page, user, {
    id: "3ac64d03-2cf6-4f9b-89ca-3d36acbc24c0",
    name: "Stock viewer",
    permissions: ["stock.view"],
  });
  await page.goto("/raw-material?view=board");
  await expect(
    page.getByRole("region", { name: "Raw material board" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Move |^Send |^Check stock / }),
  ).toHaveCount(0);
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
  isMobile,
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
  await page.route("**/api/raw-material/register?**", (route) =>
    fulfillRawRegister(
      route,
      entries,
      Object.fromEntries(entries.map((entry) => [entry.id, summary])),
    ),
  );
  await page.goto("/raw-material?view=board");
  const available = await openColumn(page, isMobile, "Available");
  await expect(available).toContainText("50");
  const focused = available.getByRole("button", { name: /^Send / }).first();
  await focused.focus();
  const scroll = page
    .locator(".shell-tab-pane.shell-scroll:visible, .shell-scroll:visible")
    .first();
  const reveal = page.locator(".register-server-end");
  await expect(reveal).toHaveAttribute("data-shown", "50");
  await expect(reveal).toHaveAttribute("data-total", "600");
  // The register states no total at its end: the heading pill owns the count.
  await expect(page.locator(".register-reveal-end")).toHaveCount(0);
  await expect(reveal).toHaveText("");
  await expect(page.getByText(/Showing (?:all )?\d+/)).toHaveCount(0);
  for (const target of [100, 150]) {
    await scroll.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect
      .poll(async () => Number(await reveal.getAttribute("data-shown")))
      .toBeGreaterThanOrEqual(target);
    await expect(reveal).toHaveAttribute("data-total", "600");
  }
  await expect(focused).toBeFocused();
  expect(await page.locator(".register-board-item").count()).toBeLessThan(40);
});

/**
 * The furthest any painted part of a board card's foot row reaches past that
 * card's inner edge. Zero or less means the foot sits inside the card.
 */
async function boardFootOverhang(page: Page): Promise<number> {
  return page.evaluate(() => {
    let worst = 0;
    for (const card of document.querySelectorAll(".register-board-card")) {
      const box = card.getBoundingClientRect();
      // A phone shows one column, so the other columns' cards have no box.
      if (box.width === 0) continue;
      const style = getComputedStyle(card);
      const innerRight =
        box.right -
        parseFloat(style.borderRightWidth) -
        parseFloat(style.paddingRight);
      const parts = card.querySelectorAll(
        ".register-board-foot, .register-board-foot > *, .register-board-foot .ui-button",
      );
      for (const part of parts)
        worst = Math.max(
          worst,
          part.getBoundingClientRect().right - innerRight,
        );
    }
    return worst;
  });
}

test("the raw material board keeps every card foot inside its card", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide board columns.");
  await page.goto("/raw-material?view=board");
  await expect(page.locator(".register-board-card").first()).toBeVisible();
  await expect.poll(() => boardFootOverhang(page)).toBeLessThanOrEqual(0.5);

  // A 1024px window leaves about 198px inside a card, the tightest wide column.
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect.poll(() => boardFootOverhang(page)).toBeLessThanOrEqual(0.5);
});
