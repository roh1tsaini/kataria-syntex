import { expect, registerRows, searchAndSettle, test } from "./fixtures/app";
import type { Locator, Page } from "@playwright/test";
import { closeFilterSheet } from "./fixtures/filter-sheet";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";

async function switchToOrdersMode(page: Page) {
  await expect(
    page.getByRole("group", { name: "Order sections", exact: true }),
  ).toBeVisible();
}

function orderActionItem(page: Page, name: string) {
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

test("orders register navigation, settings gear and New order form", async ({
  page,
  isMobile,
}) => {
  if (!isMobile) await page.setViewportSize({ width: 1280, height: 800 });
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/");
  if (isMobile) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  }
  await page
    .getByRole("link", { name: "Orders", exact: true })
    .filter({ visible: true })
    .click();
  await expect(page).toHaveURL(/\/orders/);
  await expect(
    page.getByRole("heading", { name: "Orders", exact: true, level: 1 }),
  ).toBeVisible();
  await switchToOrdersMode(page);
  await expect(page.getByLabel("Order summary")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Order settings", exact: true }),
  ).toBeVisible();

  const sections = page.getByRole("group", {
    name: "Order sections",
    exact: true,
  });
  await expect(sections).toBeVisible();
  await expect(sections.getByRole("button", { name: /^Open/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(sections.getByRole("button", { name: /^Open/ })).toContainText(
    "2",
  );
  expect(
    await sections.evaluate(
      (element) => element.closest(".ui-register") === null,
    ),
  ).toBe(true);
  await expect(page.locator(".register-result-count")).toBeVisible();
  if (isMobile) {
    await expect(page.locator(".register-result-count")).toContainText(
      /^\d+ orders$/,
    );
  } else {
    const search = page.getByRole("searchbox", { name: "Search orders" });
    await search.fill("ORD-1");
    await expect(
      page.getByRole("button", { name: /^Details for ORD-1/ }).first(),
    ).toBeVisible();
    await search.fill("zzzz-no-order");
    await expect(page.locator(".register-result-count")).toContainText(
      /^Showing 0 of \d+ orders$/,
    );
    await search.fill("");
  }

  const filterName = isMobile ? "Filter and sort" : "Filters";
  await page.getByRole("button", { name: filterName, exact: true }).click();
  if (isMobile) {
    const sheet = page.getByRole("dialog", {
      name: "Filter and sort",
      exact: true,
    });
    await expect(sheet.getByText("Party", { exact: true })).toBeVisible();
    await expect(sheet.getByText("Denier", { exact: true })).toBeVisible();
    await expect(sheet.getByText("Status", { exact: true })).toHaveCount(0);
    await closeFilterSheet(page);
  } else {
    await expect(page.getByRole("menuitem", { name: /^Status:/ })).toHaveCount(
      0,
    );
    await expect(page.getByText("Party", { exact: true }).last()).toBeVisible();
    await expect(
      page.getByText("Denier", { exact: true }).last(),
    ).toBeVisible();
    await page.keyboard.press("Escape");
  }

  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();
  await expect(form.locator(".page-title")).toBeFocused();
  await expect(form.getByRole("button", { name: "Add order" })).toBeVisible();
  await expect(form.getByRole("heading", { name: "Items" })).toHaveCount(0);
  await expect(form.getByLabel("Notes")).toHaveCount(0);

  if (isMobile) {
    // Empty phone form cannot save.
    await form.getByRole("button", { name: "Save order", exact: true }).click();
    await expect(
      page.locator(".toast-slot", { hasText: "Add at least one order." }),
    ).toBeVisible();
    let sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add order" }),
      "Add order",
    );
    await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(sheet).toBeHidden();

    sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add order" }),
      "Add order",
    );
    await sheet.getByRole("button", { name: "Add order", exact: true }).click();
    await expect(
      page.locator(".toast-slot", { hasText: "Choose a party." }),
    ).toBeVisible();
    await sheet.getByRole("combobox", { name: "Party", exact: true }).click();
    await page.getByRole("option", { name: /Shah Textiles/ }).click();
    await sheet
      .getByRole("combobox", { name: "Denier / quality", exact: true })
      .click();
    await page.getByRole("option", { name: "150/48", exact: true }).click();
    await sheet
      .getByRole("button", { name: "Add & next", exact: true })
      .click();
    await expect(sheet).toBeVisible();
    // Prefilled from the last order.
    await expect(
      sheet.getByRole("combobox", { name: "Party", exact: true }),
    ).toContainText("Shah Textiles");
    await expect(
      sheet.getByRole("combobox", { name: "Denier / quality", exact: true }),
    ).toContainText("150/48");
    await expect(sheet.getByLabel("Rough weight")).toHaveValue("");
    await sheet
      .getByRole("combobox", { name: "Denier / quality", exact: true })
      .click();
    await page.getByRole("option", { name: "75/36", exact: true }).click();
    await saveRowSheet(sheet, "Add order");
    await expect(
      form.getByRole("button", { name: "Save 2 orders", exact: true }),
    ).toBeVisible();
  } else {
    await form.getByRole("button", { name: "Add order" }).click();
    await expect(form.locator("tbody tr")).toHaveCount(2);
  }

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test("order settings gear changes numbering shown in New order", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await page
    .getByRole("button", { name: "Order settings", exact: true })
    .click();
  const settings = page.locator('[data-work-page="order-settings"]');
  await expect(settings).toBeVisible();
  await settings.getByLabel("Prefix", { exact: true }).fill("SO");
  await settings.getByLabel("Next number", { exact: true }).fill("10");
  await settings.getByLabel("Suffix", { exact: true }).fill("/26");
  await expect(settings).toContainText("SO-10/26");
  await settings
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(settings).toBeHidden();
  await expect(
    page.locator(".toast-slot", { hasText: "Next order is SO-10/26" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();
  if (isMobile) {
    const sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add order", exact: true }),
      "Add order",
    );
    await sheet.getByRole("combobox", { name: "Party", exact: true }).click();
    await page.getByRole("option", { name: /Shah Textiles/ }).click();
    await sheet
      .getByRole("combobox", { name: "Denier / quality", exact: true })
      .click();
    await page.getByRole("option", { name: "150/48", exact: true }).click();
    await saveRowSheet(sheet, "Add order");
    await expect(form).toContainText("SO-10/26");
  } else if (await form.locator("tbody tr").count()) {
    await expect(form.locator("tbody tr").first()).toContainText("SO-10/26");
  }
});

test("fast multi-order entry copies values, supports Enter, ignores blank lines, reports errors with order numbers and saves together", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide fast entry table");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();

  // Start with a blank extra line; once another line is filled, the blank
  // line shows "-" and is ignored on save.
  await form.getByRole("button", { name: "Add order", exact: true }).click();
  await expect(form.locator("tbody tr")).toHaveCount(2);
  const blankRow = form.locator("tbody tr").nth(0);
  const row0 = form.locator("tbody tr").nth(1);
  await expect(blankRow).toContainText("-");
  await expect(row0).toContainText("ORD-5");
  await row0.getByRole("combobox", { name: /^Party/ }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  await row0.getByRole("combobox", { name: /^Denier \/ quality/ }).click();
  await page.getByRole("option", { name: "150/48", exact: true }).click();
  await row0.getByRole("combobox", { name: /^Color/ }).click();
  await page
    .getByRole("option", { name: /Maroon/ })
    .first()
    .click();
  await row0.getByLabel(/^Cones/).fill("60");
  await row0.getByLabel(/^Rough weight/).fill("100");

  // Pressing Enter in the last input (Job worker) of the last row adds a line
  // and focuses Color.
  const worker0 = row0.getByRole("combobox", { name: /^Job worker/ });
  await worker0.focus();
  await worker0.press("Enter");
  await expect(form.locator("tbody tr")).toHaveCount(3);

  const row1 = form.locator("tbody tr").nth(2);
  await expect(row1).toContainText("ORD-6");
  await expect(row1.getByRole("combobox", { name: /^Party/ })).toHaveValue(
    "Shah Textiles",
  );
  await expect(
    row1.getByRole("combobox", { name: /^Denier \/ quality/ }),
  ).toHaveValue("150/48");
  await expect(row1.getByRole("combobox", { name: /^Color/ })).toHaveValue("");
  await expect(row1.getByLabel(/^Cones/)).toHaveValue("");
  await expect(row1.getByLabel(/^Rough weight/)).toHaveValue("");
  await expect(row1.getByRole("combobox", { name: /^Color/ })).toBeFocused();

  // Bad weight on ORD-6 marks that exact field and names ORD-6 in the toast.
  await row1.getByLabel(/^Rough weight/).fill("0");
  await form
    .getByRole("button", { name: "Save 2 orders", exact: true })
    .click();
  await expect(
    page.locator(".toast-slot", {
      hasText: "ORD-6: Enter a valid rough weight above zero.",
    }),
  ).toBeVisible();
  await expect(row1.getByLabel(/^Rough weight/)).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(row0.getByLabel(/^Rough weight/)).not.toHaveAttribute(
    "aria-invalid",
    "true",
  );

  // Repeat identical denier/color inside the form: allowed (not blocked).
  await row1.getByLabel(/^Rough weight/).fill("100");
  await row1.getByRole("combobox", { name: /^Color/ }).click();
  await page
    .getByRole("option", { name: /Maroon/ })
    .first()
    .click();

  // Add a third filled line -> ORD-7; blank row stays ignored so 3 save.
  await form.getByRole("button", { name: "Add order", exact: true }).click();
  const row2 = form.locator("tbody tr").nth(3);
  await expect(row2).toContainText("ORD-7");
  await row2.getByRole("combobox", { name: /^Denier \/ quality/ }).click();
  await page.getByRole("option", { name: "75/36", exact: true }).click();
  await expect(blankRow).toContainText("-");

  await form
    .getByRole("button", { name: "Save 3 orders", exact: true })
    .click();
  await expect(form).toHaveCount(0);
  await expect(
    page.locator(".toast-slot", { hasText: "ORD-5 to ORD-7 saved" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Details for ORD-7/ }).first(),
  ).toBeVisible();
});

test("Home shows Not sent column with Send links", async ({ page }) => {
  await page.goto("/");
  const toSend = page.getByRole("region", { name: "Not sent" });
  await expect(toSend).toBeVisible();
  await expect(
    toSend.getByRole("link", { name: "Send" }).first(),
  ).toHaveAttribute("href", /\/challans\?task=new&type=job_work&rows=/);
});

test("uncertain order save resolves without another post", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  if (isMobile) {
    const sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add order" }),
      "Add order",
    );
    await sheet.getByRole("combobox", { name: "Party", exact: true }).click();
    await page.getByRole("option", { name: /Shah Textiles/ }).click();
    await sheet
      .getByRole("combobox", { name: "Denier / quality", exact: true })
      .click();
    await page.getByRole("option", { name: "150/48", exact: true }).click();
    await saveRowSheet(sheet, "Add order");
  } else {
    const row = form.locator("tbody tr").first();
    await row.getByRole("combobox", { name: /^Party/ }).click();
    await page.getByRole("option", { name: /Shah Textiles/ }).click();
    await row.getByRole("combobox", { name: /^Denier \/ quality/ }).click();
    await page.getByRole("option", { name: "150/48", exact: true }).click();
  }
  let posts = 0;
  let checks = 0;
  let orders: unknown[] = [];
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
              result: { orders },
            },
    });
  });
  await page.route("**/api/orders", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    posts++;
    const headers = request.headers();
    createdAt = headers["x-operation-created-at"] ?? "";
    const response = await sampleApi.request(request.url(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": headers["x-operation-id"] ?? "",
        "X-Operation-Created-At": createdAt,
      },
      body: request.postData() ?? undefined,
    });
    expect(response.status).toBe(201);
    ({ orders } = (await response.json()) as { orders: unknown[] });
    await route.abort("failed");
  });
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  await expect(
    form.getByRole("button", { name: "Check save status" }),
  ).toBeVisible();
  await form.getByRole("button", { name: "Check save status" }).click();
  await expect(form).toBeHidden();
  await expect(page.locator('[data-work-page="order-details"]')).toBeVisible();
  expect(posts).toBe(1);
  expect(checks).toBe(2);
});

test("edit conflict reloads, then recycle bin restores the order", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  const result = (await (
    await sampleApi.request("/api/orders?company=test-company")
  ).json()) as { orders: { id: string; orderNo: string; number: number }[] };
  const order = result.orders.find((item) => item.number === 1);
  expect(order).toBeDefined();
  if (!order) return;
  await page.goto(`/orders?task=detail:${order.id}`);
  const detail = page.locator('[data-work-page="order-details"]');
  await openOrderAction(page, detail, "Edit order");
  const form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();
  if (!isMobile) {
    await expect(form).toHaveAttribute("data-slot", "dialog-content");
  }
  await form.getByLabel("Note", { exact: true }).fill("Changed in test");
  let conflictSent = false;
  await page.route(
    (url) => url.pathname === `/api/orders/${order.id}`,
    async (route) => {
      if (route.request().method() !== "PUT" || conflictSent)
        return route.fallback();
      conflictSent = true;
      expect(new URL(route.request().url()).searchParams.get("company")).toBe(
        "test-company",
      );
      await route.fulfill({
        status: 409,
        json: { error: "order_revision_conflict" },
      });
    },
  );
  await form.getByRole("button", { name: "Save changes" }).click();
  await form.getByRole("button", { name: "Reload order" }).click();
  await expect(form.getByLabel("Note", { exact: true })).toHaveValue("");
  await form.getByLabel("Note", { exact: true }).fill("Changed in test");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(detail).toBeVisible();
  await expect(detail).toContainText("Changed in test");
  await detail.getByRole("button", { name: "Delete order" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete order", exact: true })
    .click();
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
    order.orderNo,
  );
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: /^More actions for / }).click();
  await page
    .getByRole("menuitem", { name: /^Restore / })
    .or(page.getByRole("button", { name: /^Restore / }))
    .first()
    .click();
  await expect(row).toHaveCount(0);
  await page.goto("/orders");
  await switchToOrdersMode(page);
  await expect(
    page
      .getByRole("button", {
        name: new RegExp(`^Details for ${order.orderNo}`),
      })
      .first(),
  ).toBeVisible();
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

function isoDate(iso: string): Date {
  return new Date(
    Number(iso.slice(0, 4)),
    Number(iso.slice(5, 7)) - 1,
    Number(iso.slice(8, 10)),
  );
}

function shiftIsoDay(iso: string, days: number): string {
  const date = isoDate(iso);
  date.setDate(date.getDate() + days);
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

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

async function pickDate(page: Page, form: Locator, label: string, iso: string) {
  const lower = label.toLowerCase();
  await form
    .getByRole("button", {
      name: new RegExp(`^(?:Choose )?${lower}`, "i"),
    })
    .first()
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

test("due date validation focuses the field and duplicate warning is shown per line", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  test.skip(isMobile, "Wide table validation");
  const result = (await (
    await sampleApi.request("/api/orders?company=test-company")
  ).json()) as { orders: { orderNo: string; number: number; date: string }[] };
  const order = result.orders.find((item) => item.number === 1);
  expect(order).toBeDefined();
  if (!order) return;
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  const row = form.locator("tbody tr").first();
  await row.getByRole("combobox", { name: /^Party/ }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  await row.getByRole("combobox", { name: /^Denier \/ quality/ }).click();
  await page.getByRole("option", { name: "150/48", exact: true }).click();
  await row.getByRole("combobox", { name: /^Color/ }).click();
  await page
    .getByRole("option", { name: /Maroon/ })
    .first()
    .click();
  await pickDate(page, form, "Order date", order.date);
  await pickDate(page, row, "Delivery date", shiftIsoDay(order.date, -1));
  const due = row.getByRole("button", { name: /^Delivery date/ });
  await form.getByRole("button", { name: "Save order" }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText: "Delivery date cannot be earlier than the order date.",
    }),
  ).toBeVisible();
  await expect(due).toHaveAttribute("aria-invalid", "true");
  await expect(due).toBeFocused();
  await expect(
    form.getByText(new RegExp(`Possible duplicate.*${order.orderNo}`)),
  ).toBeVisible();
  await row.getByRole("button", { name: "Clear delivery date" }).click();
  await expect(due).toHaveText("Choose date");
  await expect(due).not.toHaveAttribute("aria-invalid", "true");
  await form.getByRole("button", { name: "Save order" }).click();
  const createdDetail = page.locator('[data-work-page="order-details"]');
  await expect(createdDetail).toBeVisible();
  await expect(createdDetail.getByRole("heading").first()).toContainText(
    /ORD-\d+\s+\/\s+Shah Textiles/,
  );
});

test("choosing a party fills in its first saved address, and changing the party changes it", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  test.skip(isMobile, "Wide party-address rule");
  const parties = (await (
    await sampleApi.request("/api/masters/party")
  ).json()) as { records: Array<Record<string, unknown>> };
  const multi = parties.records.find((record) => record.id === "test-owner");
  const single = parties.records.find(
    (record) => record.id === "test-supplier-1",
  );
  expect(multi).toBeDefined();
  expect(single).toBeDefined();
  if (!multi || !single) return;

  await sampleApi.request("/api/masters/party/test-owner", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...multi,
      locations: [
        { id: "loc-1", address: "Address one\nRing Road" },
        { id: "loc-2", address: "Address two\nVarachha" },
      ],
    }),
  });
  await sampleApi.request("/api/masters/party/test-supplier-1", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...single,
      locations: [{ id: "single-loc", address: "Only address\nGIDC" }],
    }),
  });

  await page.goto("/orders?task=new");
  const form = page.locator('[data-work-page="order-form"]');
  const row = form.locator("tbody tr").first();
  const addr = row.getByRole("combobox", { name: /^Address/ });
  // Disabled until a party is chosen.
  await expect(addr).toBeDisabled();

  // A party with two addresses starts on its first.
  await row.getByRole("combobox", { name: /^Party/ }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  await expect(addr).toBeEnabled();
  await expect(addr).toHaveValue("Address one");

  // Another party brings its own.
  await row.getByRole("combobox", { name: /^Party/ }).click();
  await page
    .getByRole("option", { name: new RegExp(String(single.name)) })
    .click();
  await expect(addr).toHaveValue("Only address");

  // Switching back follows the party again.
  await row.getByRole("combobox", { name: /^Party/ }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  await expect(addr).toHaveValue("Address one");
});

test("server sorting covers the full list and keeps loaded batches bounded while scrolling both ways", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  for (let i = 0; i < 260; i++) {
    const response = await sampleApi.request("/api/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": crypto.randomUUID(),
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify({
        companyId: "test-company",
        date: `2026-08-${String((i % 28) + 1).padStart(2, "0")}`,
        orders: [
          {
            partyId: "test-supplier-1",
            deliveryLocationId: null,
            denier: "150/48",
            colorId: null,
            jobWorkerId: null,
            targetKg: 100,
            targetCones: null,
            dueDate: null,
            notes: `BatchOrder-${i}`,
          },
        ],
      }),
    });
    expect(response.status).toBe(201);
  }
  await page.goto("/orders");
  await switchToOrdersMode(page);
  const scroller = page.locator(".register-server-end");
  await expect(scroller).toHaveAttribute("data-shown", "50");
  await expect(scroller).toHaveAttribute("data-total", "262");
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

  const scrollToBottom = () =>
    scroller.evaluate((node) => {
      let cur: HTMLElement | null = node.parentElement;
      while (cur && cur.scrollHeight <= cur.clientHeight + 1)
        cur = cur.parentElement;
      if (cur) cur.scrollTop = cur.scrollHeight;
    });

  for (const shown of ["100", "150", "200", "250", "212"]) {
    await scrollToBottom();
    await expect(scroller).toHaveAttribute("data-shown", shown);
    await expect(scroller).toHaveAttribute("data-total", "262");
  }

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
  ).toBeVisible({ timeout: 10_000 });
});

test("orders confirm completion and cancellation with pending weight, while Undo and Add reason work", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  const created = await sampleApi.request("/api/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      companyId: "test-company",
      date: "2026-08-15",
      orders: [
        {
          partyId: "test-supplier-1",
          deliveryLocationId: null,
          denier: "150/48",
          colorId: null,
          jobWorkerId: null,
          targetKg: 50,
          targetCones: null,
          dueDate: null,
          notes: null,
        },
      ],
    }),
  });
  expect(created.status).toBe(201);
  const { orders } = (await created.json()) as {
    orders: { id: string; orderNo: string }[];
  };
  const order = orders[0];
  expect(order).toBeDefined();
  if (!order) return;

  await page.goto("/orders");
  await switchToOrdersMode(page);
  const num = order.orderNo;
  const row = await searchAndSettle(
    page,
    page.getByRole("searchbox", { name: "Search orders" }),
    page.locator(
      ".orders-list-line:not([aria-hidden]), .orders-list-card:not([aria-hidden])",
    ),
    num,
  );
  await expect(row).toHaveCount(1);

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

  await chooseRowAction(`Complete ${num}`);
  await confirmComplete();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page
    .getByRole("group", { name: "Order sections" })
    .getByRole("button", { name: /^Open/ })
    .click();
  await expect(row).toBeVisible();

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
  await expect(detail).toContainText("Delivered 48 kg, closed short");

  await detail
    .getByRole("button", { name: "Reopen order", exact: true })
    .click();
  const completeBtn = detail.getByRole("button", {
    name: "Complete order",
    exact: true,
  });
  if ((await completeBtn.count()) > 0) {
    await completeBtn.click();
  } else {
    await openOrderAction(page, detail, "Complete order");
  }
  await confirmComplete();
  await expect(detail).toContainText("Completed");
  if (isMobile) {
    await page.getByRole("button", { name: "Back", exact: true }).click();
  } else {
    await detail.getByRole("button", { name: "Close", exact: true }).click();
  }

  const dismiss = page.getByRole("button", { name: "Dismiss notification" });
  while ((await dismiss.count()) > 0) await dismiss.first().click();

  await page
    .getByRole("group", { name: "Order sections" })
    .getByRole("button", { name: /^Completed/ })
    .click();
  await expect(row).toBeVisible();
  await chooseRowAction(`Reopen ${num}`);
  await page
    .getByRole("group", { name: "Order sections" })
    .getByRole("button", { name: /^Open/ })
    .click();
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
  await page
    .getByRole("group", { name: "Order sections" })
    .getByRole("button", { name: /^Cancelled/ })
    .click();
  await expect(row).toBeVisible();
  await openRowMenu();
  await expect(rowAction(`Reopen ${num}`)).toBeVisible();
  await closeRowMenu();
});
