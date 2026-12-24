import type { Locator } from "@playwright/test";

/** One computed style value on a row, or on the row's `::before`. */
export function rowStyle(row: Locator, property: string, pseudo?: "::before") {
  return row.evaluate(
    (element, query) =>
      getComputedStyle(element, query.pseudo ?? null).getPropertyValue(
        query.property,
      ),
    { property, pseudo },
  );
}

/** The fill and text a row shows. */
export async function rowColors(row: Locator) {
  return {
    background: await rowStyle(row, "background-color"),
    color: await rowStyle(row, "color"),
  };
}
