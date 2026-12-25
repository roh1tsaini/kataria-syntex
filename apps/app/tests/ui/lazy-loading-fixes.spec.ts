import type { Page } from "@playwright/test";
import { expect, registerRows, test } from "./fixtures/app";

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

  const pair = series.locator(".draft-pair-grid").first();
  const columns = await pair.evaluate((node) => {
    const style = getComputedStyle(node);
    const kids = [...node.children].map((child) =>
      Math.round(child.getBoundingClientRect().x),
    );
    return {
      display: style.display,
      tracks: style.gridTemplateColumns.split(" ").length,
      kids,
    };
  });
  expect(columns.display).toBe("grid");
  expect(columns.tracks).toBe(2);
  expect(columns.kids[1]).toBeGreaterThan(columns.kids[0]);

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

test("job work receive detail keeps the Reject badge inline with its box", async ({
  page,
}) => {
  await page.goto("/job-work?tab=received");
  const row = page.locator('button[aria-label="Details for JWR-1"]').first();
  await expect(row).toBeVisible();
  await row.click();
  const detail = page.locator('[data-work-page="job-work-receive-detail"]');
  await expect(detail).toBeVisible();
  const head = detail.locator(".draft-row-head").filter({ hasText: "Reject" });
  await expect(head).toBeVisible();
  const boxes = await head.evaluate((node) => {
    const title = node.querySelector(".form-section-title");
    const badge = [...node.querySelectorAll("span")].find(
      (span) => span.textContent?.trim() === "Reject",
    );
    if (!title || !badge) return null;
    const titleRect = title.getBoundingClientRect();
    const badgeRect = badge.getBoundingClientRect();
    return {
      display: getComputedStyle(node).display,
      titleY: titleRect.y,
      badgeY: badgeRect.y,
      badgeX: badgeRect.x,
      titleRight: titleRect.right,
    };
  });
  expect(boxes).not.toBeNull();
  expect(boxes!.display).toBe("flex");
  expect(Math.abs(boxes!.badgeY - boxes!.titleY)).toBeLessThanOrEqual(4);
  expect(boxes!.badgeX).toBeGreaterThanOrEqual(boxes!.titleRight - 1);
});

for (const target of [
  {
    name: "order",
    path: "/orders",
    row: 'button[aria-label^="Details for ORD"]',
    chunk: "order-details-",
  },
  {
    name: "job work send",
    path: "/job-work?tab=sent",
    row: 'button[aria-label^="Details for JW"]',
    chunk: "job-work-send-details-",
  },
  {
    name: "job work receive",
    path: "/job-work?tab=received",
    row: 'button[aria-label^="Details for JWR"]',
    chunk: "job-work-receive-details-",
  },
  {
    name: "challan",
    path: "/challans",
    row: 'button[aria-label^="Details for DC"]',
    chunk: "challan-details-",
  },
]) {
  test(`${target.name} detail chunk preloads on row hover and focus`, async ({
    page,
    isMobile,
  }) => {
    const requests: string[] = [];
    page.on("request", (request) => requests.push(request.url()));
    await page.goto(target.path);
    const row = page.locator(target.row).first();
    await expect(row).toBeVisible();
    if (isMobile) {
      await row.focus();
    } else {
      await row.hover();
    }
    await expect
      .poll(() => requests.some((url) => url.includes(target.chunk)), {
        timeout: 10_000,
      })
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

test("analysis cold load reserves the alert grid and keeps alert cards even", async ({
  page,
  isMobile,
}) => {
  await installClsObserver(page);
  await page.goto("/analysis?tab=order_flow");
  const alerts = page.locator("a.analysis-alert");
  await expect(alerts.first()).toBeVisible();
  await page.waitForTimeout(600);
  const cls = await readCls(page);
  expect(cls, "analysis layout shift").toBeLessThan(0.01);
  const heights = await alerts.evaluateAll((nodes) =>
    nodes.map((node) => Math.round(node.getBoundingClientRect().height)),
  );
  expect(heights.length).toBe(3);
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);

  if (isMobile) {
    const layout = await alerts.first().evaluate((node) => {
      const head = node.querySelector(".analysis-alert-head");
      const tail = node.querySelector(".analysis-alert-tail");
      if (!head || !tail) return null;
      const headRect = head.getBoundingClientRect();
      const tailRect = tail.getBoundingClientRect();
      return {
        tailInHead: head.contains(tail),
        headDisplay: getComputedStyle(head).display,
        tracks: getComputedStyle(head).gridTemplateColumns.split(" ").length,
        tailTop: tailRect.top,
        headTop: headRect.top,
      };
    });
    expect(layout).not.toBeNull();
    expect(layout!.tailInHead).toBe(true);
    expect(layout!.headDisplay).toBe("grid");
    expect(layout!.tracks).toBe(2);
    expect(Math.abs(layout!.tailTop - layout!.headTop)).toBeLessThanOrEqual(2);
  }
});

test("analysis skeleton reserves three alert cards at the loaded height", async ({
  page,
}) => {
  await page.route("**/api/analysis**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.fallback();
  });
  await page.goto("/analysis?tab=order_flow");
  // The route skeleton hands off to the page skeleton while the API is
  // delayed, so read all three heights in one page call and retry if the
  // handoff lands mid-read.
  let skeletonHeights: number[] = [];
  await expect
    .poll(async () => {
      skeletonHeights = await page.evaluate(() => {
        const nodes = [...document.querySelectorAll(".analysis-alert-loading")];
        return nodes.length === 3
          ? nodes.map((node) => Math.round(node.getBoundingClientRect().height))
          : [];
      });
      return (
        skeletonHeights.length === 3 &&
        skeletonHeights.every((height) => height > 0)
      );
    })
    .toBe(true);
  expect(
    Math.max(...skeletonHeights) - Math.min(...skeletonHeights),
  ).toBeLessThanOrEqual(1);
  const alerts = page.locator("a.analysis-alert");
  await expect(alerts).toHaveCount(3);
  const loadedHeights = await page.evaluate(() =>
    [...document.querySelectorAll("a.analysis-alert")].map((node) =>
      Math.round(node.getBoundingClientRect().height),
    ),
  );
  expect(
    Math.abs(loadedHeights[0] - skeletonHeights[0]),
    "skeleton and loaded alert cards share one height",
  ).toBeLessThanOrEqual(1);
});

test("analysis phone cards show Loss 59.1% without a space and round the demo alert", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The fact line is the phone card presentation.");
  await page.goto("/analysis?tab=job_worker");
  const alerts = page.locator("a.analysis-alert");
  await expect(alerts.first()).toBeVisible();
  await expect(
    alerts.filter({ hasText: "Process loss 59.1% for KS-JW-150." }),
  ).toHaveCount(1);
  await expect(page.getByText("59.149%", { exact: false })).toHaveCount(0);
  const lines = page.locator(".analysis-card-line");
  await expect(lines.filter({ hasText: "Loss 59.1%" })).toHaveCount(1);
  await expect(page.getByText("Loss 59.1 %", { exact: false })).toHaveCount(0);
});

test("wide Settings opens with the Appearance pane already settled", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The wide Settings window is the wide presentation.");
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/orders");
  await expect(registerRows(page).first()).toBeVisible();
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
  await page.route("**/order-details-*.js", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fallback();
  });
  await page.goto("/orders");
  const row = page.locator('button[aria-label^="Details for ORD"]').first();
  await expect(row).toBeVisible();
  const label = (await row.getAttribute("aria-label")) ?? "";
  const party = label.split("·").at(-1)?.trim() ?? "Shah Textiles";
  await row.click();

  if (isMobile) {
    const skeleton = page.locator(".work-page");
    await expect(skeleton).toBeVisible();
    await expect(skeleton.locator(".page-title")).toHaveText(party);
    await expect(page.locator(".shell-page-topic")).toHaveText(party);
    await expect(page.locator(".mobile-search-host")).toBeHidden();
    await expect(page.locator(".work-page-actions")).toBeVisible();
  } else {
    const dialog = page.locator(".settings-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".settings-dialog-title")).toHaveText("Order");
    await expect(
      dialog.getByRole("button", { name: "Close order", exact: true }),
    ).toBeVisible();
    await expect(page.locator('[data-slot="dialog-overlay"]')).toBeVisible();
    await expect(page.locator(".work-page-back")).toHaveCount(0);
  }

  const detail = page.locator('[data-work-page="order-details"]');
  await expect(detail).toBeVisible({ timeout: 15_000 });
});

test("board summary lines clip the leading separator dot like analysis cards", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The board is the wide presentation.");
  await page.goto("/orders?view=board");
  const meta = page.locator(".register-board-meta").first();
  await expect(meta).toBeVisible();
  const styles = await meta.evaluate((node) => {
    const style = getComputedStyle(node);
    const firstFact = node.querySelector(".register-board-fact");
    const metaRect = node.getBoundingClientRect();
    const factRect = firstFact?.getBoundingClientRect();
    return {
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      clipPath: style.clipPath,
      metaLeft: metaRect.left,
      factLeft: factRect?.left ?? metaRect.left,
    };
  });
  expect(styles.overflowX).toBe("clip");
  expect(styles.overflowY).toBe("hidden");
  expect(styles.clipPath).toBe("none");
  expect(styles.factLeft).toBeLessThan(styles.metaLeft);
  const quantity = page.locator(".register-board-quantity[data-text]").first();
  await expect(quantity).toBeVisible();
  expect(
    await quantity.evaluate((node) => getComputedStyle(node).overflowX),
  ).toBe("clip");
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
