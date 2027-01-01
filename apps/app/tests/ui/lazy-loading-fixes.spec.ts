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

test("challans cold load keeps the register still and shows Drafts as a chip", async ({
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
  const draftsChip = page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Drafts/ });
  await expect(draftsChip.locator(".section-chip-count")).toHaveText("0");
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
    page.locator(".data-table tbody tr[data-index]").first(),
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
  await page.goto("/orders");
  const row = page.locator('button[aria-label^="Details for ORD"]').first();
  await expect(row).toBeVisible();
  const label = (await row.getAttribute("aria-label")) ?? "";
  // The row already knows the order's name, so the frame carries it at once.
  const [title = "", party = ""] = label
    .replace("Details for ", "")
    .split(" · ");
  await row.click();
  await expect(page.locator(".record-name")).toHaveText(party);

  if (isMobile) {
    const skeleton = page.locator(".work-page");
    await expect(skeleton).toBeVisible();
    await expect(skeleton.locator(".page-title")).toHaveText(title);
    await expect(page.locator(".shell-page-topic-title")).toHaveText(title);
    await expect(page.locator(".mobile-search-circle")).toHaveCount(0);
    await expect(page.locator(".work-page-actions")).toBeVisible();
  } else {
    const dialog = page.locator(".work-window");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-slot="dialog-title"]')).toHaveText(
      title,
    );
    // The frame has the loaded window's own controls, in the same places.
    for (const name of ["Expand to full page", "Close"])
      await expect(
        dialog.getByRole("button", { name, exact: true }),
      ).toBeVisible();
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
    "Could not load the challans. Check your connection and try again.",
  );
  await expect(
    page.getByRole("button", { name: "Try again", exact: true }),
  ).toHaveCount(1);
  await expect(page.locator("#challan-drafts-title")).toHaveCount(0);
  const draftsChip = page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Drafts/ });
  await expect(draftsChip.locator(".section-chip-count")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
});

test("drafts-only failure keeps the register and shows the notice under Drafts", async ({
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
  await expect(page.locator(".screen-notice")).toHaveCount(0);
  const draftsChip = page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Drafts/ });
  await expect(draftsChip.locator(".section-chip-count")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  await draftsChip.click();
  await expect(page.locator(".screen-notice")).toHaveCount(1);
  await expect(page.locator(".screen-notice")).toContainText(
    "Could not load drafts. Check your connection and try again.",
  );
  await expect(
    page.getByRole("button", { name: "Try again", exact: true }),
  ).toHaveCount(1);
  await expect(page.locator(".register-result-count")).toHaveCount(0);
});
