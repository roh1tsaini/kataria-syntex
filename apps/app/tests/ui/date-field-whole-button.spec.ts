import { expect, test } from "./fixtures/app";

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: the whole date field is one button`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/orders");
    await page.getByRole("button", { name: "New order", exact: true }).click();

    const trigger = page.getByRole("button", {
      name: /^Choose order date,/,
    });
    await expect(trigger).toBeVisible();

    const icon = trigger.locator("svg.date-field-icon");
    await expect(icon).toHaveCount(1);
    await expect(icon).toHaveAttribute("aria-hidden", "true");
    await expect(icon).toHaveCSS("pointer-events", "none");
    await expect(trigger.locator("button")).toHaveCount(0);

    const box = await trigger.boundingBox();
    const iconBox = await icon.boundingBox();
    if (!box || !iconBox) throw new Error("Missing date field geometry");

    const points = [
      {
        name: "icon",
        x: iconBox.x + iconBox.width / 2,
        y: iconBox.y + iconBox.height / 2,
      },
      {
        name: "text",
        x: iconBox.x + iconBox.width + 24,
        y: box.y + box.height / 2,
      },
      {
        name: "empty",
        x: box.x + box.width - 12,
        y: box.y + box.height / 2,
      },
    ];

    for (const point of points) {
      await page.mouse.click(point.x, point.y);
      const picker = page.getByRole("dialog", {
        name: "Choose order date",
        exact: true,
      });
      await expect(
        picker,
        `clicking the ${point.name} opens the calendar`,
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(picker).toBeHidden();
    }

    const colorBefore = await icon.evaluate(
      (element) => getComputedStyle(element).color,
    );
    await trigger.hover();
    const colorAfter = await icon.evaluate(
      (element) => getComputedStyle(element).color,
    );
    expect(colorAfter).toBe(colorBefore);
  });
}
