import { test, expect } from "./fixtures/app";
import type { Page } from "@playwright/test";

async function guest(page: Page) {
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ status: 401, json: { error: "unauthorized" } }),
  );
  await page.route("**/api/auth/config", (route) =>
    route.fulfill({ json: { turnstileSiteKey: "test-key" } }),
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

for (const mode of ["light", "dark"]) {
  test(`staff sign-in starts automatically and accepts the owner code in ${mode}`, async ({
    page,
  }) => {
    await guest(page);
    await page.addInitScript(
      (value) => localStorage.setItem("kataria-theme", value),
      mode,
    );
    let starts = 0;
    let proof: Record<string, unknown> = {};
    await page.route("**/api/auth/staff-login/start", async (route) => {
      starts++;
      proof = route.request().postDataJSON();
      await route.fulfill({
        json: {
          requestId: proof.requestId,
          expiresAt: new Date(Date.now() + 300000).toISOString(),
          ticket: "test-ticket",
        },
      });
    });
    let claims = 0;
    await page.route("**/api/auth/staff-login/claim", async (route) => {
      claims++;
      const body: unknown = route.request().postDataJSON();
      expect(body).toMatchObject({
        requestId: proof.requestId,
        claimSecret: proof.claimSecret,
        otp: "12345678",
        ticket: "test-ticket",
      });
      await route.fulfill({
        json: {
          token: "A".repeat(43),
          user: {
            id: "operator",
            name: "Operator",
            username: "operator",
            phone: "+919876543210",
            email: null,
            role: "staff",
            workRole: {
              id: "33333333-3333-4333-8333-333333333333",
              name: "Stock viewer",
              permissions: ["stock.view"],
              allWorkPermissions: false,
              version: 1,
            },
            permissionVersion: 1,
          },
        },
      });
    });
    await page.goto("/auth");
    await expect(
      page.getByText("Use the account your owner set up for you.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: /create account|generate|approve device|SMS/i,
      }),
    ).toHaveCount(0);
    await page.getByLabel("Username, mobile or email").fill("operator");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(
      page.getByLabel("Sign-in code", { exact: true }),
    ).toBeVisible();
    expect(starts).toBe(1);
    await page.getByLabel("Sign-in code", { exact: true }).fill("12345678");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).not.toHaveURL(/\/auth/);
    expect(claims).toBe(1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });
}

test("uncertain start retries the original request and preserves its identity", async ({
  page,
}) => {
  await guest(page);
  const requests: unknown[] = [];
  await page.route("**/api/auth/staff-login/start", async (route) => {
    const body = route.request().postDataJSON();
    requests.push(body);
    if (requests.length === 1) return route.abort("connectionfailed");
    return route.fulfill({
      json: {
        requestId: body.requestId,
        expiresAt: new Date(Date.now() + 300000).toISOString(),
        ticket: "ticket",
      },
    });
  });
  await page.goto("/auth");
  await page.getByLabel("Username, mobile or email").fill("operator");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(
    page.getByLabel("Username, mobile or email"),
  ).toHaveAccessibleDescription(
    "Could not reach the server. Check your connection and try again.",
  );
  await expect(page.getByLabel("Username, mobile or email")).toHaveValue(
    "operator",
  );
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByLabel("Sign-in code", { exact: true })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
});
