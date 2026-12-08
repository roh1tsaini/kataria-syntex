import type { Locator, Page } from "@playwright/test";
import { expect, newReceipt, test } from "./fixtures/app";

function calculator(page: Page) {
  return page.getByRole("dialog", { name: "Calculator", exact: true });
}

/** The wide panel names its own close button; the dialog uses the shared
 *  Close label. */
function closeButton(dialog: Locator, phone: boolean) {
  return dialog.getByRole("button", {
    name: phone ? "Close" : "Close Calculator",
    exact: true,
  });
}

// Every keypad key, with the circle geometry, role layer and glyph bounds
// that the restyle promises. Geometry is read live, never assumed.
async function keyMetrics(dialog: Locator) {
  return dialog.evaluate((element) => {
    const probe = document.createElement("span");
    probe.style.display = "none";
    element.append(probe);
    const token = (name: string, property: "color" | "backgroundColor") => {
      probe.style[property] = `var(${name})`;
      const value = getComputedStyle(probe)[property];
      probe.style[property] = "";
      return value;
    };
    const tokens = {
      primary: token("--primary", "backgroundColor"),
      accent: token("--accent", "backgroundColor"),
      accentForeground: token("--accent-foreground", "color"),
      foreground: token("--foreground", "color"),
      muted: token("--muted", "backgroundColor"),
      popover: token("--popover", "backgroundColor"),
      ring: token("--ring", "color"),
    };
    probe.remove();
    const bounds = (rect: DOMRect) => ({
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    });
    const display = element.querySelector(".calculator-display");
    const keypad = element.querySelector(".calculator-keypad");
    return {
      dialog: bounds(element.getBoundingClientRect()),
      display: display ? bounds(display.getBoundingClientRect()) : null,
      keypad: keypad
        ? {
            ...bounds(keypad.getBoundingClientRect()),
            overflows: keypad.scrollWidth > keypad.clientWidth + 1,
          }
        : null,
      tokens,
      keys: Array.from(
        element.querySelectorAll<HTMLElement>("[data-calculator-key]"),
        (key) => {
          const rect = key.getBoundingClientRect();
          const style = getComputedStyle(key);
          const range = document.createRange();
          range.selectNodeContents(key);
          let glyph = Array.from(range.getClientRects());
          // An icon-only key draws an element, which reports its own box.
          if (glyph.length === 0)
            glyph = Array.from(key.children, (child) =>
              child.getBoundingClientRect(),
            );
          return {
            role: key.dataset.keyRole ?? "",
            ...bounds(rect),
            width: rect.width,
            height: rect.height,
            radius: Number.parseFloat(style.borderTopLeftRadius),
            background: style.backgroundColor,
            border: style.borderTopColor,
            color: style.color,
            glyph: glyph.map(bounds),
          };
        },
      ),
    };
  });
}

// App-native capsule keys: pill-rounded (`--radius-full`) touch targets whose
// glyphs sit inside each key at every width, text scale and color scheme.
function expectCapsuleKeys(
  keys: Awaited<ReturnType<typeof keyMetrics>>["keys"],
) {
  expect(keys).toHaveLength(20);
  for (const key of keys) {
    expect(
      key.width,
      `${key.role} key meets touch width`,
    ).toBeGreaterThanOrEqual(44);
    expect(
      key.height,
      `${key.role} key meets touch height`,
    ).toBeGreaterThanOrEqual(44);
    expect(
      key.radius,
      `${key.role} key is capsule-rounded`,
    ).toBeGreaterThanOrEqual(key.height / 2 - 0.5);
    expect(key.glyph.length, `${key.role} key draws a glyph`).toBeGreaterThan(
      0,
    );
    for (const box of key.glyph) {
      expect(box.width, `${key.role} glyph has width`).toBeGreaterThan(0);
      expect(box.left, `${key.role} glyph stays inside`).toBeGreaterThanOrEqual(
        key.left - 1,
      );
      expect(box.right, `${key.role} glyph stays inside`).toBeLessThanOrEqual(
        key.right + 1,
      );
      expect(box.top, `${key.role} glyph stays inside`).toBeGreaterThanOrEqual(
        key.top - 1,
      );
      expect(box.bottom, `${key.role} glyph stays inside`).toBeLessThanOrEqual(
        key.bottom + 1,
      );
    }
  }
}

/** The phone header's own top-right Calculator circle. It is read by class and
 *  label rather than by role, because the open dialog marks the chrome around
 *  it hidden from the accessibility tree. */
function phoneCalculatorCircle(page: Page) {
  return page.locator(
    '.mobile-shell-header .mobile-calculator-trigger[aria-label="Calculator"]',
  );
}

/** Opens Calculator the way each layout offers it: the header's top-right
 *  circle on phone, the sidebar row directly above Settings on wide layouts. */
async function openCalculator(page: Page, phone: boolean) {
  if (phone) {
    const trigger = phoneCalculatorCircle(page);
    await expect(trigger).toBeVisible();
    await trigger.click();
  } else {
    const sidebar = page.getByRole("complementary", {
      name: "Sidebar",
      exact: true,
    });
    const settings = sidebar.getByRole("link", {
      name: "Settings",
      exact: true,
    });
    const trigger = sidebar.getByRole("button", {
      name: "Calculator",
      exact: true,
    });
    await expect(settings).toBeVisible();
    await expect(trigger).toBeVisible();
    expect(
      await settings.evaluate((link) =>
        link.previousElementSibling?.textContent?.trim(),
      ),
    ).toBe("Calculator");
    await trigger.click();
  }
  const dialog = calculator(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

test("calculator opens from the shell chrome over the current page", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const url = page.url();
  const dialog = await openCalculator(page, isMobile);
  // Phone reaches Calculator from the header's own top-right circle, so the
  // navigation drawer never opens on the way in.
  await expect(
    page.getByRole("dialog", { name: "Main navigation" }),
  ).toBeHidden();
  await expect(dialog.getByLabel("Result", { exact: true })).toHaveText("0");
  await expect(page).toHaveURL(url);
  if (!isMobile) {
    // Wide floats the panel with no backdrop or scrim, so the page behind it
    // stays visible and keeps taking input while the calculator is open.
    const search = page.getByRole("searchbox", {
      name: "Search raw material entries",
      exact: true,
    });
    await expect(search).toBeVisible();
    await search.click();
    await expect(search).toBeFocused();
    await expect(dialog).toBeVisible();
  }
  await closeButton(dialog, isMobile).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(url);
  if (isMobile) {
    // Focus comes back to the circle that opened it, never to the drawer's
    // navigation toggle.
    await expect(phoneCalculatorCircle(page)).toBeFocused();
  }
});

test("calculator leaves an unsaved receipt draft intact", async ({
  page,
  isMobile,
}) => {
  const form = await newReceipt(page, "CALCULATOR-DRAFT");
  const url = page.url();
  // The header's Calculator circle is on screen over a work page too, so phone
  // opens the dialog over the draft instead of closing it.
  const dialog = await openCalculator(page, isMobile);
  await dialog.getByRole("button", { name: "9", exact: true }).click();
  await closeButton(dialog, isMobile).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(url);
  await expect(form.getByLabel("Lot number", { exact: false })).toHaveValue(
    "CALCULATOR-DRAFT",
  );
  await expect(form.getByLabel("Net weight", { exact: false })).toHaveValue(
    "12.345",
  );
});

test("the phone drawer holds Settings alone, with no Calculator row", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone drawer");
  await page.goto("/raw-material");
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();
  const footer = drawer.locator(".shell-sidebar-footer");
  await expect(
    footer.getByRole("link", { name: "Settings", exact: true }),
  ).toBeVisible();
  await expect(
    footer.getByRole("button", { name: "Calculator", exact: true }),
  ).toHaveCount(0);

  // Calculator is the header's own top-right circle, so it is already one tap
  // away once the drawer closes, and it reports its own open state.
  await drawer.getByRole("button", { name: "Close navigation" }).click();
  await expect(drawer).toBeHidden();
  const trigger = phoneCalculatorCircle(page);
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  // The open state restates the resting glass instead of repainting it: opening
  // Calculator must leave the circle a person just tapped exactly as it was, so
  // the fill, the hairline and the glyph colour are compared against the closed
  // resting state rather than re-stated as another token.
  const glass = () =>
    trigger.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        backgroundColor: style.backgroundColor,
        borderTopColor: style.borderTopColor,
        color: style.color,
      };
    });
  const resting = await glass();
  await trigger.click();
  const dialog = calculator(page);
  await expect(dialog).toBeVisible();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await page.mouse.move(1, 1);
  expect(await glass()).toEqual(resting);
});

test("keypad, keyboard, and tape keep exact values across reopening", async ({
  page,
  isMobile,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/raw-material");
  const dialog = await openCalculator(page, isMobile);
  const readout = dialog.getByLabel("Result", { exact: true });
  const key = (name: string) =>
    dialog.getByRole("button", { name, exact: true });

  await key("1").click();
  // A tap echoes its press on the key the same way a typed key does.
  await expect(key("1")).toHaveAttribute("data-flash", /odd|even/);
  await key("2").click();
  await key("Decimal point").click();
  await key("5").click();
  await key("Multiply").click();
  await expect(key("Multiply")).toHaveAttribute("aria-pressed", "true");
  await key("4").click();
  await page.keyboard.press("Enter");
  await expect(readout).toHaveText("50");

  await page.keyboard.press("Delete");
  await page.keyboard.type("12.5*4");
  await page.keyboard.press("Enter");
  await expect(readout).toHaveText("50");
  await key("Percent").click();
  await expect(readout).toHaveText("0.5");
  await key("Change sign").click();
  await expect(readout).toHaveText("−0.5");
  await page.keyboard.type("1250.5");
  await expect(readout).toHaveText("1,250.5");
  await key("Copy").focus();
  await page.keyboard.press("Enter");
  await expect(key("Copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "1250.5",
  );

  const history = dialog.getByRole("region", { name: "History", exact: true });
  const previous = history.getByRole("button", { name: "50% = 0.5" });
  // The tape says what tapping a row does; the tooltip alone is not enough.
  await expect(previous).toHaveAttribute(
    "aria-label",
    /^50% = 0\.5\. Use this result$/,
  );
  await previous.click();
  await expect(readout).toHaveText("0.5");
  // Both presentations close on Escape while the calculator holds focus.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await openCalculator(page, isMobile);
  await expect(readout).toHaveText("0.5");
  await expect(previous).toBeVisible();
  await key("Clear history").click();
  await expect(previous).toBeHidden();
  await expect(
    history.getByText("Finished calculations appear here.", { exact: false }),
  ).toBeVisible();
  // An empty tape hides Clear and returns focus to the result.
  await expect(key("Clear history")).toHaveCount(0);
  await expect(readout).toBeFocused();
  await expect(readout).toHaveText("0.5");
});

test("keys typed while the header has focus reach the keypad and Ctrl+C copies", async ({
  page,
  isMobile,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/raw-material");
  const dialog = await openCalculator(page, isMobile);
  const readout = dialog.getByLabel("Result", { exact: true });
  const close = closeButton(dialog, isMobile);

  await close.focus();
  await page.keyboard.type("7*6=");
  await expect(readout).toHaveText("42");
  await page.keyboard.press("Shift+Numpad5");
  await page.keyboard.press("Shift+NumpadDecimal");
  await page.keyboard.press("Shift+Numpad2");
  await expect(readout).toHaveText("5.2");
  await page.keyboard.press("ControlOrMeta+c");
  await expect(
    dialog.getByRole("button", { name: "Copied", exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("5.2");

  // Clicking the display moves focus out of the workspace and back into the
  // calculator, so the next digits still reach the keypad.
  await readout.click();
  await page.keyboard.type("+1=");
  await expect(readout).toHaveText("6.2");

  // Enter still activates the focused Close instead of pressing equals.
  await close.focus();
  await expect(close).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
});

test("history fills from the bottom without resizing the calculator", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const dialog = await openCalculator(page, isMobile);
  const history = dialog.getByRole("region", { name: "History", exact: true });
  await expect(
    history.getByText("Finished calculations appear here.", { exact: false }),
  ).toBeVisible();
  // The empty tape is one quiet line and offers no Clear action yet.
  await expect(
    history.getByRole("button", { name: "Clear history", exact: true }),
  ).toHaveCount(0);
  const before = await dialog.boundingBox();

  for (const sum of ["1+1=", "2+2=", "3+3=", "4+4="])
    await page.keyboard.type(sum);
  const newest = history.getByRole("button", { name: "4 + 4 = 8" });
  await expect(newest).toBeInViewport({ ratio: 1 });
  await expect(history.getByRole("listitem").last()).toContainText("4 + 4 =");

  const after = await dialog.boundingBox();
  expect(before).not.toBeNull();
  expect(after).not.toBeNull();
  if (!before || !after) return;
  expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);

  await history.getByRole("button", { name: "2 + 2 = 4" }).click();
  await expect(dialog.getByLabel("Result", { exact: true })).toHaveText("4");
});

test("short screens keep the display and every key visible without scrolling", async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(
    isMobile ? { width: 390, height: 640 } : { width: 1280, height: 600 },
  );
  await page.goto("/raw-material");
  const dialog = await openCalculator(page, isMobile);
  const fit = await dialog.evaluate((element) => {
    const surface = element.querySelector(".calculator-surface");
    const frame = element.getBoundingClientRect();
    const parts = Array.from(
      element.querySelectorAll(".calculator-display, [data-calculator-key]"),
      (part) => part.getBoundingClientRect(),
    );
    return {
      scrolls: surface ? surface.scrollHeight > surface.clientHeight + 1 : true,
      insideViewport: frame.top >= 0 && frame.bottom <= window.innerHeight,
      partsInside: parts.every(
        (rect) => rect.top >= frame.top - 1 && rect.bottom <= frame.bottom + 1,
      ),
    };
  });
  expect(fit).toEqual({
    scrolls: false,
    insideViewport: true,
    partsInside: true,
  });
  await expect(
    dialog.getByRole("region", { name: "History", exact: true }),
  ).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`${colorScheme} calculator fits enlarged text and the narrowest phone`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.addInitScript(() =>
      localStorage.setItem("kataria-text-size.v1", "150"),
    );
    await page.goto("/raw-material");
    await expect(page.locator("html")).toHaveAttribute("data-text-size", "150");
    if (colorScheme === "dark")
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    const dialog = await openCalculator(page, isMobile);
    await page.keyboard.type("9999999999999999");
    await expect(dialog.getByLabel("Result", { exact: true })).toHaveText(
      "9,99,99,99,99,99,99,999",
    );

    const geometry = await dialog.evaluate((element) => {
      const surfaces = Array.from(
        element.querySelectorAll(
          ".calculator-surface, .calculator-display, .calculator-readout, .calculator-keypad",
        ),
      );
      const display = element.querySelector(".calculator-display");
      const displayRect = display?.getBoundingClientRect();
      const copy = element.querySelector(".calculator-display-top .ui-button");
      const copyRect = copy?.getBoundingClientRect();
      const readout = element.querySelector(".calculator-readout");
      const readoutRect = readout?.getBoundingClientRect();
      const range = document.createRange();
      if (readout) range.selectNodeContents(readout);
      const textRects = Array.from(range.getClientRects());
      return {
        dialogLeft: element.getBoundingClientRect().left,
        dialogRight: element.getBoundingClientRect().right,
        viewport: document.documentElement.clientWidth,
        overflowing: surfaces.filter(
          (surface) => surface.scrollWidth > surface.clientWidth + 1,
        ),
        copyInsideDisplay: Boolean(
          displayRect &&
          copyRect &&
          copyRect.left >= displayRect.left - 1 &&
          copyRect.right <= displayRect.right + 1,
        ),
        readoutInsideDisplay: Boolean(
          displayRect &&
          readoutRect &&
          textRects.every(
            (rect) =>
              rect.left >= displayRect.left - 1 &&
              rect.right <= displayRect.right + 1,
          ),
        ),
        lines: textRects.length,
      };
    });
    expect(geometry.dialogLeft).toBeGreaterThanOrEqual(0);
    expect(geometry.dialogRight).toBeLessThanOrEqual(geometry.viewport);
    expect(geometry.overflowing).toEqual([]);
    expect(geometry.copyInsideDisplay).toBe(true);
    expect(geometry.readoutInsideDisplay).toBe(true);
    expect(geometry.lines).toBe(1);

    const metrics = await keyMetrics(dialog);
    expect(metrics.keypad?.overflows).toBe(false);
    expectCapsuleKeys(metrics.keys);
    for (const key of metrics.keys) {
      expect(key.width).toBeGreaterThanOrEqual(isMobile ? 48 : 44);
      expect(key.height).toBeGreaterThanOrEqual(48);
    }
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`${colorScheme} keypad keeps capsule geometry, aligned edges and role colors`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/raw-material");
    const dialog = await openCalculator(page, isMobile);
    const {
      keys,
      tokens,
      display,
      keypad,
      dialog: frame,
    } = await keyMetrics(dialog);

    expectCapsuleKeys(keys);
    expect(display).not.toBeNull();
    expect(keypad).not.toBeNull();
    if (!display || !keypad) return;
    expect(keypad.overflows).toBe(false);
    expect(keypad.left).toBeGreaterThanOrEqual(frame.left);
    expect(keypad.right).toBeLessThanOrEqual(frame.right);
    expect(Math.abs(keypad.left - display.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(keypad.right - display.right)).toBeLessThanOrEqual(1);

    const roles = (role: string) => keys.filter((key) => key.role === role);
    expect(roles("utility")).toHaveLength(3);
    expect(roles("operator")).toHaveLength(4);
    expect(roles("equals")).toHaveLength(1);
    expect(roles("digit")).toHaveLength(12);

    // Three neutral/accent tiers plus the primary equals key, all read from
    // the skin's own tokens.
    const [digit] = roles("digit");
    const [utility] = roles("utility");
    const [operator] = roles("operator");
    const [equals] = roles("equals");
    expect(digit.background).not.toBe(utility.background);
    expect(utility.background).not.toBe(operator.background);
    expect(digit.background).not.toBe(operator.background);
    expect(digit.color).toBe(tokens.foreground);
    // Light keys sit directly on the plain accent and muted fills. Dark keys
    // take a stronger mix and a real edge so they stand off the panel and the
    // digits beside them.
    const layers = [...roles("utility"), ...roles("operator")];
    if (colorScheme === "light") {
      expect(utility.background).toBe(tokens.muted);
      expect(operator.background).toBe(tokens.accent);
    } else {
      expect(utility.background).not.toBe(tokens.muted);
      expect(operator.background).not.toBe(tokens.accent);
      for (const key of layers) {
        expect(key.background, `${key.role} stands off the panel`).not.toBe(
          tokens.popover,
        );
        expect(key.border, `${key.role} keeps a visible edge`).not.toBe(
          "rgba(0, 0, 0, 0)",
        );
      }
    }
    expect(operator.color).toBe(tokens.accentForeground);
    expect(equals.background).toBe(tokens.primary);
    for (const key of roles("operator")) expect(key.color).toBe(operator.color);

    // One even gutter between every key in a row and between rows.
    const rows = new Map<number, typeof keys>();
    for (const key of keys) {
      const row = rows.get(Math.round(key.top)) ?? [];
      row.push(key);
      rows.set(Math.round(key.top), row);
    }
    expect(rows.size).toBe(5);
    const gaps: number[] = [];
    for (const row of rows.values()) {
      expect(row).toHaveLength(4);
      const ordered = [...row].sort((a, b) => a.left - b.left);
      for (let index = 1; index < ordered.length; index += 1)
        gaps.push(ordered[index].left - ordered[index - 1].right);
    }
    const orderedRows = [...rows.entries()]
      .sort(([first], [second]) => first - second)
      .map(([, row]) => row);
    for (let index = 1; index < orderedRows.length; index += 1)
      gaps.push(
        Math.min(...orderedRows[index].map((key) => key.top)) -
          Math.max(...orderedRows[index - 1].map((key) => key.bottom)),
      );
    for (const gap of gaps) {
      expect(gap).toBeGreaterThanOrEqual(7);
      expect(gap).toBeLessThanOrEqual(12);
    }
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
  });
}
