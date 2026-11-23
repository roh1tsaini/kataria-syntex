import type { Locator, Page } from "@playwright/test";

export async function cardDragOrigin(handle: Locator) {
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

export async function dragCard(page: Page, card: Locator, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await beginPointerDrag(page, card);
  const end = await target.boundingBox();
  if (!end) throw new Error("The destination is outside the viewport.");
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
}
