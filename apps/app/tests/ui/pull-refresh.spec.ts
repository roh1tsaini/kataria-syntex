import type { CDPSession, Page } from "@playwright/test";
import { NO_ACCESS } from "@kataria-syntex/shared/access";
import { expect, test } from "./fixtures/app";

/** A real record, never the card of a loading frame. */
const card = (page: Page) =>
  page.locator(".receipt-card:not(.register-loading-card)").first();
const circle = (page: Page) => page.locator(".pull-refresh");

/** One finger down the page; `hold` leaves it there. */
async function pull(
  cdp: CDPSession,
  distance: number,
  { from = 420, across = 0, hold = false } = {},
) {
  const point = (share: number) => ({
    x: 180 + across * share,
    y: from + distance * share,
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [point(0)],
  });
  for (let step = 1; step <= 8; step += 1)
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [point(step / 8)],
    });
  if (!hold) await release(cdp);
}
const release = (cdp: CDPSession) =>
  cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

/** Counts the reads of one address from now on. */
function countReads(page: Page, path: string) {
  const seen = { count: 0 };
  page.on("request", (request) => {
    if (request.method() === "GET" && path === new URL(request.url()).pathname)
      seen.count += 1;
  });
  return seen;
}

/** Every phone page with records, and the read its list comes from. */
const PAGES = [
  ["/", "/api/orders/rows"],
  ["/orders", "/api/orders"],
  ["/job-work", "/api/job-work/workers"],
  ["/challans", "/api/challans"],
  ["/masters", "/api/masters/company/register"],
  ["/color-recipes", "/api/color-recipes"],
  ["/recycle-bin", "/api/recycle-bin"],
  ["/logs", "/api/history"],
  ["/users", "/api/users"],
] as const;

for (const [path, read] of PAGES)
  test(`pulling ${path} down reads it again`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "A phone gesture");
    await page.goto(path);
    await expect(page.locator(".register-loading:visible")).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    const cdp = await page.context().newCDPSession(page);
    const seen = countReads(page, read);
    const fixed = page.locator(".phone-pinned").first();
    const before = (await fixed.count()) ? await fixed.boundingBox() : null;
    await pull(cdp, 150, { hold: true });
    await expect(circle(page)).toBeVisible();
    await expect(circle(page)).toHaveAttribute("data-ready", "");
    // It lies over the rows, where it can be seen.
    expect(
      await circle(page).evaluate((element) => {
        element.style.pointerEvents = "auto";
        const box = element.getBoundingClientRect();
        const shown = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2,
        );
        element.style.pointerEvents = "";
        return element.contains(shown);
      }),
    ).toBe(true);
    // Nothing at the top moves with the finger.
    if (before) expect(await fixed.boundingBox()).toEqual(before);
    await release(cdp);
    await expect.poll(() => seen.count).toBeGreaterThan(0);
    await expect(circle(page)).toBeHidden();
    await expect(page.locator(".register-loading:visible")).toHaveCount(0);
  });

test("new rows from someone else arrive with a pull", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "A phone gesture");
  await page.goto("/orders");
  await expect(card(page)).toContainText("Shah Textiles");
  const cdp = await page.context().newCDPSession(page);
  await page.route(/\/api\/orders(\?|$)/, async (route) => {
    const response = await route.fetch();
    const text = (await response.text()).replaceAll(
      "Shah Textiles",
      "Patel Silk Mills",
    );
    await route.fulfill({ response, body: text });
  });
  await pull(cdp, 150);
  await expect(card(page)).toContainText("Patel Silk Mills");
});

test("a short, sideways or scrolled drag refreshes nothing", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "A phone gesture");
  await page.goto("/orders");
  await expect(card(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  const cdp = await page.context().newCDPSession(page);
  const seen = countReads(page, "/api/orders");
  await pull(cdp, 60);
  await expect(circle(page)).toBeHidden();
  await pull(cdp, 70, { across: -150 });
  await expect(circle(page)).toBeHidden();
  const scroll = page.locator(".shell-scroll:visible").first();
  await scroll.evaluate((element) => {
    const more = document.createElement("div");
    more.style.height = "2000px";
    element.querySelector(".shell-main")?.append(more);
    element.scrollTop = 300;
  });
  await pull(cdp, 200);
  await expect(circle(page)).toBeHidden();
  expect(seen.count).toBe(0);
});

test("a form keeps what was typed when it is pulled", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "A phone gesture");
  await page.goto("/challans?task=new");
  const form = page.locator('[data-work-page="challan-form"]');
  const remarks = form.getByLabel("Remarks", { exact: true });
  await remarks.fill("Handle dry");
  await remarks.blur();
  await page
    .locator(".shell-scroll:visible")
    .first()
    .evaluate((element) => {
      element.scrollTop = 0;
    });
  const cdp = await page.context().newCDPSession(page);
  await pull(cdp, 200);
  await expect(circle(page)).toBeHidden();
  await expect(remarks).toHaveValue("Handle dry");
});

for (const { path, read } of [
  { path: "/", read: /\/api\/orders\/rows/ },
  { path: "/orders", read: /\/api\/orders(\?|$)/ },
  { path: "/job-work", read: /\/api\/job-work\/workers/ },
  { path: "/challans", read: /\/api\/challans(\?|$)/ },
  { path: "/masters?list=party", read: /\/api\/masters\/party\/register/ },
])
  test(`a failed refresh of ${path} says so, keeps the rows and moves no chip`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "A phone gesture");
    await page.goto(path);
    const first = page
      .locator(
        ".receipt-card:not(.register-loading-card), .home-lane-virtual-item",
      )
      .first();
    await expect(first).toBeVisible();
    const chips = page.locator(".section-chips").first();
    const top = async () => (await chips.boundingBox())?.y;
    const before = await top();
    const cdp = await page.context().newCDPSession(page);
    await page.route(read, (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "internal_server_error" }),
      }),
    );
    await pull(cdp, 150);
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(first).toBeVisible();
    await expect(circle(page)).toBeHidden();
    expect(await top()).toBe(before);
    await page
      .locator(".shell-scroll:visible")
      .first()
      .evaluate((element) => {
        element.scrollTop = 40;
      });
    expect(await top()).toBe(before);
  });

for (const [path, read] of [
  ["/color-recipes", /\/api\/color-recipes$/],
  ["/users", /\/api\/users$/],
  ["/recycle-bin", /\/api\/recycle-bin(\?|$)/],
  ["/logs", /\/api\/history(\?|$)/],
] as const)
  test(`a failed refresh of ${path} says so and keeps the rows`, async ({
    page,
    isMobile,
    sampleApi,
  }) => {
    test.skip(!isMobile, "A phone gesture");
    const send = (to: string, method: string, body?: unknown) =>
      sampleApi.request(to, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    await send("/api/users", "POST", {
      name: "Ravi Kumar",
      phone: "+919876543210",
      email: null,
      role: "admin",
      access: NO_ACCESS,
    });
    const tare = await (await send("/api/masters/tare_item", "GET")).json();
    await send(`/api/masters/tare_item/${tare.records[0].id}`, "DELETE");
    await page.goto(path);
    const row = page
      .locator(
        ".color-recipe-tile:visible, .receipt-card:not(.register-loading-card):visible, .history-entry:visible",
      )
      .first();
    await expect(row).toBeVisible();
    await page.waitForLoadState("networkidle");
    const cdp = await page.context().newCDPSession(page);
    await page.route(read, (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "internal_server_error" }),
      }),
    );
    await pull(cdp, 150);
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(row).toBeVisible();
  });
