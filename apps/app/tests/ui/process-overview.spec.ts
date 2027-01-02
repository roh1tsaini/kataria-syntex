import { addOpenOrders, expect, test } from "./fixtures/app";

test("Home shows three board columns with counts and no See all links", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "Home", exact: true, level: 1 }),
  ).toBeVisible();

  if (isMobile) {
    const chips = page.getByRole("group", { name: "Board columns" });
    await expect(chips).toBeVisible();
    await expect(
      chips.getByRole("button", { name: /^Not sent/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      chips.getByRole("button", { name: /^With job worker/ }),
    ).toBeVisible();
    await expect(
      chips.getByRole("button", { name: /^Ready to deliver/ }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "See all" })).toHaveCount(0);
  } else {
    const toSend = page.getByRole("region", { name: "Not sent" });
    const atWorker = page.getByRole("region", { name: "With job worker" });
    const ready = page.getByRole("region", { name: "Ready to deliver" });

    await expect(toSend).toBeVisible();
    await expect(atWorker).toBeVisible();
    await expect(ready).toBeVisible();
    await expect(page.getByRole("link", { name: "See all" })).toHaveCount(0);
  }

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 2,
    ),
  ).toBe(true);
});

test("Home asks for the oldest orders first and exposes one next action per card", async ({
  page,
  isMobile,
}) => {
  const rowBase = {
    orderNo: "ORD-1",
    date: "2026-12-20",
    partyId: "party-1",
    partyName: "Shah Textiles",
    deliveryLocationId: null,
    deliveryLocationAddress: null,
    denier: "150/48",
    colorId: "col-1",
    colorName: "Navy",
    jobWorkerId: "jw-1",
    jobWorkerName: "Surat Dye Works",
    status: "open",
    progress: {
      orderedCones: 100,
      orderedKg: 200,
      sentCones: 0,
      sentKg: 0,
      toSendCones: 100,
      toSendKg: 200,
      pendingCones: 0,
      pendingKg: 0,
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
      hasOpenLot: false,
    },
  };

  await page.route("**/api/orders/rows?**", async (route) => {
    const url = new URL(route.request().url());
    const needs = url.searchParams.get("needs");
    // Date is the server's own default, so it may go unsaid.
    expect(url.searchParams.get("sort") ?? "date").toBe("date");
    expect(url.searchParams.get("direction")).toBe("asc");
    const summary = {
      total: 4,
      count: 1,
      toSendCount: 2,
      activeCount: 4,
      openTotal: 4,
      atWorkerCount: 1,
      readyCount: 1,
      finishedCount: 0,
      cancelledCount: 0,
    };
    if (needs === "to_send") {
      return route.fulfill({
        json: {
          rows: [
            {
              ...rowBase,
              id: "row-urgent",
              orderNo: "ORD-10",
              stage: "not_sent",
              needs: { toSend: true, atWorker: false, ready: false },
            },
            {
              ...rowBase,
              id: "row-later",
              orderNo: "ORD-11",
              stage: "not_sent",
              needs: { toSend: true, atWorker: false, ready: false },
            },
          ],
          next: null,
          summary: { ...summary, count: 2 },
        },
      });
    }
    if (needs === "at_worker") {
      return route.fulfill({
        json: {
          rows: [
            {
              ...rowBase,
              id: "row-worker",
              orderNo: "ORD-12",
              stage: "at_worker",
              needs: { toSend: false, atWorker: true, ready: false },
              progress: {
                ...rowBase.progress,
                sentCones: 100,
                sentKg: 200,
                toSendCones: 0,
                toSendKg: 0,
                pendingCones: 100,
                pendingKg: 200,
                hasOpenLot: true,
              },
            },
          ],
          next: null,
          summary: { ...summary, count: 1 },
        },
      });
    }
    return route.fulfill({
      json: {
        rows: [
          {
            ...rowBase,
            id: "row-ready",
            orderNo: "ORD-13",
            stage: "ready",
            needs: { toSend: false, atWorker: false, ready: true },
            progress: {
              ...rowBase.progress,
              sentCones: 100,
              sentKg: 200,
              toSendCones: 0,
              toSendKg: 0,
              goodCones: 100,
              goodKg: 200,
              readyCones: 100,
              readyKg: 200,
              hasReturn: true,
            },
          },
        ],
        next: null,
        summary: { ...summary, count: 1 },
      },
    });
  });

  await page.goto("/");

  const toSend = page.getByRole("region", { name: "Not sent" });
  await expect(toSend.locator(".home-lane-count")).toHaveText("2");
  await expect(
    toSend.locator(".board-card[data-row-id]").first(),
  ).toContainText("ORD-10");

  if (isMobile) {
    await page
      .getByRole("group", { name: "Board columns" })
      .getByRole("button", { name: /^With job worker/ })
      .click();
  }
  const atWorker = page.getByRole("region", { name: "With job worker" });
  await expect(atWorker.locator(".home-lane-count")).toHaveText("1");

  if (isMobile) {
    await page
      .getByRole("group", { name: "Board columns" })
      .getByRole("button", { name: /^Ready to deliver/ })
      .click();
  }
  const ready = page.getByRole("region", { name: "Ready to deliver" });
  await expect(ready.locator(".home-lane-count")).toHaveText("1");
});

test("empty Home shows the three first steps with links", async ({ page }) => {
  await page.route("**/api/orders/rows?**", (route) =>
    route.fulfill({
      json: {
        rows: [],
        next: null,
        summary: {
          total: 0,
          count: 0,
          toSendCount: 0,
          activeCount: 0,
          openTotal: 0,
          atWorkerCount: 0,
          readyCount: 0,
          finishedCount: 0,
          cancelledCount: 0,
        },
      },
    }),
  );

  await page.goto("/");
  await expect(page.getByText("Ready to start")).toBeVisible();
  await expect(page.getByRole("link", { name: "Add a party" })).toHaveAttribute(
    "href",
    "/masters?list=party&task=new",
  );
  await expect(
    page.getByRole("link", { name: "Add a denier" }),
  ).toHaveAttribute("href", "/masters?list=quality&task=new");
  await expect(
    page.getByRole("link", { name: "Make an order" }),
  ).toHaveAttribute("href", "/orders?task=new");
});

test("Home comes back where it was after an order is opened from a card", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  await addOpenOrders(sampleApi, 28);
  await page.goto("/");
  const lane = page.getByRole("region", { name: "Not sent", exact: true });
  await expect(lane.locator(".board-card").first()).toBeVisible();
  const scrollTop = () =>
    lane.evaluate(
      (element, phone) =>
        element.querySelector(".home-lane-scroll")?.scrollTop ??
        element.closest(phone ? ".shell-scroll" : ".shell-tab-pane")
          ?.scrollTop ??
        -1,
      isMobile,
    );
  const card = lane.locator(".board-card").filter({ hasText: "ORD-20" });
  for (let step = 0; (await card.count()) === 0 && step < 20; step += 1)
    // In one go: the window of cards changes under a waiting locator.
    await lane.evaluate((element) => {
      [...element.querySelectorAll(".board-card")].at(-1)?.scrollIntoView();
      return new Promise((done) => setTimeout(done, 50));
    });
  await card.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(200);
  const before = await scrollTop();
  expect(before).toBeGreaterThan(200);

  await card.getByRole("link").click();
  await expect(page.locator('[data-work-page="order-details"]')).toBeVisible();
  await page.goBack();
  await expect(card).toBeVisible();
  await expect.poll(scrollTop).toBe(before);

  // Opened afresh, Home starts at its top.
  await page.goto("/");
  await expect(lane.locator(".board-card").first()).toBeVisible();
  await expect.poll(scrollTop).toBe(0);
});
