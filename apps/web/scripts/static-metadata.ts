import { mkdir, writeFile } from "node:fs/promises";
import { products } from "@kataria-syntex/shared";
import { site } from "../src/content/site";

const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const routes = [
  "",
  "/products",
  "/shade-card",
  "/about",
  "/contact",
  "/links",
  ...products.map((product) => `/products/${product.slug}`),
];
await mkdir("dist/client", { recursive: true });
await writeFile(
  "dist/client/robots.txt",
  `User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${site.url}/sitemap.xml\n`,
);
await writeFile(
  "dist/client/sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${routes.map((route) => `<url><loc>${escape(site.url + route)}</loc></url>`).join("")}</urlset>`,
);
