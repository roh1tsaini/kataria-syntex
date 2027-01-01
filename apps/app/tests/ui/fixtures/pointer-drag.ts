import type { Locator, Page } from "@playwright/test";

async function cardDragOrigin(handle: Locator) {
  await handle.scrollIntoViewIfNeeded();
  const bounds = await handle.boundingBox();
  if (!bounds) throw new Error("The drag handle is outside the viewport.");
  return { x: bounds.x + 12, y: bounds.y + 12 };
}

export async function beginPointerDrag(page: Page, handle: Locator) {
  const start = await cardDragOrigin(handle);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  return start;
}
