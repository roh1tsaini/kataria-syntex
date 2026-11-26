import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "@playwright/test";
import { resolve, extname } from "node:path";
import { products, yarnFamilyLabels } from "@kataria-syntex/shared";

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
const product = products[0];

test("product filter changes the visible cards and the URL", async () => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  await page.goto(`${server.url}products`);
  const cards = page.locator("main article");
  expect(await cards.count()).toBe(products.length);

  const filters = page.getByRole("group", { name: "Filter by yarn type" });
  await filters.getByRole("button", { name: /^Spun polyester/ }).click();
  await page.waitForURL(/\?type=spun$/);
  const spun = products.filter((item) => item.family === "spun");
  expect(await cards.count()).toBe(spun.length);
  for (const item of spun)
    expect(
      await page.getByRole("link", { name: item.name, exact: true }).count(),
    ).toBe(1);
  expect(
    await filters
      .getByRole("button", { name: /^Spun polyester/ })
      .getAttribute("aria-pressed"),
  ).toBe("true");

  await page.goto(`${server.url}products?type=dty`);
  await page.waitForFunction(
    (count) => document.querySelectorAll("main article").length === count,
    products.filter((item) => item.family === "dty").length,
  );
  await page.close();
});

test("a product page has one h1, its specifications and an inquiry link", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`${server.url}products/${product.slug}`);
  expect(await page.locator("h1").count()).toBe(1);
  expect(await page.locator("h1").textContent()).toBe(product.name);
  const terms = await page.locator("main dl dt").allTextContents();
  for (const spec of product.specs) expect(terms).toContain(spec.label);
  const inquiry = page
    .getByRole("link", { name: "Send a requirement" })
    .filter({ visible: true })
    .last();
  expect(await inquiry.getAttribute("href")).toBe(
    `/contact?product=${product.slug}`,
  );
  const jsonLd: unknown = await page
    .locator('script[type="application/ld+json"]')
    .first()
    .evaluate((script) => JSON.parse(script.textContent ?? "{}"));
  expect(jsonLd).toMatchObject({
    "@type": "Product",
    name: product.name,
    category: yarnFamilyLabels[product.family],
  });
  // Inquiry-only: no price and no stock availability claims.
  const claims = JSON.stringify(jsonLd);
  expect(claims).not.toContain("offers");
  expect(claims).not.toContain("InStock");
  expect(claims).not.toContain("price");
  await page.close();
});

test("the index row arrow opens the product from any point in the row", async () => {
  for (const width of [360, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.goto(`${server.url}products`);
    const row = page
      .locator("main article")
      .filter({ hasText: product.name })
      .first();
    await row.scrollIntoViewIfNeeded();
    const arrow = row.locator('span[aria-hidden="true"]').last();
    const box = await arrow.boundingBox();
    expect(box).not.toBeNull();
    const centre = {
      x: (box?.x ?? 0) + (box?.width ?? 0) / 2,
      y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
    };
    // The arrow is decoration: the row link sits under every point of it.
    expect(
      await page.evaluate(
        ({ x, y }) =>
          document.elementFromPoint(x, y)?.closest("a")?.getAttribute("href") ??
          null,
        centre,
      ),
    ).toBe(`/products/${product.slug}`);
    await page.mouse.click(centre.x, centre.y);
    await page.waitForURL(`**/products/${product.slug}`);
    await page.close();
  }
}, 30000);

test("header navigation keeps the catalog and the URL in step", async () => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const nav = page.getByRole("navigation", { name: "Main" });
  const dty = products.filter((item) => item.family === "dty").length;

  await page.goto(`${server.url}products?type=dty`);
  await page.waitForFunction(
    (count) => document.querySelectorAll("main article").length === count,
    dty,
  );
  await nav.getByRole("link", { name: "Yarns" }).click();
  await page.waitForURL(/\/products$/);
  await page.waitForFunction(
    (count) => document.querySelectorAll("main article").length === count,
    products.length,
  );
  expect(
    await page
      .getByRole("group", { name: "Filter by yarn type" })
      .getByRole("button", { name: /^All/ })
      .getAttribute("aria-pressed"),
  ).toBe("true");

  await page.goto(`${server.url}shade-card?shade=88L`);
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="Shades"] [aria-checked="true"]') !==
      null,
  );
  await nav.getByRole("link", { name: "Shade Card" }).click();
  await page.waitForURL(/\/shade-card$/);
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="Shades"] [aria-checked="true"]') ===
      null,
  );
  expect(await page.locator("[data-shade-bar]").count()).toBe(0);
  expect(
    await page
      .getByRole("region", { name: "Selected shade" })
      .getByText("88L", { exact: true })
      .count(),
  ).toBe(0);
  await page.close();
}, 30000);

test("shade search filters and a swatch is selectable by keyboard", async () => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  await page.goto(`${server.url}shade-card`);
  const grid = page.getByRole("radiogroup", { name: "Shades" });
  const swatches = grid.getByRole("radio");
  const total = await swatches.count();
  expect(total).toBeGreaterThan(100);

  const search = page.getByLabel("Search by shade code or color");
  await search.fill("88L");
  await page.waitForFunction(
    (count) =>
      document.querySelectorAll('[aria-label="Shades"] [role="radio"]').length <
      count,
    total,
  );
  const codes = await grid
    .locator("button > span:last-child")
    .allTextContents();
  expect(codes).toContain("88L");
  for (const code of codes) expect(code.toLowerCase()).toContain("88l");

  await search.fill("zzzz");
  await page.getByText("No shade matches that search.").waitFor();
  await page.getByRole("button", { name: "Clear search" }).last().click();
  expect(
    await page.evaluate(() => document.activeElement?.id === "shade-search"),
  ).toBe(true);
  await page.waitForFunction(
    (count) =>
      document.querySelectorAll('[aria-label="Shades"] [role="radio"]')
        .length === count,
    total,
  );

  // One tab stop into the wall, then arrows move between swatches and
  // selection follows focus.
  expect(await grid.locator('button[tabindex="0"]').count()).toBe(1);
  await swatches.first().focus();
  await page.keyboard.press("ArrowRight");
  const second = swatches.nth(1);
  expect(await second.evaluate((el) => el === document.activeElement)).toBe(
    true,
  );
  expect(await grid.locator('button[tabindex="0"]').count()).toBe(1);
  expect(await second.getAttribute("aria-checked")).toBe("true");

  const code = (await second.locator("span").last().textContent()) ?? "";
  const panel = page.getByRole("region", { name: "Selected shade" });
  await panel.getByText(code, { exact: true }).waitFor();
  expect(
    await panel
      .getByRole("link", { name: "Send a requirement" })
      .getAttribute("href"),
  ).toBe(`/contact?shade=${encodeURIComponent(code)}`);
  await page.waitForURL(new RegExp(`\\?shade=${code}$`));
  await page.close();
});

test("catalog pages have no horizontal overflow", async () => {
  for (const width of [360, 390, 768, 1440, 1920]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      reducedMotion: "reduce",
    });
    for (const path of [
      "products",
      `products/${product.slug}`,
      "shade-card",
      "shade-card?shade=88L",
    ]) {
      await page.goto(`${server.url}${path}`);
      expect(await page.locator("h1").count()).toBe(1);
      expect(await page.evaluate(noOverflow)).toBe(true);
    }
    await page.close();
  }
}, 60000);
