import { test, expect, registerRows } from "./fixtures/app";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";
import { DEMO_CODE } from "../../scripts/demo/content/records";

/** Opens a new challan and fills a party plus one valid item. */
async function newChallan(
  page: import("@playwright/test").Page,
  lotNo = "E2E-LOT",
) {
  await page.goto("/challans");
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const form = page.locator('[data-work-page="challan-form"]');
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
  const partySearch = page.getByRole("combobox", { name: /Search Party/i });
  if (await partySearch.count()) await partySearch.fill("Shah");
  const partyOption = page
    .getByRole("option", { name: /Shah Textiles/ })
    .first();
  await expect(partyOption).toBeVisible();
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    await partyOption.tap();
    // A new challan on phone starts empty: the first item comes from Add item.
    const sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add item", exact: true }),
      "Add item",
    );
    await sheet.getByLabel("Lot number", { exact: true }).fill(lotNo);
    await sheet
      .getByRole("combobox", { name: "Denier / quality", exact: true })
      .click();
    const denierSearch = page.getByRole("combobox", {
      name: /Search Denier \/ quality/i,
    });
    if (await denierSearch.count()) await denierSearch.fill("150/48");
    const denierOption = page
      .getByRole("option", { name: "150/48", exact: true })
      .first();
    await expect(denierOption).toBeVisible();
    await denierOption.tap();
    await sheet.getByLabel("Gross weight", { exact: true }).fill("12.345");
    await sheet.getByLabel("Cones", { exact: true }).fill("10");
    await saveRowSheet(sheet, "Add item");
  } else {
    await partyOption.click();
    const row = form.locator("tr.entry-row").first();
    await row.getByLabel(/^Lot number/).fill(lotNo);
    await row.getByRole("combobox", { name: /^Denier \/ quality/ }).click();
    await page
      .getByRole("option", { name: "150/48", exact: true })
      .first()
      .click();
    await row.getByLabel(/^Gross weight/).fill("12.345");
    await row.getByLabel(/^Cones/).fill("10");
  }
  return form;
}

async function guest(page: import("@playwright/test").Page) {
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ status: 401, json: { error: "unauthorized" } }),
  );
  await page.route("**/api/auth/config", (route) =>
    route.fulfill({
      json: { turnstileSiteKey: "test-key" },
    }),
  );
  await page.addInitScript(() => {
    Object.assign(window, {
      turnstile: {
        render: (
          _element: HTMLElement,
          options: { callback: (token: string) => void },
        ) => {
          options.callback("test-token");
          return "widget";
        },
        remove: () => {},
      },
    });
  });
}

test("code sign-in preserves a rejected code without creating another request", async ({
  page,
}) => {
  await guest(page);
  let starts = 0;
  let startBody: Record<string, unknown> = {};
  await page.route("**/api/auth/login/start", (route) => {
    starts++;
    startBody = route.request().postDataJSON();
    return route.fulfill({
      json: {
        requestId: startBody.requestId,
        ticket: "private-ticket",
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      },
    });
  });
  let claimBody: Record<string, unknown> = {};
  await page.route("**/api/auth/login/claim", (route) => {
    claimBody = route.request().postDataJSON();
    return route.fulfill({ status: 401, json: { error: "invalid_code" } });
  });
  await page.goto("/auth");
  await page.getByLabel("Email or phone", { exact: true }).fill("operator");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  // The challenge answer and the code step stay neutral: no ticket, no
  // delivery channel, no authenticator named anywhere on the screen.
  await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
  const screen = await page.evaluate(
    () => document.querySelector("main")?.innerText ?? "",
  );
  expect(screen).not.toMatch(/telegram|authenticator/i);
  expect(screen).not.toContain("private-ticket");
  const code = page.getByLabel("Code", { exact: true });
  await code.fill(DEMO_CODE);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText: "That code was not accepted. Check it and try again.",
    }),
  ).toBeVisible();
  await expect(code).toHaveAttribute("aria-invalid", "true");
  await expect(code).toHaveValue(DEMO_CODE);
  expect(starts).toBe(1);
  // The rejected claim presented the same request identity the start issued.
  expect(claimBody.code).toBe(DEMO_CODE);
  expect(claimBody.requestId).toBe(startBody.requestId);
  expect(claimBody.claimSecret).toBe(startBody.claimSecret);
});

test("the one sign-in screen offers no public signup or owner setup flow", async ({
  page,
}) => {
  await guest(page);
  await page.goto("/auth");
  await expect(
    page.getByLabel("Email or phone", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /create account|owner sign in/i }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: /owner setup|enroll|create account/i }),
  ).toHaveCount(0);
});

test("connection loss blocks work, retains the draft and recovery requires an explicit retry", async ({
  page,
  isMobile,
}) => {
  const form = await newChallan(page);
  let writes = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/challans"
    )
      writes++;
  });
  await page.route("**/api/health", (route) => route.abort("connectionfailed"));
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  const blocker = page.getByRole("dialog", {
    name: "Connection lost",
    exact: true,
  });
  await expect(blocker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(blocker).toBeVisible();
  expect(writes).toBe(0);
  await blocker.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    blocker.getByText("The server is still unavailable.", { exact: true }),
  ).toBeVisible();
  await page.unroute("**/api/health");
  await blocker.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(blocker).toBeHidden();
  if (isMobile) {
    await expect(
      form.getByRole("region", { name: "Item 1", exact: true }),
    ).toContainText("E2E-LOT");
  } else {
    await expect(
      form
        .locator("tr.entry-row")
        .first()
        .getByLabel(/^Lot number/),
    ).toHaveValue("E2E-LOT");
  }
  expect(writes).toBe(0);
  await form.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(form).toBeHidden();
  expect(writes).toBe(1);
});

test("a register load failure offers recovery without inventing successful stock", async ({
  page,
}) => {
  await page.route("**/api/orders?**", (route) =>
    route.fulfill({ status: 500, json: { error: "internal_server_error" } }),
  );
  await page.goto("/orders");
  await expect(page.getByRole("alert")).toContainText("Something went wrong");
  await expect(registerRows(page)).toHaveCount(0);
  await page.unroute("**/api/orders?**");
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(registerRows(page)).toHaveCount(4);
});

test("a throttled stock save preserves the form and does not replay the write", async ({
  page,
  isMobile,
}) => {
  let writes = 0;
  await page.route("**/api/challans", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    writes++;
    return route.fulfill({
      status: 429,
      headers: { "Retry-After": "60" },
      json: { error: "rate_limited" },
    });
  });
  const form = await newChallan(page, "THROTTLED-LOT");
  await form.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(
    page.getByText("Too many attempts. Wait a moment and try again.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(form).toBeVisible();
  if (isMobile) {
    await expect(
      form.getByRole("region", { name: "Item 1", exact: true }),
    ).toContainText("THROTTLED-LOT");
  } else {
    await expect(
      form
        .locator("tr.entry-row")
        .first()
        .getByLabel(/^Lot number/),
    ).toHaveValue("THROTTLED-LOT");
  }
  expect(writes).toBe(1);
});
