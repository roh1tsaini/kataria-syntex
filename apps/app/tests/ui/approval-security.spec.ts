import { test, expect } from "./fixtures/app";

const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

test("manual device proof approves only the owner without fetching staff targets", async ({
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
  await code.fill("KSYNDEMK2226ABCD");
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
  expect(body).toEqual({
    code: "KSYN-DEMK-2226-ABCD",
    targetUserId: owner,
    claimMethod: "qr",
  });
  expect(privateReads).toEqual([]);
});

test("owner scan rejects a wrong suffix and preserves the typed value", async ({
  page,
}) => {
  await page.goto("/login/scan/demo-login-request");
  const suffix = page.getByLabel("Code ends in");
  await suffix.fill("ZZZZ");
  await page.getByRole("button", { name: "Approve login" }).click();
  await expect(page.locator("#code-suffix-error")).toBeVisible();
  await expect(suffix).toHaveValue("ZZZZ");
  await suffix.fill("ABCD");
  await page.getByRole("button", { name: "Approve login" }).click();
  await expect(
    page.getByRole("heading", { name: "Approved", exact: true }),
  ).toBeVisible();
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
    page.getByRole("button", { name: "Check verification again" }),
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

test("a staff-purpose response cannot enable retired device approval", async ({
  page,
}, testInfo) => {
  let approvals = 0;
  await page.route("**/api/auth/qr/info?**", (route) =>
    route.fulfill({
      json: {
        status: "pending",
        purpose: "staff",
        targetName: "Operator",
        deviceLabel: "Computer",
      },
    }),
  );
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/qr/approve")) approvals++;
  });
  await page.goto("/login/scan/demo-login-request");
  await page.getByLabel("Code ends in").fill("ABCD");
  await expect(
    page.getByRole("button", { name: "Approve login" }),
  ).toBeDisabled();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(
    page.getByText(
      "This sign-in request cannot be approved here. Staff sign in with an 8-digit code.",
    ),
  ).toBeVisible();
  await expect(page.getByText("Signs in as")).toHaveCount(0);
  await expect(page.getByText("Choose an account below")).toHaveCount(0);
  await page.goto("/settings?section=devices");
  await page.getByRole("button", { name: "Sign in device" }).click();
  // Wide PC web opens code entry directly; phone shows the method chooser.
  if (testInfo.project.name !== "wide")
    await page.getByRole("button", { name: /Enter login code/ }).click();
  await page.getByLabel("Login code").fill("KSYNDEMK2226ABCD");
  await expect(
    page.getByText(
      "This sign-in request cannot be approved here. Staff sign in with an 8-digit code.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Approve device", exact: true }),
  ).toBeDisabled();
  expect(approvals).toBe(0);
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
