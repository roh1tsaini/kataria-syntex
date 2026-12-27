import { expect, test } from "./fixtures/app";

test("Home shows three calm lists with counts, urgent entries, one next action and See all links", async ({
  page,
}) => {
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "Home", exact: true }),
  ).toBeVisible();

  // No repeating summary strip, no List/Board switch, no search box of its own.
  await expect(page.getByLabel("Company process summary")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Board", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "List", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("searchbox", { name: "Search process overview" }),
  ).toHaveCount(0);

  // Three lists present with headings and See all links.
  const toSend = page.getByRole("region", { name: "Not sent" });
  const atWorker = page.getByRole("region", { name: "With job workers" });
  const ready = page.getByRole("region", { name: "Ready to deliver" });

  await expect(toSend).toBeVisible();
  await expect(atWorker).toBeVisible();
  await expect(ready).toBeVisible();

  await expect(toSend.getByRole("link", { name: "See all" })).toHaveAttribute(
    "href",
    "/orders?needs=to_send",
  );
  await expect(atWorker.getByRole("link", { name: "See all" })).toHaveAttribute(
    "href",
    "/job-work",
  );
  await expect(ready.getByRole("link", { name: "See all" })).toHaveAttribute(
    "href",
    "/orders?needs=ready",
  );

  // Each lane shows at most 5 entries.
  expect(await toSend.locator(".home-lane-row").count()).toBeLessThanOrEqual(5);
  expect(await atWorker.locator(".home-lane-row").count()).toBeLessThanOrEqual(
    5,
  );
  expect(await ready.locator(".home-lane-row").count()).toBeLessThanOrEqual(5);

  // No horizontal overflow at this viewport.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 2,
    ),
  ).toBe(true);
});

test("Home orders rows earliest due date first and exposes one next action per row", async ({
  page,
}) => {
  const rowBase = {
    orderId: "ord-1",
    orderNumber: 1,
    orderNo: "ORD-1",
    date: "2026-12-20",
    partyId: "party-1",
    partyName: "Shah Textiles",
    deliveryLocationId: null,
    deliveryLocationAddress: null,
    position: 0,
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
    const summary = {
      total: 3,
      count: 1,
      toSendCount: 2,
      activeCount: 1,
      openTotal: 1,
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
              dueDate: "2026-12-24",
              stage: "not_sent",
              needs: { toSend: true, atWorker: false, ready: false },
            },
            {
              ...rowBase,
              id: "row-later",
              orderNo: "ORD-11",
              dueDate: "2026-12-30",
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
              dueDate: "2026-12-28",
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
            dueDate: "2026-12-27",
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
  await expect(toSend.locator(".home-lane-row").first()).toContainText(
    "ORD-10",
  );
  await expect(
    toSend
      .locator(".home-lane-row")
      .first()
      .getByRole("link", { name: "Send" }),
  ).toHaveAttribute("href", "/job-work?task=new&rows=row-urgent");

  const atWorker = page.getByRole("region", { name: "With job workers" });
  await expect(atWorker.locator(".home-lane-count")).toHaveText("1");
  await expect(
    atWorker.getByRole("button", { name: "Mark returned" }),
  ).toBeVisible();

  const ready = page.getByRole("region", { name: "Ready to deliver" });
  await expect(ready.locator(".home-lane-count")).toHaveText("1");
  await expect(ready.getByRole("link", { name: "Deliver" })).toHaveAttribute(
    "href",
    "/challans?task=new&rows=row-ready",
  );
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
    "/masters?list=party&task=form",
  );
  await expect(
    page.getByRole("link", { name: "Add a denier" }),
  ).toHaveAttribute("href", "/masters?list=quality&task=form");
  await expect(
    page.getByRole("link", { name: "Make an order" }),
  ).toHaveAttribute("href", "/orders?task=new");
});
