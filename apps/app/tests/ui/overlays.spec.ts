import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

const SURFACE = {
  dialog: '[data-slot="dialog-content"]',
  form: '[data-slot="dialog-content"]',
  alert: '[data-slot="alert-dialog-content"]',
  fullscreen: '[data-slot="dialog-content"]',
  sheet: '[data-slot="field-action-sheet-content"]',
  popover: '[data-slot="popover-content"]',
  select: '[data-slot="select-content"]',
} as const;

/** Popups that lock the page behind them. */
const MODAL = new Set(["dialog", "form", "alert", "fullscreen", "sheet"]);

const bodyOverflow = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).overflow);

for (const kind of Object.keys(SURFACE) as (keyof typeof SURFACE)[]) {
  test(`${kind} opens, closes on Escape and hands focus and scrolling back`, async ({
    page,
  }) => {
    await page.goto(`/tests/ui/fixtures/overlays.html?kind=${kind}`);
    const surface = page.locator(SURFACE[kind]);
    const toggle = page.getByTestId("toggle");
    await toggle.click();
    await expect(surface).toBeVisible();
    // The scroll lock lands just after the surface paints.
    if (MODAL.has(kind))
      await expect.poll(() => bodyOverflow(page)).toContain("hidden");
    await page.keyboard.press("Escape");
    await expect(surface).toBeHidden();
    await expect(toggle).toBeFocused();
    if (MODAL.has(kind))
      await expect.poll(() => bodyOverflow(page)).not.toContain("hidden");
  });
}

test("the phone action sheet closes from its X and from the backdrop", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone bottom sheets");
  await page.goto("/tests/ui/fixtures/overlays.html?kind=sheet");
  const sheet = page.locator(SURFACE.sheet);
  await page.getByTestId("toggle").click();
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByTestId("toggle").click();
  await expect(sheet).toBeVisible();
  await page.mouse.click(10, 100);
  await expect(sheet).toHaveCount(0);
});

test("discard confirmation opens as a bottom action sheet on phone and stays centered on wide", async ({
  page,
  isMobile,
}) => {
  await page.goto("/color-recipes");
  await page.getByRole("button", { name: "Add recipe", exact: true }).click();
  const form = page.locator('[data-work-page="color-recipe-form"]');
  await form.getByLabel("Note", { exact: true }).fill("Navy 42");
  await page
    .getByRole("button", {
      name: isMobile ? "Back" : "Close",
      exact: true,
    })
    .click();

  const sheet = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await expect(sheet).toBeVisible();
  await expect
    .poll(() => sheet.evaluate((element) => element.getAnimations().length))
    .toBe(0);
  const viewport = page.viewportSize();
  const box = await sheet.boundingBox();
  const cancel = await sheet
    .getByRole("button", { name: "Cancel", exact: true })
    .boundingBox();
  const discard = await sheet
    .getByRole("button", { name: "Discard", exact: true })
    .boundingBox();
  if (!viewport || !box || !cancel || !discard)
    throw new Error("Missing confirmation geometry");

  if (isMobile) {
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(viewport.height - box.y - box.height).toBeLessThan(32);
    if (viewport.width <= 360) {
      // A narrow phone stacks the confirming action above Cancel.
      expect(discard.y + discard.height).toBeLessThanOrEqual(cancel.y + 1);
    } else {
      expect(Math.abs(cancel.y - discard.y)).toBeLessThanOrEqual(2);
    }
  } else {
    const center = box.y + box.height / 2;
    expect(Math.abs(center - viewport.height / 2)).toBeLessThan(20);
  }

  await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(form.getByLabel("Note", { exact: true })).toHaveValue("Navy 42");
});

test("a master row opens its view over the register and closing returns to the row", async ({
  page,
  isMobile,
}) => {
  await page.goto("/masters?list=company");
  const row = page
    .locator(isMobile ? "button.receipt-title" : "button.record-link")
    .first();
  await row.click();
  const view = page.locator('[data-work-page="master-details"]');
  await expect(view).toBeVisible();
  await expect(page).toHaveURL(/task=view(%3A|:)/);
  await view.getByRole("button", { name: "Edit", exact: true }).click();
  const form = page.locator('[data-work-page="master-form"]');
  await expect(form).toBeVisible();
  await expect(page).toHaveURL(/task=view(%3A|:).*edit(%3A|:)/);
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(view).toBeVisible();
  await expect(page).toHaveURL(/task=view(%3A|:)/);
  await expect(page).not.toHaveURL(/edit(%3A|:)/);
  await page
    .getByRole("button", {
      name: isMobile ? "Back" : "Close",
      exact: true,
    })
    .click();
  await expect(view).toHaveCount(0);
  await expect(page).not.toHaveURL(/task=/);
  await expect(row).toBeFocused();
});
