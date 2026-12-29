import { expect, test } from "./fixtures/app";

test.describe("Tracker", () => {
  test("shows totals, views and one sheet that fits the window", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/tracker");
    await expect(
      page.getByRole("heading", { name: "Tracker", exact: true, level: 1 }),
    ).toBeVisible();

    // Compact totals strip is visible at top.
    const totals = page.locator(".tracker-totals");
    await expect(totals).toBeVisible();
    await expect(totals.getByText("Ordered", { exact: true })).toBeVisible();
    await expect(totals.getByText("Sent", { exact: true })).toBeVisible();
    await expect(totals.getByText("Good", { exact: true })).toBeVisible();
    await expect(totals.getByText("Rejected", { exact: true })).toBeVisible();
    await expect(totals.getByText("Lost", { exact: true })).toBeVisible();
    await expect(totals.getByText("Delivered", { exact: true })).toBeVisible();
    await expect(totals.getByText("Left", { exact: true })).toBeVisible();
    await expect(
      totals.getByText("Weight diff", { exact: true }),
    ).toBeVisible();

    // View switch has By order, By job worker, and No order.
    const viewSwitch = page.getByRole("group", {
      name: "Tracker view",
      exact: true,
    });
    await expect(
      viewSwitch.getByRole("button", { name: "By order", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      viewSwitch.getByRole("button", { name: "By job worker", exact: true }),
    ).toBeVisible();
    await expect(
      viewSwitch.getByRole("button", { name: /^No order/ }),
    ).toBeVisible();

    // Desktop renders a table; phone renders readable cards (no sideways table).
    if (isMobile) {
      await expect(
        page.locator(".tracker-card:not([aria-hidden])").first(),
      ).toBeVisible();
      await expect(page.locator(".tracker-table")).toHaveCount(0);
    } else {
      const table = page.locator(".tracker-table");
      await expect(table).toBeVisible();
      await expect(table.locator("tbody tr").first()).toBeVisible();
      // Header is sticky.
      const position = await table
        .locator("thead th")
        .first()
        .evaluate((el) => getComputedStyle(el).position);
      expect(position).toBe("sticky");
      // Fits inside the scroller without horizontal clipping at 1280 and 1440.
      for (const width of [1280, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await expect
          .poll(
            () =>
              page
                .locator(".tracker-table-scroll")
                .evaluate((el) => el.scrollWidth - el.clientWidth),
            { message: `table overflow at ${width}px` },
          )
          .toBeLessThanOrEqual(1);
      }
    }

    // An uncounted return says so instead of guessing a figure.
    await expect(page.getByText("Not counted").first()).toBeVisible();
  });

  test("switches to By job worker and No order views", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/tracker");
    const viewSwitch = page.getByRole("group", {
      name: "Tracker view",
      exact: true,
    });

    // By job worker shows worker totals from /api/job-work/workers plus no-order note.
    await viewSwitch
      .getByRole("button", { name: "By job worker", exact: true })
      .click();
    await expect(page.getByText("Surat Dye Works").first()).toBeVisible();
    await expect(page.getByText("In-House").first()).toBeVisible();
    await expect(
      page.getByText(/sent without an order/i).first(),
    ).toBeVisible();
    if (!isMobile) {
      await expect(
        page.locator(".tracker-table thead").getByText("Still there"),
      ).toBeVisible();
    }

    // No order shows advance lots sent without an order (Lot 103 kg-only, blank color).
    await viewSwitch.getByRole("button", { name: /^No order/ }).click();
    await expect(page.getByText(/No order · Lot 103/).first()).toBeVisible();
    await expect(page.getByText("50 kg").first()).toBeVisible();
  });

  test("search narrows the sheet to the matching order", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Wide search box test");
    await page.goto("/tracker");
    const tableRows = page.locator(".tracker-table tbody tr");
    await expect(tableRows.first()).toBeVisible();
    await expect(tableRows.filter({ hasNotText: "ORD-1" })).not.toHaveCount(0);

    await page.getByRole("searchbox", { name: "Search tracker" }).fill("ORD-1");
    await expect(tableRows.filter({ hasNotText: "ORD-1" })).toHaveCount(0);
    await expect(tableRows.first()).toContainText("ORD-1");
  });

  test("choosing a row opens its chronological story with links", async ({
    page,
  }) => {
    await page.goto("/tracker");
    // Open the row linked to Lot 102 (has send, return with rejects, and re-dye).
    const ord2Row = page
      .locator(".tracker-table tbody tr, .tracker-card:not([aria-hidden])")
      .filter({ hasText: "ORD-2" })
      .filter({ hasText: "Maroon" })
      .first();
    await expect(ord2Row).toBeVisible();
    await ord2Row.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/Ordered · ORD-2/)).toBeVisible();
    await expect(dialog.getByText(/Sent to job work · Lot 102/)).toBeVisible();
    await expect(dialog.getByText(/Returned · Lot 102/)).toBeVisible();
    await expect(dialog.getByText(/rejected/i).first()).toBeVisible();
    await expect(
      dialog.getByText(/Sent for re-dyeing · Lot 104/),
    ).toBeVisible();

    // Links point to order and job work record detail routes.
    const orderLink = dialog.getByRole("link", { name: /Open ORD-2/ });
    await expect(orderLink).toHaveAttribute("href", /\/orders\?task=detail:/);
    const lotLink = dialog.getByRole("link", { name: /Lot 102/ }).first();
    await expect(lotLink).toHaveAttribute("href", /\/job-work\?task=view:/);
  });

  test("shows a helpful empty state in an empty app", async ({ page }) => {
    await page.route("**/api/tracker**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          tab: "orders",
          entries: [],
          next: null,
          count: 0,
          totals: {
            orderedCones: 0,
            orderedKg: 0,
            sentCones: 0,
            sentKg: 0,
            goodCones: 0,
            goodKg: 0,
            rejectedCones: 0,
            rejectedOpenCones: 0,
            lostCones: 0,
            lostKg: 0,
            deliveredCones: 0,
            deliveredKg: 0,
            leftCones: null,
            leftKg: null,
            weightDiffKg: null,
          },
        }),
      }),
    );
    await page.goto("/tracker");
    await expect(
      page.getByText("Nothing to track yet", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open Orders" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open Job work" }),
    ).toBeVisible();
  });
});
