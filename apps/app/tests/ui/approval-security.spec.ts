import { test, expect } from "./fixtures/app";

const target = "11111111-1111-4111-8111-111111111111";

test("manual approval requires an explicit matching staff account and sends OTP target", async ({
  page,
}) => {
  let body: unknown;
  await page.route("**/api/auth/qr/approve", (route) =>
    route.fulfill({
      json: {
        status: "ok",
        grantedTo: target,
        grantedName: "Packing operator",
        grantedSelf: false,
        otp: "123456",
        delivery: "delivered",
      },
    }),
  );
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/qr/approve"))
      body = request.postDataJSON();
  });
  await page.goto("/devices");
  await page.getByRole("button", { name: "Approve a device" }).click();
  await page.getByRole("button", { name: /Enter login code/ }).click();
  const code = page.getByLabel("Login code");
  await expect(code).toBeFocused();
  await code.fill("KSYNDEMK2226ABCD");
  const submit = page.getByRole("button", {
    name: "Approve device",
    exact: true,
  });
  await expect(page.getByText("Requested phone: +919876543210")).toBeVisible();
  await expect(submit).toBeDisabled();
  await expect(page.getByText("Stock manager", { exact: false })).toHaveCount(
    0,
  );
  await page.getByRole("radio", { name: /Packing operator/ }).check();
  await page.getByRole("radio", { name: "Enter a six-digit code" }).check();
  await submit.click();
  await expect(
    page.getByText("Give this code to the staff member:", { exact: false }),
  ).toContainText("123456");
  expect(body).toEqual({
    code: "KSYN-DEMK-2226-ABCD",
    targetUserId: target,
    claimMethod: "otp",
  });
});

test("scan approval rejects a wrong suffix and preserves the selection", async ({
  page,
}) => {
  await page.goto("/login/scan/demo-login-request");
  await page.getByRole("radio", { name: /Packing operator/ }).check();
  const suffix = page.getByLabel("Code ends in");
  await suffix.fill("ZZZZ");
  await page.getByRole("button", { name: "Approve login" }).click();
  await expect(page.locator("#code-suffix-error")).toBeVisible();
  await expect(suffix).toHaveValue("ZZZZ");
  await expect(
    page.getByRole("radio", { name: /Packing operator/ }),
  ).toBeChecked();
});

test("owner request waits for verification on the other device", async ({
  page,
}) => {
  await page.route("**/api/auth/qr/info?**", (route) =>
    route.fulfill({
      json: {
        status: "pending",
        purpose: "owner",
        ownerProofReady: false,
        targetName: null,
        deviceLabel: "Waiting computer",
      },
    }),
  );
  await page.goto("/login/scan/demo-login-request");
  await expect(
    page.getByText("Complete owner verification on the other device first."),
  ).toBeVisible();
  await page.getByLabel("Code ends in").fill("ABCD");
  await expect(
    page.getByRole("button", { name: "Approve login" }),
  ).toBeDisabled();
});

test("expired request cannot be approved", async ({ page }) => {
  await page.route("**/api/auth/qr/info?**", (route) =>
    route.fulfill({
      json: { status: "expired", targetName: null, deviceLabel: null },
    }),
  );
  await page.goto("/login/scan/demo-login-request");
  await expect(
    page.getByRole("heading", { name: "Code no longer valid" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve login" })).toHaveCount(
    0,
  );
});

test("scrolling staff list loads the next cursor and submits a late target", async ({
  page,
}) => {
  const lateId = "33333333-3333-4333-8333-333333333333";
  let cursors: (string | null)[] = [];
  let body: unknown;
  await page.route("**/api/auth/qr/info?**", (route) =>
    route.fulfill({
      json: {
        status: "pending",
        purpose: "staff",
        identifier: null,
        requestedName: "Late person",
        targetName: null,
        deviceLabel: "Computer",
      },
    }),
  );
  await page.route("**/api/auth/staff**", (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    cursors.push(cursor);
    const staff = cursor
      ? [
          {
            id: lateId,
            name: "Late person",
            phone: "+919000000999",
            role: "admin",
            status: "active",
            permissionVersion: 1,
          },
        ]
      : Array.from({ length: 50 }, (_, i) => ({
          id: `row-${i}`,
          name: `Person ${i}`,
          phone: `+91900000${String(i).padStart(4, "0")}`,
          role: "packer",
          status: "active",
          permissionVersion: 1,
        }));
    return route.fulfill({
      json: { staff, nextCursor: cursor ? null : "next-page" },
    });
  });
  await page.route("**/api/auth/qr/approve", (route) => {
    body = route.request().postDataJSON();
    return route.fulfill({
      json: {
        status: "ok",
        grantedTo: lateId,
        grantedName: "Late person",
        grantedSelf: false,
        delivery: null,
      },
    });
  });
  await page.goto("/login/scan/demo-login-request");
  const list = page.getByLabel("Staff accounts");
  await expect(page.getByRole("radio", { name: /Person 49/ })).toBeAttached();
  await list.focus();
  await page.keyboard.press("End");
  await expect(page.getByRole("radio", { name: /Late person/ })).toBeVisible();
  await page.getByRole("radio", { name: /Late person/ }).check();
  await page.getByLabel("Code ends in").fill("ABCD");
  await page.getByRole("button", { name: "Approve login" }).click();
  await expect(page.getByRole("heading", { name: "Approved" })).toBeVisible();
  expect(cursors).toEqual([null, "next-page"]);
  expect(body).toEqual({
    id: "demo-login-request",
    suffix: "ABCD",
    targetUserId: lateId,
    claimMethod: "qr",
  });
  await expect(
    page.getByRole("button", { name: /next page|previous page/i }),
  ).toHaveCount(0);
});

test("unavailable request details cannot be approved", async ({ page }) => {
  let approvals = 0;
  await page.route("**/api/auth/qr/info?**", (route) =>
    route.fulfill({ status: 500, json: { error: "internal_server_error" } }),
  );
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/qr/approve")) approvals++;
  });
  await page.goto("/login/scan/demo-login-request");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve login" })).toHaveCount(
    0,
  );
  expect(approvals).toBe(0);
});
