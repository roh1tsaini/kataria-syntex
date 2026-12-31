import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Moves the pointer into the bottom right corner, clear of the menu and of any
 * row whose hover could open a different submenu. A spot nearer the middle
 * lands on a filter row when the window is short.
 */
async function parkPointer(page: Page) {
  const viewport = page.viewportSize();
  if (!viewport) return;
  await page.mouse.move(viewport.width - 4, viewport.height - 4);
}

/**
 * Opens a wide filter row's submenu. The root opens with one click and the
 * mount is awaited, because a sampled check read the pre-mount frame as closed
 * and the second click that followed toggled the popover shut. The row then
 * opens by its own key command with the pointer parked away from it, because a
 * pointer resting on a row hovers it open and a click on a hover-open row
 * closes it again. The bounded retry still covers a menu that is toggled or
 * unmounted mid-flow, so a failed open attempt never leaves a half-open
 * surface behind.
 */
export async function openRegisterFilterChoice(
  page: Page,
  field: string,
): Promise<Locator> {
  const escapedField = field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parent = page.getByRole("menuitem", {
    name: new RegExp(`^${escapedField}:`),
  });
  // The list asked for, never a neighbour that a late focus move opened.
  const submenu = page
    .locator(`.register-filter-submenu[aria-label="${field}"]:visible`)
    .last();
  const menu = page.locator(".register-filter-menu:visible");
  const steps = { timeout: 5_000 };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await parkPointer(page);
    if (!(await menu.count())) {
      const trigger = page.locator(".register-filter-button:visible").first();
      if (!(await trigger.count()))
        throw new Error(`Could not find the Filters button for ${field}`);
      // The register disables its filter trigger while it loads, so the click
      // is only sent once the control answers. If a caller already clicked the
      // lazy-loaded trigger, wait for its menu instead of toggling it shut.
      await expect(trigger).toBeEnabled();
      if ((await trigger.getAttribute("aria-expanded")) !== "true") {
        await trigger.click();
      }
      await expect(menu).toBeVisible();
    }
    if (!(await parent.count())) continue;
    await parkPointer(page);
    await parent.focus(steps);
    await parent.press("ArrowRight", steps);
    if (
      (await parent.getAttribute("aria-expanded", steps)) === "true" &&
      (await submenu.isVisible())
    ) {
      return submenu;
    }
  }
  throw new Error(`Could not open the ${field} filter submenu`);
}

/**
 * Picks `option` from the combobox or cascading filter row labelled `field`.
 * A string picks the option whose whole text matches; a RegExp picks the first
 * matching option, which suits an option named after a record number.
 */
export async function choose(
  page: Page,
  field: string,
  option: string | RegExp,
) {
  const combobox = page.getByRole("combobox", { name: field, exact: true });
  if (await combobox.count()) {
    await combobox.click();
    await page
      .getByRole("option", { name: option, exact: typeof option === "string" })
      .click();
    return;
  }
  await openRegisterFilterChoice(page, field);
  await page
    .getByRole("menuitemradio", {
      name: option,
      exact: typeof option === "string",
    })
    .click();
}
