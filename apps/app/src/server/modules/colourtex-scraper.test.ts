import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { readColourtexCatalog } from "./colourtex-scraper";

// Representative cards from Colourtex's public range response.
const fixture = await Bun.file(
  new URL("./fixtures/colourtex-products.html", import.meta.url),
).text();
const sourceUrl = "https://colourtex.co.in/product-category/textile-dyes/";
const category = { id: 31, count: 2, link: sourceUrl, slug: "textile-dyes" };

function categories(records = [category]) {
  return Response.json(records, {
    headers: { "X-WP-Total": String(records.length), "X-WP-TotalPages": "1" },
  });
}

function cards(data = fixture) {
  return Response.json({ success: true, data });
}

afterEach(() => mock.restore());

test("reads public catalog cards and excludes categories outside the catalog", async () => {
  const fetchMock = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      categories([
        category,
        {
          id: 56,
          count: 1,
          link: "https://colourtex.co.in/product-category/uncategorized/",
          slug: "uncategorized",
        },
      ]),
    )
    .mockResolvedValueOnce(cards());

  expect(await readColourtexCatalog()).toEqual([
    {
      key: "coralite blue r-hl\n#658eb4",
      name: "Coralite Blue R-HL",
      shade: "#658eb4",
      sourceUrl,
    },
    {
      key: "coralite olive r-hl\n#807f68",
      name: "Coralite Olive R-HL",
      shade: "#807f68",
      sourceUrl,
    },
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
    "https://colourtex.co.in/wp-admin/admin-ajax.php",
  );
  expect(String(fetchMock.mock.calls[1]?.[1]?.body)).toBe(
    "action=popup_products&cat_id=31",
  );
});

test("normalizes names and swatches before deduplicating across categories", async () => {
  const second = {
    id: 187,
    count: 2,
    link: "https://colourtex.co.in/product-category/pigment-emulsion/",
    slug: "pigment-emulsion",
  };
  spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(categories([category, second]))
    .mockResolvedValueOnce(cards())
    .mockResolvedValueOnce(
      cards(
        fixture
          .replace(
            "Coralite Blue R-HL",
            " ＣＯＲＡＬＩＴＥ &nbsp;<em>BLUE</em>  R-HL ",
          )
          .replace("#658eb4", "#658EB4")
          .replace("Coralite Olive R-HL", "Coralite Olive &#8211; R-HL"),
      ),
    );

  const catalog = await readColourtexCatalog();
  expect(catalog).toHaveLength(3);
  expect(catalog[2]).toMatchObject({
    name: "Coralite Olive – R-HL",
    shade: "#807f68",
    sourceUrl: second.link,
  });
});

test.each([
  ["an empty response", "<p>No products found.</p>"],
  [
    "missing cards",
    fixture.replace('class="single-product col-md-4"', 'class="other"'),
  ],
  ["a missing swatch", fixture.replace("#658eb4", "")],
])("rejects %s instead of returning a partial list", async (_reason, html) => {
  spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(categories())
    .mockResolvedValueOnce(cards(html));
  await expect(readColourtexCatalog()).rejects.toThrow();
});

test("rejects an empty catalog or a category index above the page budget", async () => {
  const fetchMock = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(categories([{ ...category, count: 0 }]))
    .mockResolvedValueOnce(
      categories(Array.from({ length: 14 }, () => category)),
    );
  await expect(readColourtexCatalog()).rejects.toThrow();
  await expect(readColourtexCatalog()).rejects.toThrow();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
