import type { Locator } from "@playwright/test";

import { expect, test } from "./fixtures/app";

async function fieldGeometry(trigger: Locator) {
  return trigger.evaluate((element) => {
    const group = element.closest(".date-field-group");
    const icon = element.querySelector("svg.date-field-icon");
    const value = element.querySelector(".date-field-value");
    const clear = group?.querySelector(".date-field-clear");
    if (!group || !icon || !value) throw new Error("Missing date field parts");
    const range = document.createRange();
    range.selectNodeContents(value);
    const text = range.getBoundingClientRect();
    const field = group.getBoundingClientRect();
    const iconBox = icon.getBoundingClientRect();
    const clearBox = clear ? clear.getBoundingClientRect() : null;
    return {
      fieldLeft: field.left,
      fieldCenter: field.left + field.width / 2,
      textCenter: text.left + text.width / 2,
      textLeft: text.left,
      textRight: text.right,
      textAlign: getComputedStyle(value).textAlign,
      iconLeft: iconBox.left,
      iconRight: iconBox.right,
      iconGap: text.left - iconBox.right,
      clearLeft: clearBox ? clearBox.left : null,
      truncated: value.scrollWidth > value.clientWidth + 1,
    };
  });
}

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

    const geometry = await fieldGeometry(trigger);
    expect(geometry.textAlign, "the date text is left-aligned").toBe("left");
    expect(
      geometry.iconLeft - geometry.fieldLeft,
      "the calendar glyph sits at the shared field inset",
    ).toBeLessThanOrEqual(15);
    expect(
      geometry.iconGap,
      "the date text sits one shared gap after the calendar glyph",
    ).toBeGreaterThanOrEqual(7);
    expect(geometry.iconGap).toBeLessThanOrEqual(9);
    expect(
      geometry.iconRight,
      "the calendar glyph stays left of the date text",
    ).toBeLessThanOrEqual(geometry.textLeft);
    expect(
      geometry.textCenter,
      "the date text is not centered in the field",
    ).toBeLessThan(geometry.fieldCenter - 10);
    expect(geometry.truncated, "the date text is not clipped").toBe(false);

    const points = [
      {
        name: "icon",
        x: iconBox.x + iconBox.width / 2,
        y: box.y + box.height / 2,
      },
      {
        name: "text",
        x: geometry.textCenter,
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

  test(`${theme}: the date text stays left-aligned with the clear button`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/orders");
    await page.getByRole("button", { name: "New order", exact: true }).click();

    const due = page.getByRole("button", {
      name: /^Choose due \/ delivery date,/,
    });
    await expect(due).toBeVisible();
    await expect(due).toHaveText("Choose date");

    const placeholder = await fieldGeometry(due);
    expect(placeholder.textAlign, "the placeholder is left-aligned").toBe(
      "left",
    );
    expect(
      placeholder.textCenter,
      "the placeholder is not centered in the field",
    ).toBeLessThan(placeholder.fieldCenter - 10);
    expect(placeholder.clearLeft).toBeNull();

    await due.click();
    const picker = page.getByRole("dialog", {
      name: "Choose due / delivery date",
      exact: true,
    });
    await expect(picker).toBeVisible();
    await picker
      .locator(".calendar-day:not([data-outside]):not([data-selected])")
      .first()
      .click();
    await expect(picker).toBeHidden();

    const clear = page.getByRole("button", {
      name: "Clear due / delivery date",
    });
    await expect(clear).toBeVisible();
    const selected = await fieldGeometry(due);
    expect(selected.textAlign, "the selected date is left-aligned").toBe(
      "left",
    );
    expect(
      selected.textCenter,
      "the selected date is not centered in the field",
    ).toBeLessThan(selected.fieldCenter - 10);
    expect(
      Math.abs(selected.textLeft - placeholder.textLeft),
      "the selected date starts where the placeholder started",
    ).toBeLessThanOrEqual(1);
    expect(
      selected.iconRight,
      "the calendar glyph stays left of the date text",
    ).toBeLessThanOrEqual(selected.textLeft);
    expect(selected.clearLeft).not.toBeNull();
    expect(
      selected.textRight,
      "the date text stays clear of the clear button",
    ).toBeLessThanOrEqual(selected.clearLeft ?? 0);
    expect(selected.truncated, "the date text is not clipped").toBe(false);

    await clear.click();
    await expect(due).toHaveText("Choose date");
    await expect(clear).toHaveCount(0);
    const cleared = await fieldGeometry(due);
    expect(
      Math.abs(cleared.textLeft - placeholder.textLeft),
      "the placeholder returns to the same left edge",
    ).toBeLessThanOrEqual(1);
  });
}
