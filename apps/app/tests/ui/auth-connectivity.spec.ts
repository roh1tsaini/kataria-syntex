import { test, expect, newReceipt, receiptRows } from "./fixtures/app";

async function guest(
  page: import("@playwright/test").Page,
  registrationEnabled: boolean,
) {
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ status: 401, json: { error: "unauthorized" } }),
  );
  await page.route("**/api/auth/config", (route) =>
    route.fulfill({
      json: { registrationEnabled, turnstileSiteKey: "test-key" },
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

test("staff request displays approval code and preserves an invalid OTP", async ({
  page,
}) => {
  await guest(page, true);
  await page.route("**/api/auth/qr/start", (route) =>
    route.fulfill({
      json: {
        code: "ABCD1234",
        claimSecret: "private-secret",
        ticket: "private-ticket",
        payload: "https://example.invalid/scan",
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      },
    }),
  );
  await page.route("**/api/auth/qr/status", (route) =>
    route.fulfill({ json: { status: "pending", reason: "otp_required" } }),
  );
  await page.goto("/auth");
  await page.getByLabel("Mobile number").fill("+919876543210");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByText("ABCD1234")).toBeVisible();
  await expect(page.getByText("private-secret")).toHaveCount(0);
  const code = page.getByLabel("Verification code");
  await code.fill("123456");
  await page.getByRole("button", { name: "Verify code" }).click();
  await expect(page.getByRole("alert")).toContainText("Code was not accepted");
  await expect(code).toHaveValue("123456");
});

test("closed registration explains the block", async ({ page }) => {
  await guest(page, false);
  await page.goto("/auth");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(
    page.getByText("Public account registration is currently closed.", {
      exact: false,
    }),
  ).toBeVisible();
});

test("connection loss blocks work, retains the draft and recovery requires an explicit retry", async ({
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
  await expect(form.getByLabel("Net weight", { exact: true })).toHaveValue(
    "12.345",
  );
  await expect(form.getByLabel("Lot no", { exact: false })).toHaveValue(
    "E2E-LOT",
  );
  expect(writes).toBe(0);
  await form.getByRole("button", { name: "Add entry", exact: true }).click();
  await expect(form).toBeHidden();
  expect(writes).toBe(1);
});

test("a register load failure offers recovery without inventing successful stock", async ({
  page,
}) => {
  await page.route("**/api/raw-material?**", (route) =>
    route.fulfill({ status: 500, json: { error: "internal_server_error" } }),
  );
  await page.goto("/raw-material");
  await expect(page.getByRole("alert")).toContainText("Something went wrong");
  await expect(receiptRows(page)).toHaveCount(0);
  await page.unroute("**/api/raw-material?**");
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(receiptRows(page)).toHaveCount(8);
});

test("a throttled stock save preserves the form and does not replay the write", async ({
  page,
}) => {
  let writes = 0;
  await page.route("**/api/raw-material", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    writes++;
    return route.fulfill({
      status: 429,
      headers: { "Retry-After": "60" },
      json: { error: "rate_limited" },
    });
  });
  const form = await newReceipt(page, "THROTTLED-LOT");
  await form.getByRole("button", { name: "Add entry", exact: true }).click();
  await expect(
    page.getByText("Too many requests. Wait a moment and try again.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(form).toBeVisible();
  await expect(form.getByLabel("Net weight", { exact: true })).toHaveValue(
    "12.345",
  );
  await expect(form.getByLabel("Lot no", { exact: false })).toHaveValue(
    "THROTTLED-LOT",
  );
  expect(writes).toBe(1);
});
