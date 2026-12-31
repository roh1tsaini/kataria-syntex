import { expect, test } from "./fixtures/app";
import { hold } from "./fixtures/hold";

const BASE_ROW = {
  id: "split-1",
  orderId: "ord-split",
  orderNumber: 7,
  orderNo: "ORD-7",
  date: "2026-12-10",
  dueDate: "2026-12-20",
  partyId: "party-1",
  partyName: "Shah Textiles",
  deliveryLocationId: null,
  deliveryLocationAddress: null,
  position: 0,
  denier: "150/48",
  colorId: "col-1",
  colorName: "Navy Blue",
  jobWorkerId: "jw-1",
  jobWorkerName: "Surat Dye Works",
  status: "open",
  stage: "at_worker" as const,
  needs: { toSend: true, atWorker: true, ready: false },
  progress: {
    orderedCones: 100,
    orderedKg: 200,
    sentCones: 60,
    sentKg: 120,
    toSendCones: 40,
    toSendKg: 80,
    pendingCones: 60,
    pendingKg: 120,
    goodCones: 0,
    goodKg: 0,
    readyCones: 0,
    readyKg: 0,
    rejectedCones: 0,
    rejectedOpenCones: 0,
    lostCones: 0,
    lostKg: 0,
    deliveredCones: 0,
    deliveredKg: 0,
    counted: true,
    hasReturn: false,
    hasOpenLot: true,
  },
};

test.describe("Home board", () => {
  test("shows three columns with exact names and puts a part-sent row in both with its own quantities", async ({
    page,
    isMobile,
  }) => {
    await page.route("**/api/orders/rows?**", async (route) => {
      const needs = new URL(route.request().url()).searchParams.get("needs");
      const summary = {
        total: 1,
        count: needs === "ready" ? 0 : 1,
        activeCount: 1,
        openTotal: 1,
        toSendCount: 1,
        atWorkerCount: 1,
        readyCount: 0,
        finishedCount: 0,
        cancelledCount: 0,
      };
      if (needs === "to_send" || needs === "at_worker") {
        return route.fulfill({
          json: { rows: [BASE_ROW], next: null, summary },
        });
      }
      return route.fulfill({ json: { rows: [], next: null, summary } });
    });

    await page.goto("/");

    if (isMobile) {
      const chips = page.getByRole("group", { name: "Board columns" });
      await expect(
        chips.getByRole("button", { name: /^Not sent/ }),
      ).toBeVisible();
      await expect(
        chips.getByRole("button", { name: /^With job worker/ }),
      ).toBeVisible();
      await expect(
        chips.getByRole("button", { name: /^Ready to deliver/ }),
      ).toBeVisible();

      const notSent = page.getByRole("region", { name: "Not sent" });
      await expect(
        notSent.locator('.board-card[data-row-id="split-1"]'),
      ).toContainText("40 cones");
      await expect(
        notSent.locator('.board-card[data-row-id="split-1"]'),
      ).not.toContainText("60 cones");

      await chips.getByRole("button", { name: /^With job worker/ }).click();
      const atWorker = page.getByRole("region", { name: "With job worker" });
      await expect(
        atWorker.locator('.board-card[data-row-id="split-1"]'),
      ).toContainText("60 cones");
      await expect(
        atWorker.locator('.board-card[data-row-id="split-1"]'),
      ).not.toContainText("40 cones");
      return;
    }

    const notSent = page.getByRole("region", { name: "Not sent" });
    const atWorker = page.getByRole("region", { name: "With job worker" });
    const ready = page.getByRole("region", { name: "Ready to deliver" });
    await expect(notSent).toBeVisible();
    await expect(atWorker).toBeVisible();
    await expect(ready).toBeVisible();

    const notSentCard = notSent.locator('.board-card[data-row-id="split-1"]');
    const workerCard = atWorker.locator('.board-card[data-row-id="split-1"]');
    await expect(notSentCard).toContainText("40 cones");
    await expect(notSentCard).not.toContainText("60 cones");
    await expect(workerCard).toContainText("60 cones");
    await expect(workerCard).not.toContainText("40 cones");
    await expect(ready).toContainText("Nothing ready to deliver.");
  });

  test("Mark returned moves a card and Undo puts it back", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/");
    if (isMobile) {
      await page
        .getByRole("group", { name: "Board columns" })
        .getByRole("button", { name: /^With job worker/ })
        .click();
    }
    const atWorker = page.getByRole("region", { name: "With job worker" });
    const card = atWorker.locator(".board-card[data-row-id]").first();
    await expect(card).toBeVisible();
    const rowId = await card.getAttribute("data-row-id");
    expect(rowId).toBeTruthy();

    await card.getByRole("button", { name: "Mark returned" }).click();
    await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
    await expect(
      atWorker.locator(`.board-card[data-row-id="${rowId}"]`),
    ).toHaveCount(0);

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(
      atWorker.locator(`.board-card[data-row-id="${rowId}"]`),
    ).toBeVisible();
  });

  test("Send and Deliver link straight into challan creation for the card", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/");
    const notSent = page.getByRole("region", { name: "Not sent" });
    const sendLink = notSent.getByRole("link", { name: "Send" }).first();
    await expect(sendLink).toHaveAttribute(
      "href",
      /\/challans\?task=new&type=job_work&rows=/,
    );

    if (isMobile) {
      await page
        .getByRole("group", { name: "Board columns" })
        .getByRole("button", { name: /^Ready to deliver/ })
        .click();
    }
    const ready = page.getByRole("region", { name: "Ready to deliver" });
    const deliverCard = ready.getByRole("link", { name: "Deliver" }).first();
    if (await deliverCard.count()) {
      await expect(deliverCard).toHaveAttribute(
        "href",
        /\/challans\?task=new&type=delivery&rows=/,
      );
    }
  });

  test("multi-select ticks cards into one challan bar and dims card buttons", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/");
    const notSent = page.getByRole("region", { name: "Not sent" });
    await expect(
      notSent.locator(".board-card[data-row-id]").first(),
    ).toBeVisible();

    if (isMobile) {
      await page.getByRole("button", { name: "Select", exact: true }).click();
    }
    const checkboxes = page.locator(
      '.board-card[data-row-id] input[type="checkbox"]',
    );
    expect(await checkboxes.count()).toBeGreaterThanOrEqual(2);
    await checkboxes.nth(0).check();
    await checkboxes.nth(1).check();

    const bar = page.getByRole("region", {
      name: "Selected order rows actions",
      exact: true,
    });
    await expect(bar).toBeVisible();
    await expect(bar).toContainText("2 rows");
    await expect(page.locator(".board-card-actions").first()).toHaveAttribute(
      "data-dimmed",
      "true",
    );
    await expect(
      bar.getByRole("button", { name: "Send to job work" }),
    ).toBeVisible();
    await expect(
      bar.getByRole("button", { name: "Make delivery challan" }),
    ).toBeVisible();
    await bar.getByRole("button", { name: "Clear selection" }).click();
    await expect(bar).toBeHidden();
  });

  test("search narrows all three columns together on PC", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Inline search bar is shown on PC");
    await page.goto("/");
    const search = page.getByRole("searchbox", { name: "Search order rows" });
    await expect(search).toBeVisible();
    const calls: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/api/orders/rows?")) calls.push(req.url());
    });
    await search.fill("NoSuchOrderToken999");
    await expect(page.getByText("No matching records")).toBeVisible();
    expect(
      calls.some(
        (url) =>
          url.includes("needs=to_send") && url.includes("NoSuchOrderToken999"),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (url) =>
          url.includes("needs=at_worker") &&
          url.includes("NoSuchOrderToken999"),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (url) =>
          url.includes("needs=ready") && url.includes("NoSuchOrderToken999"),
      ),
    ).toBe(true);
  });

  test("long column loads the next page when scrolled", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Independent column scrolling is on PC >= 1100px");
    await page.setViewportSize({ width: 1440, height: 700 });
    const makeRows = (start: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        ...BASE_ROW,
        id: `long-${start + i}`,
        orderId: `ord-${start + i}`,
        orderNumber: start + i,
        orderNo: `ORD-${start + i}`,
        needs: { toSend: true, atWorker: false, ready: false },
        stage: "not_sent" as const,
      }));
    let pageCalls = 0;
    await page.route("**/api/orders/rows?**", async (route) => {
      const url = new URL(route.request().url());
      const needs = url.searchParams.get("needs");
      const cursor = url.searchParams.get("cursor");
      const summary = {
        total: 30,
        count: needs === "to_send" ? 30 : 0,
        activeCount: 30,
        openTotal: 30,
        toSendCount: 30,
        atWorkerCount: 0,
        readyCount: 0,
        finishedCount: 0,
        cancelledCount: 0,
      };
      if (needs !== "to_send") {
        return route.fulfill({ json: { rows: [], next: null, summary } });
      }
      if (!cursor) {
        pageCalls += 1;
        return route.fulfill({
          json: {
            rows: makeRows(1, 20),
            next: {
              scope: "s1",
              date: "2026-12-10",
              id: "long-20",
              orderId: "ord-20",
              position: 0,
              value: "2026-12-20",
            },
            summary,
          },
        });
      }
      pageCalls += 1;
      return route.fulfill({
        json: {
          rows: makeRows(21, 10),
          next: null,
          summary,
        },
      });
    });

    await page.goto("/");
    const scroller = page.locator('[data-lane-scroll="to_send"]');
    await expect(
      scroller.locator('.board-card[data-row-id="long-1"]'),
    ).toBeVisible();
    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect
      .poll(() => pageCalls, {
        message: "scrolling loads the next cursor page",
      })
      .toBeGreaterThanOrEqual(2);
    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(
      scroller.locator('.board-card[data-row-id="long-30"]'),
    ).toBeVisible();
  });

  test("loading frame stays steady when Home data arrives", async ({
    page,
  }) => {
    const gate = hold();
    await page.route("**/api/orders/rows?**", async (route) => {
      await gate.promise;
      await route.fallback();
    });
    await page.goto("/");
    const lanes = page.locator(".home-lanes:visible");
    await expect(lanes).toBeVisible();
    await expect(page.locator(".app-shell-root")).toBeVisible();
    let before: { top: number; height: number } | null = null;
    // Wait for an attached, laid-out node so a shell/skeleton swap cannot
    // return a detached 0x0 rect.
    await expect
      .poll(async () => {
        before = await lanes.evaluate((el) => {
          if (!el.isConnected) return null;
          const rect = el.getBoundingClientRect();
          return rect.height > 0
            ? { top: rect.top, height: rect.height }
            : null;
        });
        return before !== null;
      })
      .toBe(true);
    gate.release();
    await expect(
      page.locator(".board-card[data-row-id]").first(),
    ).toBeVisible();
    let after: { top: number; height: number } | null = null;
    await expect
      .poll(async () => {
        after = await lanes.evaluate((el) => {
          if (!el.isConnected) return null;
          const rect = el.getBoundingClientRect();
          return rect.height > 0
            ? { top: rect.top, height: rect.height }
            : null;
        });
        return after !== null;
      })
      .toBe(true);
    expect(Math.abs(after!.top - before!.top)).toBeLessThanOrEqual(2);
  });

  test("Order details shows 8 aligned figures and opens row History", async ({
    page,
  }) => {
    await page.goto("/orders");
    const firstOrder = page
      .locator(
        ".orders-list-line:not([aria-hidden]), .orders-list-card:not([aria-hidden])",
      )
      .first();
    await expect(firstOrder).toBeVisible();
    await firstOrder.locator(".record-link").click();

    const detail = page.locator('[data-work-page="order-details"]');
    await expect(detail).toBeVisible();
    for (const label of [
      "Ordered",
      "Sent",
      "Good",
      "Rejected",
      "Lost",
      "Delivered",
      "Left",
      "Weight diff",
    ]) {
      await expect(
        detail.getByLabel("Order totals").getByText(label, { exact: true }),
      ).toBeVisible();
    }
    const historyBtn = detail
      .locator(".order-detail-row-card")
      .first()
      .getByRole("button", { name: "History", exact: true });
    await expect(historyBtn).toBeVisible();
    await historyBtn.click();
    await expect(page.getByRole("list", { name: "Row history" })).toBeVisible();
  });

  test("closing an order returns keyboard focus to the row it opened from", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Keyboard use on a PC");
    await page.goto("/orders");
    const link = page
      .locator(".orders-list-line:not([aria-hidden]) .record-link")
      .first();
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.locator('[data-work-page="order-details"]'),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(link).toBeFocused();
  });
});
