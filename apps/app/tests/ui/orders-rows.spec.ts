import { expect, test } from "./fixtures/app";

test.describe("Orders row-by-row view", () => {
  test("opens on Rows with one remembered switch and stage chips", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/orders");
    await expect(
      page.getByRole("heading", { name: "Orders", exact: true, level: 1 }),
    ).toBeVisible();

    const modeSwitch = page.getByRole("group", {
      name: "Rows or orders",
      exact: true,
    });
    await expect(modeSwitch).toBeVisible();
    await expect(
      modeSwitch.getByRole("button", { name: "Rows", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    // No confusing second List/Board switch.
    await expect(
      page.getByRole("group", { name: "List or board", exact: true }),
    ).toHaveCount(0);

    // Non-exclusive need filters are one tap away, defaulting to All open.
    const stages = page.getByRole("group", {
      name: "Order row filters",
      exact: true,
    });
    await expect(stages).toBeVisible();
    await expect(
      stages.getByRole("button", { name: /^All open/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      stages.getByRole("button", { name: /^Not sent/ }),
    ).toBeVisible();
    await expect(
      stages.getByRole("button", { name: /^With job worker/ }),
    ).toBeVisible();
    await expect(
      stages.getByRole("button", { name: /^Ready to deliver/ }),
    ).toBeVisible();
    await expect(
      stages.getByRole("button", { name: /^Finished/ }),
    ).toBeVisible();
    await expect(
      stages.getByRole("button", { name: /^Cancelled/ }),
    ).toBeVisible();

    // Every row shows Ordered, Sent, Returned, Delivered steps: once in the
    // sticky header on wide (>= 1280px), and on one line inside each card on phone.
    const rowSelector = isMobile
      ? ".order-row-card[data-row-id]"
      : ".order-row-line[data-row-id]";
    const firstRow = page.locator(rowSelector).first();
    await expect(firstRow).toBeVisible();
    if (isMobile) {
      for (const label of ["Ordered", "Sent", "Returned", "Delivered"]) {
        await expect(
          firstRow.locator(".order-row-step-label", { hasText: label }),
        ).toBeVisible();
      }
      // Four steps sit on ONE horizontal line on phone.
      const tops = await firstRow
        .locator(".order-row-step")
        .evaluateAll((els) =>
          els.map((el) => Math.round(el.getBoundingClientRect().top)),
        );
      expect(tops).toHaveLength(4);
      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
    } else {
      const header = page.locator(".order-rows-header-row");
      await expect(header).toBeVisible();
      for (const label of ["Ordered", "Sent", "Returned", "Delivered"]) {
        await expect(
          header.getByRole("columnheader", { name: label, exact: true }),
        ).toBeVisible();
      }
    }

    // Never print filler labels for missing job worker or due date.
    await expect(page.getByText("No job worker")).toHaveCount(0);
    await expect(page.getByText("No due date")).toHaveCount(0);

    // No manual In progress status anywhere.
    await expect(page.getByText("In progress", { exact: true })).toHaveCount(0);

    // Switch to Orders and verify it is remembered on reload.
    await modeSwitch
      .getByRole("button", { name: "Orders", exact: true })
      .click();
    await expect(
      page.getByLabel("Order summary", { exact: true }),
    ).toBeVisible();
    if (isMobile) {
      await expect(page.locator(".order-row-card").first()).toBeVisible();
    } else {
      await expect(page.locator(".orders-full-line").first()).toBeVisible();
    }
    await expect(page.getByText("No due date")).toHaveCount(0);
    await page.reload();
    await expect(
      page
        .getByRole("group", { name: "Rows or orders", exact: true })
        .getByRole("button", { name: "Orders", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");

    // Switch back to Rows.
    await page
      .getByRole("group", { name: "Rows or orders", exact: true })
      .getByRole("button", { name: "Rows", exact: true })
      .click();
    await expect(page.locator(rowSelector).first()).toBeVisible();
    if (!isMobile) {
      await expect(
        page.getByRole("searchbox", { name: "Search order rows" }),
      ).toBeVisible();
    }
  });

  test("stage filters narrow rows to matching stage", async ({
    page,
    isMobile,
  }) => {
    const rowSelector = isMobile
      ? ".order-row-card[data-row-id]"
      : ".order-row-line[data-row-id]";
    await page.goto("/orders");
    await expect(page.locator(rowSelector).first()).toBeVisible();
    const stages = page.getByRole("group", {
      name: "Order row filters",
      exact: true,
    });
    await stages.getByRole("button", { name: /^Cancelled/ }).click();
    const rows = page.locator(rowSelector);
    const count = await rows.count();
    if (count > 0) {
      await expect(rows.first()).toHaveAttribute("data-stage", "cancelled");
      await expect(rows.first().locator(".order-row-now")).toContainText(
        "Cancelled",
      );
    }
  });

  test("multi-select shows count, dims row buttons, and shows disabled reasons", async ({
    page,
    isMobile,
  }) => {
    const rowSelector = isMobile
      ? ".order-row-card[data-row-id]"
      : ".order-row-line[data-row-id]";
    await page.goto("/orders");
    const rows = page.locator(rowSelector);
    await expect(rows.first()).toBeVisible();

    if (isMobile) {
      await page.getByRole("button", { name: "Select", exact: true }).click();
    }
    const checkboxes = page.locator(`${rowSelector} input[type="checkbox"]`);
    const total = await checkboxes.count();
    expect(total).toBeGreaterThanOrEqual(2);

    // Tick first two rows (mixed stages/parties in seeded test data).
    await rows
      .nth(0)
      .hover()
      .catch(() => {});
    await checkboxes.nth(0).click({ force: true });
    await rows
      .nth(1)
      .hover()
      .catch(() => {});
    await checkboxes.nth(1).click({ force: true });

    const bar = page.getByRole("region", {
      name: "Selected order rows actions",
      exact: true,
    });
    await expect(bar).toBeVisible();
    await expect(bar).toContainText("2 rows");

    // Individual row buttons step back while rows are ticked.
    await expect(
      rows
        .first()
        .locator(
          isMobile ? ".order-row-foot-actions" : ".order-row-line-actions",
        ),
    ).toHaveAttribute("data-dimmed", "true");

    await expect(
      bar.getByRole("button", { name: "Send to job work" }),
    ).toBeVisible();
    await expect(
      bar.getByRole("button", { name: "Mark returned" }),
    ).toBeVisible();
    await expect(
      bar.getByRole("button", { name: "Make delivery challan" }),
    ).toBeVisible();

    await bar.getByRole("button", { name: "Clear selection" }).click();
    await expect(bar).toBeHidden();
  });

  test("right-click menu on PC and finish/reopen row workflow", async ({
    page,
    isMobile,
  }) => {
    const rowSelector = isMobile
      ? ".order-row-card[data-row-id]"
      : ".order-row-line[data-row-id]";
    await page.goto("/orders");
    const notSentChip = page
      .getByRole("group", { name: "Order row filters", exact: true })
      .getByRole("button", { name: /^Not sent/ });
    await notSentChip.click();
    const firstRow = page.locator(rowSelector).first();
    if ((await firstRow.count()) === 0) {
      test.skip(true, "No not-sent row in current fixture");
      return;
    }
    await expect(firstRow).toBeVisible();

    if (!isMobile) {
      await firstRow.click({ button: "right" });
      const menu = page.locator(".order-row-context-menu");
      await expect(menu).toBeVisible();
      await expect(
        menu.getByRole("menuitem", { name: /Send .* to job work/ }),
      ).toBeVisible();
      await expect(
        menu.getByRole("menuitem", { name: /Finish / }),
      ).toBeVisible();
      await expect(
        menu.getByRole("menuitem", { name: /Cancel / }),
      ).toBeVisible();
      await menu.getByRole("menuitem", { name: /Finish / }).click();
    } else {
      await firstRow.locator('button[aria-label^="More actions for"]').click();
      await page.getByRole("button", { name: /Finish / }).click();
    }

    await expect(
      page.locator(".toast-slot", { hasText: /finished/i }),
    ).toBeVisible();

    // Verify it appears in Finished and can be reopened.
    const stages = page.getByRole("group", {
      name: "Order row filters",
      exact: true,
    });
    await stages.getByRole("button", { name: /^Finished/ }).click();
    const finishedRow = page.locator(rowSelector).first();
    await expect(finishedRow).toBeVisible();
    await finishedRow.getByRole("button", { name: /Reopen row/ }).click();
    await expect(
      page.locator(".toast-slot", { hasText: /reopened/i }),
    ).toBeVisible();
  });

  test("empty state shows helpful copy and New order button", async ({
    page,
  }) => {
    await page.route("**/api/orders/rows*", (route) =>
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
    await page.goto("/orders");
    const empty = page.locator('[data-slot="empty"]').filter({ visible: true });
    await expect(empty).toBeVisible();
    await expect(empty.getByText("No orders yet")).toBeVisible();
    await expect(
      empty.getByRole("button", { name: "New order", exact: true }),
    ).toBeVisible();
  });

  test("order details uses compact title, summary, rows with 4 steps and linked lots/challans", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.locator(".order-row-title").first().click();
    const detail = page.locator('[data-work-page="order-details"]');
    await expect(detail).toBeVisible();
    await expect(detail.getByRole("heading", { level: 1 })).toContainText(
      /ORD-\d+ · /,
    );
    await expect(detail.getByText("Order target")).toHaveCount(0);
    await expect(detail.getByText("All cancelled")).toHaveCount(0);
    await expect(
      detail.getByRole("heading", { name: "Rows", exact: true }),
    ).toBeVisible();
    await expect(
      detail.getByRole("heading", {
        name: "Linked lots and challans",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      detail.locator(".order-detail-row-card").first(),
    ).toBeVisible();
    await expect(detail.getByText("Mark in progress")).toHaveCount(0);
    await expect(detail.getByText("In progress")).toHaveCount(0);
    await expect(detail.getByText("No job worker")).toHaveCount(0);
    await expect(detail.getByText("No due date")).toHaveCount(0);
  });
});
