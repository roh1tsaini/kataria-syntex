import { test, expect } from "./fixtures/app";
import type { Page } from "@playwright/test";
import { DEMO_CODE, DEMO_LOGIN } from "../../scripts/demo/content/records";

/**
 * Signs the page out: the session read fails, the sign-in settings answer
 * with a test key, and a stub Turnstile widget hands back a token, so the one
 * identifier form can be driven exactly like a plain browser drives it.
 */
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

function wide(page: Page) {
  return (page.viewportSize()?.width ?? 0) >= 768;
}

/** Fills the one identifier box and continues to the code step. */
async function startCodeStep(page: Page, identifier = "operator") {
  await page
    .getByLabel("Username, email or phone", { exact: true })
    .fill(identifier);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
}

/** The signed-out screen never names a delivery channel or an authenticator. */
async function expectNeutralCopy(page: Page) {
  const text = await page.evaluate(
    () => document.querySelector("main")?.innerText ?? "",
  );
  expect(text).not.toMatch(/telegram|authenticator/i);
}

for (const mode of ["light", "dark"] as const) {
  test(`one sign-in screen signs any role in with the 8-digit code in ${mode} mode`, async ({
    page,
  }) => {
    await guest(page);
    await page.addInitScript(
      (value) => localStorage.setItem("kataria-theme", value),
      mode,
    );
    let starts = 0;
    let startBody: Record<string, unknown> = {};
    await page.route("**/api/auth/login/start", async (route) => {
      starts++;
      startBody = route.request().postDataJSON();
      await route.fallback();
    });
    let claims = 0;
    let claimBody: Record<string, unknown> = {};
    await page.route("**/api/auth/login/claim", async (route) => {
      claims++;
      claimBody = route.request().postDataJSON();
      await route.fallback();
    });
    await page.goto("/auth");
    // One screen for every role: no Owner or Staff tabs, no owner setup link
    // and no public signup flow anywhere on it.
    await expect(
      page.getByRole("heading", { name: "Sign in", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Use your username, email or phone to continue.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^(Owner|Staff)$/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /create account|owner sign in/i }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /owner setup|enroll|create account/i }),
    ).toHaveCount(0);
    // The single identifier box is the primary action and takes focus first.
    const identifier = page.getByLabel("Username, email or phone", {
      exact: true,
    });
    await expect(identifier).toBeVisible();
    await expect(identifier).toBeFocused();
    await expectNeutralCopy(page);
    await identifier.fill("operator");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    // The code step keeps the copy neutral and focuses the code field.
    await expect(
      page.getByText("Enter the 8-digit code to continue.", { exact: true }),
    ).toBeVisible();
    const code = page.getByLabel("Code", { exact: true });
    await expect(code).toBeVisible();
    await expect(code).toBeFocused();
    await expectNeutralCopy(page);
    expect(starts).toBe(1);
    expect(startBody.identifier).toBe("operator");
    await code.fill(DEMO_CODE);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).not.toHaveURL(/\/auth/);
    expect(claims).toBe(1);
    // The claim presents the same request identity the start issued, with the
    // 8-digit code, and nothing about a delivery channel.
    expect(claimBody.code).toBe(DEMO_CODE);
    expect(claimBody.requestId).toBe(startBody.requestId);
    expect(claimBody.claimSecret).toBe(startBody.claimSecret);
    expect(typeof claimBody.ticket).toBe("string");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });
}

test("phone keeps the identifier box primary and reveals the QR only on request", async ({
  page,
}) => {
  test.skip(wide(page), "Phone layout only");
  await guest(page);
  await page.goto("/auth");
  const identifier = page.getByLabel("Username, email or phone", {
    exact: true,
  });
  await expect(identifier).toBeVisible();
  // No QR before the tap: no code frame, no login code text.
  await expect(page.locator(".qr-code-frame")).toHaveCount(0);
  await expect(page.getByText("Login code", { exact: true })).toHaveCount(0);
  await page
    .getByRole("button", { name: "Log in via QR", exact: true })
    .click();
  // The panel replaces the form and waits for a second tap to start.
  await expect(identifier).toHaveCount(0);
  await expect(
    page.getByText("Scan a QR code with a device that is already signed in.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator(".qr-code-frame")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Log in via QR", exact: true })
    .click();
  await expect(page.locator(".qr-code-frame")).toBeVisible();
  await expect(page.getByText("Login code", { exact: true })).toBeVisible();
  await expect(page.getByText(DEMO_LOGIN.code, { exact: true })).toBeVisible();
  await expect(
    page.getByText("Waiting for approval. Keep this page open.", {
      exact: true,
    }),
  ).toBeVisible();
  // Back returns to the identifier box and drops the QR again.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(identifier).toBeVisible();
  await expect(page.locator(".qr-code-frame")).toHaveCount(0);
});

test("wide paints the split screen with the QR already running beside the form", async ({
  page,
}) => {
  test.skip(!wide(page), "Wide layout only");
  await guest(page);
  await page.goto("/auth");
  await expect(
    page.locator('main.auth-page[data-layout="split"]'),
  ).toBeVisible();
  // The QR side starts on its own: no tap on a Log in via QR button.
  await expect(
    page.getByRole("button", { name: "Log in via QR", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Log in via QR", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".auth-split-qr .qr-code-frame")).toBeVisible();
  await expect(page.getByText(DEMO_LOGIN.code, { exact: true })).toBeVisible();
  // The single-box login runs side by side with it.
  await expect(page.locator(".auth-split-form")).toBeVisible();
  await expect(
    page
      .locator(".auth-split-form")
      .getByLabel("Username, email or phone", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expectNeutralCopy(page);
});

test("a rejected code keeps the entry and starts no new request", async ({
  page,
}) => {
  await guest(page);
  let starts = 0;
  await page.route("**/api/auth/login/start", async (route) => {
    starts++;
    await route.fallback();
  });
  await page.route("**/api/auth/login/claim", (route) =>
    route.fulfill({ status: 401, json: { error: "invalid_code" } }),
  );
  await page.goto("/auth");
  await startCodeStep(page);
  const code = page.getByLabel("Code", { exact: true });
  await code.fill(DEMO_CODE);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByText("That code was not accepted. Check it and try again.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(code).toHaveValue(DEMO_CODE);
  expect(starts).toBe(1);
  await expectNeutralCopy(page);
});

test("start over returns to the identifier box with the entry kept", async ({
  page,
}) => {
  await guest(page);
  await page.goto("/auth");
  await startCodeStep(page, "operator");
  await page.getByRole("button", { name: "Start over", exact: true }).click();
  const identifier = page.getByLabel("Username, email or phone", {
    exact: true,
  });
  await expect(identifier).toBeVisible();
  await expect(identifier).toHaveValue("operator");
  await expect(identifier).toBeFocused();
  await expect(page.getByLabel("Code", { exact: true })).toHaveCount(0);
  await expectNeutralCopy(page);
});

test("an uncertain start retries the same request identity", async ({
  page,
}) => {
  await guest(page);
  const requests: unknown[] = [];
  await page.route("**/api/auth/login/start", async (route) => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) return route.abort("connectionfailed");
    return route.fallback();
  });
  await page.goto("/auth");
  const identifier = page.getByLabel("Username, email or phone", {
    exact: true,
  });
  await identifier.fill("operator");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(identifier).toHaveAccessibleDescription(
    "Could not reach the server. Check your connection and try again.",
  );
  await expect(identifier).toHaveValue("operator");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
});
