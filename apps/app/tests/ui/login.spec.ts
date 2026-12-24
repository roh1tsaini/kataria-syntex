import { test, expect } from "./fixtures/app";
import type { Page } from "@playwright/test";
import { DEMO_CODE, DEMO_LOGIN } from "../../scripts/demo/content/records";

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

/** Fills the one identifier box and continues to the code step. */
async function startCodeStep(page: Page, identifier = "operator") {
  await page.getByLabel("Email or phone", { exact: true }).fill(identifier);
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
  test(`one sign-in screen signs in with the 8-digit code in ${mode} mode`, async ({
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
    await expect(page).toHaveTitle("threads.");
    // One screen for everyone: no tabs, no owner setup link and no public
    // signup flow anywhere on it.
    await expect(
      page.getByRole("heading", { name: "Sign in", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("img", { name: "threads.", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /create account|owner sign in/i }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /owner setup|enroll|create account/i }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: "Get the desktop or Android app",
        exact: true,
      }),
    ).toHaveAttribute("href", "/downloads");
    // The single identifier box is the primary action and takes focus first.
    const identifier = page.getByLabel("Email or phone", {
      exact: true,
    });
    await expect(identifier).toBeVisible();
    await expect(identifier).toBeFocused();
    await expectNeutralCopy(page);
    await identifier.fill("operator");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    // The code step keeps the copy neutral and focuses the code field.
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
  const identifier = page.getByLabel("Email or phone", {
    exact: true,
  });
  await expect(identifier).toBeVisible();
  await expect(identifier).toBeFocused();
  // Phone shows only the form: no QR heading, button, code frame or request.
  await expect(
    page.getByRole("heading", { name: "Log in via QR", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Log in via QR", exact: true }),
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
  // The QR side starts on its own: no tap on a Log in via QR button.
  await expect(
    page.getByRole("button", { name: "Log in via QR", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Log in via QR", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".auth-split-qr .qr-code-frame")).toBeVisible();
  await expect(page.getByText(DEMO_LOGIN.code, { exact: true })).toBeVisible();
  if ((await page.locator(".auth-split-qr .auth-challenge").count()) > 0)
    expect(startBodies).toEqual([{ turnstileToken: "test-token" }]);
  else expect(startBodies).toEqual([{}]);
  // The single-box login runs side by side with it.
  await expect(page.locator(".auth-split-form")).toBeVisible();
  await expect(
    page
      .locator(".auth-split-form")
      .getByLabel("Email or phone", { exact: true }),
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
    page.getByRole("heading", { name: "Log in via QR", exact: true }),
  ).toBeVisible();
  // The Dev mode build skips the browser challenge and starts at once.
  if ((await page.locator(".auth-split-qr .auth-challenge").count()) === 0) {
    await expect(page.locator(".auth-split-qr .qr-code-frame")).toBeVisible();
    expect(startBodies).toEqual([{}]);
    return;
  }
  // No token yet: the panel stays idle with no request and no QR frame.
  await expect(page.locator(".auth-split-qr .qr-code-frame")).toHaveCount(0);
  await expect(
    page.locator(".auth-split-qr").getByText("Starting…", { exact: true }),
  ).toHaveCount(0);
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
  await expect(page.locator(".auth-split-qr .qr-code-frame")).toBeVisible();
  expect(startBodies).toEqual([{ turnstileToken: "qr-token" }]);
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
    page.locator(".toast-slot", {
      hasText: "That code was not accepted. Check it and try again.",
    }),
  ).toBeVisible();
  await expect(code).toHaveAttribute("aria-invalid", "true");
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
  const identifier = page.getByLabel("Email or phone", {
    exact: true,
  });
  await expect(identifier).toBeVisible();
  await expect(identifier).toHaveValue("operator");
  await expect(identifier).toBeFocused();
  await expect(page.getByLabel("Code", { exact: true })).toHaveCount(0);
  await expectNeutralCopy(page);
});

for (const mode of ["light", "dark"] as const) {
  test(`the loading spinner is eight single-tone radial spokes in ${mode} mode`, async ({
    page,
  }) => {
    await guest(page);
    await page.addInitScript(
      (value) => localStorage.setItem("kataria-theme", value),
      mode,
    );
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/auth/config", async (route) => {
      await held;
      await route.fulfill({ json: { turnstileSiteKey: "test-key" } });
    });
    try {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto("/auth");
      const spinner = page.locator("[data-slot='spinner']").first();
      await expect(spinner).toBeVisible();
      const shape = await spinner.evaluate((svg) => {
        const lines = Array.from(svg.querySelectorAll("line"));
        const spokes = lines.map((line) => {
          const x1 = Number(line.getAttribute("x1"));
          const y1 = Number(line.getAttribute("y1"));
          const x2 = Number(line.getAttribute("x2"));
          const y2 = Number(line.getAttribute("y2"));
          const dx1 = x1 - 12;
          const dy1 = y1 - 12;
          const dx2 = x2 - 12;
          const dy2 = y2 - 12;
          const angle1 = (Math.atan2(dx1, -dy1) * 180) / Math.PI;
          const angle2 = (Math.atan2(dx2, -dy2) * 180) / Math.PI;
          const aligned =
            Math.abs(((((angle1 - angle2) % 360) + 540) % 360) - 180) < 0.2;
          return {
            angle: (angle1 + 360) % 360,
            aligned,
            inner: Math.min(Math.hypot(dx1, dy1), Math.hypot(dx2, dy2)),
            outer: Math.max(Math.hypot(dx1, dy1), Math.hypot(dx2, dy2)),
          };
        });
        const style = getComputedStyle(svg);
        const descendants = Array.from(svg.querySelectorAll("*"));
        return {
          paths: svg.querySelectorAll("path").length,
          circles: svg.querySelectorAll("circle").length,
          lines: lines.length,
          opacityAttributes: svg.querySelectorAll(
            "[opacity], [stroke-opacity], [fill-opacity]",
          ).length,
          opacityValues: [
            style.opacity,
            ...descendants.map((node) => getComputedStyle(node).opacity),
          ],
          fillAttribute: svg.getAttribute("fill"),
          strokeAttribute: svg.getAttribute("stroke"),
          stroke: style.stroke,
          color: style.color,
          parentColor: svg.parentElement
            ? getComputedStyle(svg.parentElement).color
            : "",
          lineStrokes: lines.map((line) => getComputedStyle(line).stroke),
          strokeWidth: style.strokeWidth,
          strokeLinecap: style.strokeLinecap,
          hasSpinClass: svg.classList.contains("animate-spin"),
          animationName: style.animationName,
          animationDuration: style.animationDuration,
          animationTimingFunction: style.animationTimingFunction,
          animationIterationCount: style.animationIterationCount,
          spokes,
        };
      });
      expect(shape.paths).toBe(0);
      expect(shape.circles).toBe(0);
      expect(shape.lines).toBe(8);
      expect(shape.opacityAttributes).toBe(0);
      expect(shape.opacityValues.every((value) => value === "1")).toBe(true);
      expect(shape.fillAttribute).toBe("none");
      expect(shape.strokeAttribute).toBe("currentColor");
      expect(shape.color).toBe(shape.parentColor);
      expect(shape.stroke).toBe(shape.parentColor);
      expect(
        shape.lineStrokes.every((value) => value === shape.parentColor),
      ).toBe(true);
      expect(shape.strokeWidth).toBe("2px");
      expect(shape.strokeLinecap).toBe("round");
      expect(shape.hasSpinClass).toBe(true);
      expect(shape.animationName).toBe("spin");
      expect(shape.animationDuration).toBe("1s");
      expect(shape.animationTimingFunction).toBe("linear");
      expect(shape.animationIterationCount).toBe("infinite");
      const angles = shape.spokes
        .map((spoke) => Math.round(spoke.angle))
        .sort((a, b) => a - b);
      expect(angles).toEqual([0, 45, 90, 135, 180, 225, 270, 315]);
      for (const spoke of shape.spokes) {
        expect(spoke.aligned).toBe(true);
        expect(spoke.inner).toBeGreaterThanOrEqual(5.99);
        expect(spoke.inner).toBeLessThanOrEqual(6.01);
        expect(spoke.outer).toBeGreaterThanOrEqual(9.99);
        expect(spoke.outer).toBeLessThanOrEqual(10.01);
      }
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect
        .poll(() =>
          spinner.evaluate((svg) => getComputedStyle(svg).animationName),
        )
        .toBe("reduced-spinner-pulse");
    } finally {
      release();
    }
  });
}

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
  const identifier = page.getByLabel("Email or phone", {
    exact: true,
  });
  await identifier.fill("operator");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText:
        "Could not reach the server. Check your connection and try again.",
    }),
  ).toBeVisible();
  await expect(identifier).toHaveAttribute("aria-invalid", "true");
  await expect(identifier).toHaveValue("operator");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
});
