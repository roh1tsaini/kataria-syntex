import { array, literal, number, object, string, url as zodUrl } from "zod";
import type { DyeCatalogEntry } from "./dye-catalog";
import { readBoundedJson } from "../lib/http-json";

const ORIGIN = "https://colourtex.co.in";
const CATEGORIES =
  "/wp-json/wp/v2/product_cat?parent=0&per_page=100&_fields=id,count,link,slug";
const CATEGORY_PRODUCTS = "/wp-admin/admin-ajax.php";
const MAX_CATEGORIES = 12;
const MAX_PRODUCTS = 1_100;
const RESPONSE_BYTES = 640 * 1024;
const TIMEOUT_MS = 12_000;
const USER_AGENT = "CatalogReader/1.0";

const categorySchema = object({
  id: number().int().positive(),
  count: number().int().nonnegative(),
  link: zodUrl({ protocol: /^https$/ }),
  slug: string(),
});
const productsSchema = object({ success: literal(true), data: string() });
const namedEntities: Readonly<Record<string, string>> = Object.freeze({
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
  ndash: "–",
  mdash: "\u2014",
});

function decodeName(text: string): string {
  return text
    .replace(
      /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi,
      (_match, entity: string) => {
        if (!entity.startsWith("#")) {
          if (Object.hasOwn(namedEntities, entity))
            return namedEntities[entity] ?? "";
          throw new Error("catalog_unknown_title_entity");
        }
        const value = entity.slice(1);
        const code = /^x/i.test(value)
          ? Number.parseInt(value.slice(1), 16)
          : Number(value);
        if (code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff))
          throw new Error("catalog_invalid_title_entity");
        return String.fromCodePoint(code);
      },
    )
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
}

function parseProducts(html: string, sourceUrl: string, expectedCount: number) {
  // AJAX returns flat, repeated card fragments. Match their published fields
  // directly, then compare the row count with the independent category index.
  const cards = html.split(
    /<div\b[^>]*\bclass\s*=\s*["'](?:[^"']*\s)?single-product(?:\s[^"']*)?["'][^>]*>/i,
  );
  if (cards.length - 1 !== expectedCount || cards[0]?.trim())
    throw new Error("catalog_incomplete_category");
  return cards.slice(1).map((card): DyeCatalogEntry => {
    const swatch =
      /<div\b[^>]*\bclass\s*=\s*["'](?:[^"']*\s)?left-part(?:\s[^"']*)?["'][^>]*>/i.exec(
        card,
      )?.[0] ?? "";
    const style = /\sstyle\s*=\s*["']([^"']*)["']/i.exec(swatch)?.[1] ?? "";
    const shade =
      /(?:^|;)\s*background-color\s*:\s*(#[\da-f]{6})(?=\s*(?:;|$))/i
        .exec(style)?.[1]
        ?.toLowerCase();
    const title = /<h3\b[^>]*>([\s\S]*?)<\/h3\s*>/i.exec(card)?.[1] ?? "";
    const name = decodeName(title.replace(/<[^>]*>/g, ""));
    if (
      !shade ||
      !name ||
      name.length > 120 ||
      /[\u0000-\u001f\u007f]/.test(name)
    )
      throw new Error("catalog_invalid_product");
    return { key: name.toLowerCase() + "\n" + shade, name, shade, sourceUrl };
  });
}

async function request(path: string, body?: URLSearchParams) {
  const response = await fetch(new URL(path, ORIGIN), {
    method: body ? "POST" : "GET",
    body,
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("catalog_source_unavailable");
  }
  return response;
}

/** Read the public catalog to completion before handing any entries to storage. */
export async function readColourtexCatalog(): Promise<DyeCatalogEntry[]> {
  const response = await request(CATEGORIES);
  const totalPages = response.headers.get("X-WP-TotalPages");
  const roots = array(categorySchema)
    .max(MAX_CATEGORIES + 1)
    .parse(await readBoundedJson(response));
  if (
    totalPages !== "1" ||
    Number(response.headers.get("X-WP-Total")) !== roots.length
  )
    throw new Error("catalog_incomplete_categories");

  // WordPress also exposes its default category, which the public catalog omits.
  const categories = roots.filter(({ slug }) => slug !== "uncategorized");
  if (
    categories.length > MAX_CATEGORIES ||
    new Set(categories.map(({ id }) => id)).size !== categories.length
  )
    throw new Error("catalog_category_limit");
  const productCount = categories.reduce(
    (total, category) => total + category.count,
    0,
  );
  if (!productCount || productCount > MAX_PRODUCTS)
    throw new Error("catalog_product_limit");

  const entries = new Map<string, DyeCatalogEntry>();
  for (const category of categories) {
    const url = new URL(category.link);
    if (
      url.origin !== ORIGIN ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !/^\/product-category\/[a-z0-9-]+\/$/.test(url.pathname)
    )
      throw new Error("catalog_invalid_category_url");
    if (!category.count) continue;
    // The site's range selector uses this public action. Parent IDs return
    // every descendant product, without fetching individual range pages.
    const response = await request(
      CATEGORY_PRODUCTS,
      new URLSearchParams({
        action: "popup_products",
        cat_id: String(category.id),
      }),
    );
    const { data } = productsSchema.parse(
      await readBoundedJson(response, RESPONSE_BYTES),
    );
    for (const entry of parseProducts(data, url.href, category.count)) {
      if (!entries.has(entry.key)) entries.set(entry.key, entry);
    }
  }
  if (!entries.size) throw new Error("catalog_no_products");
  return [...entries.values()];
}
