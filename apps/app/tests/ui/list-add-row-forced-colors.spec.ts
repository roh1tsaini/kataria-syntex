import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import { rowColors, rowStyle } from "./fixtures/row-colors";

/**
 * Forced colors (design.md, Add rows in list menus): the system flattens a
 * highlighted row in a list, so an add row and the option rows beside it mark
 * themselves the same way, and an add row at rest paints no fill of its own.
 */

/** The staff edit form's work role list, as a wide popup or a phone sheet. */
async function openRoleList(page: Page) {
  await page.goto("/settings?section=security");
  await page.getByRole("button", { name: /Packing operator/ }).click();
  const detail = page.locator('[data-work-page="staff-detail"]');
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Edit staff", exact: true }).click();
  await expect(page.locator('[data-work-page="staff-form"]')).toBeVisible();
  await page.getByRole("combobox", { name: "Work role", exact: true }).click();
  const list = page.locator('[data-slot="select-content"]');
  await expect(list).toBeVisible();
  return list;
}

/**
 * The company list menu: the sidebar picker on wide, the drawer's pill on
 * phone, which opens the same list inside a choice sheet.
 */
async function openCompanyMenu(page: Page) {
  if (
    (page.viewportSize()?.width ?? 1440) < 768 &&
    !(await page.locator(".shell-nav-drawer").isVisible())
  ) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  }
  await page.locator(".company-switcher:visible").click();
  const menu = page.locator('[data-slot="select-content"]');
  await expect(menu).toBeVisible();
  return menu;
}

/** Tabs from the option list to the footer's add row, which follows it. */
async function tabToAddRow(page: Page, add: Locator) {
  for (let step = 0; step < 12; step += 1) {
    if (await add.evaluate((element) => element === document.activeElement))
      break;
    await page.keyboard.press("Tab");
  }
  await expect(add).toBeFocused();
}

test.describe("forced colors", () => {
  test.use({ forcedColors: "active" });

  test("a highlighted add row and a highlighted option row mark themselves alike", async ({
    page,
  }) => {
    const list = await openRoleList(page);
    const add = list.getByRole("option", { name: /Add work role/ });
    // The wide popup opens with no highlighted option, because it hangs from
    // the trigger's own box instead of laying a row over it. One ArrowDown
    // reaches a role row on either form factor, and that row is the mark an
    // add row has to match.
    await page.keyboard.press("ArrowDown");
    const highlighted = list.locator('[role="option"][data-highlighted]');
    await expect(highlighted).toHaveCount(1);
    const highlight = await rowColors(highlighted.first());

    // At rest the add row paints no fill of its own, exactly as a role row
    // beside it that nothing has reached.
    const plain = list
      .locator('[role="option"]:not([data-highlighted])')
      .filter({ hasNotText: /Add work role/ })
      .first();
    const rest = await rowColors(add);
    expect(rest).toEqual(await rowColors(plain));
    expect(rest.background).not.toBe(highlight.background);

    // Arrow keys walk on from that role to the add row.
    for (let step = 0; step < 3; step += 1) {
      if (await add.evaluate((row) => row.hasAttribute("data-highlighted")))
        break;
      await page.keyboard.press("ArrowDown");
    }
    await expect(add).toHaveAttribute("data-highlighted", "");
    await expect.poll(() => rowColors(add)).toEqual(highlight);
  });

  test("the company menu's add button takes the mark of a highlighted company row", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/orders");
    const menu = await openCompanyMenu(page);
    const add = menu.getByRole("button", { name: "Add company", exact: true });
    await expect(add).toBeVisible();

    if (isMobile) {
      // The sheet opens on the selected company, so its highlight is the
      // reference; one Tab step lands on the add row in the footer.
      const reference = menu.getByRole("option", { selected: true });
      await expect(reference).toBeFocused();
      const highlight = await rowColors(reference);

      await tabToAddRow(page, add);
      await expect.poll(() => rowColors(add)).toEqual(highlight);
      return;
    }

    // Wide: the pointer's hover on a company row is the reference highlight.
    const company = menu.getByRole("option", {
      name: "Second demo company",
      exact: true,
    });
    await company.hover();
    await expect(company).toHaveAttribute("data-highlighted", "");
    const highlight = await rowColors(company);

    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await page.locator(".company-switcher:visible").focus();
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    await tabToAddRow(page, add);
    await expect.poll(() => rowColors(add)).toEqual(highlight);
  });
});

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

    // An option list: the work role select in the staff form. The arrow key
    // moves the highlight, so the row read here is whichever row the list
    // actually reached rather than a fixed position.
    const list = await openRoleList(page);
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
