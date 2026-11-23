import { expect, test } from "./fixtures/app";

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
      page.getByRole("heading", { name: "Orders", exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Order summary")).toBeVisible();
    await expect(page.getByText("All matching orders loaded")).toBeVisible();
    const search = page.getByRole("searchbox", { name: "Search orders" });
    await search.fill("ORD-1");
    await expect(
      page.getByRole("button", { name: /^ORD-1/ }).first(),
    ).toBeVisible();
    await search.clear();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await expect(
      page.getByText("Status", { exact: true }).last(),
    ).toBeVisible();
    await expect(page.getByText("Party", { exact: true }).last()).toBeVisible();
    await expect(
      page.getByText("Denier", { exact: true }).last(),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Board", exact: true }).click();
    await expect(
      page.getByRole("region", { name: "Orders board, loaded orders" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "List", exact: true }).click();
    await page.getByRole("button", { name: "New order", exact: true }).click();
    const form = page.locator('[data-work-page="order-form"]');
    await expect(form).toBeVisible();
    await expect(form.locator(".page-title")).toBeFocused();
    await expect(form.getByRole("button", { name: "Add line" })).toBeVisible();
    await form.getByRole("button", { name: "Add line" }).click();
    await expect(form.getByText("Item 2", { exact: true })).toBeVisible();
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
}) => {
  const result = (await (
    await demoApi.request("/api/orders?company=demo-company&status=in_progress")
  ).json()) as { orders: { id: string }[] };
  await page.goto(`/orders?task=detail:${result.orders[0].id}`);
  const detail = page.locator('[data-work-page="order-details"]');
  await expect(
    detail.getByRole("button", { name: "Cancel remaining lines" }),
  ).toBeVisible();
  await expect(
    detail.getByRole("button", { name: "Cancel entire order" }),
  ).toBeVisible();
  await detail.getByRole("button", { name: "Cancel remaining lines" }).click();
  await detail
    .getByRole("region", { name: "Cancel remaining lines" })
    .getByRole("button", { name: "Cancel remaining lines" })
    .click();
  await expect(
    detail.getByRole("button", { name: "Reopen order" }),
  ).toBeVisible();
  await expect(detail).toContainText("Completed");
  await expect(detail).toContainText("Cancelled");
});

test("order viewers can inspect details and history without mutation controls", async ({
  page,
  demoApi,
}) => {
  const { user } = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...user,
          role: "staff",
          workRole: {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Orders viewer",
            permissions: ["orders.view"],
            allWorkPermissions: false,
            version: 1,
          },
        },
      },
    }),
  );
  await page.goto("/orders");
  await expect(page.getByRole("button", { name: "New order" })).toHaveCount(0);
  await page
    .getByRole("button", { name: /^ORD-1/ })
    .first()
    .click();
  const detail = page.locator('[data-work-page="order-details"]');
  await expect(detail).toBeVisible();
  for (const name of [
    "Edit order",
    "Delete order",
    "Complete order",
    "Cancel order",
    "Mark in progress",
  ]) {
    await expect(detail.getByRole("button", { name, exact: true })).toHaveCount(
      0,
    );
  }
  await detail.getByRole("button", { name: "History", exact: true }).click();
  await expect(page.locator('[data-work-page="order-history"]')).toBeVisible();
});

test("Home leads with orders and opens order details", async ({
  page,
  demoApi,
}) => {
  const result = (await (
    await demoApi.request("/api/orders?company=demo-company")
  ).json()) as { orders: { id: string; number: number }[] };
  await page.goto("/");
  const board = page.getByRole("region", { name: "Company process board" });
  const orders = board.getByRole("region", { name: "Orders", exact: true });
  await expect(orders).toBeVisible();
  await expect(board.getByRole("region").first()).toHaveAttribute(
    "aria-label",
    "Orders",
  );
  await expect(
    page.getByText(
      "Sales / dispatch are not recorded yet. Orders do not reserve or deduct stock yet.",
    ),
  ).toBeVisible();
  const link = orders.getByRole("link").first();
  await expect(link).toHaveAttribute("href", /\/orders\?task=detail/);
  await link.click();
  await expect(page).toHaveURL(/\/orders\?task=detail/);
  await expect(page.locator('[data-work-page="order-details"]')).toBeVisible();
  expect(result.orders.length).toBeGreaterThan(0);
});

test("creates an order with two lines in the entered order", async ({
  page,
}) => {
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  await form
    .getByRole("combobox", { name: "Denier / quality", exact: true })
    .first()
    .click();
  await page.getByRole("option", { name: "150/48", exact: true }).click();
  await form
    .getByRole("combobox", { name: "Color (optional)", exact: true })
    .first()
    .click();
  await page
    .getByRole("option", { name: /Maroon/ })
    .first()
    .click();
  await form.getByLabel("Target kg (approx.)").first().fill("100");
  await form.getByLabel("Target cones").first().fill("60");
  await form.getByRole("button", { name: "Add line" }).click();
  await form
    .getByRole("combobox", { name: "Denier / quality", exact: true })
    .nth(1)
    .click();
  await page.getByRole("option", { name: "75/36", exact: true }).click();
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  await expect(form).toHaveCount(0);
  const detail = page.locator('[data-work-page="order-details"]');
  await expect(detail.locator(".job-batch").nth(0)).toContainText("150/48");
  await expect(detail.locator(".job-batch").nth(0)).toContainText("60 cones");
  await expect(detail.locator(".job-batch").nth(1)).toContainText("75/36");
  await expect(detail.locator(".job-batch").nth(1)).toContainText(
    "Undyed / Raw",
  );
});

test("uncertain order save resolves without another post", async ({
  page,
  demoApi,
}) => {
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  await form.getByRole("combobox", { name: "Denier / quality" }).click();
  await page.getByRole("option", { name: "150/48", exact: true }).click();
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

test("stock-only staff cannot access orders", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const { user } = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...user,
          role: "staff",
          workRole: {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Stock viewer",
            permissions: ["stock.view"],
            allWorkPermissions: false,
            version: 1,
          },
        },
      },
    }),
  );
  await page.goto("/");
  if (isMobile)
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  await expect(
    page.getByRole("link", { name: "Orders", exact: true }),
  ).toHaveCount(0);
  await page.goto("/orders");
  await expect(page).not.toHaveURL(/\/orders/);
  await expect(
    page.getByRole("heading", { name: "Orders", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^ORD-/ })).toHaveCount(0);
});

test("edit conflict reloads, then history restores and recycle bin restores the order", async ({
  page,
  demoApi,
}) => {
  const result = (await (
    await demoApi.request("/api/orders?company=demo-company")
  ).json()) as { orders: { id: string; number: number }[] };
  const order = result.orders.find((item) => item.number === 1);
  expect(order).toBeDefined();
  if (!order) return;
  await page.goto(`/orders?task=detail:${order.id}`);
  const detail = page.locator('[data-work-page="order-details"]');
  await detail.getByRole("button", { name: "Edit order" }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await form.getByLabel("Notes", { exact: true }).fill("Changed in test");
  await page.route(
    `**/api/orders/${order.id}`,
    async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      await route.fulfill({
        status: 409,
        json: { error: "order_revision_conflict" },
      });
    },
    { times: 1 },
  );
  await form.getByRole("button", { name: "Save changes" }).click();
  await form.getByRole("button", { name: "Reload order" }).click();
  await expect(form.getByLabel("Notes", { exact: true })).toHaveValue("");
  await form.getByLabel("Notes", { exact: true }).fill("Changed in test");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "History", exact: true }).click();
  const history = page.locator('[data-work-page="order-history"]');
  const edited = history.locator("section").filter({
    has: page.getByRole("heading", { name: "Version 2 · Edited · Current" }),
  });
  await edited.getByRole("button", { name: "View details" }).click();
  await expect(edited.locator(".history-diff-after")).toContainText(
    "Changed in test",
  );
  await edited.getByRole("button", { name: "Stacked", exact: true }).click();
  await expect(
    edited.getByRole("button", { name: "Stacked", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await edited
    .getByRole("button", { name: "Side by side", exact: true })
    .click();
  await expect(
    edited.getByRole("button", { name: "Side by side", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const created = history.locator("section").filter({
    has: page.getByRole("heading", { name: "Version 1 · Created" }),
  });
  await created.getByRole("button", { name: "View details" }).click();
  await expect(
    created.getByRole("group", { name: "Comparison layout" }),
  ).toHaveCount(0);
  await created.getByRole("button", { name: "Restore this version" }).click();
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
  await page.goto("/recycle-bin");
  await page
    .getByRole("searchbox", { name: "Search deleted records" })
    .fill(`ORD-${order.number}`);
  const row = page.locator(
    ".receipt-card:visible, .data-table tbody tr:visible",
  );
  await expect(row).toContainText(`ORD-${order.number}`);
  await row.getByRole("button", { name: /^Restore / }).click();
  await expect(row).toHaveCount(0);
  await page.goto("/orders");
  await expect(
    page
      .getByRole("button", { name: new RegExp(`^ORD-${order.number}`) })
      .first(),
  ).toBeVisible();
});

test("Home Move confirms an order status change", async ({ page, demoApi }) => {
  await page.goto("/");
  const orders = page.getByRole("region", { name: "Orders", exact: true });
  const card = orders
    .locator('[class*="card"]')
    .filter({ hasText: "ORD-1" })
    .first();
  await card.getByRole("button", { name: /Move/ }).click();
  const task = page.locator('[data-work-page="overview-order-status"]');
  await expect(task).toBeVisible();
  await task.getByRole("button", { name: "Mark in progress" }).click();
  await expect(
    task.getByRole("button", { name: "Confirm mark in progress" }),
  ).toBeVisible();
  await task.getByRole("button", { name: "Confirm mark in progress" }).click();
  await expect(task).toBeHidden();
  const result = (await (
    await demoApi.request("/api/orders?company=demo-company")
  ).json()) as { orders: { number: number; status: string }[] };
  expect(result.orders.find((order) => order.number === 1)?.status).toBe(
    "in_progress",
  );
});

test("due date validation focuses the field and duplicate warning is shown", async ({
  page,
  demoApi,
  isMobile,
}) => {
  test.skip(
    isMobile,
    "Phone date fields use the calendar instead of text entry.",
  );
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
  await form.getByRole("combobox", { name: "Color (optional)" }).click();
  await page
    .getByRole("option", { name: /Maroon/ })
    .first()
    .click();
  const date = order.date.split("-").reverse().join("/");
  await form.getByLabel("Order date", { exact: true }).fill(date);
  const due = form.getByRole("textbox", {
    name: "Due / Delivery date (optional)",
  });
  await due.fill("01/01/2000");
  await form.getByRole("button", { name: "Save order" }).click();
  await expect(
    form.getByText("Delivery date cannot be earlier than the order date."),
  ).toBeVisible();
  await expect(due).toBeFocused();
  await expect(form.getByText(/Possible duplicate: ORD-1/)).toBeVisible();
  await form
    .getByRole("button", { name: "Clear due / delivery date (optional)" })
    .click();
  await expect(due).toHaveValue("");
  await expect(
    form.getByText("Delivery date cannot be earlier than the order date."),
  ).toHaveCount(0);
  await form.getByRole("button", { name: "Save order" }).click();
  await expect(page.locator('[data-work-page="order-details"]')).toBeVisible();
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
  await form.getByRole("combobox", { name: "Denier / quality" }).click();
  await page.getByRole("option", { name: "150/48", exact: true }).click();
  await form.getByRole("button", { name: /^Choose order date,/ }).click();
  await page
    .getByRole("dialog", { name: "Choose order date" })
    .getByRole("button", { name: "Tomorrow" })
    .click();
  await form
    .getByRole("button", { name: /^Choose due \/ delivery date/ })
    .click();
  await page
    .getByRole("dialog", { name: "Choose due / delivery date (optional)" })
    .getByRole("button", { name: "Today", exact: true })
    .click();
  await form.getByRole("button", { name: "Save order" }).click();
  const due = form.getByRole("textbox", {
    name: "Due / Delivery date (optional)",
  });
  await expect(due).toBeFocused();
  await expect(
    form.getByText("Delivery date cannot be earlier than the order date."),
  ).toBeVisible();
  await due.click();
  await page
    .getByRole("dialog", { name: "Choose due / delivery date (optional)" })
    .getByRole("button", { name: "Clear date" })
    .click();
  await expect(due).toHaveValue("");
  await expect(
    form.getByText("Delivery date cannot be earlier than the order date."),
  ).toHaveCount(0);
  await form.getByRole("button", { name: "Save order" }).click();
  await expect(page.locator('[data-work-page="order-details"]')).toBeVisible();
});

test("party defaults and color choices follow the selected party", async ({
  page,
  demoApi,
}) => {
  const parties = (await (
    await demoApi.request("/api/masters/party")
  ).json()) as { records: Array<Record<string, unknown>> };
  const selected = parties.records.find((record) => record.id === "demo-owner");
  const other = parties.records.find(
    (record) => record.id !== "demo-owner" && record.name !== "in-house",
  );
  expect(selected).toBeDefined();
  expect(other).toBeDefined();
  if (!selected || !other) return;
  const update = await demoApi.request("/api/masters/party/demo-owner", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...selected,
      locations: [
        {
          id: "test-location",
          name: "Default warehouse",
          address: "Test address",
          isDefault: true,
        },
      ],
    }),
  });
  expect(update.status).toBe(200);
  for (const color of [
    { name: "General test color", partyId: null },
    { name: "Other test color", partyId: other.id },
  ]) {
    const response = await demoApi.request("/api/masters/color", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "color",
        ...color,
        code: "",
        notes: "",
        isDark: false,
        recipes: [],
      }),
    });
    expect(response.status).toBe(201);
  }
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  await expect(
    form.getByRole("combobox", { name: "Delivery location" }),
  ).toHaveValue("Default warehouse");
  const color = form.getByRole("combobox", { name: "Color (optional)" });
  await color.click();
  const options = page.getByRole("option");
  const names = await options.allTextContents();
  expect(names.findIndex((name) => name.includes("Maroon"))).toBeLessThan(
    names.findIndex((name) => name.includes("General test color")),
  );
  expect(
    names.findIndex((name) => name.includes("General test color")),
  ).toBeLessThan(names.findIndex((name) => name.includes("Other test color")));
  await expect(options.filter({ hasText: "Other test color" })).toContainText(
    String(other.name),
  );
  await color.fill("New linked shade");
  await page.getByRole("option", { name: /New linked shade/ }).click();
  await expect(color).toHaveValue("New linked shade");
  const colors = (await (
    await demoApi.request("/api/masters/color")
  ).json()) as { records: Array<{ name: string; partyId: string | null }> };
  expect(
    colors.records.find((record) => record.name === "New linked shade")
      ?.partyId,
  ).toBe("demo-owner");
});
