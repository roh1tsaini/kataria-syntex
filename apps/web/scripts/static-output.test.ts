import { expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { products } from "@kataria-syntex/shared";

const read = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
const exists = (path: string) =>
  Bun.file(new URL(path, import.meta.url)).exists();
const outDir = join(import.meta.dir, "..", "out");

/** Directories still holding nested segment payloads, deepest first. */
async function segmentDirectories(dir: string, found: string[] = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const path = join(dir, entry.name);
    if (entry.name.startsWith("__next.")) found.push(path);
    else await segmentDirectories(path, found);
  }
  return found;
}

test("static export, metadata, headers and production routing configuration", async () => {
  const pages = [
    "index",
    "about",
    "products",
    "shade-card",
    "contact",
    "links",
    "404",
    ...products.map((product) => `products/${product.slug}`),
  ];
  for (const page of pages)
    expect(await exists(`../out/${page}.html`)).toBe(true);

  const robots = await read("../out/robots.txt");
  const sitemap = await read("../out/sitemap.xml");
  const headers = await read("../out/_headers");
  const config = await read("../wrangler.jsonc");
  expect(robots).toContain("Disallow: /api/");
  expect(robots).toContain("/sitemap.xml");
  expect((sitemap.match(/<loc>/g) ?? []).length).toBe(6 + products.length);
  for (const header of [
    "Content-Security-Policy:",
    "X-Frame-Options: DENY",
    "X-Content-Type-Options: nosniff",
    "Strict-Transport-Security:",
  ])
    expect(headers).toContain(header);
  expect(config).toContain('"main": "src/worker.ts"');
  expect(config).toContain('"directory": "out"');
  expect(config).toContain('"run_worker_first": ["/api", "/api/*"]');
});

test("prefetch payloads carry the flat names the router requests", async () => {
  // A Windows export nests them in directories; the build script fixes that.
  expect(await segmentDirectories(outDir)).toEqual([]);

  for (const page of [
    "",
    "_not-found",
    "about",
    "products",
    "shade-card",
    "contact",
    ...products.map((product) => `products/${product.slug}`),
  ]) {
    const files = await readdir(join(outDir, page));
    expect(files.some((file) => /^__next\..+__PAGE__\.txt$/.test(file))).toBe(
      true,
    );
    expect(files).toContain("__next._tree.txt");
  }
});

test("the exported inquiry form posts without leaking field values", async () => {
  const contact = await read("../out/contact.html");
  expect(contact).toContain('method="post"');
  expect(contact).toContain('action="/api/inquiry"');
  expect(contact).toMatch(/referrerpolicy="no-referrer"/i);
  expect(contact).not.toContain("no-referrer-when-downgrade");
  // Direct options for a visitor without JavaScript.
  expect(contact).toContain("<noscript>");
  expect(contact).toContain("Call the desk");
  expect(contact).toContain("wa.me/");
});

test("product pages claim no price or stock availability", async () => {
  for (const product of products) {
    const html = await read(`../out/products/${product.slug}.html`);
    expect(html).toContain('"@type":"Product"');
    expect(html).not.toContain("AggregateOffer");
    expect(html).not.toContain("InStock");
    expect(html).not.toContain("priceCurrency");
  }
});
