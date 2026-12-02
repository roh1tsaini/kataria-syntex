import {
  test,
  expect,
  newReceipt,
  receiptRows,
  searchAndSettle,
} from "./fixtures/app";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function operationHeaders(headers: Record<string, string>) {
  const next: Record<string, string> = { "Content-Type": "application/json" };
  const id = headers["x-operation-id"];
  const createdAt = headers["x-operation-created-at"];
  if (id !== undefined) next["X-Operation-Id"] = id;
  if (createdAt !== undefined) next["X-Operation-Created-At"] = createdAt;
  return next;
}

test("a create sends one operation reference and a repeated submit cannot post again", async ({
  page,
}) => {
  const form = await newReceipt(page, "ONE-WRITE");
  let posts = 0;
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/raw-material", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    posts++;
    const headers = request.headers();
    expect(headers["x-operation-id"]).toMatch(UUID);
    expect(headers["x-operation-created-at"]).toBeTruthy();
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
    await page.keyboard.press("Enter");
    await form.locator("form").evaluate((element) => {
      if (element instanceof HTMLFormElement) element.requestSubmit();
    });
    expect(posts).toBe(1);
  } finally {
    release();
  }
  await expect(form).toBeHidden();
  const saved = await searchAndSettle(
    page,
    page.getByRole("searchbox"),
    receiptRows(page),
    "ONE-WRITE",
  );
  await expect(saved).toHaveCount(1);
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: a lost acknowledgement reconciles to one stored receipt`, async ({
    page,
    demoApi,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    const lot = `LOST-${theme.toUpperCase()}`;
    const form = await newReceipt(page, lot);
    let lost = false;
    await page.route("**/api/raw-material", async (route) => {
      const request = route.request();
      if (request.method() !== "POST" || lost) return route.fallback();
      lost = true;
      const response = await demoApi.request(request.url(), {
        method: "POST",
        headers: operationHeaders(request.headers()),
        body: request.postData() ?? undefined,
      });
      expect(response.status).toBe(201);
      await route.abort("failed");
    });

    await form
      .getByRole("button", { name: "Save receipt", exact: true })
      .click();
    await expect(form).toBeHidden();
    // The field narrows the register on wide; phone keeps every row and
    // reads the new receipt by its own lot text.
    const saved = await searchAndSettle(
      page,
      page.getByRole("searchbox"),
      receiptRows(page),
      lot,
    );
    await expect(saved).toHaveCount(1);
    await page.screenshot({
      path: testInfo.outputPath(`lost-ack-${theme}.png`),
      fullPage: true,
    });
  });
}

test("an unknown save stays locked, checks without posting, then retries the same reference", async ({
  page,
}, testInfo) => {
  const lot = "UNKNOWN-RETRY";
  const form = await newReceipt(page, lot);
  let posts = 0;
  let firstHeaders: Record<string, string> | undefined;
  let firstBody: string | undefined;
  await page.route("**/api/raw-material", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    posts++;
    if (posts === 1) {
      firstHeaders = request.headers();
      firstBody = request.postData() ?? undefined;
      await route.abort("failed");
      return;
    }
    expect(request.headers()["x-operation-id"]).toBe(
      firstHeaders?.["x-operation-id"],
    );
    expect(request.headers()["x-operation-created-at"]).toBe(
      firstHeaders?.["x-operation-created-at"],
    );
    expect(request.postData()).toBe(firstBody);
    await route.fallback();
  });

  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  const uncertain = form.getByText(
    "Save not confirmed. Check its status before trying again.",
    { exact: true },
  );
  await expect(uncertain).toBeVisible();
  await expect(form.getByLabel("Net weight", { exact: false })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeDisabled();
  await expect(
    form.getByRole("button", { name: "Check save status", exact: true }),
  ).toBeEnabled();
  await expect(
    form.getByRole("button", { name: "Retry original save", exact: true }),
  ).toBeEnabled();

  await page.keyboard.press("Escape");
  await expect(form).toBeVisible();
  await page.mouse.click(4, 4);
  await expect(form).toBeVisible();

  const checked = page.waitForRequest(
    (request) =>
      request.method() === "GET" &&
      request.url().includes("/api/raw-material/operations/"),
  );
  await form
    .getByRole("button", { name: "Check save status", exact: true })
    .click();
  await checked;
  await expect(uncertain).toBeVisible();
  expect(posts).toBe(1);

  if ((page.viewportSize()?.width ?? 0) <= 320) {
    const checkBox = await form
      .getByRole("button", { name: "Check save status", exact: true })
      .boundingBox();
    const retryBox = await form
      .getByRole("button", { name: "Retry original save", exact: true })
      .boundingBox();
    expect(checkBox).not.toBeNull();
    expect(retryBox).not.toBeNull();
    if (checkBox && retryBox)
      expect(retryBox.y).toBeGreaterThan(checkBox.y + checkBox.height - 1);
  }
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

  await page.screenshot({
    path: testInfo.outputPath("unknown-locked.png"),
    fullPage: true,
  });

  await form
    .getByRole("button", { name: "Retry original save", exact: true })
    .click();
  await expect(form).toBeHidden();
  expect(posts).toBe(2);
  // The field narrows the register on wide; phone keeps every row and
  // reads the new receipt by its own lot text.
  const saved = await searchAndSettle(
    page,
    page.getByRole("searchbox"),
    receiptRows(page),
    lot,
  );
  await expect(saved).toHaveCount(1);
});

test("a definitive rejection keeps the draft and a later save uses a fresh reference", async ({
  page,
}) => {
  const lot = "REJECTED-DRAFT";
  const form = await newReceipt(page, lot);
  let firstId: string | undefined;
  await page.route(
    "**/api/raw-material",
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      firstId = route.request().headers()["x-operation-id"];
      await route.fulfill({
        status: 400,
        json: { error: "invalid_request" },
      });
    },
    { times: 1 },
  );

  const save = form.getByRole("button", { name: "Save receipt", exact: true });
  await save.click();
  await expect(
    page.getByRole("group", {
      name: "Error: Could not save entry",
      exact: true,
    }),
  ).toBeVisible();
  await expect(form.getByLabel("Net weight", { exact: false })).toBeEnabled();
  await expect(form.getByLabel("Lot number", { exact: false })).toHaveValue(
    lot,
  );

  const second = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      request.url().endsWith("/api/raw-material"),
  );
  await save.click();
  const request = await second;
  expect(request.headers()["x-operation-id"]).toMatch(UUID);
  expect(request.headers()["x-operation-id"]).not.toBe(firstId);
  await expect(form).toBeHidden();
  // The field narrows the register on wide; phone keeps every row and
  // reads the new receipt by its own lot text.
  const saved = await searchAndSettle(
    page,
    page.getByRole("searchbox"),
    receiptRows(page),
    lot,
  );
  await expect(saved).toHaveCount(1);
});

for (const [code, label] of [
  ["operation_conflict", "conflict"],
  ["operation_expired", "expired"],
] as const) {
  test(`an initial ${label} keeps the save locked to checking`, async ({
    page,
  }) => {
    const form = await newReceipt(page, `LOCKED-${label}`);
    let posts = 0;
    await page.route(
      "**/api/raw-material",
      async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        posts++;
        await route.fulfill({ status: 409, json: { error: code } });
      },
      { times: 1 },
    );

    await form
      .getByRole("button", { name: "Save receipt", exact: true })
      .click();
    const locked = form.getByText(
      "This save can't be retried. Check its status instead.",
      { exact: true },
    );
    await expect(locked).toBeVisible();
    await expect(
      form.getByRole("button", { name: "Retry original save", exact: true }),
    ).toHaveCount(0);
    await expect(
      form.getByRole("button", { name: "Check save status", exact: true }),
    ).toBeEnabled();
    await expect(
      form.getByLabel("Net weight", { exact: false }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Back", exact: true }),
    ).toBeDisabled();

    const checked = page.waitForRequest(
      (request) =>
        request.method() === "GET" &&
        request.url().includes("/api/raw-material/operations/"),
    );
    await form
      .getByRole("button", { name: "Check save status", exact: true })
      .click();
    await checked;
    await expect(locked).toBeVisible();
    expect(posts).toBe(1);
  });
}

test("a rejected retry stays uncertain instead of claiming the first save failed", async ({
  page,
}) => {
  const form = await newReceipt(page, "RETRY-429");
  let posts = 0;
  await page.route("**/api/raw-material", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    posts++;
    if (posts === 1) {
      await route.abort("failed");
      return;
    }
    await route.fulfill({ status: 429, json: { error: "rate_limited" } });
  });

  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  const uncertain = form.getByText(
    "Save not confirmed. Check its status before trying again.",
    { exact: true },
  );
  await expect(uncertain).toBeVisible();
  await form
    .getByRole("button", { name: "Retry original save", exact: true })
    .click();
  await expect(uncertain).toBeVisible();
  expect(posts).toBe(2);
  await expect(
    form.getByRole("button", { name: "Retry original save", exact: true }),
  ).toBeEnabled();
  await expect(form).toBeVisible();
});
