import {
  expect,
  newOrder,
  pickOrderField,
  registerRows,
  searchAndSettle,
  test,
} from "./fixtures/app";
import type { Locator, Page } from "@playwright/test";
import { closeFilterSheet } from "./fixtures/filter-sheet";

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

const orderRows = (form: Locator) => form.locator("[data-order-row]");

const savedOrders = async (sampleApi: {
  request: (path: string) => Response | Promise<Response>;
}) =>
  (
    (await (
      await sampleApi.request("/api/orders?company=test-company&sort=number")
    ).json()) as {
      orders: {
        id: string;
        orderNo: string;
        number: number;
        denier: string;
        targetCones: number | null;
        targetKg: number | null;
        jobWorkerName: string | null;
      }[];
    }
  ).orders;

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
  if (isMobile) await expect(form.locator(".page-title")).toBeFocused();
  // Its number in the heading, date and party first, then one empty row.
  await expect(form.getByRole("heading").first()).toContainText("ORD-5");
  await expect(orderRows(form)).toHaveCount(1);
  await expect(form.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  if (!isMobile)
    expect(await form.locator("thead th").allTextContents()).toEqual([
      "Sr.",
      "Denier / quality",
      "Color",
      "Cones",
      "Rough weight",
      "Job worker",
      "Actions",
    ]);
  const labels = await form.locator("form label").allTextContents();
  expect(labels.map((label) => label.replace(/\W+$/, "").trim())).toEqual([
    "Order date",
    "Party",
    "Address",
    "Denier / quality",
    "Color",
    ...(isMobile ? ["Cones", "Rough weight"] : []),
    "Job worker",
  ]);

  // An empty form names the first problem and marks its field.
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  await expect(
    page.locator(".toast-slot", { hasText: "Choose a party" }),
  ).toBeVisible();

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test("order settings gear changes numbering shown in New order", async ({
  page,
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
  await expect(form.getByRole("heading").first()).toContainText("SO-10/26");
});

test("a new order is saved by itself, marks a wrong weight and opens", async ({
  page,
}) => {
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await pickOrderField(page, form, "Party", /Shah Textiles/);
  await pickOrderField(page, form, "Denier / quality", "150/48");
  await pickOrderField(page, form, "Color", /Maroon/);
  await form.getByLabel("Cones", { exact: true }).fill("60");
  const weight = form.getByLabel("Rough weight", { exact: true });
  await weight.fill("0");
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText: "Enter a valid rough weight above zero",
    }),
  ).toBeVisible();
  await expect(weight).toHaveAttribute("aria-invalid", "true");
  await weight.fill("100");
  await expect(weight).not.toHaveAttribute("aria-invalid", "true");
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(
    page.locator(".toast-slot", { hasText: "ORD-5 saved" }),
  ).toBeVisible();
  await expect(page.locator('[data-work-page="order-details"]')).toContainText(
    "Maroon",
  );
});

test("each row is saved as an order of its own, and an empty one is ignored", async ({
  page,
  sampleApi,
}) => {
  const form = await newOrder(page, "60");
  await pickOrderField(page, form, "Job worker", "Surat Dye Works");
  await form.getByRole("button", { name: "Add row", exact: true }).click();
  await expect(orderRows(form)).toHaveCount(2);
  // The caret waits on the new denier, and only the job worker is copied.
  await expect(
    form.getByRole("combobox", { name: "Denier / quality, row 2" }),
  ).toBeFocused();
  const worker = form.getByRole("combobox", { name: "Job worker, row 2" });
  await expect(worker).toHaveValue("Surat Dye Works");
  await expect(form.getByLabel("Cones, row 2", { exact: true })).toHaveValue(
    "",
  );
  // An empty row takes no number.
  const heading = form.getByRole("heading").first();
  await expect(heading).not.toContainText("ORD-6");

  await pickOrderField(page, form, "Denier / quality, row 2", "75/36");
  await form.getByRole("button", { name: "Add row", exact: true }).click();
  await pickOrderField(page, form, "Denier / quality, row 3", "150/48");
  await pickOrderField(page, form, "Color, row 3", /Maroon/);
  await form.getByLabel("Rough weight, row 3", { exact: true }).fill("12.5");
  await form.getByRole("button", { name: "Add row", exact: true }).click();
  await expect(orderRows(form)).toHaveCount(4);
  await expect(heading).toContainText("ORD-5 to ORD-7");

  await form.getByRole("button", { name: "Save orders", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(
    page.locator(".toast-slot", { hasText: "3 orders saved" }),
  ).toContainText("ORD-5 to ORD-7");
  // The list, with a line for each one.
  await expect(page).toHaveURL(/\/orders$/);
  for (const number of ["ORD-5", "ORD-6", "ORD-7"])
    await expect(
      page.getByRole("button", { name: new RegExp(`^Details for ${number} `) }),
    ).toBeVisible();
  const listed = await page
    .getByRole("button", { name: /^Details for ORD-[567] / })
    .allTextContents();
  expect(listed.map((text) => text.slice(0, 5))).toEqual([
    "ORD-7",
    "ORD-6",
    "ORD-5",
  ]);
  const made = (await savedOrders(sampleApi))
    .filter((order) => order.number > 4)
    .sort((a, b) => a.number - b.number);
  expect(
    made.map((order) => [
      order.orderNo,
      order.denier,
      order.targetCones,
      order.targetKg,
      order.jobWorkerName,
    ]),
  ).toEqual([
    ["ORD-5", "150/48", 60, null, "Surat Dye Works"],
    ["ORD-6", "75/36", null, null, "Surat Dye Works"],
    ["ORD-7", "150/48", null, 12.5, "Surat Dye Works"],
  ]);
});

test("a wrong row is named and marked, and a removed one can come back", async ({
  page,
}) => {
  const form = await newOrder(page, "60");
  await form.getByRole("button", { name: "Add row", exact: true }).click();
  const cones = form.getByLabel("Cones, row 2", { exact: true });
  await cones.fill("0");
  await form.getByRole("button", { name: "Save orders", exact: true }).click();
  const denier = form.getByRole("combobox", {
    name: "Denier / quality, row 2",
  });
  await expect(denier).toHaveAttribute("aria-invalid", "true");
  await expect(denier).toBeFocused();
  await expect(cones).toHaveAttribute("aria-invalid", "true");
  await expect(
    form.getByRole("combobox", { name: "Denier / quality, row 1" }),
  ).not.toHaveAttribute("aria-invalid", "true");
  await expect(
    page.locator(".toast-slot", {
      hasText: "Row 2: Choose a denier or quality",
    }),
  ).toBeVisible();

  await form.getByRole("button", { name: "Remove row 1" }).click();
  await expect(orderRows(form)).toHaveCount(1);
  await expect(form.getByLabel("Cones", { exact: true })).toHaveValue("0");
  await expect(form.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(form.getByLabel("Cones, row 1", { exact: true })).toHaveValue(
    "60",
  );
  await expect(cones).toHaveValue("0");
});

test("the same yarn twice in the form is noticed and never blocks", async ({
  page,
}) => {
  const form = await newOrder(page);
  await form.getByRole("button", { name: "Add row", exact: true }).click();
  await pickOrderField(page, form, "Denier / quality, row 2", "150/48");
  const notice = form.getByText("Row 2: same yarn as row 1.");
  await expect(notice).toBeVisible();
  await pickOrderField(page, form, "Color, row 2", /Maroon/);
  await expect(notice).toHaveCount(0);
  await pickOrderField(page, form, "Color, row 1", /Maroon/);
  await expect(notice).toBeVisible();
  await form.getByRole("button", { name: "Save orders", exact: true }).click();
  await expect(
    page.locator(".toast-slot", { hasText: "2 orders saved" }),
  ).toBeVisible();
});

test("Enter in the last field adds a row", async ({ page }) => {
  const form = await newOrder(page, "60");
  await form.getByLabel("Rough weight", { exact: true }).focus();
  await page.keyboard.press("Enter");
  const worker = form.getByRole("combobox", {
    name: "Job worker",
    exact: true,
  });
  await expect(worker).toBeFocused();
  // Its list may be open: the first Enter then only closes it.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(
    form.getByRole("combobox", { name: "Denier / quality, row 2" }),
  ).toBeFocused();
});

test("an order without a quantity reads well in its list, view and picker, and is edited as one row", async ({
  page,
  sampleApi,
}) => {
  const form = await newOrder(page);
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  const detail = page.locator('[data-work-page="order-details"]');
  await expect(detail).toBeVisible();
  const figures = detail.getByLabel("Order figures");
  await expect(figures).toContainText(/Ordered\s*-/);
  await expect(figures).toContainText(/Left\s*-/);
  await expect(detail).toContainText("Not sent");
  await expect(detail).not.toContainText(/NaN|undefined|null/);

  await openOrderAction(page, detail, "Edit order");
  await expect(orderRows(form)).toHaveCount(1);
  await expect(form.getByRole("button", { name: "Add row" })).toHaveCount(0);
  await expect(form.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await expect(form.getByLabel("Note", { exact: true })).toBeVisible();
  const cones = form.getByLabel("Cones", { exact: true });
  await cones.fill("25");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(figures).toContainText(/Ordered\s*25/);
  await openOrderAction(page, detail, "Edit order");
  await cones.fill("");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(figures).toContainText(/Ordered\s*-/);

  await page.goto("/orders");
  const row = registerRows(page).filter({ hasText: "ORD-5" });
  await expect(row).toContainText("-");
  await expect(row).not.toContainText(/NaN|\b0\b|undefined/);
  const made = (await savedOrders(sampleApi)).find(
    (order) => order.orderNo === "ORD-5",
  );
  // Job work starts with no cones typed, and a delivery never finishes it alone.
  await page.goto(`/challans?task=new&type=job_work&rows=${made?.id}`);
  const send = page.locator('[data-work-page="job-work-form"]');
  await expect(send).toContainText("ORD-5");
  await expect(send.locator('[data-dc-field="cones"]')).toHaveValue("");
  await expect(send).not.toContainText(/NaN|undefined|null/);
  await page.goto(`/challans?task=new&type=delivery&rows=${made?.id}`);
  const lot = page.locator('[data-work-page="challan-form"] .dc-group-card');
  await expect(lot).toContainText("ORD-5");
  await lot.locator('[data-dc-field="cones"]').fill("25");
  await lot.locator('[data-dc-field="grossKg"]').fill("50");
  await expect(lot).toContainText(/25 cones · 50(\.0+)? kg/);
  await expect(lot).not.toContainText(/NaN|undefined|null/);
  await expect(lot.getByRole("switch")).not.toBeChecked();
});

test("an order without a quantity is sent, returned and delivered, and the challan asks whether it is complete", async ({
  page,
  sampleApi,
}) => {
  const post = async (path: string, body: unknown) => {
    const response = await sampleApi.request(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": crypto.randomUUID(),
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify(body),
    });
    expect(response.ok, await response.clone().text()).toBe(true);
    return (await response.json()) as unknown;
  };
  const made = (await post("/api/orders", {
    companyId: "test-company",
    date: "2026-12-20",
    orders: [
      {
        partyId: "test-owner",
        deliveryLocationId: null,
        denier: "150/48",
        colorId: null,
        jobWorkerId: "test-worker",
        targetKg: null,
        targetCones: null,
        notes: null,
      },
    ],
  })) as { orders: { id: string; orderNo: string }[] };
  const { id = "", orderNo = "" } = made.orders[0] ?? {};
  const read = async () =>
    (await (
      await sampleApi.request(`/api/orders/${id}?company=test-company`)
    ).json()) as {
      order: { status: string; stage: string };
      linkedRecords: { id: string }[];
    };

  await page.goto(`/challans?task=new&type=job_work&rows=${id}`);
  const send = page.locator('[data-work-page="job-work-form"]');
  await send.locator('[data-dc-field="cones"]').fill("40");
  await send.locator('[data-dc-field="grossKg"]').fill("45");
  await send.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(send).toHaveCount(0);
  const sent = await read();
  expect(sent.order.stage).toBe("at_worker");
  const record = (await (
    await sampleApi.request(
      `/api/job-work/records/${sent.linkedRecords[0]?.id}?company=test-company`,
    )
  ).json()) as { lotStates: { id: string }[] };
  await post(
    `/api/job-work/lots/${record.lotStates[0]?.id}/returns?company=test-company`,
    {
      date: "2026-12-23",
      cones: 40,
      kg: null,
      rejectedCones: 0,
      rejectedKg: 0,
      rest: "close",
    },
  );
  expect((await read()).order.stage).toBe("ready");

  await page.goto("/challans?task=new&type=delivery");
  const challan = page.locator('[data-work-page="challan-form"]');
  await pickOrderField(page, challan, "Party", /Shah Textiles/);
  const choice = challan.locator(".dc-ready-item", { hasText: orderNo });
  await expect(choice).toContainText("Ready · 40 of 40 cones ready");
  await choice.click();
  const lot = challan.locator(".dc-group-card", { hasText: orderNo });
  await lot.locator('[data-dc-field="grossKg"]').fill("42");
  await expect(lot).toContainText(
    "Sent 40, delivering 40. Complete this order?",
  );
  const finish = lot.getByRole("switch", { name: "Order completed" });
  await expect(finish).not.toBeChecked();
  await finish.click();
  await challan
    .getByRole("button", { name: "Save challan", exact: true })
    .click();
  await expect(challan).toHaveCount(0);
  expect((await read()).order.status).toBe("completed");
});

test("Home shows Not sent column with Send links", async ({ page }) => {
  await page.goto("/");
  const toSend = page.getByRole("region", { name: "Not sent" });
  await expect(toSend).toBeVisible();
  await expect(
    toSend.getByRole("link", { name: "Send" }).first(),
  ).toHaveAttribute("href", /\/challans\?task=new&type=job_work&rows=/);
});

test("uncertain save of three orders resolves without another post", async ({
  page,
  sampleApi,
}) => {
  const before = (await savedOrders(sampleApi)).length;
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await pickOrderField(page, form, "Party", /Shah Textiles/);
  await pickOrderField(page, form, "Denier / quality", "150/48");
  for (const row of ["row 2", "row 3"]) {
    await form.getByRole("button", { name: "Add row", exact: true }).click();
    await pickOrderField(page, form, `Denier / quality, ${row}`, "75/36");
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
  await form.getByRole("button", { name: "Save orders", exact: true }).click();
  await expect(
    form.getByRole("button", { name: "Check save status" }),
  ).toBeVisible();
  await form.getByRole("button", { name: "Check save status" }).click();
  await expect(form).toBeHidden();
  await expect(
    page.locator(".toast-slot", { hasText: "3 orders saved" }),
  ).toBeVisible();
  expect(posts).toBe(1);
  expect(checks).toBe(2);
  // Three were sent, and three are there.
  expect((await savedOrders(sampleApi)).length).toBe(before + 3);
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
  const missing = page.locator('[data-work-page="record-unavailable"]');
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
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(target);
  await picker.getByRole("button", { name: dayLabel, exact: true }).click();
}

test("a possible duplicate is shown and the order can still be saved", async ({
  page,
  sampleApi,
}) => {
  const result = (await (
    await sampleApi.request("/api/orders?company=test-company")
  ).json()) as { orders: { orderNo: string; number: number; date: string }[] };
  const order = result.orders.find((item) => item.number === 1);
  expect(order).toBeDefined();
  if (!order) return;
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await pickOrderField(page, form, "Party", /Shah Textiles/);
  await pickOrderField(page, form, "Denier / quality", "150/48");
  await pickOrderField(page, form, "Color", /Maroon/);
  await pickDate(page, form, "Order date", order.date);
  await expect(
    form.getByText(new RegExp(`Possible duplicate.*${order.orderNo}`)),
  ).toBeVisible();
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
  const addr = form.getByRole("combobox", { name: "Address", exact: true });
  // Disabled until a party is chosen.
  await expect(addr).toBeDisabled();

  // A party with two addresses starts on its first.
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  await expect(addr).toBeEnabled();
  await expect(addr).toHaveValue("Address one");

  // Another party brings its own.
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
  await page
    .getByRole("option", { name: new RegExp(String(single.name)) })
    .click();
  await expect(addr).toHaveValue("Only address");

  // Switching back follows the party again.
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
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
      ".data-table tbody tr[data-index], .receipt-card:not(.register-loading-card)",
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
  await chooseRowAction(`Cancel ${num}`);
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
