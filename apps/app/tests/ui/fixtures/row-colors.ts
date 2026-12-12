import type { Locator } from "@playwright/test";

/** A row with no fill of its own, as the browser computes it. */
export const NO_FILL = "rgba(0, 0, 0, 0)";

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

/** A row's primary text color, resolved from the theme on the row itself. */
export function primaryColor(row: Locator) {
  return row.evaluate((element) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--primary)";
    element.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
}
