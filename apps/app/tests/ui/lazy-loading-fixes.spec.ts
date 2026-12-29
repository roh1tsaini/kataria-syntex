import type { Page } from "@playwright/test";
import { expect, registerRows, test } from "./fixtures/app";
import { hold } from "./fixtures/hold";

/** Accumulates layout shift from the first document frame. */
async function installClsObserver(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const target = window as unknown as { __cls: number };
    target.__cls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & {
          value?: number;
          hadRecentInput?: boolean;
        };
        if (!shift.hadRecentInput && typeof shift.value === "number")
          target.__cls += shift.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

async function readCls(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __cls: number }).__cls ?? 0,
  );
}

/** The order detail chunk, never the helpers chunk the list itself needs. */
const ORDER_DETAILS_CHUNK = /\/order-details-(?!helpers)[^/]+\.js$/;

test("challan series keeps its two-column fields and Terms clear of the footer", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The wide series window is the wide presentation.");
  await page.goto("/challans?task=series");
  const series = page.locator('[data-work-page="challan-series"]');
  await expect(series).toBeVisible();
  await expect(
    series.getByLabel("Prefix for DC1", { exact: true }),
  ).toHaveValue("DC1");

  const [left, right] = await series
    .locator(".draft-pair-grid")
    .first()
    .evaluate((node) =>
      [...node.children].map((child) => child.getBoundingClientRect().x),
    );
  expect(right, "the pair sits side by side").toBeGreaterThan(left ?? 0);

  const layout = await page.evaluate(() => {
    const textarea = document.querySelector("textarea");
    const footer = document.querySelector(
      ".challan-series-footer, .settings-dialog-footer",
    );
    const pane = document.querySelector(".challan-series-pane");
    if (!textarea || !footer || !pane) return null;
    return {
      textareaBottom: Math.round(textarea.getBoundingClientRect().bottom),
      footerTop: Math.round(footer.getBoundingClientRect().top),
      scrollOverflow: pane.scrollHeight - pane.clientHeight,
    };
  });
  expect(layout).not.toBeNull();
  expect(layout!.textareaBottom).toBeLessThanOrEqual(layout!.footerTop);
  expect(layout!.scrollOverflow).toBeLessThanOrEqual(1);
});

// Each page warms its own record detail while idle, so the first record a
// person opens shows its content instead of a placeholder.
for (const target of [
  { name: "orders", path: "/orders", chunk: ORDER_DETAILS_CHUNK },
  {
    name: "job work",
    path: "/job-work",
    chunk: /\/job-work-details-[^/]+\.js$/,
  },
  {
    name: "challans",
    path: "/challans",
    chunk: /\/challan-details-[^/]+\.js$/,
  },
]) {
  test(`${target.name} loads its record detail before any row is touched`, async ({
    page,
  }) => {
    const requests: string[] = [];
    page.on("request", (request) => requests.push(request.url()));
    await page.goto(target.path);
    await expect
      .poll(() => requests.some((url) => target.chunk.test(url)))
      .toBe(true);
  });
}

test("challans cold load keeps the register still and hides an empty Drafts section", async ({
  page,
  isMobile,
}) => {
  await installClsObserver(page);
  await page.goto("/challans");
  await expect(registerRows(page).first()).toBeVisible();
  await page.waitForTimeout(600);
  const cls = await readCls(page);
  expect(cls, "challans layout shift").toBeLessThan(isMobile ? 0.02 : 0.01);
  await expect(page.locator("#challan-drafts-title")).toHaveCount(0);
});

test("wide Settings opens with the Appearance pane already settled", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The wide Settings window is the wide presentation.");
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/orders");
  await expect(
    page.locator(".order-row-line[data-row-id]").first(),
  ).toBeVisible();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#setting-text-size")).toBeVisible({
    timeout: 500,
  });
  await expect(dialog.locator("#setting-text-size")).toContainText("Text size");
  expect(
    requests.some((url) => url.includes("appearance-settings")),
    "appearance settings ship in the settings-page chunk",
  ).toBe(false);
});

test("order detail loading fallback matches the destination frame", async ({
  page,
  isMobile,
}) => {
  const chunk = hold();
  await page.route(ORDER_DETAILS_CHUNK, async (route) => {
    await chunk.promise;
    await route.fallback();
  });
  await page.goto("/orders?view=orders");
  const row = page.locator('button[aria-label^="Details for ORD"]').first();
  await expect(row).toBeVisible();
  const label = (await row.getAttribute("aria-label")) ?? "";
  // The row already knows the order's name, so the frame carries it at once.
  const title = label.replace("Details for ", "");
  await row.click();

  if (isMobile) {
    const skeleton = page.locator(".work-page");
    await expect(skeleton).toBeVisible();
    await expect(skeleton.locator(".page-title")).toHaveText(title);
    await expect(page.locator(".shell-page-topic")).toHaveText(title);
    await expect(page.locator(".mobile-search-circle")).toHaveCount(0);
    await expect(page.locator(".work-page-actions")).toBeVisible();
  } else {
    const dialog = page.locator(".settings-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".settings-dialog-section-title")).toHaveText(
      title,
    );
    await expect(dialog.locator(".settings-dialog-close")).toBeVisible();
    await expect(page.locator('[data-slot="dialog-overlay"]')).toBeVisible();
    await expect(page.locator(".work-page-back")).toHaveCount(0);
  }

  chunk.release();
  await expect(page.locator('[data-work-page="order-details"]')).toBeVisible();
});

test("challans failure shows one register notice and one Try again", async ({
  page,
}) => {
  await page.route("**/api/challans?*", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal_server_error" }),
    }),
  );
  await page.route("**/api/challans/drafts*", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal_server_error" }),
    }),
  );
  await page.goto("/challans");
  const notices = page.locator(".screen-notice");
  await expect(notices).toHaveCount(1);
  await expect(notices).toContainText(
    "Could not load the register. Check your connection and try again.",
  );
  await expect(
    page.getByRole("button", { name: "Try again", exact: true }),
  ).toHaveCount(1);
  await expect(page.locator("#challan-drafts-title")).toHaveCount(0);
});

test("drafts-only failure keeps the register and shows one drafts notice", async ({
  page,
}) => {
  await page.route("**/api/challans/drafts*", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal_server_error" }),
    }),
  );
  await page.goto("/challans");
  await expect(registerRows(page).first()).toBeVisible();
  await expect(page.locator("#challan-drafts-title")).toBeVisible();
  await expect(page.locator(".screen-notice")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Try again", exact: true }),
  ).toHaveCount(1);
});
