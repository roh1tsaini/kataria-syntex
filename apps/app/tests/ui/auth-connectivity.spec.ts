import { test, expect } from "./fixtures/app";
import { DEV_CODE } from "../../scripts/dev-mode/records";

/** Opens a new challan and fills a party plus one valid item. */
async function newChallan(
  page: import("@playwright/test").Page,
  lotNo = "E2E-LOT",
) {
  await page.goto("/challans");
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const form = page.locator('[data-work-page="challan-form"]');
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  await form
    .getByRole("button", { name: "Add yarn without an order", exact: true })
    .click();
  const yarn = form.locator(".dc-group-card");
  await yarn.locator('input[aria-label^="Lot, "]').fill(lotNo);
  await yarn.getByRole("combobox", { name: /^Denier, / }).click();
  await page.getByRole("option", { name: "150/48", exact: true }).click();
  await yarn.locator('input[data-dc-field="cones"]').fill("10");
  await yarn.locator('input[data-dc-field="grossKg"]').fill("12.345");
  return form;
}

/** The typed lot, cones and weight are still in the open challan form. */
async function expectDraftKept(
  form: import("@playwright/test").Locator,
  lotNo: string,
) {
  const yarn = form.locator(".dc-group-card");
  await expect(yarn.locator('input[aria-label^="Lot, "]')).toHaveValue(lotNo);
  await expect(yarn.locator('input[data-dc-field="cones"]')).toHaveValue("10");
  await expect(yarn.locator('input[data-dc-field="grossKg"]')).toHaveValue(
    "12.345",
  );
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

test("connection loss blocks work, retains the draft and recovery requires an explicit retry", async ({
  page,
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
  await expectDraftKept(form, "E2E-LOT");
  expect(writes).toBe(0);
  await form.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(form).toBeHidden();
  expect(writes).toBe(1);
});

test("a register load failure offers recovery without inventing successful stock", async ({
  page,
}) => {
  await page.route("**/api/orders/rows**", (route) =>
    route.fulfill({ status: 500, json: { error: "internal_server_error" } }),
  );
  await page.goto("/orders");
  await expect(page.getByRole("alert")).toContainText("Something went wrong");
  const orderRows = page.locator(
    ".order-row-line:not([aria-hidden]), .order-row-card:not([aria-hidden])",
  );
  await expect(orderRows).toHaveCount(0);
  await page.unroute("**/api/orders/rows**");
  // The list may also recover by itself before the press lands.
  await expect(async () => {
    const again = page.getByRole("button", { name: "Try again", exact: true });
    if (await again.isVisible()) await again.click({ timeout: 1000 });
    await expect(orderRows.first()).toBeVisible({ timeout: 2000 });
  }).toPass();
});

test("a throttled stock save preserves the form and does not replay the write", async ({
  page,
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
  await expectDraftKept(form, "THROTTLED-LOT");
  expect(writes).toBe(1);
});
