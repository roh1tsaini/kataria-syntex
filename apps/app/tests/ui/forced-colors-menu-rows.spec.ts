import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import { rowColors, rowStyle } from "./fixtures/row-colors";

/**
 * Forced colors (design.md, Selection cue): the system flattens a highlighted
 * row in a list, so a highlighted menu row and an option row mark themselves
 * with the system Highlight and HighlightText.
 */

/** The challan form's party picker, as a wide popup or a phone sheet. */
async function openPartyPicker(page: Page) {
  await page.goto("/challans?task=new");
  const form = page.locator('[data-work-page="challan-form"]');
  await expect(form).toBeVisible();
  const party = form.getByRole("combobox", {
    name: "Party",
    exact: true,
  });
  await party.fill("Sh");
  const list = page.locator('[data-slot="combobox-content"]');
  await expect(list).toBeVisible();
  return list;
}

/** The system pair the browser paints under forced colors. */
async function systemPair(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.display = "none";
    document.body.append(probe);
    probe.style.backgroundColor = "Highlight";
    const highlight = getComputedStyle(probe).backgroundColor;
    probe.style.color = "HighlightText";
    const text = getComputedStyle(probe).color;
    probe.style.color = "CanvasText";
    const canvasText = getComputedStyle(probe).color;
    probe.remove();
    return { background: highlight, color: text, canvasText };
  });
}

test.describe("forced colors", () => {
  test.use({ forcedColors: "active" });

  test("a highlighted menu row and option row paint the system highlight", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "The wide menu and select rows.");
    const system = await systemPair(page);

    // A real dropdown menu: the register toolbar's more menu.
    await page.goto("/challans");
    await page
      .getByRole("button", { name: "More challan actions", exact: true })
      .click();
    const menu = page.locator('[data-slot="menu-content"]');
    await expect(menu).toBeVisible();
    await page.keyboard.press("ArrowDown");
    const highlighted = menu.locator(".ui-menu-item[data-highlighted]");
    await expect(highlighted).toHaveCount(1);
    // The keyboard row is the only row the system highlight names, and it
    // takes the system ink so its icon and label stay readable in the fill.
    expect(await rowColors(highlighted)).toEqual({
      background: system.background,
      color: system.color,
    });
    const plain = menu.locator(".ui-menu-item:not([data-highlighted])").first();
    expect((await rowColors(plain)).background).not.toBe(system.background);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();

    // An option list: the party picker in the challan form. The arrow key
    // moves the highlight, so the row read here is whichever row the list
    // actually reached rather than a fixed position.
    const list = await openPartyPicker(page);
    await page.keyboard.press("ArrowDown");
    const option = list.locator(".ui-menu-item[data-highlighted]").first();
    await expect(option).toBeVisible();
    expect(await rowColors(option)).toEqual({
      background: system.background,
      color: system.color,
    });
    // The one ring an option row already had stays, on the system canvas ink.
    expect(await rowStyle(option, "outline-style")).toBe("solid");
    expect(await rowStyle(option, "outline-color")).toBe(system.canvasText);
    const untouched = list
      .locator(".ui-menu-item:not([data-highlighted])")
      .first();
    expect((await rowColors(untouched)).background).not.toBe(system.background);
  });
});
