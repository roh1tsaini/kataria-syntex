import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/**
 * How the calculator's one instrument behaves in every host: the phone
 * full-screen page, the wide sidebar-joined column and the detached window
 * share the same History list, screen card and keypad.
 *
 * Frame and layout rules (docking, dragging, resizing, Orders reflow, key
 * sizing and contrast) live in `calculator.spec.ts`.
 */

/** Wide opens joined to the sidebar by default; phone opens its own page. */
function calculator(page: Page, phone: boolean) {
  return phone
    ? page.locator(".calculator-page")
    : page.locator('[data-calculator-scope="docked"]');
}

function result(scope: Locator) {
  return scope.getByLabel("Result", { exact: true });
}

function expression(scope: Locator) {
  return scope.locator(".calculator-screen .calculator-expression");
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

function historyList(scope: Locator) {
  return scope.locator(".calculator-history-list");
}

function historyRows(scope: Locator) {
  return scope.locator(".calculator-history-row");
}

function historyRow(scope: Locator, label: string) {
  return scope.locator(`.calculator-history-row[aria-label="${label}"]`);
}

function historyEmpty(scope: Locator) {
  return scope.locator(".calculator-history-empty");
}

function clearHistoryButton(scope: Locator) {
  return scope.locator(".calculator-history-clear");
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
    .getByRole("button", { name: "Close calculator", exact: true })
    .click();
  await expect(calculator(page, phone)).toHaveAttribute("inert", "");
}

test("exact arithmetic, Indian grouping and a live preview that clears on equals", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);

  await expect(historyEmpty(scope)).toHaveText("Finished sums appear here");
  await expect(clearHistoryButton(scope)).toHaveCount(0);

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
  await page.goto("/orders");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);
  const clear = clearKey(scope);

  // Under a pending sum the percentage is of the left operand: 10% of 200.
  await page.keyboard.type("200+10");
  await key(scope, "Percent").click();
  await expect(readout).toHaveText("20");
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
    historyRow(scope, "50% = 0.5. Use this result"),
    "a lone percentage joins History",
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
  await page.goto("/orders");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);

  await page.keyboard.type("8/0=");
  await expect(readout).toHaveText("Can't divide by zero");
  await expect(key(scope, "Copy")).toHaveAttribute("aria-disabled", "true");
  await expect(historyRows(scope)).toHaveCount(0);
  await expect(historyEmpty(scope)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(readout).toHaveText("Can't divide by zero");

  // The next digit clears the message and starts a fresh entry.
  await page.keyboard.type("7");
  await expect(readout).toHaveText("7");
  await expect(key(scope, "Copy")).toHaveAttribute("aria-disabled", "false");
  await expect(clearHistoryButton(scope)).toHaveCount(0);

  // Ten-digit operands multiply past the exact-number limit.
  await page.keyboard.press("Delete");
  await page.keyboard.type("9999999999*9999999999=");
  await expect(readout).toHaveText("Number too large");
  await expect(key(scope, "Copy")).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.type("2");
  await expect(readout).toHaveText("2");
  await expect(historyRows(scope)).toHaveCount(0);
});

test("typing reaches the keypad, echoes the key and leaves a focused button alone", async ({
  page,
  isMobile,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/orders");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);

  // Keys typed while a button holds focus still reach the keypad.
  await key(scope, "Copy").focus();
  await page.keyboard.type("7*6=");
  await expect(readout).toHaveText("42");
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
  await page.goto("/orders");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);

  await page.keyboard.type("1250.5");
  await expect(readout).toHaveText("1,250.5");
  await key(scope, "Copy").click();
  await expect(key(scope, "Copied")).toBeVisible();
  await expect(
    scope.getByRole("status").filter({ hasText: "Copied" }),
  ).toHaveText("Copied");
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
  await page.goto("/orders");
  const scope = await openCalculator(page, isMobile);

  await page.keyboard.type("42");
  await key(scope, "Copy").click();
  await expect(key(scope, "Copied")).toHaveCount(0);
  await expect(
    scope.getByRole("status").filter({ hasText: /copy/i }),
  ).toBeVisible();
  await expect(result(scope)).toHaveText("42");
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
  await page.goto("/orders");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);

  await page.evaluate(async () => {
    await navigator.clipboard.writeText("₹ 1,23,456.50");
  });
  await page.keyboard.press("ControlOrMeta+V");
  await expect(readout).toHaveText("1,23,456.50");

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

  await page.keyboard.press("Delete");
  await page.evaluate(async () => {
    await navigator.clipboard.writeText("Rs. 1,25,000/-");
  });
  await page.keyboard.press("ControlOrMeta+V");
  await expect(readout).toHaveText("1,25,000");
});

test("History lists newest beside the screen, tapping a row recalls it, and Clear empties it", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  const scope = await openCalculator(page, isMobile);
  const readout = result(scope);

  await page.keyboard.type("100+25=");
  await page.keyboard.type("2+2=");
  const first = historyRow(scope, "100 + 25 = 125. Use this result");
  const latest = historyRow(scope, "2 + 2 = 4. Use this result");
  await expect(historyList(scope)).toBeVisible();
  await expect(first).toBeVisible();
  await expect(latest).toBeVisible();

  // Oldest sits above newest, so the newest sum rests closest to the screen.
  const firstBox = await first.boundingBox();
  const latestBox = await latest.boundingBox();
  const screenBox = await scope.locator(".calculator-screen").boundingBox();
  expect((firstBox?.y ?? 0) < (latestBox?.y ?? 0)).toBe(true);
  expect((latestBox?.y ?? 0) < (screenBox?.y ?? 0)).toBe(true);

  // Tapping a past row mid-sum fills the second operand instead of clearing it.
  await page.keyboard.press("Delete");
  await page.keyboard.type("500+");
  await first.click();
  await expect(readout).toHaveText("125");
  await expect(expression(scope)).toHaveText("500 +");
  await readout.click();
  await page.keyboard.press("Enter");
  await expect(readout).toHaveText("625");

  // With nothing waiting, tapping a row recalls its whole line and result.
  await page.keyboard.press("Delete");
  await first.click();
  await expect(readout).toHaveText("125");
  await expect(expression(scope)).toHaveText("100 + 25 =");

  // Clear removes all rows, hides itself, shows the empty message and hands
  // focus back to Result so typing continues at once.
  const clear = clearHistoryButton(scope);
  await expect(clear).toHaveText("Clear");
  await clear.click();
  await expect(historyRows(scope)).toHaveCount(0);
  await expect(clear).toHaveCount(0);
  await expect(historyEmpty(scope)).toHaveText("Finished sums appear here");
  await expect(readout).toBeFocused();
  await expect(readout).toHaveText("125");
  await page.keyboard.type("9");
  await expect(readout).toHaveText("9");
});

test("closing and reopening continues the same sum and keeps History", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  const scope = await openCalculator(page, isMobile);
  await page.keyboard.type("10+5=");
  await page.keyboard.type("12+");
  await expect(expression(scope)).toHaveText("12 +");

  await closeCalculator(page, isMobile);
  const reopened = await openCalculator(page, isMobile);
  await expect(result(reopened)).toHaveText("12");
  await expect(expression(reopened)).toHaveText("12 +");
  await expect(
    historyRow(reopened, "10 + 5 = 15. Use this result"),
  ).toBeVisible();
  await page.keyboard.type("3=");
  await expect(result(reopened)).toHaveText("15");
  await expect(
    historyRow(reopened, "12 + 3 = 15. Use this result"),
  ).toBeVisible();
});
