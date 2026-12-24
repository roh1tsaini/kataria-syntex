import { expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { products } from "@kataria-syntex/shared";
import {
  exportScriptHashes,
  HEADERS_LINE_LIMIT,
  htmlFiles,
  inlineScriptHashes,
  scriptHash,
  unhashableScript,
  withScriptHashes,
} from "../../../scripts/csp-hashes";
import { combineRscScripts } from "./combine-inline-scripts";

const read = (path: string) =>
  Bun.file(path.startsWith(".") ? new URL(path, import.meta.url) : path).text();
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

/** `_headers` as rules: a path line, then its indented header lines. */
function parseRules(text: string) {
  const rules: { path: string; lines: string[] }[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (/^\s/.test(line)) rules.at(-1)?.lines.push(line.trim());
    else rules.push({ path: line.trim(), lines: [] });
  }
  return rules;
}

function headerValue(lines: string[], name: string): string | undefined {
  const prefix = `${name}:`;
  return lines
    .find((line) => line.toLowerCase().startsWith(prefix.toLowerCase()))
    ?.slice(prefix.length)
    .trim();
}

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy
      .split(";")
      .map((part) => part.trim().split(/\s+/))
      .filter((parts) => parts[0])
      .map(([name = "", ...sources]) => [name, sources]),
  );
}

const pageRule = async (headers: string) =>
  parseRules(headers).find((rule) => rule.path === "/*");

test("_headers allows scripts only from this origin and by exact hash", async () => {
  const rule = await pageRule(await read("../out/_headers"));
  const parsed = directives(
    headerValue(rule?.lines ?? [], "Content-Security-Policy") ?? "",
  );

  expect(parsed.get("default-src")).toEqual(["'self'"]);
  expect(parsed.get("base-uri")).toEqual(["'none'"]);
  expect(parsed.get("object-src")).toEqual(["'none'"]);
  expect(parsed.get("frame-ancestors")).toEqual(["'none'"]);
  expect(parsed.get("form-action")).toEqual(["'self'"]);

  const scripts = parsed.get("script-src") ?? [];
  expect(scripts[0]).toBe("'self'");
  // Turnstile loads its widget API from Cloudflare; nothing else is trusted.
  expect(scripts[1]).toBe("https://challenges.cloudflare.com");
  for (const banned of [
    "'unsafe-inline'",
    "'unsafe-eval'",
    "'unsafe-hashes'",
    "'strict-dynamic'",
  ])
    expect(scripts).not.toContain(banned);
  expect(scripts.some((source) => source.includes("*"))).toBe(false);
  expect(parsed.get("frame-src")).toContain(
    "https://challenges.cloudflare.com",
  );
  expect(parsed.get("connect-src")).toContain(
    "https://challenges.cloudflare.com",
  );

  // Every inline script the export holds is pinned, and nothing else is.
  const hashes = await exportScriptHashes(outDir);
  expect(hashes.length).toBeGreaterThan(0);
  expect(scripts.slice(2)).toEqual(hashes);
  for (const file of await htmlFiles(outDir))
    expect(unhashableScript(await read(file))).toBeNull();

  for (const line of (await read("../out/_headers")).split(/\r?\n/))
    expect(line.length).toBeLessThanOrEqual(HEADERS_LINE_LIMIT);
});

test("adjacent RSC payload scripts combine into one hashable script", () => {
  const html = [
    "<script>document.documentElement.classList.add('js')</script>",
    '<script src="/_next/static/chunks/a.js" async=""></script>',
    "<script>(self.__next_f=self.__next_f||[]).push([0])</script>",
    '<script>self.__next_f.push([1,"a"])</script>',
    '<script>self.__next_f.push([1,"b"])</script>',
    "<script>self.other()</script>",
    '<script>self.__next_f.push([1,"c"])</script>',
  ].join("\n");
  const result = combineRscScripts(html);
  expect(result.combined).toBe(2);
  expect(result.html).toContain(
    '<script>(self.__next_f=self.__next_f||[]).push([0]);\nself.__next_f.push([1,"a"]);\nself.__next_f.push([1,"b"]);</script>',
  );
  // The page class script, the external chunk and the non-RSC script stay put.
  expect(result.html).toContain(
    "<script>document.documentElement.classList.add('js')</script>",
  );
  expect(result.html).toContain(
    '<script src="/_next/static/chunks/a.js" async=""></script>',
  );
  expect(result.html).toContain("<script>self.other()</script>");
  // A second pass changes nothing.
  expect(combineRscScripts(result.html).combined).toBe(0);
});

test("the source _headers carries no hashes; the build adds them", async () => {
  const rule = await pageRule(await read("../public/_headers"));
  const policy = headerValue(rule?.lines ?? [], "Content-Security-Policy");
  const scripts = directives(policy ?? "").get("script-src");
  expect(scripts).toEqual(["'self'", "https://challenges.cloudflare.com"]);
});

test("inline script hashing keeps the Turnstile source and stays stable", () => {
  const html = [
    "<script>self.a=1</script>",
    '<script src="/_next/static/chunks/a.js" async=""></script>',
    '<script type="application/ld+json">{"a":1}</script>',
    '<script type="module">self.b=2</script>',
  ].join("");
  expect(inlineScriptHashes(html)).toEqual([
    scriptHash("self.a=1"),
    scriptHash("self.b=2"),
  ]);
  expect(unhashableScript('<img src="/a.png" onerror="x()">')).not.toBeNull();
  expect(unhashableScript('<a href="javascript:x()">a</a>')).not.toBeNull();
  expect(unhashableScript("<p>ongoing = fine</p>")).toBeNull();

  const policy =
    "  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; style-src 'self'";
  const once = withScriptHashes(policy, [scriptHash("self.a=1")]);
  expect(once).toContain(
    `script-src 'self' https://challenges.cloudflare.com ${scriptHash("self.a=1")};`,
  );
  expect(once).not.toContain("'unsafe-inline';");
  // A second run replaces the hash instead of stacking another copy.
  expect(withScriptHashes(once, [scriptHash("self.a=1")])).toBe(once);
});

test("_headers revalidates pages and overrides the two asset rules", async () => {
  const rules = parseRules(await read("../out/_headers"));
  expect(rules.map((rule) => rule.path)).toEqual([
    "/*",
    "/_next/static/*",
    "/images/*",
  ]);
  expect(headerValue(rules[0]?.lines ?? [], "Cache-Control")).toBe(
    "public, max-age=0, must-revalidate",
  );
  // The detach line comes first, so the page value never joins the asset one.
  expect(rules[1]?.lines).toEqual([
    "! Cache-Control",
    "Cache-Control: public, max-age=31536000, immutable",
  ]);
  expect(rules[2]?.lines).toEqual([
    "! Cache-Control",
    "Cache-Control: public, max-age=86400, stale-while-revalidate=604800",
  ]);
});
