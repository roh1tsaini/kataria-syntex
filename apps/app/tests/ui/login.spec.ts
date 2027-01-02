import { test, expect } from "./fixtures/app";
import type { Page } from "@playwright/test";
import { DEV_CODE, DEV_LOGIN } from "../../scripts/dev-mode/records";

/**
 * Signs the page out: the session read fails, the sign-in settings answer
 * with a test key, and a stub Turnstile widget hands back a token, so the one
 * identifier form can be driven exactly like a plain browser drives it.
 */
async function guest(page: Page, autoToken = true) {
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ status: 401, json: { error: "unauthorized" } }),
  );
  await page.route("**/api/auth/config", (route) =>
    route.fulfill({ json: { turnstileSiteKey: "test-key" } }),
  );
  await page.addInitScript((immediate) => {
    Object.assign(window, {
      turnstile: {
        render: (
          _element: HTMLElement,
          options: { callback: (token: string) => void },
        ) => {
          if (immediate) options.callback("test-token");
          else {
            const target = window as unknown as {
              __turnstileCallbacks?: ((token: string) => void)[];
            };
            target.__turnstileCallbacks ??= [];
            target.__turnstileCallbacks.push(options.callback);
          }
          return "widget";
        },
        remove: () => {},
      },
    });
  }, autoToken);
}

function wide(page: Page) {
  return (page.viewportSize()?.width ?? 0) >= 768;
}

/** Switches to Email when needed, fills the identifier, and continues to the code step. */
async function startCodeStep(page: Page, identifier = "operator") {
  await page.getByRole("button", { name: "Email", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill(identifier);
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

test("one sign-in screen signs in with the 8-character code", async ({
  page,
}) => {
  await guest(page);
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
  await expect(page).toHaveTitle("threads");
  // One screen for everyone: no tabs, no owner setup link and no public
  // signup flow anywhere on it.
  await expect(
    page.getByRole("heading", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: "threads", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /create account|owner sign in/i }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: /owner setup|enroll|create account/i }),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /download/i })).toHaveCount(0);
  // Phone number is chosen at first and takes focus right away.
  await expect(
    page.getByRole("button", { name: "Phone number", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const phoneField = page.getByLabel("Phone number", { exact: true });
  await expect(phoneField).toBeVisible();
  await expect(phoneField).toBeFocused();
  await expectNeutralCopy(page);
  await page.getByRole("button", { name: "Email", exact: true }).click();
  const identifier = page.getByLabel("Email", { exact: true });
  await expect(identifier).toBeVisible();
  await expect(identifier).toBeFocused();
  await identifier.fill("operator");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  // The code step keeps the copy neutral and focuses the code field.
  const code = page.getByLabel("Code", { exact: true });
  await expect(code).toBeVisible();
  await expect(code).toBeFocused();
  await expectNeutralCopy(page);
  expect(starts).toBe(1);
  expect(startBody.identifier).toBe("operator");
  await code.fill(DEV_CODE);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/auth/);
  expect(claims).toBe(1);
  // The claim presents the same request identity the start issued, with the
  // bare code, and nothing about a delivery channel.
  expect(claimBody.code).toBe(DEV_CODE);
  expect(claimBody.requestId).toBe(startBody.requestId);
  expect(claimBody.claimSecret).toBe(startBody.claimSecret);
  expect(typeof claimBody.ticket).toBe("string");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("phone keeps the identifier box primary with no QR sign-in requester", async ({
  page,
}) => {
  test.skip(wide(page), "Phone layout only");
  await guest(page);
  let qrStarts = 0;
  await page.route("**/api/auth/qr/start", async (route) => {
    qrStarts += 1;
    await route.fallback();
  });
  await page.goto("/auth");
  const identifier = page.getByLabel("Phone number", {
    exact: true,
  });
  await expect(identifier).toBeVisible();
  await expect(identifier).toBeFocused();
  // Phone shows only the form: no QR heading, button, code frame or request.
  await expect(
    page.getByRole("heading", { name: "Sign in with QR code", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Sign in with QR code", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".auth-split")).toHaveCount(0);
  await expect(page.locator(".qr-code-frame")).toHaveCount(0);
  await expect(page.getByText("Login code", { exact: true })).toHaveCount(0);
  expect(qrStarts).toBe(0);
});

test("wide paints the split screen with the QR already running beside the form", async ({
  page,
}) => {
  test.skip(!wide(page), "Wide layout only");
  await guest(page);
  const startBodies: unknown[] = [];
  await page.route("**/api/auth/qr/start", async (route) => {
    startBodies.push(route.request().postDataJSON());
    await route.fallback();
  });
  await page.goto("/auth");
  await expect(
    page.locator('main.auth-page[data-layout="split"]'),
  ).toBeVisible();
  // The QR side starts on its own: no tap on a Sign in with QR code button.
  await expect(
    page.getByRole("button", { name: "Sign in with QR code", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Sign in with QR code", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".auth-split-qr .qr-code-frame")).toBeVisible();
  await expect(page.getByText(DEV_LOGIN.code, { exact: true })).toBeVisible();
  // The code never folds onto a second line.
  expect(
    await page
      .locator(".code-text-line")
      .evaluate((line) => line.getClientRects().length),
  ).toBe(1);
  if ((await page.locator(".auth-split-qr .auth-challenge").count()) > 0)
    expect(startBodies).toEqual([{ turnstileToken: "test-token" }]);
  else expect(startBodies).toEqual([{}]);
  // The single-box login runs side by side with it.
  await expect(page.locator(".auth-split-form")).toBeVisible();
  await expect(
    page
      .locator(".auth-split-form")
      .getByLabel("Phone number", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expectNeutralCopy(page);
});

test("wide QR waits for the Turnstile token before it starts a sign-in", async ({
  page,
}) => {
  test.skip(!wide(page), "Wide layout only");
  await guest(page, false);
  const startBodies: unknown[] = [];
  await page.route("**/api/auth/qr/start", async (route) => {
    startBodies.push(route.request().postDataJSON());
    await route.fallback();
  });
  await page.goto("/auth");
  await expect(
    page.getByRole("heading", { name: "Sign in with QR code", exact: true }),
  ).toBeVisible();
  // The Dev mode build skips the browser challenge and starts at once.
  if ((await page.locator(".auth-split-qr .auth-challenge").count()) === 0) {
    await expect(
      page.locator(".auth-split-qr .qr-code-frame:not([data-waiting])"),
    ).toBeVisible();
    expect(startBodies).toEqual([{}]);
    return;
  }
  // No token yet: the panel waits with no request and no QR frame.
  await expect(
    page.locator(".auth-split-qr .qr-code-frame[data-waiting]"),
  ).toBeVisible();
  await expect(
    page.locator(".auth-split-qr").getByText("Starting…", { exact: true }),
  ).toBeVisible();
  expect(startBodies).toHaveLength(0);
  await page.evaluate(() => {
    const callbacks = (
      window as unknown as {
        __turnstileCallbacks?: ((token: string) => void)[];
      }
    ).__turnstileCallbacks;
    if (!callbacks?.length) throw new Error("Missing Turnstile callback");
    for (const callback of callbacks) callback("qr-token");
  });
  await expect(
    page.locator(".auth-split-qr .qr-code-frame:not([data-waiting])"),
  ).toBeVisible();
  expect(startBodies).toEqual([{ turnstileToken: "qr-token" }]);
});

test("a QR sign-in that cannot start waits for a tap", async ({ page }) => {
  test.skip(!wide(page), "Wide layout only");
  await guest(page);
  let starts = 0;
  await page.route("**/api/auth/qr/start", async (route) => {
    starts += 1;
    if (starts === 1) await route.abort();
    else await route.fallback();
  });
  await page.goto("/auth");
  const side = page.locator(".auth-split-qr");
  const retry = side.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  await page.waitForTimeout(600);
  expect(starts).toBe(1);
  await retry.click();
  await expect(page.getByText(DEV_LOGIN.code, { exact: true })).toBeVisible();
  expect(starts).toBe(2);
});

test("a rejected code keeps the entry and starts no new request", async ({
  page,
}) => {
  await guest(page);
  let starts = 0;
  let startBody: Record<string, unknown> = {};
  await page.route("**/api/auth/login/start", async (route) => {
    starts++;
    startBody = route.request().postDataJSON();
    await route.fallback();
  });
  let claimBody: Record<string, unknown> = {};
  await page.route("**/api/auth/login/claim", (route) => {
    claimBody = route.request().postDataJSON();
    return route.fulfill({ status: 401, json: { error: "invalid_code" } });
  });
  await page.goto("/auth");
  await startCodeStep(page);
  const code = page.getByLabel("Code", { exact: true });
  await code.fill(DEV_CODE);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText: "That code was not accepted",
    }),
  ).toBeVisible();
  await expect(code).toHaveAttribute("aria-invalid", "true");
  await expect(code).toHaveValue(DEV_CODE);
  expect(starts).toBe(1);
  // The rejected claim presented the request identity the start issued, and
  // the screen never shows the private ticket.
  expect(claimBody.code).toBe(DEV_CODE);
  expect(claimBody.requestId).toBe(startBody.requestId);
  expect(claimBody.claimSecret).toBe(startBody.claimSecret);
  expect(await page.locator("main").innerText()).not.toContain(
    DEV_LOGIN.ticket,
  );
  await expectNeutralCopy(page);
});

test("the code box takes typing and pasting in any shape", async ({ page }) => {
  await guest(page);
  await page.goto("/auth");
  await startCodeStep(page);
  const code = page.getByLabel("Code", { exact: true });
  const signIn = page.getByRole("button", { name: "Sign in", exact: true });
  // A phone opens the text keyboard with capitals and offers the code.
  await expect(code).toHaveAttribute("inputmode", "text");
  await expect(code).toHaveAttribute("autocapitalize", "characters");
  await expect(code).toHaveAttribute("autocomplete", "one-time-code");
  await expect(code).toHaveAttribute("spellcheck", "false");
  await expect(
    page.getByText("If no code arrives, a trusted person can give you one."),
  ).toBeVisible();
  // Small letters, spaces and the dash are accepted; look-alikes are not.
  await code.pressSequentially("k7m 0o1il-4xr");
  await expect(code).toHaveValue("K7M4XR");
  await expect(signIn).toBeDisabled();
  // A character typed in the middle stays where it was typed.
  await code.press("Home");
  for (let step = 0; step < 3; step += 1) await code.press("ArrowRight");
  await code.pressSequentially("p");
  await code.press("End");
  await code.pressSequentially("tz");
  await expect(code).toHaveValue("K7MP4XRT");
  await expect(signIn).toBeEnabled();
  // A pasted code, dash and spaces included, lands whole.
  await code.clear();
  await code.focus();
  await page.keyboard.insertText("  k7mp-4xrt ");
  await expect(code).toHaveValue("K7MP4XRT");
  await signIn.click();
  await expect(page).not.toHaveURL(/\/auth/);
});

test("start over returns to the identifier box with the entry kept", async ({
  page,
}) => {
  await guest(page);
  await page.goto("/auth");
  await startCodeStep(page, "operator");
  await page.getByRole("button", { name: "Start over", exact: true }).click();
  const identifier = page.getByLabel("Email", {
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
  await page.getByRole("button", { name: "Email", exact: true }).click();
  const identifier = page.getByLabel("Email", {
    exact: true,
  });
  await identifier.fill("operator");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText: "Could not reach the server",
    }),
  ).toBeVisible();
  await expect(identifier).toHaveAttribute("aria-invalid", "true");
  await expect(identifier).toHaveValue("operator");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
});

test("a start the server refused is not sent again as it was", async ({
  page,
}) => {
  await guest(page);
  const ids: string[] = [];
  await page.route("**/api/auth/login/start", async (route) => {
    ids.push(route.request().postDataJSON().requestId);
    // The first answer is lost, and the request has expired by the second try.
    if (ids.length === 1) return route.abort("connectionfailed");
    if (ids[ids.length - 1] === ids[0])
      return route.fulfill({ status: 401, json: { error: "invalid_code" } });
    return route.fallback();
  });
  await page.goto("/auth");
  await page.getByRole("button", { name: "Email", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill("operator");
  const send = page.getByRole("button", { name: "Continue", exact: true });
  await send.click();
  await expect.poll(() => ids.length).toBe(1);
  await send.click();
  await expect.poll(() => ids.length).toBe(2);
  await send.click();
  await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
  expect(ids[1]).toBe(ids[0]);
  expect(ids[2]).not.toBe(ids[0]);
});

test("an app too old to sign in is asked to update, not signed out", async ({
  page,
}, info) => {
  await guest(page);
  await page.route("**/api/auth/login/start", (route) =>
    route.fulfill({
      status: 426,
      json: { error: "update_required", minVersion: "9999.0" },
    }),
  );
  await page.goto("/auth");
  await page.getByRole("button", { name: "Email", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill("operator");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Update required" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button")).toHaveCount(1);
  await expect(page.getByText("Your session expired")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("update-required.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: info.outputPath("update-required-dark.png") });
});

test("the code goes into eight boxes in two groups and still works as one field", async ({
  page,
}) => {
  await guest(page);
  await page.goto("/auth");
  await startCodeStep(page);
  const code = page.getByLabel("Code", { exact: true });
  const boxes = page.locator(".code-box");
  await expect(boxes).toHaveCount(8);
  await expect(page.locator(".code-group")).toHaveCount(2);
  await expect(page.locator(".code-dash")).toHaveCount(1);
  // Every box has one size, on either side of the dash, inside the screen.
  const sizes = await boxes.evaluateAll((items) =>
    items.map((item) => {
      const { width, right } = item.getBoundingClientRect();
      return { width: Math.round(width), inside: right <= innerWidth };
    }),
  );
  expect(new Set(sizes.map((size) => size.width)).size).toBe(1);
  expect(sizes.every((size) => size.inside)).toBe(true);

  // The box being typed in is marked, and small letters become capitals.
  await expect(boxes.nth(0)).toHaveAttribute("data-active", "true");
  await code.pressSequentially("k7mp");
  await expect(boxes.nth(4)).toHaveAttribute("data-active", "true");
  await code.pressSequentially("4xrt");
  await expect(boxes).toHaveText(["K", "7", "M", "P", "4", "X", "R", "T"]);

  // A tap on a box puts the caret there, and typing replaces that character.
  const third = await boxes.nth(2).boundingBox();
  if (!third) throw new Error("Missing box");
  await page.mouse.click(third.x + third.width / 2, third.y + third.height / 2);
  await expect(boxes.nth(2)).toHaveAttribute("data-active", "true");
  await page.keyboard.press("w");
  await expect(code).toHaveValue("K7WP4XRT");
  await page.keyboard.press("Backspace");
  await expect(code).toHaveValue("K7P4XRT");

  // A pasted code may carry its dash and spaces.
  await code.fill("");
  await code.evaluate((input: HTMLInputElement) => {
    input.focus();
    document.execCommand("insertText", false, " abcd-efgh ");
  });
  await expect(code).toHaveValue("ABCDEFGH");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
});
