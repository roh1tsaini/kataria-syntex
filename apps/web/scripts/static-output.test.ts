import { expect, test } from "bun:test";
const read = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
test("export metadata, headers and production routing configuration", async () => {
  const robots = await read("../dist/client/robots.txt");
  const sitemap = await read("../dist/client/sitemap.xml");
  const headers = await read("../dist/client/_headers");
  const config = await read("../wrangler.jsonc");
  expect(robots).toContain("Disallow: /api/");
  expect(robots).toContain("/sitemap.xml");
  expect((sitemap.match(/<loc>/g) ?? []).length).toBe(12);
  for (const header of [
    "Content-Security-Policy:",
    "X-Frame-Options: DENY",
    "X-Content-Type-Options: nosniff",
    "Strict-Transport-Security:",
  ])
    expect(headers).toContain(header);
  expect(config).toContain('"main": "src/worker.ts"');
  expect(config).toContain('"directory": "dist/client"');
  expect(config).toContain('"run_worker_first": ["/api", "/api/*"]');
  expect(config).not.toContain("vinext/server/fetch-handler");
});
