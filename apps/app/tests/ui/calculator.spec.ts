import type { Locator, Page } from "@playwright/test";
import { addOpenOrders, expect, newOrder, test } from "./fixtures/app";

/**
 * Calculator as the shell paints it across both hosts:
 * - Phone (and Android at every width, or wide held below 768px by unsaved
 *   work): full-screen `.calculator-page` inside `.app-shell-col`, keeping the
 *   covered workspace mounted and inert.
 * - Wide from 768px: attached 288px column on the left (default) or right edge
 *   (`[data-calculator-scope="docked"]`, a region named Calculator), moving the
 *   page over so nothing is covered.
 *
 * One surface layout in every host: History list, screen card, keypad.
 * Flow behaviour (arithmetic, keys, clipboard, recall, clear) lives in
 * `calculator-flows.spec.ts`.
 */

const SIDE_KEY = "threads-calculator-side.v1";
const TRANSPARENT = "rgba(0, 0, 0, 0)";

function calculatorPage(page: Page) {
  return page.locator(".calculator-page");
}

function calculatorDock(page: Page) {
  return page.getByRole("region", { name: "Calculator", exact: true });
}

function result(scope: Locator) {
  return scope.getByLabel("Result", { exact: true });
}

function key(scope: Locator, name: string) {
  return scope.getByRole("button", { name, exact: true });
}

function phoneCircle(page: Page) {
  return page.locator(".mobile-shell-header .mobile-calculator-trigger");
}

function menuCircle(page: Page) {
  return page.locator(".mobile-nav-host .mobile-nav-trigger");
}

function backCircle(page: Page) {
  return page.locator('.mobile-shell-circle[aria-label="Back"]');
}

function topicPill(page: Page) {
  return page.locator(".mobile-shell-header .shell-page-topic");
}

async function scrollBackPageAway(page: Page) {
  const header = page.locator(".mobile-shell-header");
  await expect
    .poll(async () => {
      await page.locator(".shell-scroll").evaluate((element) => {
        element.scrollTop = 450;
      });
      return header.getAttribute("data-scrolled");
    })
    .toBe("true");
}

async function sidebarCalculatorRow(page: Page) {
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
  return row;
}

async function openPhoneCalculator(page: Page) {
  await phoneCircle(page).click();
  await expect(calculatorPage(page)).toHaveAttribute("data-state", "open");
  const scope = calculatorPage(page);
  await expect(result(scope)).toBeVisible();
  return scope;
}

async function openWideDocked(page: Page) {
  await (await sidebarCalculatorRow(page)).click();
  const dock = calculatorDock(page);
  await expect(dock).toBeVisible();
  await expect(dock).not.toHaveAttribute("inert", "");
  await expect(dock).toHaveAttribute("data-calculator-scope", "docked");
  await expect(result(dock)).toBeVisible();
  return dock;
}

async function focusReading(scope: Locator) {
  await result(scope).click();
}

async function entryState(page: Page) {
  return page.evaluate(() => ({
    length: window.history.length,
    idx: (window.history.state as { idx?: number } | null)?.idx ?? -1,
    marked:
      (
        window.history.state as {
          usr?: { threadsCalculator?: boolean };
        } | null
      )?.usr?.threadsCalculator === true,
  }));
}

type KeyBox = {
  role: string;
  value: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  radius: number;
  glyphs: number;
};

async function keyMetrics(scope: Locator) {
  return scope.evaluate((element) => {
    const box = (rect: DOMRect) => ({
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    });
    const round = (value: number) => Math.round(value * 100) / 100;
    const frame = element.getBoundingClientRect();
    const screen = element.querySelector(".calculator-screen");
    const keypad = element.querySelector(".calculator-keypad");
    const readout = element.querySelector(".calculator-readout");
    const readoutRange = document.createRange();
    if (readout) readoutRange.selectNodeContents(readout);
    const readoutLines = Array.from(readoutRange.getClientRects());
    const screenBox = screen?.getBoundingClientRect();
    return {
      frame: box(frame),
      screen: screen ? box(screen.getBoundingClientRect()) : null,
      keypad: keypad
        ? {
            ...box(keypad.getBoundingClientRect()),
            overflows: keypad.scrollHeight > keypad.clientHeight + 1,
          }
        : null,
      readoutLines: readoutLines.length,
      readoutInsideScreen: screenBox
        ? readoutLines.every(
            (line) =>
              line.left >= screenBox.left - 1 &&
              line.right <= screenBox.right + 1,
          )
        : false,
      keys: Array.from(
        element.querySelectorAll<HTMLElement>("[data-calculator-key]"),
        (button): KeyBox => {
          const rect = button.getBoundingClientRect();
          const style = getComputedStyle(button);
          const range = document.createRange();
          range.selectNodeContents(button);
          let glyphs = Array.from(range.getClientRects());
          if (glyphs.length === 0)
            glyphs = Array.from(button.children, (child) =>
              child.getBoundingClientRect(),
            );
          return {
            role: button.dataset.keyRole ?? "",
            value: button.dataset.keyValue ?? "",
            ...box(rect),
            width: round(rect.width),
            height: round(rect.height),
            radius: Number.parseFloat(style.borderTopLeftRadius) || 0,
            glyphs: glyphs.length,
          };
        },
      ),
    };
  });
}

function expectKeypadGrid(
  metrics: Awaited<ReturnType<typeof keyMetrics>>,
  minimum: number,
  capsule: boolean,
) {
  const { keys, keypad, frame } = metrics;
  expect(keys, "the keypad holds four columns by five rows").toHaveLength(20);
  expect(keypad, "the keypad is drawn").not.toBeNull();
  expect(keypad?.overflows, "the keypad keeps its own box").toBe(false);
  if (!keypad) return;

  for (const box of keys) {
    expect(
      box.width,
      `${box.role} key keeps a usable width`,
    ).toBeGreaterThanOrEqual(minimum);
    expect(
      box.height,
      `${box.role} key keeps a usable height`,
    ).toBeGreaterThanOrEqual(minimum);
    if (capsule) {
      expect(
        box.radius,
        `${box.role} key reads as a capsule on phone`,
      ).toBeGreaterThanOrEqual(box.height / 2 - 1);
    } else {
      expect(box.radius, `${box.role} key stays rounded`).toBeGreaterThan(0);
    }
    expect(box.glyphs, `${box.role} key draws its glyph`).toBeGreaterThan(0);
    expect(box.left).toBeGreaterThanOrEqual(frame.left - 1);
    expect(box.right).toBeLessThanOrEqual(frame.right + 1);
    expect(box.top).toBeGreaterThanOrEqual(frame.top - 1);
    expect(box.bottom).toBeLessThanOrEqual(frame.bottom + 1);
  }

  const rows = new Map<number, KeyBox[]>();
  for (const box of keys) {
    const row = rows.get(Math.round(box.top)) ?? [];
    row.push(box);
    rows.set(Math.round(box.top), row);
  }
  expect(rows.size, "the keys sit on five rows").toBe(5);
  const gaps: number[] = [];
  const orderedRows = [...rows.entries()]
    .sort(([first], [second]) => first - second)
    .map(([, row]) => [...row].sort((a, b) => a.left - b.left));
  for (const row of orderedRows) {
    expect(row, "every row holds four keys").toHaveLength(4);
    for (let index = 1; index < row.length; index += 1)
      gaps.push(row[index].left - row[index - 1].right);
  }
  for (let index = 1; index < orderedRows.length; index += 1) {
    gaps.push(
      Math.min(...orderedRows[index].map((box) => box.top)) -
        Math.max(...orderedRows[index - 1].map((box) => box.bottom)),
    );
  }
  expect(Math.min(...gaps), "the keys keep a real gap").toBeGreaterThanOrEqual(
    5,
  );
  expect(
    Math.max(...gaps) - Math.min(...gaps),
    "one even gap grid runs through the keypad",
  ).toBeLessThanOrEqual(1.5);
  if (metrics.screen) {
    expect(Math.abs(keypad.left - metrics.screen.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(keypad.right - metrics.screen.right)).toBeLessThanOrEqual(
      1,
    );
  }
}

async function surfaceLayout(scope: Locator) {
  return scope.evaluate((element) => {
    const round = (value: number) => Math.round(value * 100) / 100;
    const rect = (selector: string) => {
      const node = element.querySelector(selector);
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return {
        top: round(box.top),
        bottom: round(box.bottom),
        left: round(box.left),
        right: round(box.right),
        width: round(box.width),
        height: round(box.height),
      };
    };
    const surface = element.querySelector(".calculator-surface");
    const keys = Array.from(
      element.querySelectorAll<HTMLElement>("[data-calculator-key]"),
    );
    const frame = element.getBoundingClientRect();
    return {
      frame: {
        left: round(frame.left),
        top: round(frame.top),
        right: round(frame.right),
        bottom: round(frame.bottom),
        width: round(frame.width),
        height: round(frame.height),
      },
      history: rect(".calculator-history"),
      screen: rect(".calculator-screen"),
      keypad: rect(".calculator-keypad"),
      bar: rect(".calculator-bar"),
      close: rect('[aria-label="Close calculator"]'),
      surfaceScrollsY: surface
        ? surface.scrollHeight > surface.clientHeight + 1
        : true,
      surfaceScrollsX: surface
        ? surface.scrollWidth > surface.clientWidth + 1
        : true,
      shortestKey: Math.min(
        ...keys.map((button) => button.getBoundingClientRect().height),
      ),
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
}

function overlaps(
  first: { x: number; y: number; width: number; height: number } | null,
  second: { x: number; y: number; width: number; height: number } | null,
) {
  if (!first || !second) return true;
  return !(
    first.x + first.width <= second.x ||
    second.x + second.width <= first.x ||
    first.y + first.height <= second.y ||
    second.y + second.height <= first.y
  );
}

async function applyAppearance(
  page: Page,
  scheme: "light" | "dark",
  skin: "indigo" | "blue" | "green" | "slate" | "black",
) {
  await page.evaluate(
    ({ scheme, skin }) => {
      for (const [key, newValue] of [
        ["threads-skin.v1", skin],
        ["threads-theme", scheme],
      ]) {
        localStorage.setItem(key, newValue);
        window.dispatchEvent(new StorageEvent("storage", { key, newValue }));
      }
    },
    { scheme, skin },
  );
  await expect(page.locator("html")).toHaveAttribute("data-skin", skin);
  await expect(page.locator("html")).toHaveCSS("color-scheme", scheme);
}

async function applyContrast(
  page: Page,
  contrast: "standard" | "high" | "max",
) {
  const percent = { standard: null, high: "150", max: "200" }[contrast];
  await page.evaluate((value) => {
    const key = "threads-contrast.v1";
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
  }, percent);
  if (contrast === "standard")
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-contrast",
      /.*/,
    );
  else
    await expect(page.locator("html")).toHaveAttribute(
      "data-contrast",
      contrast,
    );
}

async function tierEdges(scope: Locator) {
  return scope.evaluate((element) => {
    const edges: Record<string, { width: number; color: string }> = {};
    for (const role of ["digit", "utility", "operator", "equals"]) {
      const button = element.querySelector<HTMLElement>(
        `[data-key-role="${role}"]`,
      );
      if (!button) continue;
      const style = getComputedStyle(button);
      edges[role] = {
        width: Number.parseFloat(style.borderTopWidth) || 0,
        color: style.borderTopColor,
      };
    }
    return edges;
  });
}

async function activeRing(page: Page, scope: Locator) {
  const active = await page.evaluate(() => {
    const element = document.activeElement;
    if (!(element instanceof HTMLElement)) return null;
    const style = getComputedStyle(element);
    return {
      label:
        element.getAttribute("aria-label") ||
        (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40),
      focusVisible: element.matches(":focus-visible"),
      inScope: false,
      ring: {
        style: style.outlineStyle,
        width: Number.parseFloat(style.outlineWidth),
      },
    };
  });
  if (!active) return null;
  active.inScope = await scope.evaluate((root) =>
    root.contains(document.activeElement),
  );
  return active;
}

/* ------------------------------------------------------------------ */
/* Phone: full-screen page of the shell                                */
/* ------------------------------------------------------------------ */

test("phone: Calculator is a full-screen page with History, screen and keypad in order", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone page");
  await page.goto("/orders");
  const scope = await openPhoneCalculator(page);

  await expect(page.getByRole("dialog", { name: "Calculator" })).toHaveCount(0);
  await expect(page.locator(".app-shell-col")).toHaveAttribute(
    "data-calculator-page-open",
    "true",
  );
  await expect(page.locator(".shell-scroll")).toHaveAttribute("inert", "");

  const layout = await surfaceLayout(scope);
  expect(layout.frame.width).toBeCloseTo(layout.viewport.width, 0);
  expect(layout.frame.height).toBeCloseTo(layout.viewport.height, 0);
  expect(layout.surfaceScrollsY).toBe(false);
  expect(layout.surfaceScrollsX).toBe(false);
  expect(layout.history).not.toBeNull();
  expect(layout.screen).not.toBeNull();
  expect(layout.keypad).not.toBeNull();
  expect(
    (layout.history?.bottom ?? 0) <= (layout.screen?.top ?? 0),
    "History sits above the screen",
  ).toBe(true);
  expect(
    (layout.screen?.bottom ?? 0) <= (layout.keypad?.top ?? 0),
    "the screen sits above the keypad",
  ).toBe(true);

  const metrics = await keyMetrics(scope);
  expectKeypadGrid(metrics, 44, true);
  expect(metrics.keys.filter((k) => k.role === "utility")).toHaveLength(3);
  expect(metrics.keys.filter((k) => k.role === "operator")).toHaveLength(4);
  expect(metrics.keys.filter((k) => k.role === "equals")).toHaveLength(1);
  expect(metrics.keys.filter((k) => k.role === "digit")).toHaveLength(12);
});

test("phone: header keeps Menu, Calculator title and Close calculator, and corner controls step out", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone header");
  await addOpenOrders(sampleApi, 5);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/orders");
  await expect(topicPill(page)).toHaveText("Orders");

  const actionHost = page.locator(".mobile-primary-action-host");
  const filterHost = page.locator(".mobile-filter-action-host");
  await expect(actionHost).not.toHaveAttribute("inert");

  await openPhoneCalculator(page);
  const menu = menuCircle(page);
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute("aria-label", "Open navigation");
  await expect(backCircle(page)).toHaveCount(0);
  await expect(topicPill(page)).toHaveText("Calculator");
  const close = page.locator(
    '.mobile-shell-header .mobile-calculator-trigger[aria-label="Close calculator"]',
  );
  await expect(close).toBeVisible();
  await expect(close).toHaveAttribute("aria-expanded", "true");

  const menuBox = await menu.boundingBox();
  const titleBox = await topicPill(page).boundingBox();
  const closeBox = await close.boundingBox();
  expect(overlaps(menuBox, titleBox)).toBe(false);
  expect(overlaps(titleBox, closeBox)).toBe(false);
  expect(closeBox?.width).toBeGreaterThanOrEqual(44);
  expect(closeBox?.height).toBeGreaterThanOrEqual(44);

  for (const host of [actionHost, filterHost]) {
    await expect(host).toHaveAttribute("inert", "");
    await expect(host).toHaveAttribute("aria-hidden", "true");
  }
  for (const selector of [
    ".page-primary-action",
    ".mobile-filter-action-host .mobile-filter-circle",
  ]) {
    await expect(page.locator(selector)).toHaveCSS("opacity", "0");
    await expect(page.locator(selector)).toHaveCSS("pointer-events", "none");
  }

  await close.click();
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect(topicPill(page)).toHaveText("Orders");
  for (const host of [actionHost, filterHost]) {
    await expect(host).not.toHaveAttribute("inert");
  }

  // Rapid toggles settle on one label without stacking.
  await scrollBackPageAway(page);
  await page.evaluate(async () => {
    for (const wait of [0, 30, 30, 30]) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      document
        .querySelector<HTMLButtonElement>(".mobile-calculator-trigger")
        ?.click();
    }
  });
  await expect(topicPill(page).locator(".shell-page-topic-label")).toHaveCount(
    1,
  );
  await expect(topicPill(page)).toHaveText("Orders");
  await expect(calculatorPage(page)).toHaveCount(0);
});

test("phone: opening over a work page keeps Menu and closing restores Back, draft and scroll", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "A work page on the phone");
  const form = await newOrder(page, "CALCULATOR-DRAFT");
  const url = page.url();
  await expect(backCircle(page)).toBeVisible();
  const scrolled = await page.evaluate(() => {
    const scroll = document.querySelector(".shell-scroll");
    if (!scroll) return null;
    scroll.scrollTop = 400;
    return scroll.scrollTop;
  });

  await openPhoneCalculator(page);
  await expect(menuCircle(page)).toBeVisible();
  await expect(backCircle(page)).toHaveCount(0);
  await expect(topicPill(page)).toHaveText("Calculator");
  await expect(page).toHaveURL(url);

  await phoneCircle(page).click();
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect(backCircle(page)).toBeVisible();
  await expect(menuCircle(page)).toHaveCount(0);
  await expect(topicPill(page)).not.toHaveText("Calculator");
  await expect(page).toHaveURL(url);
  await expect(form.getByLabel("Notes", { exact: true })).toHaveValue(
    "CALCULATOR-DRAFT",
  );
  expect(
    await page.evaluate(
      () => document.querySelector(".shell-scroll")?.scrollTop,
    ),
  ).toBe(scrolled);
});

test("phone: one history entry carries the page; X, Escape and Back take it back", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone page history entry");
  await page.goto("/orders");
  await expect(page.locator(".app-shell-col")).toBeVisible();
  const base = await entryState(page);

  await openPhoneCalculator(page);
  const opened = await entryState(page);
  expect(opened.length).toBe(base.length + 1);
  expect(opened.idx).toBe(base.idx + 1);
  expect(opened.marked).toBe(true);

  await phoneCircle(page).click();
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect.poll(async () => (await entryState(page)).idx).toBe(base.idx);
  expect((await entryState(page)).marked).toBe(false);

  // Reopen and close with Escape, returning focus to the header circle.
  await openPhoneCalculator(page);
  await expect
    .poll(async () => (await entryState(page)).idx)
    .toBe(base.idx + 1);
  expect((await entryState(page)).length).toBe(opened.length);
  await page.keyboard.press("Escape");
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect.poll(async () => (await entryState(page)).idx).toBe(base.idx);
  await expect(
    page.locator(
      '.mobile-shell-header .mobile-calculator-trigger[aria-label="Calculator"]',
    ),
  ).toBeFocused();

  // Reopen and close with Back.
  const url = page.url();
  await openPhoneCalculator(page);
  await page.goBack();
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect(page).toHaveURL(url);
  await expect(
    page.locator(
      '.mobile-shell-header .mobile-calculator-trigger[aria-label="Calculator"]',
    ),
  ).toBeFocused();
});

test("phone: drawer over the page owns Back and Escape first, and choosing a route lands cleanly", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone drawer");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/orders");
  const scope = await openPhoneCalculator(page);
  await focusReading(scope);
  await page.keyboard.type("42");
  const before = await entryState(page);

  await menuCircle(page).click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();

  await page.goBack();
  await expect(drawer).toBeHidden();
  await expect(scope).toHaveAttribute("data-state", "open");
  await expect(result(scope)).toHaveText("42");
  await expect.poll(async () => (await entryState(page)).marked).toBe(true);

  await menuCircle(page).click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(menuCircle(page)).toBeFocused();
  await expect(scope).toHaveAttribute("data-state", "open");

  // Choosing a route from the drawer closes Calculator and lands with no page
  // entry animation.
  await menuCircle(page).click();
  await expect(drawer).toBeVisible();
  await drawer.getByRole("link", { name: "Masters", exact: true }).click();
  await expect(page).toHaveURL(/\/masters$/);
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".shell-page-frame")).toHaveCSS(
    "transform",
    "none",
  );
  await expect
    .poll(async () => (await entryState(page)).idx)
    .toBe(before.idx + 1);
  expect((await entryState(page)).marked).toBe(false);
});

test("phone: short screen and 320px phone at 20px text fit without scrolling or colliding", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone fit checks");
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/orders");
  let scope = await openPhoneCalculator(page);
  expectKeypadGrid(await keyMetrics(scope), 44, true);
  let fit = await surfaceLayout(scope);
  expect(fit.surfaceScrollsY).toBe(false);
  expect(fit.surfaceScrollsX).toBe(false);

  // Narrowest phone at 20px text size.
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() =>
    localStorage.setItem("threads-text-size.v1", "20"),
  );
  await page.goto("/orders");
  await expect(page.locator("html")).toHaveAttribute("data-text-size", "20");
  scope = await openPhoneCalculator(page);
  await focusReading(scope);
  await page.keyboard.type("1+1=");
  await page.keyboard.type("9999999999999999");
  await expect(result(scope)).toHaveText("9,99,99,99,99,99,99,999");

  const metrics = await keyMetrics(scope);
  expectKeypadGrid(metrics, 44, true);
  expect(metrics.readoutLines, "the 16-digit readout stays on one line").toBe(
    1,
  );
  expect(metrics.readoutInsideScreen).toBe(true);

  await page.keyboard.press("Delete");
  await page.keyboard.type("1250*18");
  const copy = await key(scope, "Copy").boundingBox();
  const preview = await scope
    .locator("[data-calculator-preview]")
    .boundingBox();
  expect(overlaps(copy, preview), "Copy and preview keep apart").toBe(false);

  fit = await surfaceLayout(scope);
  expect(fit.surfaceScrollsY).toBe(false);
  expect(fit.surfaceScrollsX).toBe(false);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBe(0);
});

/* ------------------------------------------------------------------ */
/* Wide: attached 288px column on the left (default) or right edge     */
/* ------------------------------------------------------------------ */

test("wide: opens attached on the left by default, pushes the page across, toggles and stays open across pages", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide layouts attach to a side");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  const sidebar = page.getByRole("complementary", {
    name: "Sidebar",
    exact: true,
  });
  const settings = sidebar.getByRole("link", {
    name: "Settings",
    exact: true,
  });
  const row = await sidebarCalculatorRow(page);
  // Search, Calculator, then the toggle at the edge; Settings alone below.
  await expect(settings).toBeVisible();
  await expect(sidebar.locator(".shell-sidebar-actions > button")).toHaveCount(
    3,
  );
  expect(
    await sidebar
      .locator(".shell-sidebar-actions > button")
      .evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute("aria-label")),
      ),
  ).toEqual(["Search", "Calculator", "Close sidebar"]);
  await expect(sidebar.locator(".shell-sidebar-footer")).toHaveText("Settings");

  const colBefore = await page.locator(".app-shell-col").boundingBox();
  const dock = await openWideDocked(page);
  await expect(page.getByRole("dialog", { name: "Calculator" })).toHaveCount(0);
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-calculator-docked",
    "true",
  );
  await expect(dock).toHaveAttribute("data-side", "left");
  await expect(dock).toContainText("Calculator");
  await expect(
    dock.getByRole("button", { name: "Move to right side", exact: true }),
  ).toBeVisible();
  await expect(
    dock.getByRole("button", { name: "Close calculator", exact: true }),
  ).toBeVisible();

  // The sidebar closes to its rail, and the page still moves across for the
  // column instead of being covered.
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-sidebar",
    "closed",
  );
  await expect
    .poll(async () => {
      const box = await page.locator(".app-shell-col").boundingBox();
      return Math.round((box?.x ?? 0) - (colBefore?.x ?? 0));
    })
    .toBeGreaterThanOrEqual(90);
  const dockBox = await dock.boundingBox();
  const colAfter = await page.locator(".app-shell-col").boundingBox();
  expect((dockBox?.x ?? 0) + (dockBox?.width ?? 0)).toBeLessThanOrEqual(
    (colAfter?.x ?? 0) + 1,
  );
  expect(Math.round(dockBox?.width ?? 0)).toBe(288);

  // Typing in the page never reaches the keypad and Escape there keeps it open.
  await focusReading(dock);
  await page.keyboard.type("12+3=");
  await expect(result(dock)).toHaveText("15");
  const search = page.getByRole("searchbox", {
    name: "Search orders",
    exact: true,
  });
  await search.click();
  await page.keyboard.type("99");
  await expect(result(dock)).toHaveText("15");
  await page.keyboard.press("Escape");
  await expect(dock).toBeVisible();

  // Stays open through page changes.
  await sidebar.getByRole("link", { name: "Masters", exact: true }).click();
  await expect(page).toHaveURL(/\/masters$/);
  await expect(dock).toBeVisible();
  await expect(result(dock)).toHaveText("15");

  // Sidebar row toggles closed, and reopens with state intact.
  const dockedScope = page.locator('[data-calculator-scope="docked"]');
  await row.click();
  await expect(dockedScope).toHaveAttribute("inert", "");
  await expect(page.locator(".app-shell-root")).not.toHaveAttribute(
    "data-calculator-docked",
    "true",
  );
  await row.click();
  await expect(dockedScope).not.toHaveAttribute("inert", "");
  await expect(result(dock)).toHaveText("15");

  // Escape inside the dock closes it and restores focus to the sidebar row.
  await focusReading(dock);
  await page.keyboard.press("Escape");
  await expect(dockedScope).toHaveAttribute("inert", "");
  await expect(row).toBeFocused();
});

test("wide: moving left and right keeps sum, history, focus, DOM order and persists after reload", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide attached side swap");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  const root = page.locator(".app-shell-root");
  await page
    .getByRole("button", { name: "Close sidebar", exact: true })
    .click();
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  const tabsClosed = await page.locator(".shell-topbar").boundingBox();
  const dock = await openWideDocked(page);
  await focusReading(dock);
  await page.keyboard.type("25+15=");
  await expect(result(dock)).toHaveText("40");

  // DOM order on the left: dock precedes .app-shell-col.
  expect(
    await page.evaluate(() => {
      const col = document.querySelector(".app-shell-col");
      const calc = document.querySelector('[data-calculator-scope="docked"]');
      return Boolean(
        col &&
        calc &&
        calc.compareDocumentPosition(col) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }),
  ).toBe(true);

  const moveRight = dock.getByRole("button", {
    name: "Move to right side",
    exact: true,
  });
  await moveRight.click();

  await expect(dock).toHaveAttribute("data-side", "right");
  await expect(root).toHaveAttribute("data-calculator-side", "right");
  await expect(result(dock)).toHaveText("40");
  await expect(
    dock.locator(
      '.calculator-history-row[aria-label="25 + 15 = 40. Use this result"]',
    ),
  ).toBeVisible();
  const moveLeft = dock.getByRole("button", {
    name: "Move to left side",
    exact: true,
  });
  await expect(moveLeft).toBeVisible();
  await expect(dock).toBeFocused();
  expect(await page.evaluate((k) => localStorage.getItem(k), SIDE_KEY)).toBe(
    "right",
  );

  // DOM order on the right: dock follows .app-shell-col.
  expect(
    await page.evaluate(() => {
      const col = document.querySelector(".app-shell-col");
      const calc = document.querySelector('[data-calculator-scope="docked"]');
      return Boolean(
        col &&
        calc &&
        col.compareDocumentPosition(calc) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }),
  ).toBe(true);

  // Right geometry: column under top bar, tabs unmoved from the closed-sidebar
  // full width, page ends where column starts, zero horizontal overflow.
  const tabsAfter = await page.locator(".shell-topbar").boundingBox();
  const dockBox = await dock.boundingBox();
  const workBox = await page
    .locator(".app-shell-col > :is(.shell-workspace, .shell-scroll)")
    .first()
    .boundingBox();
  expect(Math.round(tabsAfter?.width ?? 0)).toBe(
    Math.round(tabsClosed?.width ?? 0),
  );
  expect(Math.round(tabsAfter?.x ?? 0)).toBe(Math.round(tabsClosed?.x ?? 0));
  expect(Math.round(dockBox?.width ?? 0)).toBe(288);
  expect(Math.round((dockBox?.x ?? 0) + (dockBox?.width ?? 0))).toBe(1440);
  expect(Math.round(dockBox?.y ?? 0)).toBeGreaterThanOrEqual(
    Math.round((tabsAfter?.y ?? 0) + (tabsAfter?.height ?? 0)) - 1,
  );
  expect(Math.round(dockBox?.y ?? 0)).toBeLessThanOrEqual(
    Math.round((tabsAfter?.y ?? 0) + (tabsAfter?.height ?? 0)) + 1,
  );
  expect(
    Math.round((workBox?.x ?? 0) + (workBox?.width ?? 0)),
  ).toBeLessThanOrEqual(Math.round(dockBox?.x ?? 0) + 1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBe(0);

  // Right side also stays open across page changes and persists after reload.
  await page
    .getByRole("complementary", { name: "Sidebar", exact: true })
    .getByRole("link", { name: "Masters", exact: true })
    .click();
  await expect(page).toHaveURL(/\/masters$/);
  await expect(dock).toBeVisible();
  await expect(dock).toHaveAttribute("data-side", "right");
  await expect(result(dock)).toHaveText("40");

  await page.reload();
  const reopened = await openWideDocked(page);
  await expect(reopened).toHaveAttribute("data-side", "right");
  await expect(
    reopened.getByRole("button", { name: "Move to left side", exact: true }),
  ).toBeVisible();

  // Move back to left keeping sum, history and focus.
  await focusReading(reopened);
  await page.keyboard.type("7*8=");
  await reopened
    .getByRole("button", { name: "Move to left side", exact: true })
    .click();
  await expect(reopened).toHaveAttribute("data-side", "left");
  await expect(result(reopened)).toHaveText("56");
  await expect(
    reopened.locator(
      '.calculator-history-row[aria-label="7 × 8 = 56. Use this result"]',
    ),
  ).toBeVisible();
  // Typing carries on after a move: Enter is equals, not the move button.
  await expect(reopened).toBeFocused();
  await page.keyboard.type("+4");
  await page.keyboard.press("Enter");
  await expect(result(reopened)).toHaveText("60");
  await expect(reopened).toHaveAttribute("data-side", "left");
  expect(await page.evaluate((k) => localStorage.getItem(k), SIDE_KEY)).toBe(
    "left",
  );
});

test("wide: closed sidebar keeps the left attached calculator under the wordmark beside the icon rail", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide closed sidebar");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  await page
    .getByRole("button", { name: "Close sidebar", exact: true })
    .click();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-sidebar",
    "closed",
  );
  const railRow = page
    .getByRole("complementary", { name: "Sidebar", exact: true })
    .getByRole("button", { name: "Calculator", exact: true });
  await railRow.click();
  const dock = calculatorDock(page);
  await expect(dock).toBeVisible();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-calculator-docked",
    "true",
  );

  const fit = await surfaceLayout(dock);
  expect(fit.surfaceScrollsY).toBe(false);
  expect(fit.surfaceScrollsX).toBe(false);
  const bodyBox = await dock.locator(".calculator-dock-body").boundingBox();
  const railBox = await page.locator(".shell-sidebar").boundingBox();
  expect(bodyBox?.x ?? 0).toBeGreaterThanOrEqual((railBox?.x ?? 0) - 2);
  expect(bodyBox?.y ?? 0).toBeGreaterThan(0);

  // Rail row toggles closed.
  await railRow.click();
  await expect(
    page.locator('[data-calculator-scope="docked"]'),
  ).toHaveAttribute("inert", "");
});

test("wide: closing the sidebar and attached calculator in either order never covers the rail", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide dock and icon rail alignment");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  const rail = page.locator(".shell-sidebar-content");
  const workArea = page.locator(
    ".app-shell-col > :is(.shell-workspace, .shell-scroll)",
  );
  const dockedScope = page.locator('[data-calculator-scope="docked"]');
  const expectRightOfRail = async () => {
    await expect
      .poll(async () => {
        const railBox = await rail.boundingBox();
        const workBox = await workArea.first().boundingBox();
        if (!railBox || !workBox) return -999;
        return Math.round(workBox.x - (railBox.x + railBox.width));
      })
      .toBeGreaterThanOrEqual(-1);
  };

  // Order 1: close the sidebar, open calculator, then close it.
  await page
    .getByRole("button", { name: "Close sidebar", exact: true })
    .click();
  const dock = await openWideDocked(page);
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-sidebar",
    "closed",
  );
  await dock
    .getByRole("button", { name: "Close calculator", exact: true })
    .click();
  await expect(dockedScope).toHaveAttribute("inert", "");
  await expectRightOfRail();

  // Reopen calculator while sidebar is still closed, then close again.
  const railRow = page
    .getByRole("complementary", { name: "Sidebar", exact: true })
    .getByRole("button", { name: "Calculator", exact: true });
  await railRow.click();
  await expect(dockedScope).not.toHaveAttribute("inert", "");
  await expectRightOfRail();
  await railRow.click();
  await expect(dockedScope).toHaveAttribute("inert", "");
  await expectRightOfRail();

  // Order 2: reopen sidebar, close sidebar first, then open and close dock.
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-sidebar",
    "open",
  );
  await page
    .getByRole("button", { name: "Close sidebar", exact: true })
    .click();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-sidebar",
    "closed",
  );
  await railRow.click();
  await expect(dockedScope).not.toHaveAttribute("inert", "");
  await railRow.click();
  await expect(dockedScope).toHaveAttribute("inert", "");
  await expectRightOfRail();
});

test("wide: Orders switches to cards when the attached calculator leaves too little width on either side", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide Orders reflow");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  await expect(
    page.locator(".orders-list-line:not([aria-hidden])").first(),
  ).toBeVisible();
  await expect(
    page.locator(".orders-list-card:not([aria-hidden])"),
  ).toHaveCount(0);

  // The sidebar gives its room to the calculator, so rows still fit at 1440px.
  const dock = await openWideDocked(page);
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-sidebar",
    "closed",
  );
  await expect(
    page.locator(".orders-list-line:not([aria-hidden])").first(),
  ).toBeVisible();

  // Opening the sidebar beside it leaves less than a one-line row needs.
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
  await expect(
    page.locator(".orders-list-card:not([aria-hidden])").first(),
  ).toBeVisible();
  await expect(
    page.locator(".orders-list-line:not([aria-hidden])"),
  ).toHaveCount(0);

  // Swapping to the right keeps the same page width and keeps cards.
  await dock
    .getByRole("button", { name: "Move to right side", exact: true })
    .click();
  await expect(
    page.locator(".orders-list-card:not([aria-hidden])").first(),
  ).toBeVisible();
  await expect(
    page.locator(".orders-list-line:not([aria-hidden])"),
  ).toHaveCount(0);

  // Closing the sidebar gives back room for one-line rows on the right too.
  await page
    .getByRole("button", { name: "Close sidebar", exact: true })
    .click();
  await expect(
    page.locator(".orders-list-line:not([aria-hidden])").first(),
  ).toBeVisible();

  // Closing the calculator at 1340px returns to one-line rows.
  await page.setViewportSize({ width: 1340, height: 900 });
  await expect(
    page.locator(".orders-list-card:not([aria-hidden])").first(),
  ).toBeVisible();
  await dock
    .getByRole("button", { name: "Close calculator", exact: true })
    .click();
  await expect(
    page.locator(".orders-list-line:not([aria-hidden])").first(),
  ).toBeVisible();
});

test("wide: sidebar interplay across 1100px+ and swapping with sidebar opened by hand", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide sidebar beside the calculator");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  const root = page.locator(".app-shell-root");
  const row = page
    .getByRole("complementary", { name: "Sidebar", exact: true })
    .getByRole("button", { name: "Calculator", exact: true });
  const openSidebar = page.getByRole("button", {
    name: "Open sidebar",
    exact: true,
  });
  const closeSidebar = page.getByRole("button", {
    name: "Close sidebar",
    exact: true,
  });
  const sidebarIs = (state: "open" | "closed") =>
    expect(root).toHaveAttribute("data-sidebar", state);

  // Open before: closed beside the calculator, open again after it.
  await sidebarIs("open");
  await row.click();
  await sidebarIs("closed");
  await row.click();
  await sidebarIs("open");

  // Leaving the app with it open never saves the sidebar as closed.
  await row.click();
  await sidebarIs("closed");
  await page.reload();
  await sidebarIs("open");

  // Every key takes the pointer, the first column beside the rail included.
  await row.click();
  const keys = calculatorDock(page);
  for (const name of ["7", "4", "1"]) await key(keys, name).click();
  await expect(result(keys)).toHaveText("741");
  await row.click();

  // Closed before: closed after, also when it was opened and closed beside it.
  await closeSidebar.click();
  await row.click();
  await sidebarIs("closed");
  await openSidebar.click();
  await sidebarIs("open");
  await closeSidebar.click();
  await row.click();
  await sidebarIs("closed");

  // Opened by hand beside the calculator, then swapped left -> right -> left:
  // sidebar stays open beside it AND persists as open once the calculator closes.
  await row.click();
  await openSidebar.click();
  await sidebarIs("open");
  await keys
    .getByRole("button", { name: "Move to right side", exact: true })
    .click();
  await expect(keys).toHaveAttribute("data-side", "right");
  await sidebarIs("open");
  await keys
    .getByRole("button", { name: "Move to left side", exact: true })
    .click();
  await expect(keys).toHaveAttribute("data-side", "left");
  await sidebarIs("open");
  await row.click();
  await sidebarIs("open");
  await page.reload();
  await sidebarIs("open");
});

test("wide: 768px to 1099px attaches, closes calculator when sidebar opens, and narrows cleanly", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide narrow-band interplay");
  await page.setViewportSize({ width: 900, height: 800 });
  await page.goto("/orders");
  const root = page.locator(".app-shell-root");
  const dock = await openWideDocked(page);
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await expect(dock).toHaveAttribute("data-side", "left");
  await expect(
    dock.getByRole("button", { name: "Move to right side", exact: true }),
  ).toBeVisible();
  await focusReading(dock);
  await page.keyboard.type("6*7=");
  await expect(result(dock)).toHaveText("42");

  // Below 1100px, opening the sidebar closes the calculator (keeping its sum)
  // and leaves the sidebar open.
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
  await expect(root).toHaveAttribute("data-sidebar", "open");
  await expect(
    page.locator('[data-calculator-scope="docked"]'),
  ).toHaveAttribute("inert", "");

  // Reopen calculator: sum survived.
  const reopened = await openWideDocked(page);
  await expect(result(reopened)).toHaveText("42");
  await expect(root).toHaveAttribute("data-sidebar", "closed");

  // Narrowing from >= 1100px with both open keeps the calculator and drops the
  // sidebar to its rail; widening back keeps a consistent state.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
  await expect(root).toHaveAttribute("data-sidebar", "open");
  await expect(reopened).not.toHaveAttribute("inert", "");
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await expect(reopened).not.toHaveAttribute("inert", "");
  await expect(result(reopened)).toHaveText("42");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await expect(reopened).not.toHaveAttribute("inert", "");
});

test("wide: unsaved work held below 768px uses full-screen page with working close and restores column when widened", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Held wide shell below 768px");
  await page.setViewportSize({ width: 1280, height: 800 });
  const form = await newOrder(page, "HELD-DRAFT");
  const dock = await openWideDocked(page);
  await focusReading(dock);
  await page.keyboard.type("12+34=");
  await expect(result(dock)).toHaveText("46");

  // Shrink below 768px while the order form is dirty: wide shell holds,
  // calculator becomes the full-screen page with a working close button.
  const base = await entryState(page);
  await page.setViewportSize({ width: 700, height: 800 });
  const calcPage = calculatorPage(page);
  await expect(calcPage).toHaveAttribute("data-state", "open");
  await expect(calcPage).toHaveAttribute("data-phone", "false");
  await expect(result(calcPage)).toHaveText("46");
  await expect(
    calcPage.getByRole("button", { name: "Close calculator", exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () => (await entryState(page)).idx)
    .toBe(base.idx + 1);

  // Widening back restores the attached column still open with sums kept and
  // the unsaved form intact underneath.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(calculatorDock(page)).toBeVisible();
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect(result(calculatorDock(page))).toHaveText("46");
  await expect(form.getByLabel("Notes", { exact: true })).toHaveValue(
    "HELD-DRAFT",
  );
  await expect.poll(async () => (await entryState(page)).idx).toBe(base.idx);

  // Narrow again and close the full-screen page directly: draft survives.
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(calcPage).toHaveAttribute("data-state", "open");
  await calcPage
    .getByRole("button", { name: "Close calculator", exact: true })
    .click();
  await expect(calcPage).toHaveCount(0);
  await expect(form.getByLabel("Notes", { exact: true })).toHaveValue(
    "HELD-DRAFT",
  );
});

for (const width of [768, 900, 1099, 1100, 1440]) {
  for (const side of ["left", "right"] as const) {
    test(`wide: attached calculator fits ${width}x800 on the ${side} with zero overflow`, async ({
      page,
      isMobile,
    }) => {
      test.skip(isMobile, "Wide attached geometry");
      await page.setViewportSize({ width, height: 800 });
      await page.addInitScript(
        ({ key, value }) => localStorage.setItem(key, value),
        { key: SIDE_KEY, value: side },
      );
      await page.goto("/orders");
      const dock = await openWideDocked(page);
      await expect(dock).toHaveAttribute("data-side", side);
      await focusReading(dock);
      await page.keyboard.type("1+1=");
      const layout = await surfaceLayout(dock);
      expect(layout.surfaceScrollsY).toBe(false);
      expect(layout.surfaceScrollsX).toBe(false);
      expect(Math.round(layout.frame.width)).toBe(288);
      expect(layout.shortestKey).toBeGreaterThanOrEqual(44);
      expectKeypadGrid(await keyMetrics(dock), 44, false);

      const workBox = await page
        .locator(".app-shell-col > :is(.shell-workspace, .shell-scroll)")
        .first()
        .boundingBox();
      if (side === "left") {
        expect(Math.round(layout.frame.right)).toBeLessThanOrEqual(
          Math.round(workBox?.x ?? 0) + 1,
        );
      } else {
        expect(Math.round(layout.frame.right)).toBe(width);
        expect(
          Math.round((workBox?.x ?? 0) + (workBox?.width ?? 0)),
        ).toBeLessThanOrEqual(Math.round(layout.frame.left) + 1);
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      ).toBe(0);
    });
  }
}

test("wide: short window 1280x600 keeps compact keys reachable with zero overflow", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide short attached layout");
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto("/orders");
  const dock = await openWideDocked(page);
  await focusReading(dock);
  await page.keyboard.type("1+1=");
  const layout = await surfaceLayout(dock);
  expect(layout.surfaceScrollsY).toBe(false);
  expect(layout.surfaceScrollsX).toBe(false);
  expect(layout.shortestKey).toBeGreaterThanOrEqual(36);
  expectKeypadGrid(await keyMetrics(dock), 36, false);
});

test.describe("touchscreen attached calculator at 911x512", () => {
  test.use({ viewport: { width: 911, height: 512 }, hasTouch: true });

  test("keeps 44px keys, hides past sums and has no overlap with the bar", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "A touchscreen window is a wide layout");
    await page.goto("/orders");
    const dock = await openWideDocked(page);
    await focusReading(dock);
    await page.keyboard.type("1+1=");
    await page.keyboard.type("2+2=");
    const layout = await surfaceLayout(dock);
    expect(layout.shortestKey).toBeGreaterThanOrEqual(44);
    await expect(dock.locator(".calculator-history")).toBeHidden();
    expect(
      layout.history?.height ?? 0,
      "past sums hide in a short touch window",
    ).toBe(0);
    expect(
      (layout.screen?.top ?? 0) - (layout.bar?.bottom ?? 0),
    ).toBeGreaterThanOrEqual(0);
    expect(layout.surfaceScrollsY).toBe(false);
    expect(layout.surfaceScrollsX).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Both presentations: contrast outlines and keyboard reachability     */
/* ------------------------------------------------------------------ */

for (const [presentation, phone] of [
  ["phone", true],
  ["wide", false],
] as const) {
  test(`${presentation}: High and Maximum contrast outline every key tier`, async ({
    page,
    isMobile,
  }) => {
    test.skip(phone ? !isMobile : isMobile, "One presentation per form factor");
    await page.goto("/orders");
    const scope = phone
      ? await openPhoneCalculator(page)
      : await openWideDocked(page);
    await focusReading(scope);
    await page.keyboard.type("12+");
    for (const scheme of ["light", "dark"] as const) {
      await applyAppearance(page, scheme, "indigo");
      for (const contrast of ["high", "max"] as const) {
        await applyContrast(page, contrast);
        const edges = await tierEdges(scope);
        for (const role of ["digit", "utility", "operator", "equals"]) {
          expect(
            edges[role]?.width,
            `${role} keeps a hairline at ${contrast} in ${scheme}`,
          ).toBeGreaterThanOrEqual(1);
          expect(
            edges[role]?.color,
            `${role} paints a real edge at ${contrast} in ${scheme}`,
          ).not.toBe(TRANSPARENT);
        }
      }
    }
  });

  test(`${presentation}: every control is reachable by keyboard with a visible ring`, async ({
    page,
    isMobile,
  }) => {
    test.skip(phone ? !isMobile : isMobile, "One presentation per form factor");
    await page.goto("/orders");
    const scope = phone
      ? await openPhoneCalculator(page)
      : await openWideDocked(page);
    await focusReading(scope);
    await page.keyboard.type("7+2=");
    await expect(result(scope)).toHaveText("9");
    await scope.evaluate((element) =>
      (element as HTMLElement).focus({ preventScroll: true }),
    );
    const visited: string[] = [];
    for (let stop = 0; stop < 40; stop += 1) {
      await page.keyboard.press("Tab");
      const active = await activeRing(page, scope);
      if (!active || !active.inScope) break;
      expect(active.focusVisible, `${active.label} is focus-visible`).toBe(
        true,
      );
      expect(active.ring.style, `${active.label} draws a ring`).not.toBe(
        "none",
      );
      visited.push(active.label);
    }
    if (!phone) {
      expect(visited).toContain("Move to right side");
      expect(visited).toContain("Close calculator");
    }
    expect(visited).toContain("Clear");
    expect(visited.some((label) => label.includes("7 + 2 = 9"))).toBe(true);
    expect(visited).toContain("Copy");
    expect(visited).toContain("7");
    expect(visited).toContain("Equals");
  });
}
