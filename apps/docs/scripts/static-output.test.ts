import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  exportScriptHashes,
  HEADERS_LINE_LIMIT,
  htmlFiles,
  inlineScriptHashes,
  scriptHash,
  unhashableScript,
  withScriptHashes,
} from "../../../scripts/csp-hashes";

const OUT = join(import.meta.dir, "..", "out");
const read = (path: string) => Bun.file(join(import.meta.dir, path)).text();
const exists = (path: string) => Bun.file(join(import.meta.dir, path)).exists();

type Rule = { path: string; lines: string[] };

/** `_headers` as rules: a path line, then its indented header lines. */
function parseHeaders(text: string): Rule[] {
  const rules: Rule[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (/^\s/.test(line)) rules.at(-1)?.lines.push(line.trim());
    else rules.push({ path: line.trim(), lines: [] });
  }
  return rules;
}

function headerValue(rule: Rule, name: string): string | undefined {
  const prefix = `${name}:`;
  return rule.lines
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

/** Exact values for every page and static file; the CSP is checked on its own. */
const PAGE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
};

const POLICY = {
  "default-src": ["'none'"],
  "style-src": ["'self'", "'unsafe-inline'"],
  "img-src": ["'self'", "data:"],
  "font-src": ["'self'"],
  "connect-src": ["'self'"],
  "manifest-src": ["'self'"],
  "frame-src": ["'self'"],
  "worker-src": ["'none'"],
  "object-src": ["'none'"],
  "base-uri": ["'none'"],
  "form-action": ["'none'"],
  "frame-ancestors": ["'none'"],
};

describe("static export", () => {
  test("has the viewer, the 404 page and nothing to discover", async () => {
    expect(await exists("../out/index.html")).toBe(true);
    expect(await exists("../out/404.html")).toBe(true);
    // No sitemap and no document list: links are shared, never published.
    expect(await exists("../out/sitemap.xml")).toBe(false);

    const page = await read("../out/index.html");
    expect(page).toContain("noindex");
    expect(page).toContain('name="referrer" content="no-referrer"');

    const robots = await read("../out/robots.txt");
    expect(robots).toContain("User-agent: *");
    expect(robots).toContain("Disallow: /");
    expect(robots).not.toContain("Sitemap:");
  });

  test("loads nothing from another origin", async () => {
    for (const file of await htmlFiles(OUT)) {
      const html = await Bun.file(file).text();
      // Links to other sites are fine; loaded resources are not.
      expect(html).not.toMatch(
        /<(?:script|link|img|iframe|source|video|audio)\b[^>]*\s(?:src|href|srcset)\s*=\s*["']?(?:https?:)?\/\//i,
      );
    }
  });
});

describe("_headers", () => {
  test("gives every page the security headers with exact values", async () => {
    const rules = parseHeaders(await read("../out/_headers"));
    const all = rules.find((rule) => rule.path === "/*");
    expect(all).toBeDefined();
    if (!all) return;
    for (const [name, value] of Object.entries(PAGE_HEADERS))
      expect(headerValue(all, name)).toBe(value);

    const permissions = headerValue(all, "Permissions-Policy") ?? "";
    const features = permissions.split(",").map((part) => part.trim());
    expect(features).toContain("clipboard-write=(self)");
    for (const feature of features)
      if (feature !== "clipboard-write=(self)")
        expect(feature).toEndWith("=()");
    for (const denied of ["camera", "microphone", "geolocation", "payment"])
      expect(features).toContain(`${denied}=()`);

    for (const line of (await read("../out/_headers")).split(/\r?\n/))
      expect(line.length).toBeLessThanOrEqual(HEADERS_LINE_LIMIT);
  });

  test("caches hashed build files for a year without the page no-store", async () => {
    const rules = parseHeaders(await read("../out/_headers"));
    const all = rules.findIndex((rule) => rule.path === "/*");
    const statics = rules.findIndex((rule) => rule.path === "/_next/static/*");
    // The detach only removes what an earlier rule set.
    expect(statics).toBeGreaterThan(all);
    expect(rules[statics]?.lines).toEqual([
      "! Cache-Control",
      "Cache-Control: public, max-age=31536000, immutable",
    ]);
    expect(rules.map((rule) => rule.path)).toEqual(["/*", "/_next/static/*"]);
  });

  test("allows scripts only from this origin and by exact hash", async () => {
    const all = parseHeaders(await read("../out/_headers")).find(
      (rule) => rule.path === "/*",
    );
    const policy = all ? headerValue(all, "Content-Security-Policy") : "";
    const parsed = directives(policy ?? "");

    for (const [name, sources] of Object.entries(POLICY))
      expect(parsed.get(name)).toEqual(sources);

    const scriptSources = parsed.get("script-src") ?? [];
    expect(scriptSources[0]).toBe("'self'");
    expect(scriptSources).not.toContain("'unsafe-inline'");
    expect(scriptSources).not.toContain("'unsafe-eval'");
    expect(scriptSources).not.toContain("'unsafe-hashes'");
    expect(scriptSources).not.toContain("'strict-dynamic'");
    expect(scriptSources.some((source) => source.includes("*"))).toBe(false);
    expect(parsed.has("script-src-elem")).toBe(false);
    expect(parsed.has("script-src-attr")).toBe(false);

    // Every inline script the export holds is pinned, and nothing else is.
    const hashes = await exportScriptHashes(OUT);
    expect(hashes.length).toBeGreaterThan(0);
    expect(scriptSources.slice(1)).toEqual(hashes);
    for (const file of await htmlFiles(OUT))
      expect(unhashableScript(await Bun.file(file).text())).toBeNull();
  });

  test("the source file carries no hashes; the build adds them", async () => {
    const source = parseHeaders(await read("../public/_headers"));
    const policy = headerValue(
      source[0] ?? { path: "", lines: [] },
      "Content-Security-Policy",
    );
    expect(directives(policy ?? "").get("script-src")).toEqual(["'self'"]);
  });
});

describe("inline script hashing", () => {
  test("hashes inline scripts and skips external files and data blocks", () => {
    const html = [
      "<script>self.a=1</script>",
      '<script src="/_next/static/chunks/a.js" async=""></script>',
      '<script type="application/json">{"a":1}</script>',
      '<script type="module">self.b=2</script>',
      "<script\n>self.c=3</script >",
    ].join("");
    expect(inlineScriptHashes(html)).toEqual([
      scriptHash("self.a=1"),
      scriptHash("self.b=2"),
      scriptHash("self.c=3"),
    ]);
    expect(scriptHash("")).toBe(
      "'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='",
    );
  });

  test("refuses script a hash cannot allow", () => {
    expect(unhashableScript('<img src="/a.png" onerror="x()">')).not.toBeNull();
    expect(unhashableScript('<a href="javascript:x()">a</a>')).not.toBeNull();
    expect(unhashableScript("<p>ongoing = fine</p>")).toBeNull();
  });

  test("rewrites only the script-src directive", () => {
    const headers =
      "/*\n  Content-Security-Policy: default-src 'none'; script-src 'self' 'sha256-old'; style-src 'self'\n  X-Frame-Options: DENY";
    expect(withScriptHashes(headers, ["'sha256-a'", "'sha256-b'"])).toBe(
      "/*\n  Content-Security-Policy: default-src 'none'; script-src 'self' 'sha256-a' 'sha256-b'; style-src 'self'\n  X-Frame-Options: DENY",
    );
    expect(() => withScriptHashes("/*\n  X-Frame-Options: DENY", [])).toThrow();
  });
});

describe("Worker configuration", () => {
  test("serves the export, routes the API first and binds only the app", async () => {
    const config = await read("../wrangler.jsonc");
    expect(config).toContain('"name": "docs"');
    expect(config).toContain('"main": "src/worker.ts"');
    expect(config).toContain('"directory": "out"');
    expect(config).toContain('"run_worker_first": ["/api", "/api/*"]');
    expect(config).toContain('"binding": "APP"');
    expect(config).toContain('"service": "app"');
    expect(config).toContain('"entrypoint": "SharedDocuments"');
    expect(config).toContain('"workers_dev": true');
    expect(config).toContain('"preview_urls": false');
    expect(config).toContain('"invocation_logs": false');
    // No secrets, variables or storage of its own.
    for (const key of [
      '"vars"',
      '"kv_namespaces"',
      '"d1_databases"',
      '"r2_buckets"',
      '"routes"',
    ])
      expect(config).not.toContain(key);
  });
});
