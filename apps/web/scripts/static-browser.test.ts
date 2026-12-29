import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Page } from "@playwright/test";
import { resolve, extname } from "node:path";

const root = resolve(import.meta.dir, "../out");
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    if (path.startsWith("/api/"))
      return Response.json({ error: "test failure" }, { status: 503 });
    const name =
      path === "/" ? "/index.html" : extname(path) ? path : `${path}.html`;
    const file = Bun.file(resolve(root, `.${name}`));
    return (await file.exists())
      ? new Response(file)
      : new Response(Bun.file(`${root}/404.html`), { status: 404 });
  },
});
let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser?.close();
  server.stop();
});

const noOverflow = () => document.documentElement.scrollWidth <= innerWidth;
const pages = [
  "",
  "about",
  "products",
  "products/300-lichi",
  "shade-card",
  "contact",
  "links",
  "nope",
];

test("exported shell: skip link, navigation, phone menu and layout width", async () => {
  for (const width of [360, 390, 768, 1440, 1920]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      reducedMotion: "reduce",
    });
    await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) =>
      route.abort(),
    );
    for (const path of pages) {
      await page.goto(`${server.url}${path}`);
      expect(await page.locator("h1").count()).toBe(1);
      expect(await page.evaluate(noOverflow)).toBe(true);
    }

    await page.goto(`${server.url}about`);
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to content" });
    expect(await skip.evaluate((el) => el === document.activeElement)).toBe(
      true,
    );

    const menuButton = page.getByRole("button", { name: "Open menu" });
    if (width < 768) {
      await menuButton.click();
      const dialog = page.getByRole("dialog", { name: "Menu" });
      await dialog.waitFor();
      const current = dialog.getByRole("link", { name: "About" });
      expect(await current.getAttribute("aria-current")).toBe("page");
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press("Tab");
        expect(
          await dialog.evaluate((el) => el.contains(document.activeElement)),
        ).toBe(true);
      }
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      expect(
        await menuButton.evaluate((el) => el === document.activeElement),
      ).toBe(true);

      await menuButton.click();
      await dialog.getByRole("link", { name: "Yarns" }).click();
      await page.waitForURL(/\/products$/);
      expect(await dialog.isVisible()).toBe(false);
    } else {
      expect(await menuButton.isVisible()).toBe(false);
      const nav = page.getByRole("navigation", { name: "Main" });
      expect(
        await nav
          .getByRole("link", { name: "About" })
          .getAttribute("aria-current"),
      ).toBe("page");
      expect(
        await page
          .getByRole("banner")
          .getByRole("link", { name: "Send a requirement" })
          .isVisible(),
      ).toBe(true);
    }
    await page.close();
  }
}, 60000);

test("home story: the thread routes and draws, and the shade wall works by keyboard", async () => {
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      reducedMotion,
    });
    await page.goto(server.url.href);
    const story = page.locator("[data-thread]");
    await story.waitFor({ state: "attached" });
    expect(await story.getAttribute("data-thread")).toBe("ready");
    expect(
      await page
        .locator(".ks-thread")
        .evaluate((svg) => getComputedStyle(svg).pointerEvents),
    ).toBe("none");
    const offset = () =>
      page
        .locator(".ks-thread-route path")
        .first()
        .evaluate((path) =>
          Number.parseFloat(getComputedStyle(path).strokeDashoffset),
        );
    if (reducedMotion === "reduce") {
      // Reduced motion: complete from the start.
      expect(await offset()).toBeLessThan(1);
    } else {
      const before = await offset();
      await page.mouse.wheel(0, 2400);
      await page.waitForTimeout(800);
      expect(await offset()).toBeLessThan(before);
    }
    await page.close();
  }

  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(server.url.href);
  const wall = page.getByRole("radiogroup", { name: "Shades from the card" });
  const checked = wall.locator('[aria-checked="true"]');
  expect(await wall.locator('[tabindex="0"]').count()).toBe(1);
  const first = await checked.getAttribute("data-code");
  await checked.focus();
  await page.keyboard.press("ArrowRight");
  const second = await checked.getAttribute("data-code");
  expect(second).not.toBe(first);
  expect(await checked.evaluate((el) => el === document.activeElement)).toBe(
    true,
  );
  expect(
    await page
      .getByRole("link", { name: `Use this shade ${second}` })
      .getAttribute("href"),
  ).toBe(`/contact?shade=${second}`);
  await page.close();
}, 30000);

test("home shade wall: every swatch meets the 44 pixel touch target", async () => {
  for (const width of [360, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 800 },
      reducedMotion: "reduce",
    });
    await page.goto(server.url.href);
    const tiles = page
      .getByRole("radiogroup", { name: "Shades from the card" })
      .getByRole("radio");
    const boxes = await tiles.evaluateAll((elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      }),
    );
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) {
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    await page.close();
  }
}, 30000);

/**
 * Stands in for Cloudflare Turnstile, which the suite never reaches. A build
 * with a site key needs a token before it sends; one without ignores this.
 */
async function passSecurityCheck(page: Page) {
  await page.addInitScript(() => {
    window.turnstile = {
      render: (_target, options) => {
        options.callback("test-token");
        return "test-widget";
      },
      remove: () => {},
      reset: () => {},
    };
  });
}

test("contact form: labels, inline errors and a failed send that keeps the data", async () => {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) =>
    route.abort(),
  );
  await passSecurityCheck(page);
  await page.goto(`${server.url}contact`);
  const form = page.locator("form");
  const name = form.getByLabel("Your name");
  const email = form.getByLabel("Email address");
  const message = form.getByLabel("Requirement details");
  for (const label of [
    "Company name",
    "Phone or WhatsApp",
    "Yarn type",
    "Shade code",
    "Quantity",
    "Delivery location",
  ])
    expect(await form.getByLabel(label).count()).toBe(1);
  expect(await email.getAttribute("type")).toBe("email");
  expect(await form.getByLabel("Phone or WhatsApp").getAttribute("type")).toBe(
    "tel",
  );

  await form.getByRole("button", { name: "Send requirement" }).click();
  for (const field of [name, email, message])
    expect(await field.getAttribute("aria-invalid")).toBe("true");
  await page.waitForFunction(
    () => document.activeElement?.id === "inquiry-name",
  );
  const nameError = await name.getAttribute("aria-describedby");
  expect(nameError).toContain("inquiry-name-error");
  expect(await page.locator("#inquiry-name-error").textContent()).toContain(
    "at least 2 characters",
  );

  await name.fill("Test Buyer");
  expect(await name.getAttribute("aria-invalid")).toBeNull();
  await email.fill("buyer@example.com");
  await form.getByLabel("Shade code").fill("88L");
  await message.fill("Need 500 kg of dyed polyester yarn in shade 88L.");

  // Capture the inquiry request itself, then answer 503 so the form keeps
  // the values and shows the specific send failure.
  const inquiry = {
    method: "",
    contentType: "",
    url: "",
    body: {} as Record<string, unknown>,
  };
  await page.route("**/api/inquiry", async (route) => {
    const request = route.request();
    const body: unknown = request.postDataJSON();
    inquiry.method = request.method();
    inquiry.contentType = request.headers()["content-type"] ?? "";
    inquiry.url = request.url();
    inquiry.body =
      body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ ok: false, error: "Unavailable." }),
    });
  });
  await form.getByRole("button", { name: "Send requirement" }).click();
  const alert = form.getByRole("alert");
  await alert.waitFor();
  expect(inquiry.method).toBe("POST");
  expect(inquiry.url).toBe(`${server.url}api/inquiry`);
  expect(inquiry.contentType).toContain("application/json");
  expect(inquiry.body.name).toBe("Test Buyer");
  expect(inquiry.body.email).toBe("buyer@example.com");
  expect(inquiry.body.shade).toBe("88L");
  expect(inquiry.body.message).toBe(
    "Need 500 kg of dyed polyester yarn in shade 88L.",
  );
  expect(inquiry.body.website).toBe("");
  expect(await alert.textContent()).toContain("Could not send requirement");
  expect(await alert.textContent()).toContain(
    "Your requirement was not sent. Try again, or reach our desk by phone or WhatsApp.",
  );
  expect(await name.inputValue()).toBe("Test Buyer");
  expect(await email.inputValue()).toBe("buyer@example.com");
  expect(await message.inputValue()).toContain("500 kg");
  expect(
    await form.getByRole("button", { name: "Try again" }).isEnabled(),
  ).toBe(true);

  // The draft survives a reload on this device. The form restores it after
  // hydration, so wait for the value instead of reading the first frame.
  await page.reload();
  await page.waitForFunction(
    () =>
      (document.querySelector<HTMLInputElement>('input[name="shade"]')?.value ??
        "") === "88L",
  );
  expect(await form.getByLabel("Shade code").inputValue()).toBe("88L");
  await page.close();
}, 30000);

test("contact form: a server field error moves focus into the form", async () => {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) =>
    route.abort(),
  );
  await page.route("**/api/inquiry", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    await route.fulfill({
      status: 422,
      contentType: "application/json",
      body: JSON.stringify({
        ok: false,
        error: "Please review the highlighted fields.",
        fields: { email: ["A valid email helps us reply."] },
      }),
    });
  });
  await passSecurityCheck(page);
  await page.goto(`${server.url}contact`);
  const form = page.locator("form");
  await form.getByLabel("Your name").fill("Test Buyer");
  await form.getByLabel("Email address").fill("buyer@example.com");
  await form
    .getByLabel("Requirement details")
    .fill("Need 500 kg of dyed polyester yarn in shade 88L.");
  await form.getByRole("button", { name: "Send requirement" }).click();
  await page.waitForFunction(
    () => document.activeElement?.id === "inquiry-email",
  );
  const email = form.getByLabel("Email address");
  expect(await email.getAttribute("aria-invalid")).toBe("true");
  expect(await email.getAttribute("aria-describedby")).toContain(
    "inquiry-email-error",
  );
  expect(await page.locator("#inquiry-email-error").textContent()).toContain(
    "Enter a valid email address",
  );
  await page.close();
}, 30000);

test("contact form: nothing is sent without JavaScript", async () => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.goto(`${server.url}contact`);
  const form = page.locator("form");
  expect(await form.getAttribute("method")).toBe("post");
  const action = (await form.getAttribute("action")) ?? "";
  expect(action).toBe("/api/inquiry");
  expect(action).not.toContain("?");

  // The submit button stays disabled, so no field value reaches the URL.
  const submit = form.getByRole("button", { name: "Send requirement" });
  expect(await submit.isDisabled()).toBe(true);
  await form.getByLabel("Your name").fill("Synthetic Buyer");
  await form.getByLabel("Email address").fill("buyer@example.test");
  await form
    .getByLabel("Requirement details")
    .fill("Synthetic test data for the form");
  await form.getByLabel("Your name").press("Enter");
  await page.waitForTimeout(300);
  expect(await submit.isDisabled()).toBe(true);
  expect(page.url()).toBe(`${server.url}contact`);
  expect(page.url()).not.toContain("Synthetic");

  // Direct contact options stand in for the form instead.
  expect(
    await page
      .getByRole("link", { name: "Call the desk" })
      .getAttribute("href"),
  ).toMatch(/^tel:/);
  expect(
    await page
      .getByRole("link", { name: "Message on WhatsApp" })
      .getAttribute("href"),
  ).toContain("wa.me/");
  await context.close();
}, 30000);

test("shade card: the phone bar never covers the focused swatch", async () => {
  const page = await browser.newPage({
    viewport: { width: 360, height: 800 },
    reducedMotion: "reduce",
  });
  await page.goto(`${server.url}shade-card?shade=88L`);
  const wall = page.getByRole("radiogroup", { name: "Shades" });
  await wall.locator('[aria-checked="true"]').focus();
  const clearance = () =>
    page.evaluate(() => {
      const active = document.activeElement;
      const bar = document.querySelector("[data-shade-bar]");
      const rect =
        active instanceof HTMLElement ? active.getBoundingClientRect() : null;
      const header = Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          "--spacing-header",
        ),
      );
      return {
        top: rect?.top ?? -1,
        bottom: rect?.bottom ?? -1,
        header: Number.isNaN(header) ? 0 : header,
        barTop: bar ? bar.getBoundingClientRect().top : innerHeight,
      };
    });
  for (let step = 0; step < 30; step += 1) {
    await page.keyboard.press("ArrowDown");
    const { top, bottom, header, barTop } = await clearance();
    expect(top).toBeGreaterThanOrEqual(header);
    expect(bottom).toBeLessThanOrEqual(barTop);
  }
  await page.close();
}, 30000);

test("contact form: a linked shade prefills the code and shows its sample", async () => {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) =>
    route.abort(),
  );
  await page.goto(`${server.url}contact?shade=64R&product=300-lichi`);
  const form = page.locator("form");
  await page.waitForFunction(
    () =>
      (document.getElementById("inquiry-shade") as HTMLInputElement | null)
        ?.value === "64R",
  );
  expect(await form.getByLabel("Yarn type").inputValue()).toBe("300 LICHI");
  const change = form.getByRole("link", { name: "Change shade" });
  await change.waitFor();
  expect(await change.getAttribute("href")).toBe("/shade-card?shade=64R");
  await page.close();
});

test("links card: live open status and a skip target", async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  await page.goto(`${server.url}links`);
  const status = page.getByRole("status");
  await page.waitForFunction(
    () =>
      !document
        .querySelector('[role="status"]')
        ?.textContent?.includes("Checking"),
  );
  expect(await status.textContent()).toMatch(/^(Open now|Closed)/);
  expect(await page.locator("#main").count()).toBe(1);
  expect(await page.locator("header nav, [role=banner]").count()).toBe(0);
  await page.close();
});
