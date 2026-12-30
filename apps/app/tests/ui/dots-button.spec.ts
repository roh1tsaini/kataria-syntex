import { expect, test } from "./fixtures/app";

test("three dots are never in a circle on a PC, and stand under their heading", async ({
  page,
  isMobile,
}) => {
  for (const path of ["/challans", "/masters", "/recycle-bin"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const dots = page.locator(".dots-button:visible");
    for (const button of await dots.all()) {
      const look = await button.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return {
          round: Number.parseFloat(style.borderTopLeftRadius) >= box.width / 2,
          size: box.width,
          edge: style.borderTopColor,
          place: (node as HTMLElement).dataset.place,
        };
      });
      expect(look.round, path).toBe(isMobile === true);
      if (isMobile) expect(look.size).toBeGreaterThanOrEqual(44);
      else if (look.place === "row")
        expect(look.edge, path).toMatch(/, 0\)$|transparent|\/ 0\)$/);
    }
  }
  if (isMobile) return;
  await page.goto("/challans");
  const row = page.getByRole("button", { name: /^More actions for/ }).first();
  await expect(row).toBeEnabled();
  const middle = (box: { x: number; width: number } | null) =>
    box ? box.x + box.width / 2 : NaN;
  const heading = await page
    .locator("th.register-col-actions")
    .evaluate((cell) => {
      // The word itself: the cell's own padding is not even.
      const word = document.createRange();
      word.selectNodeContents(cell);
      const { x, width } = word.getBoundingClientRect();
      return { x, width };
    });
  expect(
    Math.abs(middle(await row.boundingBox()) - middle(heading)),
  ).toBeLessThanOrEqual(2);
});
