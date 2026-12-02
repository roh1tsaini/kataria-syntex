import {
  test,
  expect,
  newReceipt,
  openReceiptAction,
  openReceiptDetail,
  openReceiptEdit,
  openReceiptHistory,
  receiptDetailPage,
  receiptRows,
  searchAndSettle,
} from "./fixtures/app";
import type { Page } from "@playwright/test";

/** Raw material keeps its secondary page actions in one "More" menu. */
async function openRawAction(page: Page, name: string) {
  await page
    .getByRole("button", { name: "More raw material actions", exact: true })
    .click();
  // Wide layouts open a menu; phone opens a sheet of buttons.
  await page
    .getByRole("menuitem", { name, exact: true })
    .or(
      page
        .getByRole("dialog", { name: "More raw material actions", exact: true })
        .getByRole("button", { name, exact: true }),
    )
    .click();
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: receipt create, edit, history restore, cancel delete, delete and bin restore`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    const form = await newReceipt(page);
    await form
      .getByRole("button", { name: "Save receipt", exact: true })
      .click();
    await expect(form).toBeHidden();
    const search = page.getByRole("searchbox", {
      name: "Search raw material entries",
    });
    const row = await searchAndSettle(
      page,
      search,
      receiptRows(page),
      "E2E-LOT",
    );
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("12.345");
    await openReceiptEdit(page, row);
    const edit = page.locator(`[data-work-page="receipt"]`);
    const detail = receiptDetailPage(page);
    await expect(edit.getByLabel("Net weight", { exact: false })).toHaveValue(
      "12.345",
    );
    await edit.getByLabel("Net weight", { exact: false }).fill("15.125");
    await edit
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(edit).toBeHidden();
    // A saved edit returns to the detail page it was opened from.
    await expect(detail).toBeVisible();
    await expect(detail).toContainText("15.125");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(detail).toBeHidden();
    await expect(row).toContainText("15.125");
    await openReceiptHistory(page, row);
    const history = page.locator(`[data-work-page="receipt-history"]`);
    const previous = history.getByRole("listitem").filter({
      has: page.getByText("Version 1", { exact: true }),
    });
    await previous.getByRole("button", { name: "Show details" }).click();
    await previous
      .getByRole("button", { name: "Restore version 1", exact: true })
      .click();
    const restoreConfirm = page.getByRole("alertdialog", {
      name: "Restore version 1?",
    });
    await restoreConfirm.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(row).toContainText("15.125");
    await openReceiptHistory(page, row);
    await previous.getByRole("button", { name: "Show details" }).click();
    await previous
      .getByRole("button", { name: "Restore version 1", exact: true })
      .click();
    await restoreConfirm
      .getByRole("button", { name: "Restore version", exact: true })
      .click();
    await expect(
      history
        .getByRole("listitem")
        .filter({
          has: page.getByText("Version 3", { exact: true }),
        })
        .getByText("Current", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(row).toContainText("12.345");
    await openReceiptDetail(page, row);
    await openReceiptAction(page, "Edit receipt");
    await edit
      .getByRole("button", { name: "Delete entry", exact: true })
      .click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(edit).toBeVisible();
    // The detail page carries the same confirmed delete on its own.
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(detail).toBeVisible();
    await detail
      .getByRole("button", { name: "Delete receipt", exact: true })
      .click();
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(detail).toBeVisible();
    await detail
      .getByRole("button", { name: "Delete receipt", exact: true })
      .click();
    await confirm.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(detail).toBeHidden();
    await expect(row).toHaveCount(0);
    await page.goto("/recycle-bin");
    const recycled = await searchAndSettle(
      page,
      page.getByRole("searchbox", { name: "Search deleted records" }),
      receiptRows(page),
      "E2E-LOT",
    );
    await expect(recycled).toHaveCount(1);
    await recycled.getByRole("button", { name: /^Restore / }).click();
    await expect(recycled).toHaveCount(0);
    await page.goto("/raw-material");
    const restored = await searchAndSettle(
      page,
      page.getByRole("searchbox"),
      receiptRows(page),
      "E2E-LOT",
    );
    await expect(restored).toHaveCount(1);
    await expect(restored).toContainText("12.345");
  });
}

test("validation blocks invalid entered weights and gross-below-net submissions; units preserve kg", async ({
  page,
}) => {
  const form = await newReceipt(page);
  let writes = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith("/api/raw-material")
    )
      writes++;
  });
  const save = form.getByRole("button", { name: "Save receipt", exact: true });
  for (const weight of ["0", "-1", "0.0009", "not a number"]) {
    await form.getByLabel("Net weight", { exact: false }).fill(weight);
    await save.click();
    await expect(
      form.getByLabel("Net weight", { exact: false }),
    ).toHaveAttribute("aria-invalid", "true");
  }
  await form.getByLabel("Net weight", { exact: false }).fill("12.345");
  await form.getByLabel("Gross weight", { exact: false }).fill("12");
  await save.click();
  await expect(
    form.getByText("Gross can't be below net.", { exact: true }),
  ).toBeVisible();
  expect(writes).toBe(0);
  await form.getByLabel("Gross weight", { exact: false }).fill("13");
  await form
    .getByRole("group", { name: "Weight unit", exact: true })
    .getByRole("button", { name: "g", exact: true })
    .click();
  await expect(form.getByLabel("Net weight", { exact: false })).toHaveValue(
    "12345",
  );
  const saved = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      request.url().endsWith("/api/raw-material"),
  );
  await save.click();
  expect((await saved).postDataJSON()).toMatchObject({
    netKg: 12.345,
    grossKg: 13,
    ownerId: "demo-company",
  });
  await expect(form).toBeHidden();
  expect(writes).toBe(1);

  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const unit = form.getByRole("group", { name: "Weight unit", exact: true });
  await expect(
    unit.getByRole("button", { name: "g", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const sender = form.getByRole("combobox", { name: "Sender", exact: true });
  await expect(sender).toHaveValue("");
  await form
    .getByRole("button", { name: "Show sender options", exact: true })
    .click();
  await expect(
    page.getByRole("option").filter({ hasNotText: "No sender" }).first(),
  ).toContainText("Shreeji Yarns");
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: incoming net is calculated only when both gross and tare are entered`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    const form = await newReceipt(page);
    const net = form.getByLabel("Net weight", { exact: false });
    await net.fill("");
    await form.getByLabel("Gross weight", { exact: false }).fill("13");
    await expect(net).toHaveValue("");

    await form.getByLabel("Tare weight", { exact: false }).fill("0");
    await expect(net).toHaveValue("13");
    // The calculated value reads as a result, not an editable field.
    await expect(net).toHaveAttribute("readonly", "");
    await expect(net).toHaveAttribute("data-readonly", "");

    const saved = page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        request.url().endsWith("/api/raw-material"),
    );
    await form
      .getByRole("button", { name: "Save receipt", exact: true })
      .click();
    expect((await saved).postDataJSON()).toMatchObject({
      netKg: 13,
      grossKg: 13,
      tareKg: 0,
    });
    await expect(form).toBeHidden();
  });
}

test("senderless receipts keep notes through create, reload, edit and history restore", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = page.locator(`[data-work-page="receipt"]`);
  await expect(
    form.getByRole("combobox", { name: "Sender", exact: true }),
  ).toBeVisible();
  const net = form.getByLabel("Net weight", { exact: false });
  await net.fill("8.5");
  await net.blur();
  await form.getByRole("button", { name: "More details", exact: true }).click();
  await form.getByLabel("Notes", { exact: true }).fill("SENDERLESS-REF-7Q9");

  const savedRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      request.url().endsWith("/api/raw-material"),
  );
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  expect((await savedRequest).postDataJSON()).toMatchObject({
    supplierId: null,
    netKg: 8.5,
    notes: "SENDERLESS-REF-7Q9",
  });
  await expect(form).toBeHidden();

  await page.reload();
  const row = await searchAndSettle(
    page,
    page.getByRole("searchbox", { name: "Search raw material entries" }),
    receiptRows(page),
    "SENDERLESS-REF-7Q9",
  );
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("No sender recorded");
  await expect(row).toContainText("SENDERLESS-REF-7Q9");
  await openReceiptEdit(page, row);

  const edit = page.locator(`[data-work-page="receipt"]`);
  await expect(edit.getByLabel("Notes", { exact: true })).toHaveValue(
    "SENDERLESS-REF-7Q9",
  );
  await edit
    .getByLabel("Notes", { exact: true })
    .fill("Manual reference SENDERLESS-REF-7Q9");
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(edit).toBeHidden();
  await expect(receiptDetailPage(page)).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(row).toContainText("Manual reference SENDERLESS-REF-7Q9");
  await openReceiptHistory(page, row);

  const history = page.locator('[data-work-page="receipt-history"]');
  const previous = history.getByRole("listitem").filter({
    has: page.getByText("Version 1", { exact: true }),
  });
  await previous.getByRole("button", { name: "Show details" }).click();
  await previous
    .getByRole("button", { name: "Restore version 1", exact: true })
    .click();
  const confirmation = page.getByRole("alertdialog", {
    name: "Restore version 1?",
  });
  await confirmation
    .getByRole("button", { name: "Restore version", exact: true })
    .click();
  await expect(
    history
      .getByRole("listitem")
      .filter({
        has: page.getByText("Version 3", { exact: true }),
      })
      .getByText("Current", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(row).toContainText("SENDERLESS-REF-7Q9");
});

test("an uncertain save preserves the draft and explicitly retries the original reference", async ({
  page,
}) => {
  const form = await newReceipt(page);
  const writes: {
    id: string | undefined;
    createdAt: string | undefined;
    body: string | null;
  }[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/raw-material"
    ) {
      const headers = request.headers();
      writes.push({
        id: headers["x-operation-id"],
        createdAt: headers["x-operation-created-at"],
        body: request.postData(),
      });
    }
  });
  await page.route(
    "**/api/raw-material",
    async (route) =>
      route.fulfill({ status: 500, json: { error: "internal_server_error" } }),
    { times: 1 },
  );
  const save = form.getByRole("button", { name: "Save receipt", exact: true });
  await save.click();
  await expect(
    form.getByText(
      "Save not confirmed. Check its status before trying again.",
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  await expect(form.getByLabel("Net weight", { exact: false })).toHaveValue(
    "12.345",
  );
  await expect(form.getByLabel("Lot number", { exact: false })).toHaveValue(
    "E2E-LOT",
  );
  expect(writes).toHaveLength(1);
  await form
    .getByRole("button", { name: "Retry original save", exact: true })
    .click();
  await expect(form).toBeHidden();
  expect(writes).toHaveLength(2);
  expect(writes[0]?.id).toBeTruthy();
  expect(writes[0]?.createdAt).toBeTruthy();
  expect(writes[1]).toEqual(writes[0]);
  const row = await searchAndSettle(
    page,
    page.getByRole("searchbox"),
    receiptRows(page),
    "E2E-LOT",
  );
  await expect(row).toHaveCount(1);
});

test("a pending save disables repeat submission and dismissal", async ({
  page,
}) => {
  const form = await newReceipt(page);
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  let writes = 0;
  await page.route("**/api/raw-material", async (route) => {
    writes++;
    await hold;
    await route.fallback();
  });
  try {
    await form
      .getByRole("button", { name: "Save receipt", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Back", exact: true }),
    ).toBeDisabled();
    await expect(
      form.getByLabel("Net weight", { exact: false }),
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(form).toBeVisible();
    expect(writes).toBe(1);
  } finally {
    release();
  }
  await expect(form).toBeHidden();
  const row = await searchAndSettle(
    page,
    page.getByRole("searchbox"),
    receiptRows(page),
    "E2E-LOT",
  );
  await expect(row).toHaveCount(1);
});

test("more details starts collapsed, opens for count errors or saved zero counts, and stays collapsed when empty", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  await expect(receiptRows(page).first()).toBeVisible();
  await page.getByRole("button", { name: "New receipt", exact: true }).click();

  const form = page.locator('[data-work-page="receipt"]');
  const more = form.getByRole("button", {
    name: "More details",
    exact: true,
  });
  await expect(more).toHaveAttribute("aria-expanded", "false");

  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await form.getByLabel("Bags", { exact: true }).fill("1.5");
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "false");

  let writes = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith("/api/raw-material")
    )
      writes++;
  });
  await form.getByLabel("Net weight", { exact: false }).fill("12");
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(
    form.getByText("Enter a valid non-negative whole number.", { exact: true }),
  ).toBeVisible();
  expect(writes).toBe(0);

  await form.getByLabel("Lot number", { exact: false }).fill("ZERO-COUNT-LOT");
  await form.getByLabel("Bags", { exact: true }).fill("0");
  await form.getByLabel("Cones", { exact: true }).fill("0");
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(form).toBeHidden();

  const search = page.getByRole("searchbox", {
    name: "Search raw material entries",
  });
  const zeroRow = await searchAndSettle(
    page,
    search,
    receiptRows(page),
    "ZERO-COUNT-LOT",
  );
  await expect(zeroRow).toHaveCount(1);
  await openReceiptEdit(page, zeroRow);
  await expect(
    form.getByRole("button", { name: "More details", exact: true }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(form.getByLabel("Bags", { exact: true })).toHaveValue("0");
  await expect(form.getByLabel("Cones", { exact: true })).toHaveValue("0");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(form).toBeHidden();
  // Back from the form returns to the receipt detail page, then the register.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(receiptDetailPage(page)).toBeHidden();

  // Phone has no register field to clear: its list never narrowed.
  if (!isMobile) {
    await page
      .getByRole("button", { name: "Clear search", exact: true })
      .click();
    await expect(search).toHaveValue("");
    await expect(receiptRows(page).first()).toBeVisible();
  }
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await form
    .getByRole("combobox", { name: "Sender", exact: true })
    .fill("Arihant");
  await page.getByRole("option", { name: /Arihant Textiles/ }).click();
  await form.getByLabel("Net weight", { exact: false }).fill("14.25");
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(form).toBeHidden();

  const arihant = await searchAndSettle(
    page,
    search,
    receiptRows(page),
    "Arihant",
  );
  const essentialRow = arihant.filter({ hasText: "14.25" });
  await expect(essentialRow).toHaveCount(1);
  await openReceiptEdit(page, essentialRow);
  await expect(
    form.getByRole("button", { name: "More details", exact: true }),
  ).toHaveAttribute("aria-expanded", "false");
});

test("remembered unit and sender picks are isolated per company", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await expect(receiptRows(page).first()).toBeVisible();
  await page.getByRole("button", { name: "New receipt", exact: true }).click();

  const form = page.locator('[data-work-page="receipt"]');
  await form
    .getByRole("group", { name: "Weight unit", exact: true })
    .getByRole("button", { name: "g", exact: true })
    .click();
  await form
    .getByRole("combobox", { name: "Sender", exact: true })
    .fill("Shreeji");
  await page.getByRole("option", { name: /Shreeji Yarns/ }).click();
  await form.getByLabel("Net weight", { exact: false }).fill("9500");
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(form).toBeHidden();

  if (
    (page.viewportSize()?.width ?? 0) < 768 &&
    !(await page.locator(".shell-nav-drawer").isVisible())
  ) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  }
  const trigger = page.locator(
    ".shell-nav-drawer .company-switcher:visible, .shell-sidebar .company-switcher:visible",
  );
  await trigger.click();
  await page
    .getByRole("option", { name: "Second demo company", exact: true })
    .click();
  if ((page.viewportSize()?.width ?? 0) < 768) {
    if (await page.locator(".shell-nav-drawer").isVisible())
      await page
        .getByRole("button", { name: "Close navigation", exact: true })
        .click();
  }
  await expect(receiptRows(page)).toHaveCount(1);

  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  await expect(
    form
      .getByRole("group", { name: "Weight unit", exact: true })
      .getByRole("button", { name: "kg", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    form.getByRole("combobox", { name: "Owner", exact: true }),
  ).toHaveValue("Second demo company");
  await expect(
    form.getByRole("combobox", { name: "Sender", exact: true }),
  ).toHaveValue("");
});

test("purchase references, bags x each weight, opening stock and quality stock flow", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  await expect(receiptRows(page).first()).toBeVisible();

  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = page.locator('[data-work-page="receipt"]');
  await form
    .getByRole("combobox", { name: "Sender", exact: true })
    .fill("Shreeji");
  await page.getByRole("option", { name: /Shreeji Yarns/ }).click();
  await form.getByRole("button", { name: "More details", exact: true }).click();
  await form.getByLabel("Lot number", { exact: false }).fill("WP8-MERCHANT");
  await form.getByLabel("DO no", { exact: false }).fill("DO-909");
  await form.getByLabel("Godown challan no", { exact: false }).fill("GC-77");
  await form
    .getByLabel("Supplier invoice no", { exact: false })
    .fill("INV-909");
  await form.getByLabel("Bags", { exact: true }).fill("10");
  await form.getByLabel("Each bag weight", { exact: false }).fill("42.85");
  await expect(form.getByLabel("Net weight", { exact: false })).toHaveValue(
    "428.5",
  );
  await form.getByLabel("Cones", { exact: true }).fill("120");
  await form.getByLabel("Boxes", { exact: true }).fill("6");
  await form.getByLabel("Credit note with stock (sales return)").check();
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(form).toBeHidden();

  const search = page.getByRole("searchbox", {
    name: "Search raw material entries",
  });
  const found = await searchAndSettle(
    page,
    search,
    receiptRows(page),
    "DO-909",
  );
  const row = found.filter({ hasText: "WP8-MERCHANT" });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("DO-909");
  await expect(row).toContainText("INV-909");
  await expect(row).not.toContainText("DO DO-909");
  await expect(row).toContainText("Credit note");
  await expect(row).toContainText("10 bags × 42.85 kg · 120 cones · 6 boxes");

  await openReceiptEdit(page, row);
  await expect(
    form.getByRole("button", { name: "More details", exact: true }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(form.getByLabel("DO no", { exact: false })).toHaveValue(
    "DO-909",
  );
  await expect(form.getByLabel("Boxes", { exact: true })).toHaveValue("6");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(form).toBeHidden();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(receiptDetailPage(page)).toBeHidden();

  // Phone has no register field to clear: its list never narrowed.
  if (!isMobile) {
    await page
      .getByRole("button", { name: "Clear search", exact: true })
      .click();
    await expect(search).toHaveValue("");
  }
  await openRawAction(page, "Opening stock");
  await expect(
    form.getByRole("heading", { name: "Opening stock", exact: true }),
  ).toBeVisible();
  await expect(
    form.getByRole("combobox", { name: "Sender", exact: true }),
  ).toHaveCount(0);
  await form.getByRole("button", { name: "More details", exact: true }).click();
  await form.getByLabel("Lot number", { exact: false }).fill("OPEN-001");
  await form.getByLabel("Net weight", { exact: false }).fill("650");
  await form
    .getByRole("button", { name: "Save opening stock", exact: true })
    .click();
  await expect(form).toBeHidden();

  const openRow = await searchAndSettle(
    page,
    search,
    receiptRows(page),
    "OPEN-001",
  );
  await expect(openRow).toHaveCount(1);
  await expect(openRow).toContainText("Opening stock");

  await openRawAction(page, "Stock by quality");
  const qualityPage = page.locator('[data-work-page="quality-stock"]');
  await expect(qualityPage).toBeVisible();
  await expect(qualityPage).toContainText("Stock by quality");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(qualityPage).toBeHidden();
});

test("Save & add another keeps date and sender, clears the rest, focuses net weight, and uses a fresh operation id", async ({
  page,
}) => {
  const posts: { opId: string | undefined; lot: string | null }[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/raw-material"
    ) {
      const payload = request.postDataJSON() as { lotNo?: string | null };
      posts.push({
        opId: request.headers()["x-operation-id"],
        lot: payload.lotNo ?? null,
      });
    }
  });

  const form = await newReceipt(page, "ADD-ANOTHER-1");
  await form
    .getByRole("button", { name: "Save & add another", exact: true })
    .click();

  await expect(form).toBeVisible();
  await expect(
    form.getByRole("combobox", { name: "Sender", exact: true }),
  ).toHaveValue(/Shreeji Yarns/);
  await expect(form.getByLabel("Net weight", { exact: false })).toBeFocused();
  await expect(form.getByLabel("Net weight", { exact: false })).toHaveValue("");
  await expect(
    form.getByRole("button", { name: "More details", exact: true }),
  ).toHaveAttribute("aria-expanded", "false");

  await form.getByLabel("Net weight", { exact: false }).fill("19.5");
  await form.getByRole("button", { name: "More details", exact: true }).click();
  await form.getByLabel("Lot number", { exact: false }).fill("ADD-ANOTHER-2");
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(form).toBeHidden();

  expect(posts).toHaveLength(2);
  expect(posts[0]?.opId).toBeTruthy();
  expect(posts[1]?.opId).toBeTruthy();
  expect(posts[1]?.opId).not.toBe(posts[0]?.opId);

  const search = page.getByRole("searchbox", {
    name: "Search raw material entries",
  });
  const added = await searchAndSettle(
    page,
    search,
    receiptRows(page),
    "ADD-ANOTHER-",
  );
  await expect(added).toHaveCount(2);
});
