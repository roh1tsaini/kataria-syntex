import { test, expect, registerRows } from "./fixtures/app";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";

/** Opens a new packing draft and fills a lot plus one valid box. */
async function newPacking(page: import("@playwright/test").Page) {
  await page.goto("/packing");
  await page.getByRole("button", { name: "New packing", exact: true }).click();
  const form = page.locator('[data-work-page="packing-form"]');
  const details = form.getByRole("button", {
    name: "Lot, shade and denier",
    exact: true,
  });
  if ((await details.getAttribute("aria-expanded")) !== "true")
    await details.click();
  await form.getByLabel("Lot number", { exact: true }).fill("E2E-LOT");
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    // A new packing on phone starts empty: the first box comes from Add box.
    const box = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add box", exact: true }),
      "Add box",
    );
    await box.getByLabel("Gross weight", { exact: true }).fill("12.345");
    await box.getByLabel("Cones", { exact: true }).fill("10");
    await saveRowSheet(box, "Add box");
  } else {
    const card = form.locator("section.job-batch").first();
    await card.getByLabel("Gross weight", { exact: true }).fill("12.345");
    await card.getByLabel("Cones", { exact: true }).fill("10");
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
  const form = await newPacking(page);
  let writes = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/packing"))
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
  await expect(form.getByLabel("Lot number", { exact: true })).toHaveValue(
    "E2E-LOT",
  );
  expect(writes).toBe(0);
  await form.getByRole("button", { name: "Save packing", exact: true }).click();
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
}) => {
  let writes = 0;
  await page.route("**/api/packing", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    writes++;
    return route.fulfill({
      status: 429,
      headers: { "Retry-After": "60" },
      json: { error: "rate_limited" },
    });
  });
  const form = await newPacking(page);
  await form.getByLabel("Lot number", { exact: true }).fill("THROTTLED-LOT");
  await form.getByRole("button", { name: "Save packing", exact: true }).click();
  await expect(
    page.getByText("Too many attempts. Wait a moment and try again.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(form).toBeVisible();
  await expect(form.getByLabel("Lot number", { exact: true })).toHaveValue(
    "THROTTLED-LOT",
  );
  expect(writes).toBe(1);
});
