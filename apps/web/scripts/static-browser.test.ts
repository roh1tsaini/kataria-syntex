import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  chromium,
  expect as browserExpect,
  type Browser,
} from "@playwright/test";
import { resolve, extname } from "node:path";

const root = resolve(import.meta.dir, "../dist/client");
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

test("exported contact and hours hydrate across viewport and theme", async () => {
  for (const [width, colorScheme] of [
    [390, "light"],
    [1440, "dark"],
  ] as const) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      colorScheme,
      reducedMotion: "reduce",
    });
    await page.goto(`${server.url}contact`);
    const select = page.locator("#product");
    const product = await select.locator("option").nth(1).getAttribute("value");
    expect(product).toBeTruthy();
    await page.goto(
      `${server.url}contact?product=${encodeURIComponent(product ?? "")}`,
    );
    await browserExpect(select).toHaveValue(product ?? "");
    expect(
      await page
        .getByText("The security check is unavailable.", { exact: false })
        .isVisible(),
    ).toBe(true);
    expect(
      await page
        .getByRole("button", { name: /send the inquiry/i })
        .isDisabled(),
    ).toBe(true);
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe(
      "BODY",
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.clock.install({ time: new Date("2026-10-26T03:29:50Z") });
    await page.goto(`${server.url}links`);
    await page.getByText(/Closed · opens 9:00 AM/).waitFor();
    await page.clock.fastForward(31_000);
    await page.getByText(/Open now · till/).waitFor();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.close();
  }
}, 30000);
