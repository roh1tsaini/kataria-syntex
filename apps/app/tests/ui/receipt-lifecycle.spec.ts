import {
  test,
  expect,
  newReceipt,
  openReceiptHistory,
  receiptRows,
} from "./fixtures/app";

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: receipt create, edit, history restore, cancel delete, delete and bin restore`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    const form = await newReceipt(page);
    await form.getByRole("button", { name: "Add entry", exact: true }).click();
    await expect(form).toBeHidden();
    const search = page.getByRole("searchbox", {
      name: "Search raw material entries",
    });
    await search.fill("E2E-LOT");
    const row = receiptRows(page);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("12.345");
    await row.getByRole("button", { name: /^Edit / }).click();
    const edit = page.locator(`[data-work-page="receipt"]`);
    await expect(edit.getByLabel("Net weight", { exact: false })).toHaveValue(
      "12.345",
    );
    await edit.getByLabel("Net weight", { exact: false }).fill("15.125");
    await edit
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(edit).toBeHidden();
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
      .getByRole("button", { name: "Restore", exact: true })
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
    await row.getByRole("button", { name: /^Edit / }).click();
    await edit
      .getByRole("button", { name: "Delete entry", exact: true })
      .click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(edit).toBeVisible();
    await edit
      .getByRole("button", { name: "Delete entry", exact: true })
      .click();
    await confirm.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(edit).toBeHidden();
    await expect(row).toHaveCount(0);
    await page.goto("/recycle-bin");
    await page
      .getByRole("searchbox", { name: "Search deleted records" })
      .fill("E2E-LOT");
    await expect(receiptRows(page)).toHaveCount(1);
    await receiptRows(page)
      .getByRole("button", { name: /^Restore / })
      .click();
    await expect(receiptRows(page)).toHaveCount(0);
    await page.goto("/raw-material");
    await page.getByRole("searchbox").fill("E2E-LOT");
    await expect(receiptRows(page)).toHaveCount(1);
    await expect(receiptRows(page)).toContainText("12.345");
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
  const save = form.getByRole("button", { name: "Add entry", exact: true });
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
    await expect(net).toHaveAttribute("readonly", "");

    const saved = page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        request.url().endsWith("/api/raw-material"),
    );
    await form.getByRole("button", { name: "Add entry", exact: true }).click();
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
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  const form = page.locator(`[data-work-page="receipt"]`);
  await expect(
    form.getByRole("combobox", { name: "Sender", exact: true }),
  ).toBeVisible();
  await form.getByLabel("Net weight", { exact: false }).fill("8.5");
  await form
    .getByLabel("Notes / other references", { exact: true })
    .fill("SENDERLESS-REF-7Q9");

  const savedRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      request.url().endsWith("/api/raw-material"),
  );
  await form.getByRole("button", { name: "Add entry", exact: true }).click();
  expect((await savedRequest).postDataJSON()).toMatchObject({
    supplierId: null,
    netKg: 8.5,
    notes: "SENDERLESS-REF-7Q9",
  });
  await expect(form).toBeHidden();

  await page.reload();
  await page
    .getByRole("searchbox", { name: "Search raw material entries" })
    .fill("SENDERLESS-REF-7Q9");
  let row = receiptRows(page);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("No sender recorded");
  await expect(row).toContainText("SENDERLESS-REF-7Q9");
  await row.getByRole("button", { name: "Edit receipt", exact: true }).click();

  const edit = page.locator(`[data-work-page="receipt"]`);
  await expect(
    edit.getByLabel("Notes / other references", { exact: true }),
  ).toHaveValue("SENDERLESS-REF-7Q9");
  await edit
    .getByLabel("Notes / other references", { exact: true })
    .fill("Manual reference SENDERLESS-REF-7Q9");
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(edit).toBeHidden();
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
    .getByRole("button", { name: "Restore", exact: true })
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
  row = receiptRows(page);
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
  const save = form.getByRole("button", { name: "Add entry", exact: true });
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
  await expect(form.getByLabel("Lot no", { exact: false })).toHaveValue(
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
  await page.getByRole("searchbox").fill("E2E-LOT");
  await expect(receiptRows(page)).toHaveCount(1);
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
    await form.getByRole("button", { name: "Add entry", exact: true }).click();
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
  await page.getByRole("searchbox").fill("E2E-LOT");
  await expect(receiptRows(page)).toHaveCount(1);
});
