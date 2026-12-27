import { expect, test, type Page } from "@playwright/test";
import {
  closeSoftKeyboard,
  keyboardInset,
  openSoftKeyboard,
  sheetKeyboardState,
} from "./fixtures/sheet-tap";

/**
 * Opens the fixture row sheet that holds weight fields and takes a `rows`
 * count of extra fields: a short resting island by default, a tall one pinned
 * at its maximum height with enough rows.
 */
async function openScanSheet(page: Page, rows = 0) {
  await page.goto(
    rows > 0
      ? `/tests/ui/fixtures/overlays.html?kind=scan&rows=${rows}`
      : "/tests/ui/fixtures/overlays.html?kind=scan",
  );
  await page.getByTestId("toggle").click();
  const sheet = page.locator('[data-slot="dialog-content"]');
  await expect(sheet).toBeVisible();
  return sheet;
}

const liftOf = (page: Page) =>
  sheetKeyboardState(page).then((state) => state.lift);

/** The focused field's bottom edge and the bottom of the visible screen. */
const fieldAboveKeyboard = (page: Page) =>
  page.evaluate(() => {
    const viewport = window.visualViewport;
    const focused = document.activeElement;
    if (!viewport || !(focused instanceof HTMLElement))
      throw new Error("Missing keyboard geometry");
    return (
      focused.getBoundingClientRect().bottom <=
      viewport.offsetTop + viewport.height + 1
    );
  });

test.describe("phone sheets", () => {
  test.skip(({ isMobile }) => !isMobile, "Phone sheet presentation");

  test("a picker fills the form island in place and returns to the form", async ({
    page,
  }) => {
    await page.goto("/tests/ui/fixtures/overlays.html?kind=morph");
    await page.getByTestId("toggle").click();
    const sheet = page.locator('[data-slot="dialog-content"]');
    await expect(sheet).toBeVisible();
    await sheet.getByRole("combobox", { name: "Weight unit" }).click();
    // No second action sheet opens over the form.
    await expect(
      page.locator('[data-slot="field-action-sheet-content"]:visible'),
    ).toHaveCount(0);
    await expect(
      page.getByRole("dialog", { name: "Weight unit" }),
    ).toBeVisible();
    await expect(
      sheet.getByRole("button", { name: "Back to form", exact: true }),
    ).toBeVisible();
    await expect(
      sheet.getByRole("option", { name: "Kilograms", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await sheet.getByRole("option", { name: "Grams", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "Sheet motion" }),
    ).toBeVisible();
    await expect(
      sheet.getByRole("combobox", { name: "Weight unit" }),
    ).toContainText("Grams");

    await sheet.getByRole("combobox", { name: "Weight unit" }).click();
    await expect(
      page.getByRole("dialog", { name: "Weight unit" }),
    ).toBeVisible();
    // Escape leaves the picker first, then the sheet.
    await page.keyboard.press("Escape");
    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByRole("combobox", { name: "Weight unit" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });

  test("a field already clear of the keyboard lifts nothing", async ({
    page,
  }) => {
    const sheet = await openScanSheet(page);
    await sheet.getByRole("textbox", { name: "First weight" }).tap();
    const before = await sheet.boundingBox();

    await openSoftKeyboard(page, 220);
    await expect.poll(() => keyboardInset(page)).toBe("220px");
    await expect.poll(() => liftOf(page)).toBe("0px");

    const after = await sheet.boundingBox();
    if (!before || !after) throw new Error("Missing sheet geometry");
    expect(after.y).toBe(before.y);
    expect(after.height).toBe(before.height);
  });

  test("a covered field on a short sheet lifts clear of the keyboard", async ({
    page,
  }) => {
    const sheet = await openScanSheet(page);
    const field = sheet.getByRole("textbox", { name: "Second weight" });
    await field.tap();
    const before = await sheet.boundingBox();

    await openSoftKeyboard(page, 320);
    await expect.poll(() => liftOf(page)).toMatch(/^[1-9]\d*px$/);
    // Only the covered part lifts, never the whole keyboard height.
    expect(Number.parseFloat(await liftOf(page))).toBeLessThan(320);
    await expect(field).toBeFocused();
    await expect.poll(() => fieldAboveKeyboard(page)).toBe(true);
    const after = await sheet.boundingBox();
    if (!before || !after) throw new Error("Missing sheet geometry");
    expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);
  });

  test("a tall pinned sheet scrolls its body instead of lifting", async ({
    page,
  }) => {
    const sheet = await openScanSheet(page, 30);
    await sheet.getByRole("textbox", { name: "Cones", exact: true }).tap();

    await openSoftKeyboard(page, 300);
    await expect.poll(() => keyboardInset(page)).toBe("300px");
    await expect.poll(() => liftOf(page)).toBe("0px");
    await expect
      .poll(() =>
        sheet.evaluate(
          (element) => element.querySelector(".row-sheet-body")?.scrollTop ?? 0,
        ),
      )
      .toBeGreaterThan(0);
    await expect.poll(() => fieldAboveKeyboard(page)).toBe(true);
    const box = await sheet.boundingBox();
    expect(box?.y ?? -1).toBeGreaterThanOrEqual(0);
  });

  test("closing the keyboard clears every sheet keyboard adjustment", async ({
    page,
  }) => {
    const sheet = await openScanSheet(page);
    await sheet.getByRole("textbox", { name: "Second weight" }).tap();
    const before = await sheet.boundingBox();

    await openSoftKeyboard(page, 320);
    await expect.poll(() => liftOf(page)).not.toBe("0px");

    await closeSoftKeyboard(page);
    await expect.poll(() => keyboardInset(page)).toBe("0px");
    await expect
      .poll(() =>
        sheetKeyboardState(page).then(
          (state) => `${state.lift}|${state.pad}|${state.covered}`,
        ),
      )
      .toBe("||");

    const after = await sheet.boundingBox();
    if (!before || !after) throw new Error("Missing sheet geometry");
    expect(after.y).toBe(before.y);
    expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);
  });
});
