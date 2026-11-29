import { test, expect, newReceipt, receiptRows } from "./fixtures/app";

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

test("staff sign-in preserves a rejected code without creating another request", async ({
  page,
}) => {
  await guest(page);
  let starts = 0;
  await page.route("**/api/auth/staff-login/start", (route) => {
    starts++;
    const proof = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({
      json: {
        requestId: proof.requestId,
        ticket: "private-ticket",
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      },
    });
  });
  await page.route("**/api/auth/staff-login/claim", (route) =>
    route.fulfill({ status: 400, json: { error: "invalid_code" } }),
  );
  await page.goto("/auth");
  await page.getByLabel("Username, mobile or email").fill("operator");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByText("private-ticket")).toHaveCount(0);
  await expect(
    page.getByText("Ask the owner for your 8-digit sign-in code.", {
      exact: true,
    }),
  ).toBeVisible();
  const code = page.getByLabel("Sign-in code", { exact: true });
  await code.fill("12345678");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByText("That code was not accepted. Check it and try again.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(code).toHaveValue("12345678");
  expect(starts).toBe(1);
});

test("staff sign-in offers owner access without a public signup flow", async ({
  page,
}) => {
  await guest(page);
  await page.goto("/auth");
  await expect(page.getByLabel("Username, mobile or email")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create account" }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Owner sign in", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Continue as owner", exact: true }),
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
  await expect(form.getByLabel("Net weight", { exact: false })).toHaveValue(
    "12.345",
  );
  await expect(form.getByLabel("Lot number", { exact: false })).toHaveValue(
    "E2E-LOT",
  );
  expect(writes).toBe(0);
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(form).toBeHidden();
  expect(writes).toBe(1);
});

test("a register load failure offers recovery without inventing successful stock", async ({
  page,
}) => {
  await page.route("**/api/raw-material/register?**", (route) =>
    route.fulfill({ status: 500, json: { error: "internal_server_error" } }),
  );
  await page.goto("/raw-material");
  await expect(page.getByRole("alert")).toContainText("Something went wrong");
  await expect(receiptRows(page)).toHaveCount(0);
  await page.unroute("**/api/raw-material/register?**");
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
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(
    page.getByText("Too many attempts. Wait a moment and try again.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(form).toBeVisible();
  await expect(form.getByLabel("Net weight", { exact: false })).toHaveValue(
    "12.345",
  );
  await expect(form.getByLabel("Lot number", { exact: false })).toHaveValue(
    "THROTTLED-LOT",
  );
  expect(writes).toBe(1);
});
