import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/**
 * Interaction and fit regressions for the shared calculator.
 *
 * These cover the behaviour a restyle cannot change: what clear and backspace
 * do to a half-finished sum, how a failed calculation recovers, that long
 * results still read and copy, that a blocked clipboard is stated, that
 * closing and reopening continues the same calculation, and that a full tape
 * with a long result still fits the smallest phone. Geometry is checked only
 * as containment and overflow, never as key sizes or spacing, so the visual
 * layer stays free to change.
 */

function calculator(page: Page) {
  return page.getByRole("dialog", { name: "Calculator", exact: true });
}

function readout(dialog: Locator) {
  return dialog.getByLabel("Result", { exact: true });
}

/** The pending operation above the result, never a tape row. */
function expression(dialog: Locator) {
  return dialog.locator(".calculator-display .calculator-expression");
}

function key(dialog: Locator, name: string) {
  return dialog.getByRole("button", { name, exact: true });
}

/** The clear key is named for what it does now: clear entry or clear all. */
function clearKey(dialog: Locator) {
  return dialog
    .getByRole("group", { name: "Keypad", exact: true })
    .getByRole("button", { name: /clear/i });
}

function history(dialog: Locator) {
  return dialog.getByRole("region", { name: "History", exact: true });
}

/** The wide panel names its own close button; the dialog uses Close. */
function closeButton(dialog: Locator, phone: boolean) {
  return dialog.getByRole("button", {
    name: phone ? "Close" : "Close Calculator",
    exact: true,
  });
}

/** The header circle on phone, the sidebar row above Settings on wide. */
function trigger(page: Page, phone: boolean) {
  return phone
    ? page.locator(
        '.mobile-shell-header .mobile-calculator-trigger[aria-label="Calculator"]',
      )
    : page
        .getByRole("complementary", { name: "Sidebar", exact: true })
        .getByRole("button", { name: "Calculator", exact: true });
}

async function openCalculator(page: Page, phone: boolean) {
  await trigger(page, phone).click();
  const dialog = calculator(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

test("backspace steps a typed entry and leaves a finished result alone", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const dialog = await openCalculator(page, isMobile);
  const value = readout(dialog);

  await page.keyboard.type("123");
  await expect(value).toHaveText("123");
  // A typed key echoes its press the same way a tapped key does.
  await expect(key(dialog, "3")).toHaveAttribute("data-flash", /^(odd|even)$/);

  await page.keyboard.press("Backspace");
  await expect(value).toHaveText("12");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await expect(value).toHaveText("0");
  // Backspace stops at zero instead of emptying the display.
  await page.keyboard.press("Backspace");
  await expect(value).toHaveText("0");

  await page.keyboard.type("12+3=");
  await expect(value).toHaveText("15");
  // A finished result is not an editable entry.
  await page.keyboard.press("Backspace");
  await expect(value).toHaveText("15");
});

test("clear entry keeps the pending sum and clear all starts over", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const dialog = await openCalculator(page, isMobile);
  const value = readout(dialog);
  const clear = clearKey(dialog);
  const add = key(dialog, "Add");

  await page.keyboard.type("12+3");
  await expect(expression(dialog)).toHaveText("12 +");
  await expect(add).toHaveAttribute("aria-pressed", "true");
  await expect(clear).toHaveAttribute("aria-label", /^C\b/);

  // C drops the mistyped operand and keeps the operator waiting for a new one.
  await clear.click();
  await expect(value).toHaveText("0");
  await expect(expression(dialog)).toHaveText("12 +");
  await expect(add).toHaveAttribute("aria-pressed", "true");
  await expect(clear).toHaveAttribute("aria-label", /^AC\b/);

  // AC then abandons the sum altogether.
  await clear.click();
  await expect(value).toHaveText("0");
  await expect(expression(dialog)).toHaveText("");
  await expect(add).toHaveAttribute("aria-pressed", "false");
  await expect(history(dialog).getByRole("listitem")).toHaveCount(0);
});

test("a failed division reports in place and typing starts a fresh number", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const dialog = await openCalculator(page, isMobile);
  const value = readout(dialog);

  await page.keyboard.type("8/0=");
  await expect(value).toHaveText("Can't divide by zero");
  await expect(key(dialog, "Copy")).toBeDisabled();
  // A failed calculation is not a finished one, so the tape stays empty.
  await expect(history(dialog).getByRole("listitem")).toHaveCount(0);

  await page.keyboard.press("Enter");
  await expect(value).toHaveText("Can't divide by zero");

  // The next digit clears the message and starts a new entry.
  await page.keyboard.type("7");
  await expect(value).toHaveText("7");
  await expect(key(dialog, "Copy")).toBeEnabled();
  await expect(history(dialog).getByRole("listitem")).toHaveCount(0);
});

test("long results stay on one line and copy as plain numbers", async ({
  page,
  isMobile,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/raw-material");
  const dialog = await openCalculator(page, isMobile);
  const value = readout(dialog);

  await page.keyboard.type("1/3=");
  await expect(value).toHaveText("0.3333333333");
  const shape = await value.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const display = element.closest(".calculator-display");
    const box = display?.getBoundingClientRect();
    const lines = Array.from(range.getClientRects());
    return {
      lines: lines.length,
      inside: box
        ? lines.every(
            (rect) => rect.left >= box.left - 1 && rect.right <= box.right + 1,
          )
        : false,
    };
  });
  expect(shape).toEqual({ lines: 1, inside: true });

  await key(dialog, "Copy").click();
  await expect(key(dialog, "Copied")).toBeVisible();
  // Copy hands over the exact value, never the grouped readout.
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "0.3333333333",
  );

  // Ten-digit operands multiply past the exact-number limit.
  await page.keyboard.press("Delete");
  await page.keyboard.type("9999999999*9999999999=");
  await expect(value).toHaveText("Number too large");
  await expect(key(dialog, "Copy")).toBeDisabled();
});

test("a blocked clipboard says so and keeps the result", async ({
  page,
  isMobile,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("blocked")) },
    });
    document.execCommand = () => false;
  });
  await page.goto("/raw-material");
  const dialog = await openCalculator(page, isMobile);

  await page.keyboard.type("42");
  await key(dialog, "Copy").click();
  await expect(key(dialog, "Copied")).toHaveCount(0);
  // The failure is announced and visible, not a silent no-op.
  await expect(
    dialog.getByRole("status").filter({ hasText: /copy/i }),
  ).toBeVisible();
  await expect(readout(dialog)).toHaveText("42");
});

test("closing returns focus to the trigger and reopening continues the sum", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const dialog = await openCalculator(page, isMobile);
  await page.keyboard.type("12+");
  await expect(expression(dialog)).toHaveText("12 +");

  await closeButton(dialog, isMobile).click();
  await expect(dialog).toBeHidden();
  // Focus goes back to the control that opened it, on both presentations.
  await expect(trigger(page, isMobile)).toBeFocused();

  const reopened = await openCalculator(page, isMobile);
  await expect(readout(reopened)).toHaveText("12");
  await expect(expression(reopened)).toHaveText("12 +");
  await page.keyboard.type("3=");
  await expect(readout(reopened)).toHaveText("15");
  await expect(
    history(reopened).getByRole("button", {
      name: "12 + 3 = 15. Use this result",
    }),
  ).toBeVisible();

  if (!isMobile) {
    // Selecting Calculator again focuses the open panel instead of reopening it.
    await trigger(page, false).click();
    await expect(reopened).toBeFocused();
  }
});

test("the floating panel leaves page typing and Escape to the page", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Only the wide floating panel leaves the page usable");
  await page.goto("/raw-material");
  const dialog = await openCalculator(page, false);
  await page.keyboard.type("7");
  await expect(readout(dialog)).toHaveText("7");

  const search = page.getByRole("searchbox", {
    name: "Search raw material entries",
    exact: true,
  });
  await search.click();
  await page.keyboard.type("12+3");
  await expect(search).toHaveValue("12+3");
  // Page typing, including Backspace, never reaches the calculator.
  await page.keyboard.press("Backspace");
  await expect(search).toHaveValue("12+");
  await expect(readout(dialog)).toHaveText("7");

  // Escape belongs to the field the person is typing in, not to the panel.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(readout(dialog)).toHaveText("7");
});

test("a full tape and a long result fit the phone and the panel", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const dialog = await openCalculator(page, isMobile);

  for (const sum of [
    "1+1=",
    "2+2=",
    "3+3=",
    "4+4=",
    "5+5=",
    "6+6=",
    "7+7=",
    "8+8=",
  ])
    await page.keyboard.type(sum);
  await key(dialog, "9").click();
  await page.keyboard.type("/7");
  await page.keyboard.press("Enter");
  await expect(readout(dialog)).toHaveText("1.2857142857");
  // The newest finished sum stays in view beside the long result.
  await expect(
    history(dialog).getByRole("button", {
      name: "9 ÷ 7 = 1.2857142857. Use this result",
    }),
  ).toBeInViewport({ ratio: 1 });

  const fit = await dialog.evaluate((element) => {
    const surface = element.querySelector(".calculator-surface");
    const frame = element.getBoundingClientRect();
    const keys = Array.from(
      element.querySelectorAll<HTMLElement>("[data-calculator-key]"),
    );
    const lastKey = keys.at(-1)?.getBoundingClientRect();
    const tape = element.querySelector<HTMLElement>(".calculator-tape");
    const display = element.querySelector(".calculator-display");
    const readoutElement = element.querySelector(".calculator-readout");
    const range = document.createRange();
    if (readoutElement) range.selectNodeContents(readoutElement);
    const textRects = Array.from(range.getClientRects());
    const displayBox = display?.getBoundingClientRect();
    return {
      horizontalOverflow: surface
        ? surface.scrollWidth - surface.clientWidth
        : 1,
      verticalOverflow: surface
        ? surface.scrollHeight - surface.clientHeight
        : 1,
      frameInsideViewport:
        frame.top >= 0 &&
        frame.left >= 0 &&
        frame.bottom <= window.innerHeight &&
        frame.right <= window.innerWidth,
      lastKeyInside: lastKey
        ? lastKey.bottom <= frame.bottom + 1 && lastKey.width >= 44
        : false,
      newestInTape: tape
        ? tape.scrollTop + tape.clientHeight >= tape.scrollHeight - 1
        : false,
      readoutLines: textRects.length,
      readoutInside: displayBox
        ? textRects.every(
            (rect) =>
              rect.left >= displayBox.left - 1 &&
              rect.right <= displayBox.right + 1,
          )
        : false,
    };
  });
  expect(fit).toEqual({
    horizontalOverflow: 0,
    verticalOverflow: 0,
    frameInsideViewport: true,
    lastKeyInside: true,
    newestInTape: true,
    readoutLines: 1,
    readoutInside: true,
  });
});
