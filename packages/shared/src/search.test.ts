import { describe, expect, test } from "bun:test";
import { SEARCH_CATEGORIES, SERVER_SEARCH_CATEGORIES } from "./search-core";
import { searchQuerySchema, searchResponseSchema } from "./search";

const emptyResponse = () =>
  Object.fromEntries(SERVER_SEARCH_CATEGORIES.map((name) => [name, []]));

describe("workspace search contracts", () => {
  test("keeps the confirmed chip order and server domains", () => {
    expect(SEARCH_CATEGORIES).toEqual([
      "orders",
      "packing",
      "job_work",
      "challans",
      "analysis",
      "color_recipes",
      "masters",
      "settings",
      "actions",
    ]);
    expect(SERVER_SEARCH_CATEGORIES).toEqual([
      "orders",
      "packing",
      "job_work",
      "challans",
      "color_recipes",
      "masters",
    ]);
  });

  test("every server category is a chip category", () => {
    expect(SERVER_SEARCH_CATEGORIES.length).toBeGreaterThan(0);
    for (const category of SERVER_SEARCH_CATEGORIES)
      expect(SEARCH_CATEGORIES).toContain(category);
  });

  test("the response carries one list per server category", () => {
    const parsed: Record<string, unknown> =
      searchResponseSchema.parse(emptyResponse());
    expect(parsed).toEqual(emptyResponse());
    for (const category of SERVER_SEARCH_CATEGORIES) {
      const missing = emptyResponse();
      delete missing[category];
      expect(searchResponseSchema.safeParse(missing).success).toBe(false);
    }
  });

  test("a request accepts each category and rejects others", () => {
    for (const category of SERVER_SEARCH_CATEGORIES)
      expect(searchQuerySchema.parse({ q: "box 1", category }).category).toBe(
        category,
      );
    expect(
      searchQuerySchema.safeParse({ q: "box 1", category: "actions" }).success,
    ).toBe(false);
  });
});
