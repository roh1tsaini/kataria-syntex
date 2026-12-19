import type { Page } from "@playwright/test";
import type { OverviewResponse } from "@kataria-syntex/shared/overview";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import { expect, test } from "./fixtures/app";
import { openColumn as openBoardColumn } from "./fixtures/kanban";

/** Binds this board's name so call sites read the column by heading. */
const openColumn = (page: Page, isMobile: boolean, name: string) =>
  openBoardColumn(page, isMobile, "Company process board", name);

/** One tile of the Home summary strip, found by its label. */
const summaryMetric = (page: Page, label: string) =>
  page
    .getByLabel("Company process summary")
    .locator(".metric")
    .filter({ hasText: label });

test("wide Home keeps its four lanes and criteria across Board and List", async ({
  page,
  demoApi,
  isMobile,
}) => {
  test.skip(isMobile, "Phone shows section chips over one list");
  await page.goto("/?extra=keep");
  const board = page.getByRole("region", { name: "Company process board" });
  await expect(board).toBeVisible();

  // The summary names each lane's figure from the same server aggregates.
  const overview = (await (
    await demoApi.request("/api/overview?company=demo-company")
  ).json()) as OverviewResponse;
  const summary = overview.summary;
  await expect(
    summaryMetric(page, "Active orders").locator(".metric-value"),
  ).toContainText(String(summary.ordersCount ?? 0));
  await expect(
    summaryMetric(page, "With job workers").locator(".metric-value"),
  ).toContainText(String(summary.jobWorkCount ?? 0));
  await expect(
    summaryMetric(page, "Available packed stock").locator(".metric-value"),
  ).toContainText(String(summary.packingAvailableBoxesCount ?? 0));
  await expect(
    summaryMetric(page, "Challans").locator(".metric-value"),
  ).toContainText(String(summary.challansCount ?? 0));

  const orders = await openColumn(page, isMobile, "Active orders");
  await expect(orders).toContainText("Shah Textiles");
  await expect(orders).toContainText("ORD-1");
  // Lanes read in work order: orders first, challans last.
  await expect(board.getByRole("region").nth(0)).toHaveAttribute(
    "aria-label",
    "Active orders",
  );
  await expect(board.getByRole("region").nth(3)).toHaveAttribute(
    "aria-label",
    "Challans",
  );

  // Every lane card keeps all of its actions inside one three-dot menu now:
  // no labelled action button renders on the card itself, and the menu holds
  // every action whatever the count.
  const orderCard = orders
    .locator(".register-board-card")
    .filter({ hasText: "ORD-1" })
    .first();
  await expect(
    orderCard.getByRole("button", { name: /^Pack for / }),
  ).toHaveCount(0);
  await orderCard.getByRole("button", { name: /^More actions for / }).click();
  const orderMenu = page.locator(".register-menu-popover");
  await expect(
    orderMenu.getByRole("menuitem", { name: /^Pack for / }),
  ).toBeVisible();
  await expect(
    orderMenu.getByRole("menuitem", { name: /^Send .* to a job worker$/ }),
  ).toBeVisible();
  await expect(
    orderMenu.getByRole("menuitem", { name: /^Make a challan for / }),
  ).toBeVisible();
  await expect(
    orderMenu.getByRole("menuitem", { name: /^Change status for / }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  const jobWork = await openColumn(page, isMobile, "With job workers");
  await expect(
    jobWork.getByRole("button", { name: /^Receive back / }),
  ).toHaveCount(0);
  await jobWork
    .locator(".register-board-card")
    .first()
    .getByRole("button", { name: /^More actions for / })
    .click();
  await expect(
    page
      .locator(".register-menu-popover")
      .getByRole("menuitem", { name: /^Receive back / })
      .first(),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  const packing = await openColumn(page, isMobile, "Available packed stock");
  await expect(
    packing.getByRole("button", { name: /^Send .* to a job worker$/ }),
  ).toHaveCount(0);
  await packing
    .locator(".register-board-card")
    .first()
    .getByRole("button", { name: /^More actions for / })
    .click();
  await expect(
    page
      .locator(".register-menu-popover")
      .getByRole("menuitem", { name: /^Send .* to a job worker$/ })
      .first(),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // Why? states what the board holds and that quantities stay per source.
  await page.getByRole("button", { name: "Why?", exact: true }).click();
  await expect(
    page.getByText(
      /sends still out with a job worker, packing with a free box, and recent challans/,
    ),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  const search = page.getByRole("searchbox", {
    name: "Search process overview",
  });
  await search.fill("150/48");
  await expect(await openColumn(page, isMobile, "Active orders")).toContainText(
    "ORD-1",
  );
  await expect(
    (await openColumn(page, isMobile, "Challans")).locator(
      ".register-board-card",
    ),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page).toHaveURL(/view=list/);
  await expect(search).toHaveValue("150/48");
  const list = page.getByRole("region", { name: "Company process list" });
  await expect(list).toContainText("Shah Textiles");
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(search).toHaveValue("150/48");
  await expect(page).toHaveURL(/extra=keep/);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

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

test("phone Home starts on All and its chips filter one section at a time", async ({
  page,
  demoApi,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone section chips");
  const base = (await (
    await demoApi.request("/api/overview?company=demo-company")
  ).json()) as OverviewResponse;
  // Keep the seed counts true while one lane's list comes back empty, so the
  // section's own empty state stays reachable from a chip.
  await page.route("**/api/overview?**", (route) =>
    route.fulfill({
      json: {
        ...base,
        challans: { records: [], nextCursor: null, prevCursor: null },
      },
    }),
  );
  await page.goto("/");
  const chips = page.getByRole("group", { name: "Overview sections" });
  await expect(chips).toBeVisible();
  const chip = (label: string) =>
    chips.getByRole("button", { name: new RegExp(`^${label}`) });
  const all = chip("All");
  const summary = base.summary;
  const total =
    (summary.ordersCount ?? 0) +
    (summary.jobWorkCount ?? 0) +
    (summary.packingCount ?? 0) +
    (summary.challansCount ?? 0);
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(all).toContainText(String(total));
  await expect(chip("Active orders")).toContainText(
    String(summary.ordersCount ?? 0),
  );
  await expect(chip("With job workers")).toContainText(
    String(summary.jobWorkCount ?? 0),
  );
  await expect(chip("Available packed stock")).toContainText(
    String(summary.packingCount ?? 0),
  );
  await expect(chip("Challans")).toContainText(
    String(summary.challansCount ?? 0),
  );

  await chip("Challans").click();
  await expect(chip("Challans")).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByText("Nothing in this section", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Pick All or another section to see more records.", {
      exact: true,
    }),
  ).toBeVisible();

  await chip("Available packed stock").click();
  const list = page.getByRole("region", { name: "Company process list" });
  await expect(list).toContainText("KS-RCVD-150");
  await chip("Active orders").click();
  await expect(list).toContainText("ORD-2");
  await all.click();
  await expect(all).toHaveAttribute("aria-pressed", "true");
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
  ).json()) as OverviewResponse;
  const templateOrder = baseOverview.orders?.items[0];
  expect(templateOrder, "the demo seeds an active order").toBeDefined();
  if (!templateOrder) return;
  const manyOrders: OrderRecord[] = Array.from({ length: 264 }, (_, index) => ({
    ...templateOrder,
    id: `ord-virt-${String(index + 1).padStart(3, "0")}`,
    number: 900 - index,
    date: `2026-10-${String((index % 28) + 1).padStart(2, "0")}`,
    status: "open" as const,
    notes: `OV-NOTE-${index + 1}`,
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
      ? manyOrders.filter((order) =>
          `${order.partyName} ${order.notes ?? ""} ORD-${order.number}`
            .toLowerCase()
            .includes(q),
        )
      : manyOrders;
    const limit = lane ? 50 : 20;
    const reverse = cursor?.edge === "prev";
    const foundIndex = cursor
      ? matching.findIndex((order) => order.id === cursor.id)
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
        end < matching.length && last
          ? { scope, lane: "orders" as const, date: last.date, id: last.id }
          : null,
      prevCursor:
        start > 0 && first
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
          ...baseOverview.summary,
          ordersCount: matching.length,
          jobWorkCount: 0,
          jobWorkPendingKg: 0,
          jobWorkOverdueCount: 0,
          packingCount: 0,
          packingBoxesCount: 0,
          packingNetKg: 0,
          packingAvailableBoxesCount: 0,
          packingAvailableNetKg: 0,
          challansCount: 0,
          challansNetKg: 0,
        },
        orders: ordersPayload,
        job_work: { records: [], nextCursor: null, prevCursor: null },
        packing: { records: [], nextCursor: null, prevCursor: null },
        challans: { records: [], nextCursor: null, prevCursor: null },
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
  await search.fill("OV-NOTE-260");
  await expect(end).toHaveAttribute("data-shown", "1");
  await expect(end).toHaveAttribute("data-total", "1");
  // Overview rows stay compact and omit notes; the row shows the order number.
  await expect(
    page.getByRole("region", { name: "Company process list" }),
  ).toContainText("ORD-641");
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
    (response) =>
      response.url().includes("/api/overview") &&
      response.url().includes("edge") &&
      response.status() === 200,
  );
  await scrollRegion.evaluate((node) => {
    node.scrollTop = 0;
  });
  await prevResponse;
  await expect(end).toHaveAttribute("data-shown", "220");
});
