import { test, expect } from "./fixtures/app";
import { DEMO_LOGIN } from "../../scripts/demo/content/records";

test("manual code approval grants the waiting device without fetching staff targets", async ({
  page,
}, testInfo) => {
  let body: unknown;
  const privateReads: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/qr/approve"))
      body = request.postDataJSON();
    if (new URL(request.url()).pathname === "/api/auth/staff")
      privateReads.push(request.url());
  });
  await page.goto("/settings?section=devices");
  await page.getByRole("button", { name: "Sign in device" }).click();
  const phone = (page.viewportSize()?.width ?? 1440) < 768;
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
    await page.getByRole("button", { name: /Enter login code/ }).click();
  }
  const header = phone
    ? page.locator('[data-slot="sheet-top-bar"]')
    : page.locator(".device-approval-header");
  await expect(
    header.getByRole("button", { name: "Choose another method" }),
  ).toBeVisible();
  const backBox = await back.boundingBox();
  const rightButton = header.getByRole("button", {
    name: phone ? "Approve device" : "Close",
  });
  const rightBox = await rightButton.boundingBox();
  expect(backBox).not.toBeNull();
  expect(rightBox).not.toBeNull();
  expect(backBox?.y).toBe(rightBox?.y);
  expect(backBox?.x).toBeLessThan(rightBox?.x ?? 0);
  // Back and the right header action are matched circles.
  expect(backBox?.width).toBe(rightBox?.width);
  expect(backBox?.height).toBe(rightBox?.height);
  expect(backBox?.width).toBe(backBox?.height);
  if (!phone) {
    const fill = (name: string) =>
      header
        .getByRole("button", { name, exact: true })
        .evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(await fill("Choose another method")).toBe(await fill("Close"));
  }
  if (!wide) {
    // Phone returns to the method chooser, then re-enters code entry. Wide has
    // no chooser, so its code entry is already on screen.
    await back.click();
    await expect(back).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Sign in another device" }),
    ).toBeFocused();
    await page.getByRole("button", { name: /Enter login code/ }).click();
  }
  const code = page.getByLabel("Login code");
  if (!wide) await expect(code).toBeFocused();
  await code.fill(DEMO_LOGIN.code.replace(/-/g, ""));
  // The waiting request resolves by code alone: the approver is the signed-in
  // session, so no target account is chosen here.
  await expect(page.getByText("Claims to be", { exact: true })).toBeVisible();
  await expect(page.getByText("Signs in as", { exact: true })).toBeVisible();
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
  expect(body).toEqual({ code: DEMO_LOGIN.code });
  expect(privateReads).toEqual([]);
});

test("scan approval rejects a wrong suffix and preserves the typed value", async ({
  page,
}) => {
  const bodies: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/qr/approve"))
      bodies.push(request.postDataJSON());
  });
  await page.goto(`/login/scan/${DEMO_LOGIN.id}`);
  const suffix = page.getByLabel("Code ends in");
  await suffix.fill("ZZZZ");
  await page.getByRole("button", { name: "Approve login" }).click();
  await expect(page.locator("#code-suffix-error")).toBeVisible();
  await expect(suffix).toHaveValue("ZZZZ");
  await suffix.fill(DEMO_LOGIN.code.slice(-4));
  await page.getByRole("button", { name: "Approve login" }).click();
  await expect(
    page.getByRole("heading", { name: "Approved", exact: true }),
  ).toBeVisible();
  // The approve call carries the request id and suffix only: no otp, no
  // delivery channel, no chosen target account.
  expect(bodies).toEqual([
    { id: DEMO_LOGIN.id, suffix: "ZZZZ" },
    { id: DEMO_LOGIN.id, suffix: DEMO_LOGIN.code.slice(-4) },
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
        status: "pending",
        targetName: null,
        deviceLabel: "Waiting computer",
      },
    });
  });
  await page.goto(`/login/scan/${DEMO_LOGIN.id}`);
  // The lookup rides the new unified qr info endpoint by request id.
  await expect.poll(() => infoQueries.length).toBeGreaterThan(0);
  expect(infoQueries[0]).toBe(`?id=${DEMO_LOGIN.id}`);
  const approve = page.getByRole("button", { name: "Approve login" });
  await expect(approve).toBeDisabled();
  // No separate verification state exists any more: the typed suffix is the
  // proof, so there is no Check verification again control.
  await expect(
    page.getByRole("button", { name: "Check verification again" }),
  ).toHaveCount(0);
  await page.getByLabel("Code ends in").fill(DEMO_LOGIN.code.slice(-4));
  await expect(approve).toBeEnabled();
});

test("expired request cannot be approved", async ({ page }) => {
  await page.route("**/api/auth/qr/info?**", (route) =>
    route.fulfill({
      json: { status: "expired", targetName: null, deviceLabel: null },
    }),
  );
  await page.goto(`/login/scan/${DEMO_LOGIN.id}`);
  await expect(
    page.getByRole("heading", { name: "Code no longer valid" }),
  ).toBeVisible();
  await expect(
    page.getByText("Ask the other device to show a fresh QR code.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve login" })).toHaveCount(
    0,
  );
});

test("a named staff request names who signs in as and approves without otp or delivery", async ({
  page,
}) => {
  let body: unknown;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/qr/approve"))
      body = request.postDataJSON();
  });
  await page.route("**/api/auth/qr/info?**", (route) =>
    route.fulfill({
      json: {
        status: "pending",
        purpose: "staff",
        targetName: "Packing operator",
        requestedName: "Packing operator",
        deviceLabel: "Factory tablet",
      },
    }),
  );
  await page.route("**/api/auth/qr/approve", (route) =>
    route.fulfill({
      json: {
        grantedTo: "11111111-1111-4111-8111-111111111111",
        grantedName: "Packing operator",
        grantedSelf: false,
      },
    }),
  );
  await page.goto(`/login/scan/${DEMO_LOGIN.id}`);
  // The owner sees the named staff member the waiting device signs in as.
  await expect(page.getByText("Claims to be", { exact: true })).toBeVisible();
  await expect(page.getByText("Factory tablet", { exact: true })).toBeVisible();
  await expect(page.getByText("Signs in as", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Packing operator", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Code ends in").fill(DEMO_LOGIN.code.slice(-4));
  await page.getByRole("button", { name: "Approve login" }).click();
  await expect(
    page.getByRole("heading", { name: "Approved", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/can now sign in as Packing operator\./),
  ).toBeVisible();
  expect(body).toEqual({
    id: DEMO_LOGIN.id,
    suffix: DEMO_LOGIN.code.slice(-4),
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
  await page.goto(`/login/scan/${DEMO_LOGIN.id}`);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve login" })).toHaveCount(
    0,
  );
  expect(approvals).toBe(0);
});
