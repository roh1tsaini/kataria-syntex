import { test, expect } from "./fixtures/app";
import { DEV_LOGIN } from "../../scripts/dev-mode/records";

test("manual code approval grants the waiting device", async ({
  page,
}, testInfo) => {
  let body: unknown;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/qr/approve"))
      body = request.postDataJSON();
  });
  await page.goto("/settings?section=devices");
  await page.getByRole("button", { name: "Sign in device" }).click();
  const wide = testInfo.project.name === "wide";
  const back = page.getByRole("button", { name: "Choose another method" });
  // Camera scanning is phone-only. Wide PC web opens code entry directly and
  // never offers Scan QR code; phone keeps the method chooser with both options.
  if (wide) {
    await expect(
      page.getByRole("button", { name: /Scan QR code/ }),
    ).toHaveCount(0);
    await expect(page.getByLabel("Login code")).toBeVisible();
  } else {
    await expect(back).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Scan QR code", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: /Enter code/ }).click();
  }
  const header = page.locator('[data-slot="sheet-top-bar"]');
  if (wide) await expect(back).toHaveCount(0);
  else {
    const action = header.getByRole("button", { name: "Approve device" });
    const backBox = await back.boundingBox();
    const actionBox = await action.boundingBox();
    if (!backBox || !actionBox) throw new Error("Missing header buttons");
    // Back and the action are matched circles on one line.
    expect(backBox.y).toBe(actionBox.y);
    expect(backBox.x).toBeLessThan(actionBox.x);
    expect(backBox.width).toBe(actionBox.width);
    expect(backBox.height).toBe(actionBox.height);
    expect(backBox.width).toBe(backBox.height);
    await back.click();
    await expect(back).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Sign in device" }),
    ).toBeFocused();
    await page.getByRole("button", { name: /Enter code/ }).click();
  }
  const code = page.getByLabel("Login code");
  if (!wide) await expect(code).toBeFocused();
  await code.fill(DEV_LOGIN.code.replace(/-/g, ""));
  // The waiting request resolves by code alone: the approver is the signed-in
  // session, so no target account is chosen here.
  await expect(page.getByText("Device", { exact: true })).toBeVisible();
  await expect(
    page.getByText(`${DEV_LOGIN.deviceLabel} · Desktop app`, { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Signs in as", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("definition").getByText("Test user", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Expires", { exact: true })).toBeVisible();
  const submit = page.getByRole("button", {
    name: "Approve device",
    exact: true,
  });
  await expect(submit).toBeEnabled();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await submit.click();
  await expect(
    page.getByRole("heading", { name: "Device approved", exact: true }),
  ).toBeVisible();
  // One code, nothing else: no target account, no method, no otp or delivery.
  expect(body).toEqual({ code: DEV_LOGIN.code });
});

test("scan approval rejects a wrong suffix and preserves the typed value", async ({
  page,
}) => {
  const bodies: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/qr/approve"))
      bodies.push(request.postDataJSON());
  });
  await page.goto(`/login/scan/${DEV_LOGIN.id}`);
  const suffix = page.getByLabel("Last 4 characters");
  await suffix.fill("ZZZZ");
  await page.getByRole("button", { name: "Approve device" }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText: "That code doesn't match",
    }),
  ).toBeVisible();
  await expect(suffix).toHaveAttribute("aria-invalid", "true");
  await expect(suffix).toHaveValue("ZZZZ");
  await suffix.fill(DEV_LOGIN.code.slice(-4));
  await page.getByRole("button", { name: "Approve device" }).click();
  await expect(
    page.getByRole("heading", { name: "Approved", exact: true }),
  ).toBeVisible();
  // The approve call carries the request id and suffix only: no otp, no
  // delivery channel, no chosen target account.
  expect(bodies).toEqual([
    { id: DEV_LOGIN.id, suffix: "ZZZZ" },
    { id: DEV_LOGIN.id, suffix: DEV_LOGIN.code.slice(-4) },
  ]);
});

test("a pending request waits for the code suffix before it can be approved", async ({
  page,
}) => {
  const infoQueries: string[] = [];
  await page.route("**/api/auth/qr/info?**", (route) => {
    infoQueries.push(new URL(route.request().url()).search);
    return route.fulfill({
      json: {
        id: DEV_LOGIN.id,
        status: "pending",
        deviceLabel: "Waiting computer",
        platform: "desktop",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        accountName: "Test user",
      },
    });
  });
  await page.goto(`/login/scan/${DEV_LOGIN.id}`);
  // The lookup rides the new unified qr info endpoint by request id.
  await expect.poll(() => infoQueries.length).toBeGreaterThan(0);
  expect(infoQueries[0]).toBe(`?id=${DEV_LOGIN.id}`);
  await expect(
    page.getByText("Waiting computer · Desktop app", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Test user", { exact: true })).toBeVisible();
  const approve = page.getByRole("button", { name: "Approve device" });
  await expect(approve).toBeDisabled();
  // No separate verification state exists any more: the typed suffix is the
  // proof, so there is no Check verification again control.
  await expect(
    page.getByRole("button", { name: "Check verification again" }),
  ).toHaveCount(0);
  await page.getByLabel("Last 4 characters").fill(DEV_LOGIN.code.slice(-4));
  await expect(approve).toBeEnabled();
});

test("expired request cannot be approved", async ({ page }) => {
  await page.route("**/api/auth/qr/info?**", (route) =>
    route.fulfill({
      json: {
        id: DEV_LOGIN.id,
        status: "expired",
        deviceLabel: "Test computer",
        platform: "web",
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
        accountName: "Test user",
      },
    }),
  );
  await page.goto(`/login/scan/${DEV_LOGIN.id}`);
  await expect(
    page.getByRole("heading", { name: "Code no longer valid" }),
  ).toBeVisible();
  await expect(
    page.getByText("Ask the other device to show a fresh QR code.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Approve device" }),
  ).toHaveCount(0);
});

test("approve screen shows the waiting device details and approves the signed-in account", async ({
  page,
}) => {
  let body: unknown;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/qr/approve"))
      body = request.postDataJSON();
  });
  const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
  await page.route("**/api/auth/qr/info?**", (route) =>
    route.fulfill({
      json: {
        id: DEV_LOGIN.id,
        status: "pending",
        deviceLabel: "Factory tablet",
        platform: "android",
        expiresAt,
        accountName: "Test user",
      },
    }),
  );
  await page.route("**/api/auth/qr/approve", (route) =>
    route.fulfill({
      json: {
        grantedTo: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        grantedName: "Test user",
        grantedSelf: true,
      },
    }),
  );
  await page.goto(`/login/scan/${DEV_LOGIN.id}`);
  await expect(page.getByText("Device", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Factory tablet · Android app", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Signs in as", { exact: true })).toBeVisible();
  await expect(page.getByText("Test user", { exact: true })).toBeVisible();
  await expect(page.getByText("Expires", { exact: true })).toBeVisible();
  await page.getByLabel("Last 4 characters").fill(DEV_LOGIN.code.slice(-4));
  await page.getByRole("button", { name: "Approve device" }).click();
  await expect(
    page.getByRole("heading", { name: "Approved", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Factory tablet can now sign in as you.", { exact: true }),
  ).toBeVisible();
  expect(body).toEqual({
    id: DEV_LOGIN.id,
    suffix: DEV_LOGIN.code.slice(-4),
  });
});

test("unavailable request details cannot be approved", async ({ page }) => {
  let approvals = 0;
  await page.route("**/api/auth/qr/info?**", (route) =>
    route.fulfill({ status: 500, json: { error: "internal_server_error" } }),
  );
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/qr/approve")) approvals++;
  });
  await page.goto(`/login/scan/${DEV_LOGIN.id}`);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Approve device" }),
  ).toHaveCount(0);
  expect(approvals).toBe(0);
});
