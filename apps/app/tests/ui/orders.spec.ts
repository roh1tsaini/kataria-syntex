import { expect, registerRows, searchAndSettle, test } from "./fixtures/app";
import type { Locator, Page } from "@playwright/test";
import { closeFilterSheet } from "./fixtures/filter-sheet";
import { dragCard } from "./fixtures/pointer-drag";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";

function orderActionItem(page: Page, name: string) {
  // Wide layouts open a menu; phone opens a sheet of buttons.
  return page
    .getByRole("menuitem", { name, exact: true })
    .or(
      page
        .getByRole("dialog", { name: "More order actions", exact: true })
        .getByRole("button", { name, exact: true }),
    );
}

async function openOrderAction(page: Page, detail: Locator, name: string) {
  await detail
    .getByRole("button", { name: "More order actions", exact: true })
    .click();
  await orderActionItem(page, name).click();
}

type PageTransitionCounts = {
  ghosts: number;
  pushIns: number;
  animations: number;
};

/**
 * Counts page transitions from before a floating sheet opens until the counts
 * are read, so a slide that starts and finishes between two assertions is
 * still caught: exit ghosts mounted in the stage, the phone push-in class, and
 * any animation the stage runs on the page frame, a ghost or the push dim.
 */
async function watchPageTransitions(page: Page) {
  await page.evaluate(() => {
    const counts: PageTransitionCounts = {
      ghosts: 0,
      pushIns: 0,
      animations: 0,
    };
    (
      window as Window & { pageTransitions?: PageTransitionCounts }
    ).pageTransitions = counts;
    const animate = Element.prototype.animate;
    const patched = function (this: Element, ...args: unknown[]) {
      if (
        this.matches(
          ".shell-page-frame, .shell-transition-ghost, .shell-transition-dim",
        )
      )
        counts.animations += 1;
      return (animate as (...rest: unknown[]) => Animation).apply(this, args);
    };
    Element.prototype.animate = patched as Element["animate"];
    const sample = () => {
      const stage = document.querySelector(".shell-page-stage");
      if (!stage) return;
      if (stage.querySelector(".shell-transition-ghost")) counts.ghosts += 1;
      if (stage.querySelector(".shell-page-frame.shell-page-push-in"))
        counts.pushIns += 1;
    };
    new MutationObserver(sample).observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
    sample();
  });
}

async function readPageTransitions(page: Page): Promise<PageTransitionCounts> {
  return page.evaluate(
    () =>
      (window as Window & { pageTransitions?: PageTransitionCounts })
        .pageTransitions ?? { ghosts: 0, pushIns: 0, animations: 0 },
  );
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: orders register navigation and views`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    if (!isMobile) await page.setViewportSize({ width: 1280, height: 800 });
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.goto("/");
    if (isMobile)
      await page
        .getByRole("button", { name: "Open navigation", exact: true })
        .click();
    await page
      .getByRole("link", { name: "Orders", exact: true })
      .filter({ visible: true })
      .click();
    await expect(page).toHaveURL(/\/orders/);
    await expect(
      page.getByRole("heading", { name: "Orders", exact: true, level: 1 }),
    ).toBeVisible();
    await expect(page.getByLabel("Order summary")).toBeVisible();
    // The register states no total at its end: the heading pill owns the count.
    await expect(page.locator(".register-reveal-end")).toHaveCount(0);
    await expect(page.locator(".register-server-end")).toHaveText("");
    await expect(page.getByText(/Showing (?:all )?\d+/)).toHaveCount(0);
    await expect(page.locator(".register-result-count")).toBeVisible();
    if (isMobile) {
      // The chip row above the card is phone's status control; the Filter and
      // sort sheet keeps only the fields it still offers there.
      const sections = page.getByRole("group", {
        name: "Order sections",
        exact: true,
      });
      await expect(sections).toBeVisible();
      await expect(
        sections.getByRole("button", { name: /^All/ }),
      ).toHaveAttribute("aria-pressed", "true");
      // The strip sits above the register card at page level, never inside it.
      expect(
        await sections.evaluate(
          (element) => element.closest(".ui-register") === null,
        ),
      ).toBe(true);
    } else {
      // Narrowing the list in place is the wide register's own field; phone
      // searches the Search page, so its list never narrows while typing.
      const search = page.getByRole("searchbox", { name: "Search orders" });
      await search.fill("ORD-1");
      await expect(
        page.getByRole("button", { name: /^Details for ORD-1/ }).first(),
      ).toBeVisible();
      await search.fill("zzzz-no-order");
      await expect(page.locator(".register-result-count")).toContainText(
        /0 of \d+/,
      );
      await search.fill("");
    }
    const filterName = isMobile ? "Filter and sort" : "Filters";
    if (isMobile) {
      // Phone's trigger is the floating Filter / Sort circle beside the
      // bottom-left Search circle, not an inline toolbar button.
      await expect(
        page.locator(".mobile-filter-action-host .mobile-filter-circle"),
      ).toHaveAttribute("aria-label", filterName);
      await expect(page.locator(".register-filter-button")).toHaveCount(0);
    }
    await page.getByRole("button", { name: filterName, exact: true }).click();
    if (isMobile) {
      const sheet = page.getByRole("dialog", {
        name: "Filter and sort",
        exact: true,
      });
      await expect(sheet.getByText("Party", { exact: true })).toBeVisible();
      await expect(sheet.getByText("Denier", { exact: true })).toBeVisible();
      await expect(sheet.getByText("Status", { exact: true })).toHaveCount(0);
      // Phone's view control is the section chip row above the card, never in
      // the sheet.
      await expect(
        sheet.getByRole("group", { name: "List or board", exact: true }),
      ).toHaveCount(0);
      await closeFilterSheet(page);
    } else {
      await expect(
        page.getByText("Status", { exact: true }).last(),
      ).toBeVisible();
      await expect(
        page.getByText("Party", { exact: true }).last(),
      ).toBeVisible();
      await expect(
        page.getByText("Denier", { exact: true }).last(),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Board", exact: true }).click();
      await expect(
        page.getByRole("region", { name: "Orders board, loaded orders" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "List", exact: true }).click();
    }
    await page.getByRole("button", { name: "New order", exact: true }).click();
    const form = page.locator('[data-work-page="order-form"]');
    await expect(form).toBeVisible();
    await expect(form.locator(".page-title")).toBeFocused();
    await expect(form.getByRole("button", { name: "Add item" })).toBeVisible();
    if (isMobile) {
      // A new phone order starts with no item: every item is added through
      // the row sheet and renders as a summary card.
      await expect(
        form.getByRole("region", { name: "Item 1", exact: true }),
      ).toHaveCount(0);
      // Submitting an empty item list shows the error as a toast, marks Add
      // item invalid, and focuses it, once the party is chosen.
      await form.getByRole("combobox", { name: "Party", exact: true }).click();
      await page.getByRole("option", { name: /Shah Textiles/ }).click();
      await form
        .getByRole("button", { name: "Save order", exact: true })
        .click();
      await expect(
        page.locator(".toast-slot", { hasText: "Add at least one item." }),
      ).toBeVisible();
      await expect(
        form.getByRole("button", { name: "Add item", exact: true }),
      ).toHaveAttribute("aria-invalid", "true");
      await expect(
        form.getByRole("button", { name: "Add item", exact: true }),
      ).toBeFocused();
      // Cancel discards a new item instead of leaving a blank one behind.
      let sheet = await openRowSheet(
        page,
        form.getByRole("button", { name: "Add item" }),
        "Add item",
      );
      await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(sheet).toBeHidden();
      await expect(
        form.getByRole("region", { name: "Item 1", exact: true }),
      ).toHaveCount(0);
      sheet = await openRowSheet(
        page,
        form.getByRole("button", { name: "Add item" }),
        "Add item",
      );
      await sheet
        .getByRole("button", { name: "Add item", exact: true })
        .click();
      await expect(
        page.locator(".toast-slot", {
          hasText: "Choose a denier or quality",
        }),
      ).toBeVisible();
      await expect(
        sheet.getByRole("combobox", { name: "Denier / quality", exact: true }),
      ).toHaveAttribute("aria-invalid", "true");
      await sheet
        .getByRole("combobox", { name: "Denier / quality", exact: true })
        .click();
      await page.getByRole("option", { name: "150/48", exact: true }).click();
      // Add & next commits Item 1 and resets the island for the next item.
      await sheet
        .getByRole("button", { name: "Add & next", exact: true })
        .click();
      await expect(sheet).toBeVisible();
      await expect(
        sheet.getByRole("combobox", { name: "Denier / quality", exact: true }),
      ).toHaveText("Choose denier");
      await expect(sheet.getByLabel("Target weight")).toHaveValue("");
      await sheet
        .getByRole("combobox", { name: "Denier / quality", exact: true })
        .click();
      await page.getByRole("option", { name: "75/36", exact: true }).click();
      await saveRowSheet(sheet, "Add item");
      // Both committed items render as cards with their own Edit and Remove,
      // and the first commit cleared the empty-list error highlight.
      const firstItem = form.getByRole("region", {
        name: "Item 1",
        exact: true,
      });
      await expect(firstItem).toContainText("150/48");
      await expect(
        firstItem.getByRole("button", { name: "Edit item 1", exact: true }),
      ).toBeVisible();
      await expect(
        firstItem.getByRole("button", { name: "Remove item 1", exact: true }),
      ).toBeVisible();
      await expect(
        form.getByRole("region", { name: "Item 2", exact: true }),
      ).toContainText("75/36");
      await expect(
        form.getByRole("button", { name: "Add item", exact: true }),
      ).not.toHaveAttribute("aria-invalid", "true");
    } else {
      await form.getByRole("button", { name: "Add item" }).click();
    }
    // Phone shows "Item 2" as a summary-card heading; wide shows it as the
    // entry-table row's accessible name.
    await expect(
      isMobile
        ? form.getByText("Item 2", { exact: true })
        : form.getByRole("row", { name: "Item 2", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
  });
}

test("partially completed order retains both cancellation choices", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const result = (await (
    await demoApi.request("/api/orders?company=demo-company&status=in_progress")
  ).json()) as { orders: { id: string }[] };
  await page.goto(`/orders?task=detail:${result.orders[0].id}`);
  const detail = page.locator('[data-work-page="order-details"]');
  await detail
    .getByRole("button", { name: "More order actions", exact: true })
    .click();
  await expect(orderActionItem(page, "Cancel remaining lines")).toBeVisible();
  await expect(orderActionItem(page, "Cancel entire order")).toBeVisible();
  await orderActionItem(page, "Cancel remaining lines").click();
  const cancelConfirm = page.getByRole("alertdialog");
  await expect(cancelConfirm).toContainText(
    /kg is still pending on this order\. You can still cancel it\./,
  );
  await cancelConfirm
    .getByRole("button", { name: "Cancel remaining lines", exact: true })
    .click();
  await expect(cancelConfirm).toHaveCount(0);
  const cancelRegion = detail.getByRole("region", {
    name: "Cancel remaining lines",
  });
  await expect(cancelRegion).toContainText(
    /kg is still pending on this order\. You can still cancel it\./,
  );
  await cancelRegion
    .getByLabel("Reason", { exact: true })
    .fill("Party cancelled remaining");
  await cancelRegion
    .getByRole("button", { name: "Cancel remaining lines" })
    .click();
  await expect(
    detail.getByRole("button", { name: "Reopen order" }),
  ).toBeVisible();
  const summary = detail.getByLabel("Order summary");
  await expect(summary).toContainText("Completed");
  await expect(summary.locator(".job-summary-lead")).toContainText(
    /Completed .+ · Party cancelled remaining/,
  );
  if (isMobile) {
    await expect(summary.locator(".job-remarks")).toContainText(
      "Status reason",
    );
    await expect(summary.locator(".job-remarks")).toContainText(
      "Party cancelled remaining",
    );
    await expect(detail.locator(".job-batch").nth(0)).not.toContainText(
      "Status",
    );
    await expect(detail.locator(".job-batch").nth(1)).toContainText(
      "Cancelled",
    );
  } else {
    await expect(
      detail.getByRole("row", { name: /Status reason/ }),
    ).toContainText("Party cancelled remaining");
    const itemRows = detail.locator(".order-details-items-table tbody tr");
    await expect(itemRows.nth(0)).not.toContainText("Status");
    await expect(itemRows.nth(1)).toContainText("Cancelled");
  }
});

test("Home leads with orders and opens order details", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const result = (await (
    await demoApi.request("/api/orders?company=demo-company")
  ).json()) as { orders: { id: string; number: number }[] };
  expect(result.orders.length).toBeGreaterThan(0);
  await page.goto("/");
  if (isMobile) {
    // Phone swaps the board for section chips over one list; orders lead it.
    const chips = page.getByRole("group", { name: "Overview sections" });
    await expect(
      chips.getByRole("button", { name: /^Active orders/ }),
    ).toBeVisible();
    const list = page.getByRole("region", { name: "Company process list" });
    // The lane sorts by date, not by the orders API order, so the leading
    // card must be an order, not a particular order number.
    const card = list.locator(".receipt-card").first();
    await expect(card).toContainText(/ORD-\d+/);
    const link = card.locator("a.record-link").first();
    await expect(link).toHaveAttribute("href", /\/orders\?task=detail/);
    await link.click();
  } else {
    const board = page.getByRole("region", { name: "Company process board" });
    const orders = board.getByRole("region", {
      name: "Active orders",
      exact: true,
    });
    await expect(orders).toBeVisible();
    // Orders own the leading lane on the board.
    await expect(board.getByRole("region").first()).toHaveAttribute(
      "aria-label",
      "Active orders",
    );
    await expect(
      orders.getByRole("link", { name: "See all orders", exact: true }),
    ).toBeVisible();
    const link = orders.locator(".register-board-name a.record-link").first();
    await expect(link).toHaveAttribute("href", /\/orders\?task=detail/);
    await link.click();
  }
  await expect(page).toHaveURL(/\/orders\?task=detail/);
  await expect(page.locator('[data-work-page="order-details"]')).toBeVisible();
});

test("creates an order with two lines in the entered order", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  // Wide keeps Item 1 inline on the page form; a phone new order starts
  // empty, so Item 1 is added through the row sheet like every later item.
  const first = isMobile
    ? await openRowSheet(
        page,
        form.getByRole("button", { name: "Add item" }),
        "Add item",
      )
    : form;
  await first
    .getByRole("combobox", { name: "Denier / quality", exact: true })
    .first()
    .click();
  await page.getByRole("option", { name: "150/48", exact: true }).click();
  await first
    .getByRole("combobox", { name: "Color", exact: true })
    .first()
    .click();
  await page
    .getByRole("option", { name: /Maroon/ })
    .first()
    .click();
  await first.getByLabel("Target weight").first().fill("100");
  await first.getByLabel("Target cones").first().fill("60");
  await expect(first.getByLabel("Target weight").first()).toHaveValue("100");
  if (isMobile) await saveRowSheet(first, "Add item");
  const second = isMobile
    ? await openRowSheet(
        page,
        form.getByRole("button", { name: "Add item" }),
        "Add item",
      )
    : form;
  if (!isMobile) await form.getByRole("button", { name: "Add item" }).click();
  await second
    .getByRole("combobox", { name: "Denier / quality", exact: true })
    .last()
    .click();
  await page.getByRole("option", { name: "75/36", exact: true }).click();
  if (isMobile) await saveRowSheet(second, "Add item");
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  await expect(form).toHaveCount(0);
  const detail = page.locator('[data-work-page="order-details"]');
  const summary = detail.getByLabel("Order summary");
  await expect(summary).toContainText("100 kg · 2 items");
  // The target leads as the hero figure, with the count quieter beside it.
  await expect(
    summary.getByText("Order target", { exact: true }),
  ).toBeVisible();
  await expect(summary.locator(".job-summary-value")).toHaveText("100 kg");
  if (isMobile) {
    await expect(detail.locator(".job-batch").nth(0)).toContainText("150/48");
    await expect(detail.locator(".job-batch").nth(0)).toContainText("60 cones");
    await expect(detail.locator(".job-batch").nth(0)).not.toContainText(
      "Status",
    );
    await expect(detail.locator(".job-batch").nth(1)).toContainText("75/36");
    await expect(detail.locator(".job-batch").nth(1)).toContainText(
      "Undyed / Raw",
    );
    await expect(detail.locator(".job-batch").nth(1)).not.toContainText(
      "Status",
    );
  } else {
    const itemRows = detail.locator(".order-details-items-table tbody tr");
    await expect(itemRows.nth(0)).toContainText("150/48");
    await expect(itemRows.nth(0)).toContainText("60");
    await expect(itemRows.nth(0)).not.toContainText("Status");
    await expect(itemRows.nth(1)).toContainText("75/36");
    await expect(itemRows.nth(1)).toContainText("Undyed / Raw");
    await expect(itemRows.nth(1)).not.toContainText("Status");
  }
});

test("uncertain order save resolves without another post", async ({
  page,
  demoApi,
  isMobile,
}) => {
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  if (isMobile) {
    // A phone new order starts with no item, so Item 1 comes from the sheet.
    const sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add item" }),
      "Add item",
    );
    await sheet
      .getByRole("combobox", { name: "Denier / quality", exact: true })
      .click();
    await page.getByRole("option", { name: "150/48", exact: true }).click();
    await saveRowSheet(sheet, "Add item");
  } else {
    await form
      .getByRole("combobox", { name: "Denier / quality" })
      .first()
      .click();
    await page.getByRole("option", { name: "150/48", exact: true }).click();
  }
  let posts = 0;
  let checks = 0;
  let order: unknown;
  let createdAt = "";
  await page.route("**/api/orders/operations/*", async (route) => {
    checks++;
    await route.fulfill({
      json:
        checks === 1
          ? { status: "unknown" }
          : {
              status: "committed",
              scope: "order_create",
              createdAt,
              result: { order },
            },
    });
  });
  await page.route("**/api/orders", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    posts++;
    const headers = request.headers();
    createdAt = headers["x-operation-created-at"] ?? "";
    const response = await demoApi.request(request.url(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": headers["x-operation-id"] ?? "",
        "X-Operation-Created-At": createdAt,
      },
      body: request.postData() ?? undefined,
    });
    expect(response.status).toBe(201);
    ({ order } = (await response.json()) as { order: unknown });
    await route.abort("failed");
  });
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  await expect(
    form.getByRole("button", { name: "Check save status" }),
  ).toBeVisible();
  await expect(
    form.getByRole("combobox", { name: "Party", exact: true }),
  ).toBeDisabled();
  await form.getByRole("button", { name: "Check save status" }).click();
  await expect(form).toBeHidden();
  await expect(page.locator('[data-work-page="order-details"]')).toBeVisible();
  expect(posts).toBe(1);
  expect(checks).toBe(2);
});

test("edit conflict reloads, then history restores and recycle bin restores the order", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const result = (await (
    await demoApi.request("/api/orders?company=demo-company")
  ).json()) as { orders: { id: string; number: number }[] };
  const order = result.orders.find((item) => item.number === 1);
  expect(order).toBeDefined();
  if (!order) return;
  await page.goto(`/orders?task=detail:${order.id}`);
  const detail = page.locator('[data-work-page="order-details"]');
  await openOrderAction(page, detail, "Edit order");
  const form = page.locator('[data-work-page="order-form"]');
  await form.getByLabel("Notes", { exact: true }).fill("Changed in test");
  let conflictSent = false;
  await page.route(
    (url) => url.pathname === `/api/orders/${order.id}`,
    async (route) => {
      if (route.request().method() !== "PUT" || conflictSent)
        return route.fallback();
      conflictSent = true;
      expect(new URL(route.request().url()).searchParams.get("company")).toBe(
        "demo-company",
      );
      await route.fulfill({
        status: 409,
        json: { error: "order_revision_conflict" },
      });
    },
  );
  await form.getByRole("button", { name: "Save changes" }).click();
  await form.getByRole("button", { name: "Reload order" }).click();
  await expect(form.getByLabel("Notes", { exact: true })).toHaveValue("");
  await form.getByLabel("Notes", { exact: true }).fill("Changed in test");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(detail).toBeVisible();
  if (isMobile) {
    await expect(detail.locator(".job-remarks")).toContainText(
      "Changed in test",
    );
  } else {
    await expect(detail.getByRole("row", { name: /Notes/ })).toContainText(
      "Changed in test",
    );
  }
  await openOrderAction(page, detail, "Change history");
  const history = page.locator('[data-work-page="order-history"]');
  const edited = history.getByRole("listitem").filter({
    has: page.getByText("Version 2", { exact: true }),
  });
  await expect(
    edited.getByRole("button", { name: "Hide details" }),
  ).toBeVisible();
  await expect(edited.locator(".history-diff-after")).toContainText(
    "Changed in test",
  );
  await expect(
    edited.getByRole("group", { name: "Comparison layout" }),
  ).toHaveCount(0);
  const created = history.getByRole("listitem").filter({
    has: page.getByText("Version 1", { exact: true }),
  });
  await created.getByRole("button", { name: "Show details" }).click();
  await expect(
    created.getByRole("group", { name: "Comparison layout" }),
  ).toHaveCount(0);
  await created.getByRole("button", { name: "Restore version 1" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Restore version", exact: true })
    .click();
  await expect(detail).toBeVisible();
  await expect(detail).not.toContainText("Changed in test");
  await detail.getByRole("button", { name: "Delete order" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete order", exact: true })
    .click();
  // A deleted order says so and offers the way back; Try again would fail forever.
  await page.goto(`/orders?task=detail:${order.id}`);
  const missing = page.locator('[data-work-page="order-not-available"]');
  await expect(missing).toContainText("Order not found");
  await expect(missing.getByRole("button", { name: "Try again" })).toHaveCount(
    0,
  );
  await missing.getByRole("button", { name: "Back to orders" }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await page.goto("/recycle-bin");
  const row = await searchAndSettle(
    page,
    page.getByRole("searchbox", { name: "Search deleted records" }),
    registerRows(page),
    `ORD-${order.number}`,
  );
  await expect(row).toHaveCount(1);
  // Every row action lives inside the row's three-dot menu now: open it
  // first, then choose Restore from the menu (wide) or the sheet (phone).
  await row.getByRole("button", { name: /^More actions for / }).click();
  await page
    .getByRole("menuitem", { name: /^Restore / })
    .or(page.getByRole("button", { name: /^Restore / }))
    .first()
    .click();
  await expect(row).toHaveCount(0);
  await page.goto("/orders");
  await expect(
    page
      .getByRole("button", {
        name: new RegExp(`^Details for ORD-${order.number}`),
      })
      .first(),
  ).toBeVisible();
});

test("Home Change status confirms an order status change", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const status = async () =>
    (await (
      await demoApi.request("/api/orders?company=demo-company")
    ).json()) as {
      orders: { id: string; number: number; status: string }[];
    };
  const statusSheet = (name: string) =>
    page.getByRole("dialog", { name, exact: true });
  await page.goto("/");
  if (isMobile) {
    // Phone carries every lane in one list, so narrow it to orders first.
    await page
      .getByRole("group", { name: "Overview sections" })
      .getByRole("button", { name: /^Active orders/ })
      .click();
  }
  const orders = isMobile
    ? page.getByRole("region", { name: "Company process list" })
    : page
        .getByRole("region", { name: "Company process board" })
        .getByRole("region", { name: "Active orders", exact: true });
  const card = (number: string) =>
    orders.locator('[class*="card"]').filter({ hasText: number }).first();
  const home = page.locator(".work-page-host").first();
  // The card's actions all sit in its More menu now.
  const openStatusSheet = async (number: string) => {
    await card(number)
      .getByRole("button", { name: /^More actions for / })
      .click();
    // Wide layouts open a menu of menuitems; phone opens a sheet of buttons.
    await page
      .getByRole("menuitem", { name: /^Change status for / })
      .or(page.getByRole("button", { name: /^Change status for / }))
      .first()
      .click();
    return statusSheet("Update order status");
  };

  // The island must never slide the page behind it, so the watch starts
  // before the first open and is read once the sheet has opened and closed.
  if (isMobile) await watchPageTransitions(page);

  // ORD-2 keeps a completed line, so cancelling offers both scopes.
  const sheet = await openStatusSheet("ORD-2");
  await expect(sheet).toBeVisible();
  await expect(
    sheet.getByRole("heading", { name: "Update order status", exact: true }),
  ).toBeVisible();
  await expect(sheet).toContainText("ORD-2 · Shah Textiles");
  // The sheet floats over Home: no work page replaces the board or list.
  await expect(
    page.locator('[data-work-page="overview-order-status"]'),
  ).toHaveCount(0);
  await expect(home).toBeVisible();
  await expect(home).toContainText("ORD-2");
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("sheet")?.startsWith("order_status:") ?? false,
  );

  await expect
    .poll(() => sheet.evaluate((element) => element.getAnimations().length))
    .toBe(0);
  const layout = await sheet.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      top: box.top,
      bottom: box.bottom,
      left: box.left,
      right: box.right,
      radius: parseFloat(getComputedStyle(element).borderBottomLeftRadius),
    };
  });
  if (isMobile) {
    // Phone: a floating bottom island one gap clear of every edge.
    expect(layout.left).toBeGreaterThanOrEqual(10);
    expect(layout.left).toBeLessThanOrEqual(16);
    expect(layout.viewportWidth - layout.right).toBeGreaterThanOrEqual(10);
    expect(layout.viewportWidth - layout.right).toBeLessThanOrEqual(16);
    expect(layout.viewportHeight - layout.bottom).toBeGreaterThanOrEqual(10);
    expect(layout.viewportHeight - layout.bottom).toBeLessThanOrEqual(16);
    expect(layout.radius).toBeGreaterThanOrEqual(24);
  } else {
    // Wide: the same sheet stays a compact centered dialog.
    expect(
      Math.abs((layout.left + layout.right) / 2 - layout.viewportWidth / 2),
    ).toBeLessThan(20);
    expect(
      Math.abs((layout.top + layout.bottom) / 2 - layout.viewportHeight / 2),
    ).toBeLessThan(24);
    expect(layout.right - layout.left).toBeLessThanOrEqual(460);
  }

  // A cancellation explains its scope and takes a reason in the same island.
  await sheet
    .getByRole("button", { name: "Cancel entire order", exact: true })
    .click();
  const confirm = statusSheet("Cancel ORD-2?");
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(
    /kg is still pending on this order\. You can still cancel it\./,
  );
  await confirm
    .getByLabel("Reason", { exact: true })
    .fill("Delivered 97 kg, party closed");
  await confirm
    .getByRole("button", { name: "Cancel entire order", exact: true })
    .click();
  await expect(confirm).toHaveCount(0);
  await expect(page).not.toHaveURL(/sheet=/);
  expect(
    (await status()).orders.find((item) => item.number === 2)?.status,
  ).toBe("cancelled");
  await expect(card("ORD-2")).toHaveCount(0);

  // Escape closes the sheet, clears the sheet parameter and returns focus.
  const escapeSheet = await openStatusSheet("ORD-1");
  await expect(escapeSheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(escapeSheet).toHaveCount(0);
  await expect(page).not.toHaveURL(/sheet=/);
  // Focus comes back to the card that opened the sheet, never to the body.
  await expect
    .poll(() =>
      card("ORD-1").evaluate((node) => node.contains(document.activeElement)),
    )
    .toBe(true);
  if (isMobile) {
    // Opening and closing twice left the page frame still: no ghost, no
    // push-in class, no animation on the frame, a ghost or the push dim.
    const transitions = await readPageTransitions(page);
    expect(transitions.ghosts).toBe(0);
    expect(transitions.pushIns).toBe(0);
    expect(transitions.animations).toBe(0);
  }

  // A reloaded status link reopens the same island from the order record.
  const open = (await status()).orders.find((item) => item.number === 1);
  expect(open).toBeDefined();
  if (!open) return;
  await page.goto(`/?sheet=order_status:${open.id}`);
  const deepSheet = statusSheet("Update order status");
  await expect(deepSheet).toBeVisible();
  await expect(deepSheet).toContainText("ORD-1 · Shah Textiles");
  // A direct step applies without a confirmation step.
  await deepSheet
    .getByRole("button", { name: "Mark in progress", exact: true })
    .click();
  await expect(deepSheet).toHaveCount(0);
  await expect(page).not.toHaveURL(/sheet=/);
  expect(
    (await status()).orders.find((item) => item.number === 1)?.status,
  ).toBe("in_progress");
  await expect(card("ORD-1")).toContainText("In progress");
});

test("Orders board drag-and-drop confirms completion with pending weight and rejects invalid drops", async ({
  page,
  demoApi,
  isMobile,
}) => {
  test.skip(isMobile, "Drag across columns uses the wide board.");
  await page.goto("/orders?view=board");
  const board = page.getByRole("region", {
    name: "Orders board, loaded orders",
  });
  const openCol = board.getByRole("region", { name: "Open", exact: true });
  const progressCol = board.getByRole("region", {
    name: "In progress",
    exact: true,
  });
  const completedCol = board.getByRole("region", {
    name: "Completed",
    exact: true,
  });
  const ord1 = openCol
    .locator("[data-pointer-draggable]")
    .filter({ hasText: "ORD-1" })
    .first();
  await expect(ord1).toBeVisible();
  // Open -> In progress applies directly without confirmation.
  await dragCard(page, ord1, progressCol.getByRole("heading"));
  await expect(progressCol).toContainText("ORD-1");
  // In progress -> Completed warns about pending weight, then offers Undo / Add reason.
  const moved = progressCol
    .locator("[data-pointer-draggable]")
    .filter({ hasText: "ORD-1" })
    .first();
  await dragCard(page, moved, completedCol.getByRole("heading"));
  const completeConfirm = page.getByRole("alertdialog");
  await expect(completeConfirm).toBeVisible();
  await expect(completeConfirm).toContainText(
    /kg is still pending on this order\. You can still complete it\./,
  );
  await completeConfirm
    .getByRole("button", { name: "Complete order", exact: true })
    .click();
  await expect(completeConfirm).toHaveCount(0);
  await expect(completedCol).toContainText("ORD-1");
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add reason", exact: true }),
  ).toBeVisible();
  // Completed -> In progress is disallowed and explains why.
  const doneCard = completedCol
    .locator("[data-pointer-draggable]")
    .filter({ hasText: "ORD-1" })
    .first();
  await dragCard(page, doneCard, progressCol.getByRole("heading"));
  await expect(completedCol).toContainText("ORD-1");
  const latest = (await (
    await demoApi.request("/api/orders?company=demo-company")
  ).json()) as { orders: { number: number; status: string }[] };
  expect(latest.orders.find((order) => order.number === 1)?.status).toBe(
    "completed",
  );
});

const MONTH_NAMES: readonly string[] = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** A local Date for an ISO `YYYY-MM-DD` day, the way the app parses it. */
function isoDate(iso: string): Date {
  return new Date(
    Number(iso.slice(0, 4)),
    Number(iso.slice(5, 7)) - 1,
    Number(iso.slice(8, 10)),
  );
}

/** Shifts an ISO day by whole days in local time. */
function shiftIsoDay(iso: string, days: number): string {
  const date = isoDate(iso);
  date.setDate(date.getDate() + days);
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Signed month distance from a "Month YYYY" calendar heading to a date. */
function monthStep(openedLabel: string, target: Date): number {
  const match = /^([A-Za-z]+) (\d{4})$/.exec(openedLabel);
  const openedMonth = match ? MONTH_NAMES.indexOf(match[1]) : -1;
  const openedYear = match ? Number(match[2]) : Number.NaN;
  if (openedMonth < 0 || !Number.isInteger(openedYear)) {
    throw new Error(`Unreadable calendar month heading: "${openedLabel}".`);
  }
  return (
    (target.getFullYear() - openedYear) * 12 + target.getMonth() - openedMonth
  );
}

/** Picks a day from a date field's calendar, in the wide popover or phone sheet. */
async function pickDate(page: Page, form: Locator, label: string, iso: string) {
  const lower = label.toLowerCase();
  await form
    .getByRole("button", { name: new RegExp(`^Choose ${lower},`) })
    .click();
  const picker = page.getByRole("dialog", {
    name: `Choose ${lower}`,
    exact: true,
  });
  await expect(picker).toBeVisible();
  const target = isoDate(iso);
  const heading = picker.locator(".calendar-heading .sr-only");
  const opened = ((await heading.textContent()) ?? "").trim();
  const step = monthStep(opened, target);
  for (let index = 0; index < Math.abs(step); index += 1) {
    await picker
      .getByRole("button", {
        name: step < 0 ? "Previous month" : "Next month",
        exact: true,
      })
      .click();
  }
  await expect(heading).toHaveText(
    new Intl.DateTimeFormat("en-IN", {
      month: "long",
      year: "numeric",
    }).format(target),
  );
  const dayLabel = new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(target);
  await picker.getByRole("button", { name: dayLabel, exact: true }).click();
}

test("due date validation focuses the field and duplicate warning is shown", async ({
  page,
  demoApi,
  isMobile,
}) => {
  test.skip(isMobile, "Phone adds order items through the row sheet.");
  const result = (await (
    await demoApi.request("/api/orders?company=demo-company")
  ).json()) as { orders: { number: number; date: string }[] };
  const order = result.orders.find((item) => item.number === 1);
  expect(order).toBeDefined();
  if (!order) return;
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  await form.getByRole("combobox", { name: "Denier / quality" }).click();
  await page.getByRole("option", { name: "150/48", exact: true }).click();
  await form.getByRole("combobox", { name: "Color" }).click();
  await page
    .getByRole("option", { name: /Maroon/ })
    .first()
    .click();
  await pickDate(page, form, "Order date", order.date);
  await pickDate(
    page,
    form,
    "Due / Delivery date",
    shiftIsoDay(order.date, -1),
  );
  const due = form.getByRole("button", {
    name: /^Choose due \/ delivery date,/,
  });
  await form.getByRole("button", { name: "Save order" }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText: "Delivery date cannot be earlier than the order date.",
    }),
  ).toBeVisible();
  await expect(due).toHaveAttribute("aria-invalid", "true");
  await expect(due).toBeFocused();
  await expect(form.getByText(/Possible duplicate: ORD-1/)).toBeVisible();
  await form.getByRole("button", { name: "Clear due / delivery date" }).click();
  await expect(due).toHaveText("Choose date");
  await expect(due).not.toHaveAttribute("aria-invalid", "true");
  await form.getByRole("button", { name: "Save order" }).click();
  const createdDetail = page.locator('[data-work-page="order-details"]');
  await expect(createdDetail).toBeVisible();
  await expect(createdDetail.getByLabel("Order summary")).toContainText(
    "1 item",
  );
  await expect(createdDetail.getByLabel("Order summary")).not.toContainText(
    "kg · 1 item",
  );
});

test("clearing an invalid delivery date from the phone calendar permits saving", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone calendar sheet");
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  // A phone new order starts with no item, so Item 1 comes from the sheet.
  const sheet = await openRowSheet(
    page,
    form.getByRole("button", { name: "Add item" }),
    "Add item",
  );
  await sheet
    .getByRole("combobox", { name: "Denier / quality", exact: true })
    .click();
  await page.getByRole("option", { name: "150/48", exact: true }).click();
  await saveRowSheet(sheet, "Add item");
  await form.getByRole("button", { name: /^Choose order date,/ }).click();
  await page
    .getByRole("dialog", { name: "Choose order date" })
    .getByRole("button", { name: "Tomorrow" })
    .click();
  await form
    .getByRole("button", { name: /^Choose due \/ delivery date/ })
    .click();
  await page
    .getByRole("dialog", { name: "Choose due / delivery date" })
    .getByRole("button", { name: "Today", exact: true })
    .click();
  await form.getByRole("button", { name: "Save order" }).click();
  const due = form.getByRole("button", {
    name: /^Choose due \/ delivery date,/,
  });
  await expect(due).toBeFocused();
  await expect(due).toHaveAttribute("aria-invalid", "true");
  await expect(
    page.locator(".toast-slot", {
      hasText: "Delivery date cannot be earlier than the order date.",
    }),
  ).toBeVisible();
  await due.click();
  await page
    .getByRole("dialog", { name: "Choose due / delivery date" })
    .getByRole("button", { name: "Clear date" })
    .click();
  await expect(due).toHaveText("Choose date");
  await expect(due).not.toHaveAttribute("aria-invalid", "true");
  await form.getByRole("button", { name: "Save order" }).click();
  const createdDetail = page.locator('[data-work-page="order-details"]');
  await expect(createdDetail).toBeVisible();
  await expect(createdDetail.getByLabel("Order summary")).toContainText(
    "1 item",
  );
  await expect(createdDetail.getByLabel("Order summary")).not.toContainText(
    "kg · 1 item",
  );
});

test("party delivery addresses pick by address text and color choices sort by name", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const parties = (await (
    await demoApi.request("/api/masters/party")
  ).json()) as { records: Array<Record<string, unknown>> };
  const selected = parties.records.find((record) => record.id === "demo-owner");
  expect(selected).toBeDefined();
  if (!selected) return;
  // Two delivery addresses, each holding only an address: no name, no default.
  const update = await demoApi.request("/api/masters/party/demo-owner", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...selected,
      locations: [
        { id: "test-location-1", address: "Test address one" },
        { id: "test-location-2", address: "Test address two" },
      ],
    }),
  });
  expect(update.status).toBe(200);
  for (const name of [
    "General test color",
    "New linked shade",
    "Other test color",
  ]) {
    const response = await demoApi.request("/api/masters/color", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "color", name }),
    });
    expect(response.status).toBe(201);
  }
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  // The Delivery address picker lists every address by its text; nothing
  // auto-defaults, so the field starts on its "None" placeholder and someone
  // picks one.
  const deliveryAddress = form.getByRole("combobox", {
    name: "Delivery address",
  });
  await expect(deliveryAddress).toBeVisible();
  await expect(deliveryAddress).toHaveValue("None");
  await deliveryAddress.click();
  await expect(
    page.getByRole("option", { name: /Test address one/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("option", { name: /Test address two/ }),
  ).toBeVisible();
  await page.getByRole("option", { name: /Test address two/ }).click();
  await expect(deliveryAddress).toHaveValue("Test address two");
  // Wide types in Item 1's inline Color field; a phone new order starts
  // empty, so its Color picker lives in the Add item sheet.
  const colorScope = isMobile
    ? await openRowSheet(
        page,
        form.getByRole("button", { name: "Add item" }),
        "Add item",
      )
    : form;
  const color = colorScope.getByRole("combobox", {
    name: "Color",
    exact: true,
  });
  await color.click();
  const options = page.getByRole("option");
  const names = await options.allTextContents();
  // A color holds only its name, so the picker sorts every color by name.
  expect(
    names.findIndex((name) => name.includes("General test color")),
  ).toBeLessThan(names.findIndex((name) => name.includes("Maroon")));
  expect(names.findIndex((name) => name.includes("Maroon"))).toBeLessThan(
    names.findIndex((name) => name.includes("Other test color")),
  );
  if (isMobile) {
    // The phone island searches existing colors; the trigger then reads the
    // picked shade.
    await page
      .getByRole("combobox", { name: "Search color", exact: true })
      .fill("New linked shade");
    await page
      .getByRole("option", { name: "New linked shade", exact: true })
      .click();
    await expect(color).toHaveText("New linked shade");
    // Discard the item draft.
    await colorScope
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
  } else {
    await color.fill("New linked shade");
    await page
      .getByRole("option", { name: "New linked shade", exact: true })
      .click();
    await expect(color).toHaveValue("New linked shade");
  }
  const colors = (await (
    await demoApi.request("/api/masters/color")
  ).json()) as { records: Array<{ name: string }> };
  expect(
    colors.records.filter((record) => record.name === "New linked shade"),
  ).toHaveLength(1);
});

test("server sorting shows no partial warning banner and bounds loaded batches while scrolling both ways", async ({
  page,
  demoApi,
  isMobile,
}) => {
  for (let i = 0; i < 260; i++) {
    const response = await demoApi.request("/api/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": crypto.randomUUID(),
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify({
        companyId: "demo-company",
        partyId: "demo-supplier-1",
        date: `2026-08-${String((i % 28) + 1).padStart(2, "0")}`,
        dueDate: null,
        deliveryLocationId: null,
        notes: `BatchOrder-${i}`,
        lines: [
          {
            denier: "150/48",
            colorId: null,
            targetKg: 100,
            targetCones: null,
            notes: null,
          },
        ],
      }),
    });
    expect(response.status).toBe(201);
  }
  await page.goto("/orders");
  const scroller = page.locator(".register-server-end");
  await expect(scroller).toHaveAttribute("data-shown", "50");
  await expect(scroller).toHaveAttribute("data-total", "264");
  // The register states no total at its end: the heading pill owns the count.
  await expect(page.locator(".register-reveal-end")).toHaveCount(0);
  await expect(scroller).toHaveText("");
  await expect(page.getByText(/Showing (?:all )?\d+/)).toHaveCount(0);
  // Server-side sort works on the full dataset without a partial-sort disclaimer.
  if (isMobile) {
    await page
      .getByRole("button", { name: "Filter and sort", exact: true })
      .click();
    await page.getByRole("combobox", { name: "Sort by", exact: true }).click();
    await page
      .getByRole("option", { name: "Order number: A to Z", exact: true })
      .or(
        page.getByRole("button", { name: "Order number: A to Z", exact: true }),
      )
      .click();
    await closeFilterSheet(page);
  } else {
    await page
      .getByRole("combobox", { name: "Sort records", exact: true })
      .click();
    await page
      .getByRole("option", { name: "Order number: A to Z", exact: true })
      .click();
  }
  await expect(
    page.getByRole("button", { name: /^Details for ORD-1 ·/ }).first(),
  ).toBeVisible();
  await expect(page.getByText(/scroll to load remaining orders/i)).toHaveCount(
    0,
  );

  // The end anchor is a zero-height box, so scroll the nearest scrolling
  // ancestor to its bottom instead of the anchor itself.
  const scrollToBottom = () =>
    scroller.evaluate((node) => {
      let cur: HTMLElement | null = node.parentElement;
      while (cur && cur.scrollHeight <= cur.clientHeight + 1)
        cur = cur.parentElement;
      if (cur) cur.scrollTop = cur.scrollHeight;
    });

  // Scroll through 6 batches (264 orders) so maxPages caps retained pages at 5 (<= 250).
  for (const shown of ["100", "150", "200", "250", "214"]) {
    await scrollToBottom();
    await expect(scroller).toHaveAttribute("data-shown", shown);
    await expect(scroller).toHaveAttribute("data-total", "264");
  }

  // Scroll back up to trigger RegisterServerStart (edge=prev), then scroll to row 0.
  const scrollTopToZero = async () => {
    await scroller.evaluate((node) => {
      let cur: HTMLElement | null = node.parentElement;
      while (cur && cur.scrollHeight <= cur.clientHeight + 1)
        cur = cur.parentElement;
      if (cur) cur.scrollTop = 0;
    });
  };
  await Promise.all([
    page.waitForResponse(
      (res) =>
        res.url().includes("/api/orders") && res.url().includes("edge=prev"),
    ),
    scrollTopToZero(),
  ]);
  await scrollTopToZero();
  await expect(
    page.getByRole("button", { name: /^Details for ORD-1 ·/ }).first(),
  ).toBeVisible({
    timeout: 10_000,
  });
});

test("orders confirm completion and cancellation with pending weight, while Undo and Add reason work", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const created = await demoApi.request("/api/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      companyId: "demo-company",
      partyId: "demo-supplier-1",
      date: "2026-08-15",
      dueDate: null,
      deliveryLocationId: null,
      notes: null,
      lines: [
        {
          denier: "150/48",
          colorId: null,
          targetKg: 50,
          targetCones: null,
          notes: null,
        },
      ],
    }),
  });
  expect(created.status).toBe(201);
  const { order } = (await created.json()) as {
    order: { id: string; number: number };
  };

  await page.goto("/orders");
  await expect(
    page.getByRole("heading", { name: "Orders", exact: true, level: 2 }),
  ).toBeVisible();
  const num = `ORD-${order.number}`;
  const row = await searchAndSettle(
    page,
    page.getByRole("searchbox", { name: "Search orders" }),
    registerRows(page),
    num,
  );
  await expect(row).toHaveCount(1);

  // Every row action lives inside the row's three-dot menu now: no labelled
  // action button renders on the row itself. Open the menu first, then read
  // or choose the action from it (a menuitem on wide, a sheet button on
  // phone).
  const rowAction = (name: string) =>
    page
      .getByRole("menuitem", { name, exact: true })
      .or(page.getByRole("button", { name, exact: true }));
  const openRowMenu = () =>
    row.getByRole("button", { name: /^More actions for / }).click();
  const closeRowMenu = async () => {
    if (isMobile) {
      await page
        .getByRole("dialog", { name: num, exact: true })
        .getByRole("button", { name: "Close", exact: true })
        .click();
    } else {
      await page.keyboard.press("Escape");
    }
  };
  const chooseRowAction = async (name: string) => {
    await openRowMenu();
    await rowAction(name).first().click();
  };
  const confirmComplete = async () => {
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText(
      /kg is still pending on this order\. You can still complete it\./,
    );
    await confirm
      .getByRole("button", { name: "Complete order", exact: true })
      .click();
    await expect(confirm).toHaveCount(0);
  };

  // No stray inline action button renders beside the three-dot trigger, and
  // the menu holds the row's actions instead. Phone offers Complete only once
  // the order is in progress, so that first read is wide only.
  await expect(
    row.getByRole("button", { name: `Complete ${num}`, exact: true }),
  ).toHaveCount(0);
  await openRowMenu();
  if (!isMobile) {
    await expect(rowAction(`Complete ${num}`)).toBeVisible();
  }
  await expect(rowAction(`Change status for ${num}`)).toBeVisible();
  await closeRowMenu();

  await chooseRowAction(`Change status for ${num}`);
  await page
    .getByRole("button", { name: "Mark in progress", exact: true })
    .click();
  await openRowMenu();
  await expect(rowAction(`Complete ${num}`)).toBeVisible();
  await closeRowMenu();

  await chooseRowAction(`Complete ${num}`);
  await confirmComplete();
  await openRowMenu();
  await expect(rowAction(`Change status for ${num}`)).toHaveCount(0);
  await expect(rowAction(`Reopen ${num}`)).toBeVisible();
  await closeRowMenu();

  // Undo restores the previous in-progress status.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row).toContainText("In progress");
  await openRowMenu();
  await expect(rowAction(`Complete ${num}`)).toBeVisible();
  await closeRowMenu();

  // Complete again and attach a reason from the toast.
  await chooseRowAction(`Complete ${num}`);
  await confirmComplete();
  await page.getByRole("button", { name: "Add reason", exact: true }).click();
  const detail = page.locator('[data-work-page="order-details"]');
  await expect(detail).toBeVisible();
  const reasonRegion = detail.getByRole("region", {
    name: "Add completion reason",
  });
  await expect(reasonRegion).toBeVisible();
  await reasonRegion
    .getByLabel("Reason", { exact: true })
    .fill("Delivered 48 kg, closed short");
  await reasonRegion
    .getByRole("button", { name: "Save reason", exact: true })
    .click();
  await expect(detail.getByLabel("Order summary")).toContainText(
    "Delivered 48 kg, closed short",
  );

  // Reopen on detail page and confirm Complete order with pending weight.
  await detail
    .getByRole("button", { name: "Reopen order", exact: true })
    .click();
  await openOrderAction(page, detail, "Complete order");
  await confirmComplete();
  await expect(detail.getByLabel("Order summary")).toContainText("Completed");
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeVisible();
  if (isMobile) {
    await page.getByRole("button", { name: "Back", exact: true }).click();
  } else {
    await detail
      .getByRole("button", { name: "Close order", exact: true })
      .click();
  }

  // On a 320px phone the stacked notifications cover the card, so clear them
  // the way someone would before working the row again.
  const dismiss = page.getByRole("button", { name: "Dismiss notification" });
  while ((await dismiss.count()) > 0) await dismiss.first().click();

  await chooseRowAction(`Reopen ${num}`);
  await openRowMenu();
  await expect(rowAction(`Change status for ${num}`)).toBeVisible();
  await rowAction(`Change status for ${num}`).first().click();
  await page.getByRole("button", { name: "Cancel order", exact: true }).click();
  const cancelConfirm = page.getByRole("alertdialog");
  await expect(cancelConfirm).toContainText(
    /kg is still pending on this order\. You can still cancel it\./,
  );
  await cancelConfirm
    .getByRole("button", { name: "Cancel order", exact: true })
    .click();
  await expect(cancelConfirm).toHaveCount(0);
  await openRowMenu();
  await expect(rowAction(`Change status for ${num}`)).toHaveCount(0);
  await expect(rowAction(`Reopen ${num}`)).toBeVisible();
  await closeRowMenu();
});

/**
 * The painted line boxes of an items text, read character by character so a
 * wrapped or cut line is measured as it shows. A two-line cut keeps laying out
 * the line it hides, so anything below the element's own box is dropped.
 */
async function paintedLines(target: Locator): Promise<string[]> {
  return target.evaluate((element) => {
    const bottom = element.getBoundingClientRect().top + element.clientHeight;
    const lines = new Map<number, string>();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      for (let index = 0; index < text.length; index += 1) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const rect = Array.from(range.getClientRects()).find(
          (entry) => entry.width > 0 || entry.height > 0,
        );
        if (!rect || rect.top >= bottom - 0.5) continue;
        const top = Math.round(rect.top);
        lines.set(top, (lines.get(top) ?? "") + text[index]);
      }
    }
    return Array.from(lines.entries())
      .sort(([left], [right]) => left - right)
      .map(([, line]) => line);
  });
}

/**
 * The furthest any painted part of a board card's foot row reaches past that
 * card's inner edge. Zero or less means the foot sits inside the card.
 */
async function boardFootOverhang(page: Page): Promise<number> {
  return page.evaluate(() => {
    let worst = 0;
    for (const card of document.querySelectorAll(".register-board-card")) {
      const box = card.getBoundingClientRect();
      // A phone shows one column, so the other columns' cards have no box.
      if (box.width === 0) continue;
      const style = getComputedStyle(card);
      const innerRight =
        box.right -
        parseFloat(style.borderRightWidth) -
        parseFloat(style.paddingRight);
      const parts = card.querySelectorAll(
        ".register-board-foot, .register-board-foot > *, .register-board-foot .ui-button",
      );
      for (const part of parts)
        worst = Math.max(
          worst,
          part.getBoundingClientRect().right - innerRight,
        );
    }
    return worst;
  });
}

test("wide items summaries never begin a painted line with a separator dot", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The wide board card and the wide orders table.");
  await page.goto("/");
  const summaries = page.locator(".register-board-quantity[data-text]:visible");
  await expect(summaries.first()).toBeVisible();
  const cardLines: string[][] = [];
  for (let index = 0; index < (await summaries.count()); index += 1)
    cardLines.push(await paintedLines(summaries.nth(index)));
  const cardPainted = cardLines.flat();
  // A Home column is about 226px wide, so it wraps its summary: the rule is
  // under test on this page rather than passing on a single unbroken line.
  expect(cardLines.some((lines) => lines.length > 1)).toBe(true);
  expect(
    cardPainted.filter((line) => line.trimStart().startsWith("·")),
  ).toEqual([]);
  expect(cardPainted.map((line) => line.trim())).not.toContain("·");

  // The two-line cell of a 1024px orders table is the other half: its second
  // line starts with a word, and no visible line is a lone separator.
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/orders");
  const items = page.locator(
    ".data-table tbody tr:not(.register-virtual-spacer) td:nth-child(2) p:not(.table-secondary):visible",
  );
  await expect(items.first()).toBeVisible();
  const cellLines: string[][] = [];
  for (let index = 0; index < (await items.count()); index += 1)
    cellLines.push(await paintedLines(items.nth(index)));
  const cellPainted = cellLines.flat();
  expect(cellLines.some((lines) => lines.length > 1)).toBe(true);
  expect(
    cellPainted.filter((line) => line.trimStart().startsWith("·")),
  ).toEqual([]);
  expect(cellPainted.map((line) => line.trim())).not.toContain("·");
});

test("board card feet stay inside their cards on Home and Orders", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide board columns.");
  await page.goto("/");
  await expect(page.locator(".register-board-card").first()).toBeVisible();
  await expect.poll(() => boardFootOverhang(page)).toBeLessThanOrEqual(0.5);

  await page.goto("/orders?view=board");
  await expect(page.locator(".register-board-card").first()).toBeVisible();
  await expect.poll(() => boardFootOverhang(page)).toBeLessThanOrEqual(0.5);

  // 768px is the narrowest wide window, so its columns are the tightest case.
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/");
  await expect(page.locator(".register-board-card").first()).toBeVisible();
  await expect.poll(() => boardFootOverhang(page)).toBeLessThanOrEqual(0.5);
});
