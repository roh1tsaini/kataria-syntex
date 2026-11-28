import type { Locator } from "@playwright/test";

/**
 * The optional order details (order type, party reference and notes) stay
 * folded in a collapsed **Order details** row until one of them holds a value
 * or an error. Opens that row when it is still folded.
 */
export async function openOrderDetails(form: Locator) {
  const row = form.getByRole("button", { name: "Order details", exact: true });
  if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
}
