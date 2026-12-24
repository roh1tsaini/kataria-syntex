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
      fieldCenter: field.left + field.width / 2,
      textCenter: text.left + text.width / 2,
      textLeft: text.left,
      textRight: text.right,
      iconRight: iconBox.right,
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
    expect(
      Math.abs(geometry.textCenter - geometry.fieldCenter),
      "the date text is centered in the field",
    ).toBeLessThanOrEqual(1);
    expect(
      geometry.iconRight,
      "the calendar glyph stays left of the date text",
    ).toBeLessThanOrEqual(geometry.textLeft);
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

  test(`${theme}: the date text stays centered with the clear button`, async ({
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
    expect(
      Math.abs(placeholder.textCenter - placeholder.fieldCenter),
      "the placeholder is centered in the field",
    ).toBeLessThanOrEqual(1);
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
    expect(
      Math.abs(selected.textCenter - selected.fieldCenter),
      "the selected date is centered in the field",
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
      Math.abs(cleared.textCenter - cleared.fieldCenter),
      "the placeholder returns to the field center",
    ).toBeLessThanOrEqual(1);
  });
}
