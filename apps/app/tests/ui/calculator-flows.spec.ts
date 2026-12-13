import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/**
 * How the calculator's one instrument behaves, in both presentations: the
 * phone's full-screen page and the wide layouts' floating panel share every
 * rule this file checks.
 *
 * Frame questions (where it opens, which chrome stands around it, what closes
 * it, key geometry and tier colours) belong to `calculator.spec.ts`. Here the
 * subject is the arithmetic, the keys, the clipboard, recall and the tape.
 */

/**
 * The instrument's scope. On the phone it is the page's root element, which is
 * also what `data-calculator-scope` marks for the keyboard and paste hooks; on
 * wide layouts it is the movable panel, the one presentation that is a dialog.
 */
function calculator(page: Page, phone: boolean) {
  return phone
    ? page.locator(".calculator-page")
    : page.getByRole("dialog", { name: "Calculator", exact: true });
}

function result(scope: Locator) {
  return scope.getByLabel("Result", { exact: true });
}

function expression(scope: Locator) {
  return scope.locator(".calculator-display .calculator-expression");
}

function preview(scope: Locator) {
  return scope.locator("[data-calculator-preview]");
}

function key(scope: Locator, name: string) {
  return scope.getByRole("button", { name, exact: true });
}

/** The clear key is named for what it does right now: clear entry or clear all. */
function clearKey(scope: Locator) {
  return scope
    .getByRole("group", { name: "Keypad", exact: true })
    .getByRole("button", { name: /clear/i });
}

function tapeLine(scope: Locator, label: string) {
  return scope.locator(`.calculator-tape-line[aria-label="${label}"]`);
}

function historyToggle(scope: Locator) {
  return scope.locator(".calculator-history-toggle");
}

function historyView(scope: Locator) {
  return scope.locator(".calculator-history-view");
}

function historyCard(scope: Locator) {
  return scope.locator(".calculator-history-view .calculator-history-panel");
}

function historyRow(scope: Locator, label: string) {
  return scope.locator(`.calculator-history-row[aria-label="${label}"]`);
}

/** The header circle on phone, the sidebar row above Settings on wide. */
async function openCalculator(page: Page, phone: boolean) {
  if (phone) {
    await page.locator(".mobile-calculator-trigger").click();
    await expect(page.locator(".calculator-page")).toHaveAttribute(
      "data-state",
      "open",
    );
    const scope = calculator(page, phone);
    await expect(result(scope)).toBeVisible();
    // A tap on the display moves reading and typing into the instrument; the
    // heading takes that focus on open, and this keeps it there for the keys.
    await result(scope).click();
    return scope;
  }
  const sidebar = page.getByRole("complementary", {
    name: "Sidebar",
    exact: true,
  });
  const row = sidebar.getByRole("button", { name: "Calculator", exact: true });
  const openSidebar = page.getByRole("button", {
    name: "Open sidebar",
    exact: true,
  });
  // The row is in the DOM from the first frame, hidden until its rail is open,
  // so the shell has to be up before this decides which of the two it clicks.
  await expect
    .poll(
      async () => (await row.isVisible()) || (await openSidebar.isVisible()),
    )
    .toBe(true);
  if (!(await row.isVisible())) {
    await openSidebar.click();
    await expect(row).toBeVisible();
  }
  await row.click();
  const scope = calculator(page, phone);
  await expect(scope).toBeVisible();
  await result(scope).click();
  return scope;
}

async function closeCalculator(page: Page, phone: boolean) {
  if (phone) {
    await page
      .locator('.mobile-calculator-trigger[aria-label="Close calculator"]')
      .click();
    await expect(page.locator(".calculator-page")).toHaveCount(0);
    return;
  }
  await calculator(page, phone)
    .getByRole("button", { name: "Close Calculator", exact: true })
    .click();
  await expect(calculator(page, phone)).toBeHidden();
}

test("exact arithmetic, Indian grouping and a live preview that clears on equals", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);

  await page.keyboard.type("1200000+1=");
  await expect(readout).toHaveText("12,00,001");
  await expect(expression(scope)).toHaveText("12,00,000 + 1 =");

  // A second operand shows the running total while it is still being typed,
  // read from the same exact engine equals uses.
  await page.keyboard.type("+5");
  await expect(expression(scope)).toHaveText("12,00,001 +");
  await expect(preview(scope)).toHaveText("= 12,00,006");
  await page.keyboard.press("Enter");
  await expect(readout).toHaveText("12,00,006");
  await expect(preview(scope), "the preview clears with the result").toHaveText(
    "",
  );

  // Two decimal places survive an addition exactly, with no float drift.
  await page.keyboard.press("Delete");
  await page.keyboard.type("0.1+0.2=");
  await expect(readout).toHaveText("0.3");
  await expect(expression(scope)).toHaveText("0.1 + 0.2 =");
});

test("percent stays contextual and AC, C, Backspace and sign each do one job", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);
  const clear = clearKey(scope);

  // Under a pending sum the percentage is of the left operand: 10% of 200.
  await page.keyboard.type("200+10");
  await key(scope, "Percent").click();
  await expect(readout).toHaveText("20");
  // The percentage leaves the transformed figure on the display and the
  // running total under it, so equals is never a guess.
  await expect(preview(scope)).toHaveText("= 220");
  await page.keyboard.press("Enter");
  await expect(readout).toHaveText("220");
  await expect(expression(scope)).toHaveText("200 + 20 =");

  // With nothing pending it is the entry over a hundred, and a finished sum.
  await page.keyboard.press("Delete");
  await page.keyboard.type("50");
  await key(scope, "Percent").click();
  await expect(readout).toHaveText("0.5");
  await expect(
    tapeLine(scope, "50% = 0.5. Use this result"),
    "a lone percentage is a finished line",
  ).toBeVisible();

  // C drops the mistyped operand and keeps the operator waiting for a new one.
  await page.keyboard.press("Delete");
  await page.keyboard.type("12+3");
  await expect(expression(scope)).toHaveText("12 +");
  await expect(key(scope, "Add")).toHaveAttribute("aria-pressed", "true");
  await expect(clear).toHaveAttribute("aria-label", /^C\b/);
  await clear.click();
  await expect(readout).toHaveText("0");
  await expect(expression(scope)).toHaveText("12 +");
  await expect(key(scope, "Add")).toHaveAttribute("aria-pressed", "true");
  await expect(clear).toHaveAttribute("aria-label", /^AC\b/);
  // AC then abandons the sum altogether.
  await clear.click();
  await expect(readout).toHaveText("0");
  await expect(expression(scope)).toHaveText("");
  await expect(key(scope, "Add")).toHaveAttribute("aria-pressed", "false");

  // Backspace steps a typed entry and stops at zero.
  await page.keyboard.type("123");
  await page.keyboard.press("Backspace");
  await expect(readout).toHaveText("12");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await expect(readout).toHaveText("0");
  await page.keyboard.press("Backspace");
  await expect(readout).toHaveText("0");

  // A finished result is not an editable entry.
  await page.keyboard.type("12+3=");
  await expect(readout).toHaveText("15");
  await page.keyboard.press("Backspace");
  await expect(readout).toHaveText("15");

  // Sign flips the entry in place, and flips it back.
  await page.keyboard.press("Delete");
  await page.keyboard.type("5");
  await key(scope, "Change sign").click();
  await expect(readout).toHaveText("−5");
  await key(scope, "Change sign").click();
  await expect(readout).toHaveText("5");
});

test("a divide by zero and an overflow report in place and typing recovers", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);

  await page.keyboard.type("8/0=");
  await expect(readout).toHaveText("Can't divide by zero");
  await expect(key(scope, "Copy")).toHaveAttribute("aria-disabled", "true");
  // A failed calculation is not a finished one, so the tape stays empty.
  await expect(
    scope.locator(".calculator-history-view .calculator-history-row"),
  ).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(readout).toHaveText("Can't divide by zero");

  // The next digit clears the message and starts a fresh entry.
  await page.keyboard.type("7");
  await expect(readout).toHaveText("7");
  await expect(key(scope, "Copy")).toHaveAttribute("aria-disabled", "false");
  await expect(historyToggle(scope)).toHaveCount(0);

  // Ten-digit operands multiply past the exact-number limit.
  await page.keyboard.press("Delete");
  await page.keyboard.type("9999999999*9999999999=");
  await expect(readout).toHaveText("Number too large");
  await expect(key(scope, "Copy")).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.type("2");
  await expect(readout).toHaveText("2");
  await expect(historyToggle(scope)).toHaveCount(0);
});

test("typing reaches the keypad, echoes the key and leaves a focused button alone", async ({
  page,
  isMobile,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/raw-material");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);

  // Keys typed while a capsule holds focus still reach the keypad.
  await key(scope, "Copy").focus();
  await page.keyboard.type("7*6=");
  await expect(readout).toHaveText("42");
  // A typed key echoes its press on the button, and the echo follows the key
  // that was typed last.
  await expect(key(scope, "Equals")).toHaveAttribute(
    "data-flash",
    /^(odd|even)$/,
  );
  await page.keyboard.type("1");
  await expect(key(scope, "1")).toHaveAttribute("data-flash", /^(odd|even)$/);
  await expect(readout).toHaveText("1");

  // A numpad decimal types a point on every layout.
  await page.keyboard.press("Delete");
  await page.keyboard.press("Shift+Numpad5");
  await page.keyboard.press("Shift+NumpadDecimal");
  await page.keyboard.press("Shift+Numpad2");
  await expect(readout).toHaveText("5.2");

  // Enter still activates the focused Copy instead of pressing equals.
  await expect(key(scope, "Copy")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(key(scope, "Copied")).toBeVisible();
  await expect(readout).toHaveText("5.2");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("5.2");

  // Clicking the display keeps the next digits on the keypad.
  await readout.click();
  await page.keyboard.type("+1=");
  await expect(readout).toHaveText("6.2");
});

test("Copy hands over a plain decimal, and Ctrl or Cmd + C does the same", async ({
  page,
  isMobile,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/raw-material");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);

  await page.keyboard.type("1250.5");
  await expect(readout).toHaveText("1,250.5");
  await key(scope, "Copy").click();
  await expect(key(scope, "Copied")).toBeVisible();
  // A screen reader hears the confirmation from the instrument's own status
  // line, not from a label change it never reaches.
  await expect(
    scope.getByRole("status").filter({ hasText: "Copied" }),
  ).toHaveText("Copied");
  // Copy hands over the exact value, never the grouped readout.
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "1250.5",
  );

  await page.keyboard.press("Delete");
  await page.keyboard.type("1/3=");
  await expect(readout).toHaveText("0.3333333333");
  await page.keyboard.press("ControlOrMeta+c");
  await expect(key(scope, "Copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "0.3333333333",
  );
  // The readout never wraps its ten-place exact result.
  const lines = await readout.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return Array.from(range.getClientRects()).length;
  });
  expect(lines, "a long result stays on one line").toBe(1);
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
  const scope = await openCalculator(page, isMobile);

  await page.keyboard.type("42");
  await key(scope, "Copy").click();
  await expect(key(scope, "Copied")).toHaveCount(0);
  // The failure is announced inside the calculator, never a silent no-op.
  await expect(
    scope.getByRole("status").filter({ hasText: /copy/i }),
  ).toBeVisible();
  await expect(result(scope)).toHaveText("42");
  // The selection copy took the focus for a moment, so it is handed back: the
  // next key reaches the keypad with no tap on the display first, and the
  // result is still the working figure that key carries on from.
  await expect(key(scope, "Copy")).toBeFocused();
  await page.keyboard.type("7");
  await expect(result(scope)).toHaveText("427");
});

test("a pasted figure becomes the entry, or the second operand of the sum on screen", async ({
  page,
  isMobile,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/raw-material");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);

  // A figure copied from a challan, a receipt or a spreadsheet lands on the
  // display with its currency mark and Indian grouping stripped.
  await page.evaluate(async () => {
    await navigator.clipboard.writeText("₹ 1,23,456.50");
  });
  await page.keyboard.press("ControlOrMeta+V");
  await expect(readout).toHaveText("1,23,456.50");

  // With a sum already on screen the pasted figure is its second operand, so
  // equals works on what was just pasted. The display drops the trailing zero
  // the pasted text carried, because the figure is a number again from here.
  await page.keyboard.type("+");
  await expect(expression(scope)).toHaveText("1,23,456.5 +");
  await page.evaluate(async () => {
    await navigator.clipboard.writeText("1,000");
  });
  await page.keyboard.press("ControlOrMeta+V");
  await expect(readout).toHaveText("1,000");
  await expect(preview(scope)).toHaveText("= 1,24,456.5");
  await page.keyboard.press("Enter");
  await expect(readout).toHaveText("1,24,456.5");
  await expect(expression(scope)).toHaveText("1,23,456.5 + 1,000 =");

  // An Indian amount ends with `/-`, and that suffix is not part of it.
  await page.keyboard.press("Delete");
  await page.evaluate(async () => {
    await navigator.clipboard.writeText("Rs. 1,25,000/-");
  });
  await page.keyboard.press("ControlOrMeta+V");
  await expect(readout).toHaveText("1,25,000");
});

test("a recalled line fills the second operand while a sum is waiting", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);

  await page.keyboard.type("100+25=");
  await expect(readout).toHaveText("125");
  const line = tapeLine(scope, "100 + 25 = 125. Use this result");
  await expect(line).toBeVisible();

  // A tap on a past line mid-sum fills the operand instead of throwing away
  // the operator that was just pressed: 500 + then 125 is ready for equals.
  await page.keyboard.press("Delete");
  await page.keyboard.type("500+");
  await expect(expression(scope)).toHaveText("500 +");
  await line.click();
  await expect(readout).toHaveText("125");
  await expect(expression(scope)).toHaveText("500 +");
  await readout.click();
  await page.keyboard.press("Enter");
  await expect(readout).toHaveText("625");

  // With nothing waiting, recall brings the whole line back with its result.
  await page.keyboard.press("Delete");
  await line.click();
  await expect(readout).toHaveText("125");
  await expect(expression(scope)).toHaveText("100 + 25 =");
});

test("closing and reopening continues the same sum", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const scope = await openCalculator(page, isMobile);
  await page.keyboard.type("12+");
  await expect(expression(scope)).toHaveText("12 +");

  await closeCalculator(page, isMobile);
  const reopened = await openCalculator(page, isMobile);
  await expect(result(reopened)).toHaveText("12");
  await expect(expression(reopened)).toHaveText("12 +");
  await page.keyboard.type("3=");
  await expect(result(reopened)).toHaveText("15");
  await expect(
    tapeLine(reopened, "12 + 3 = 15. Use this result"),
    "the finished sum joins the tape",
  ).toBeVisible();
});

test("the History pill opens the view, and Clear empties the tape", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const scope = await openCalculator(page, isMobile);

  await page.keyboard.type("1+1=");
  await page.keyboard.type("2+2=");
  const toggle = historyToggle(scope);
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(historyView(scope)).toHaveAttribute("data-open", "true");
  await expect(historyRow(scope, "2 + 2 = 4. Use this result")).toBeVisible();
  await expect(historyRow(scope, "1 + 1 = 2. Use this result")).toBeVisible();

  await historyCard(scope)
    .getByRole("button", { name: "Clear", exact: true })
    .click();
  await expect(historyRow(scope, "2 + 2 = 4. Use this result")).toHaveCount(0);
  await expect(historyRow(scope, "1 + 1 = 2. Use this result")).toHaveCount(0);
  await expect(
    historyCard(scope).locator(".calculator-history-empty"),
  ).toContainText("Past calculations appear here");
  await expect(toggle, "an empty tape offers no way in").toHaveCount(0);

  // The card keeps the focus it was handed, and its own way back is the keypad.
  await expect(
    historyCard(scope).getByRole("button", {
      name: "Back to keypad",
      exact: true,
    }),
  ).toBeVisible();
  await historyCard(scope)
    .getByRole("button", { name: "Back to keypad", exact: true })
    .click();
  await expect(historyView(scope)).not.toHaveAttribute("data-open", "true");
  await expect(result(scope)).toHaveText("4");
});

test("clearing the only entry closes History and hands focus back to the result", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const scope = await openCalculator(page, isMobile);

  await page.keyboard.type("12+3=");
  await expect(result(scope)).toHaveText("15");
  await historyToggle(scope).click();
  await expect(historyView(scope)).toHaveAttribute("data-open", "true");
  await historyCard(scope)
    .getByRole("button", { name: "Clear", exact: true })
    .click();

  // Nothing is left to read, so the view steps aside and typing continues on
  // the result instead of on an element that just left the screen.
  await expect(historyView(scope)).not.toHaveAttribute("data-open", "true");
  await expect(result(scope)).toBeFocused();
  await expect(result(scope)).toHaveText("15");
  await page.keyboard.type("9");
  await expect(
    result(scope),
    "typing continues where focus was handed back",
  ).toHaveText("9");
});
