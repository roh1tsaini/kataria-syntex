import { test, expect } from "./fixtures/app";
import type { Page } from "@playwright/test";

const setupKey = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const setupId = "33333333-3333-4333-8333-333333333333";

async function setupPage(page: Page, authenticated = false) {
  if (!authenticated)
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
  await page.goto("/auth?mode=owner-setup");
  await page.getByLabel("Mobile number").fill("+919876543210");
  await page.getByLabel("Telegram code").fill("654321");
}

function pendingSetup(expiresAt = new Date(Date.now() + 60_000).toISOString()) {
  return {
    requestId: setupId,
    secret: setupKey,
    uri: `otpauth://totp/Kataria%20Syntex:Super%20Admin?secret=${setupKey}&issuer=Kataria%20Syntex`,
    expiresAt,
    ticket: "private-enrollment-ticket",
  };
}

test("setup keeps the original device proof on retry and hides the key after an uncertain confirmation", async ({
  page,
}) => {
  const claims: unknown[] = [];
  let confirmations = 0;
  await page.route("**/api/auth/owner/enrollment/start", async (route) => {
    const body: unknown = route.request().postDataJSON();
    claims.push(body);
    if (claims.length === 1) return route.abort("connectionfailed");
    return route.fulfill({ json: pendingSetup() });
  });
  await page.route("**/api/auth/owner/enrollment/confirm", async (route) => {
    confirmations++;
    return route.abort("connectionfailed");
  });
  await setupPage(page);
  await page.getByRole("button", { name: "Start setup" }).click();
  await expect(
    page.getByText(
      "Could not reach the server. Check your connection and try again.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Start setup" }).click();
  await expect(page.getByText(setupKey, { exact: true })).toBeVisible();
  expect(claims).toHaveLength(2);
  expect(claims[0]).toEqual(claims[1]);
  await page.getByLabel("Authenticator code").fill("123456");
  await page.getByRole("button", { name: "Confirm setup" }).click();
  await expect(
    page.getByText(
      "Could not reach the server. Check your connection and try again.",
    ),
  ).toBeVisible();
  await expect(page.getByText(setupKey, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Start setup" })).toBeVisible();
  expect(confirmations).toBe(1);
  const storage = await page.evaluate(() =>
    JSON.stringify({
      local: { ...localStorage },
      session: { ...sessionStorage },
    }),
  );
  for (const privateValue of [
    setupKey,
    "private-enrollment-ticket",
    "654321",
  ]) {
    expect(storage).not.toContain(privateValue);
    expect(page.url()).not.toContain(privateValue);
  }
});

test("expired setup removes the key and both verification codes", async ({
  page,
}) => {
  await page.clock.install();
  await page.route("**/api/auth/owner/enrollment/start", (route) =>
    route.fulfill({
      json: pendingSetup(new Date(Date.now() + 5000).toISOString()),
    }),
  );
  await setupPage(page);
  await page.getByRole("button", { name: "Start setup" }).click();
  await expect(page.getByText(setupKey, { exact: true })).toBeVisible();
  await page.getByLabel("Authenticator code").fill("123456");
  await page.clock.fastForward(10_000);
  await expect(page.getByText(setupKey, { exact: true })).toHaveCount(0);
  await expect(page.getByText("Setup expired", { exact: false })).toBeVisible();
  await expect(page.getByLabel("Telegram code")).toHaveValue("");
  await expect(page.getByLabel("Authenticator code")).toHaveCount(0);
});

test("a signed-in Super Admin can open replacement setup without losing the current session", async ({
  page,
}) => {
  await setupPage(page, true);
  await expect(page).toHaveURL(/\/auth\?mode=owner-setup$/);
  await expect(page.getByRole("button", { name: "Start setup" })).toBeVisible();
  await expect(page.getByText(setupKey, { exact: true })).toHaveCount(0);
});
