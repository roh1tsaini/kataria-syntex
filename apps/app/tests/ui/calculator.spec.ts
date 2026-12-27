import type { Locator, Page } from "@playwright/test";
import { expect, newOrder, test } from "./fixtures/app";

/**
 * Calculator as the shell paints it.
 *
 * This file owns the frame, never the arithmetic: where the instrument opens,
 * which chrome stands around it, what closes it, how it is measured and which
 * tonal tiers its keys wear. Flow behaviour (keys, clipboard, recall, history)
 * lives in `calculator-flows.spec.ts`.
 *
 * Phone and the Android shell give the calculator the whole screen as a page of
 * the shell, mounted inside `.app-shell-col` beside the workspace it covers, so
 * the workspace keeps its mount, its drafts and its scroll position. The wide
 * web and desktop layouts float the same instrument as a movable panel over a
 * workspace that stays readable and clickable.
 */

/** The phone's full-screen page: a page of the shell, never a popup. */
function calculatorPage(page: Page) {
  return page.locator(".calculator-page");
}

/** The wide layouts' movable panel: the one presentation that is a dialog. */
function calculatorPanel(page: Page) {
  return page.getByRole("dialog", { name: "Calculator", exact: true });
}

/** Whichever presentation this form factor paints. */
function calculator(page: Page, phone: boolean) {
  return phone ? calculatorPage(page) : calculatorPanel(page);
}

function result(scope: Locator) {
  return scope.getByLabel("Result", { exact: true });
}

function key(scope: Locator, name: string) {
  return scope.getByRole("button", { name, exact: true });
}

/** The header's own top-right circle, read by class in both of its states
 *  because its name changes with the page it toggles. */
function phoneCircle(page: Page) {
  return page.locator(".mobile-shell-header .mobile-calculator-trigger");
}

/** The drawer's Menu circle, which owns the start corner while the page is up. */
function menuCircle(page: Page) {
  return page.locator(".mobile-nav-host .mobile-nav-trigger");
}

function topicPill(page: Page) {
  return page.locator(".mobile-shell-header .shell-page-topic");
}

/** Scrolls the covered page until the phone header marks scrolled state,
 *  retrying while the register grows through its first read. */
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

function backCircle(page: Page) {
  return page.locator('.mobile-shell-circle[aria-label="Back"]');
}

/** The wide sidebar's Calculator row, which opens the panel. */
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
  // A saved choice can leave the wide sidebar closed, so open the sidebar
  // before using its row. The row itself is in the DOM either way, so the shell
  // has to be up before this decides which of the two it clicks.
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

/** Opens the calculator the way each layout offers it, and returns its scope. */
async function openCalculator(page: Page, phone: boolean) {
  if (phone) {
    await phoneCircle(page).click();
    await expect(calculatorPage(page)).toHaveAttribute("data-state", "open");
  } else {
    await (await sidebarCalculatorRow(page)).click();
    await expect(calculatorPanel(page)).toBeVisible();
    // The panel arrives on a 180ms surface transition; wait for it to land so
    // a test that measures or drags the frame starts from its resting box.
    await expect(calculatorPanel(page)).toHaveCSS("opacity", "1");
    await expect(calculatorPanel(page)).toHaveCSS("transform", "none");
  }
  const scope = calculator(page, phone);
  await expect(result(scope)).toBeVisible();
  return scope;
}

/** Moves reading and typing into the calculator, as a tap on the display does:
 *  keys typed while the chrome holds focus never reach the keypad. */
async function focusReading(scope: Locator) {
  await result(scope).click();
}

/** The history entry the router is standing on, read from the live window. */
async function entryState(page: Page) {
  return page.evaluate(() => ({
    length: window.history.length,
    idx: (window.history.state as { idx?: number } | null)?.idx ?? -1,
    marked:
      (
        window.history.state as {
          usr?: { katariaCalculator?: boolean };
        } | null
      )?.usr?.katariaCalculator === true,
  }));
}

/** One key's live geometry and paint, never a value copied from the CSS. */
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
  background: string;
  color: string;
  glyphs: number;
};

/** Every key, the grid they sit in and the display above them, measured live. */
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
    const display = element.querySelector(".calculator-display");
    const keypad = element.querySelector(".calculator-keypad");
    const readout = element.querySelector(".calculator-readout");
    const readoutRange = document.createRange();
    if (readout) readoutRange.selectNodeContents(readout);
    const readoutLines = Array.from(readoutRange.getClientRects());
    const displayBox = display?.getBoundingClientRect();
    return {
      frame: box(frame),
      display: display ? box(display.getBoundingClientRect()) : null,
      keypad: keypad
        ? {
            ...box(keypad.getBoundingClientRect()),
            overflows: keypad.scrollHeight > keypad.clientHeight + 1,
          }
        : null,
      readoutLines: readoutLines.length,
      readoutInsideDisplay: displayBox
        ? readoutLines.every(
            (line) =>
              line.left >= displayBox.left - 1 &&
              line.right <= displayBox.right + 1,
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
          // An icon-only key draws an element, which reports its own box.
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
            background: style.backgroundColor,
            color: style.color,
            glyphs: glyphs.length,
          };
        },
      ),
    };
  });
}

/**
 * The instrument's shape contract, in both presentations: capsule keys (never
 * squares), four columns by five rows, one even gap grid, and a target that
 * clears the size the host can afford.
 */
function expectPillKeypad(
  metrics: Awaited<ReturnType<typeof keyMetrics>>,
  minimum: number,
) {
  const { keys, keypad, frame } = metrics;
  expect(keys, "the keypad holds four columns by five rows").toHaveLength(20);
  expect(keypad, "the keypad is drawn").not.toBeNull();
  expect(keypad?.overflows, "the keypad keeps its own box").toBe(false);
  if (!keypad) return;

  for (const box of keys) {
    expect(
      box.width,
      `${box.role} key keeps a tappable width`,
    ).toBeGreaterThanOrEqual(minimum);
    expect(
      box.height,
      `${box.role} key keeps a tappable height`,
    ).toBeGreaterThanOrEqual(minimum);
    // A capsule: the radius reaches the key's own half height, so no key can
    // drift back into a rounded square.
    expect(
      box.radius,
      `${box.role} key reads as a capsule`,
    ).toBeGreaterThanOrEqual(box.height / 2 - 1);
    expect(box.glyphs, `${box.role} key draws its glyph`).toBeGreaterThan(0);
    expect(
      box.left,
      `${box.role} key stays in the instrument`,
    ).toBeGreaterThanOrEqual(frame.left - 1);
    expect(
      box.right,
      `${box.role} key stays in the instrument`,
    ).toBeLessThanOrEqual(frame.right + 1);
    expect(
      box.top,
      `${box.role} key stays in the instrument`,
    ).toBeGreaterThanOrEqual(frame.top - 1);
    expect(
      box.bottom,
      `${box.role} key stays in the instrument`,
    ).toBeLessThanOrEqual(frame.bottom + 1);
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
    6,
  );
  expect(
    Math.max(...gaps) - Math.min(...gaps),
    "one even gap grid runs through the keypad",
  ).toBeLessThanOrEqual(1);
  // The keys and the display above them share the instrument's two edges.
  if (metrics.display) {
    expect(Math.abs(keypad.left - metrics.display.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(keypad.right - metrics.display.right)).toBeLessThanOrEqual(
      1,
    );
  }
}

/** The five skins, in the order Settings lists them. */
const SKINS = ["tokyo", "solar-blue", "matcha", "nord", "graphite"] as const;

/** Applies a skin and a mode through the same listener that syncs other tabs. */
async function applyAppearance(
  page: Page,
  scheme: "light" | "dark",
  skin: (typeof SKINS)[number],
) {
  await page.evaluate(
    ({ scheme, skin }) => {
      for (const [key, newValue] of [
        ["kataria-skin.v1", skin],
        ["kataria-theme", scheme],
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

/** One App contrast step, applied through the same listener that syncs tabs. */
async function applyContrast(
  page: Page,
  contrast: "standard" | "high" | "max",
) {
  await page.evaluate((value) => {
    const key = "kataria-contrast.v1";
    if (value === "standard") localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key,
        newValue: value === "standard" ? null : value,
      }),
    );
  }, contrast);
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

/** Every key tier's own edge, read live from the key's border. */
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

/** One color token, resolved live through a hidden probe. */
async function tokenColor(scope: Locator, token: string) {
  return scope.evaluate((element, name) => {
    const probe = document.createElement("span");
    probe.style.display = "none";
    element.append(probe);
    probe.style.color = `var(${name})`;
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, token);
}

/** True when two boxes share any painted pixel. */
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

/** One window's worth of fit, read from the panel and the surface inside it. */
async function panelFit(scope: Locator) {
  return scope.evaluate((element) => {
    const round = (value: number) => Math.round(value * 100) / 100;
    const frame = element.getBoundingClientRect();
    const surface = element.querySelector(".calculator-surface");
    const keys = Array.from(
      element.querySelectorAll<HTMLElement>("[data-calculator-key]"),
    );
    const style = getComputedStyle(element);
    return {
      frame: {
        left: round(frame.left),
        top: round(frame.top),
        right: round(frame.right),
        bottom: round(frame.bottom),
        width: round(frame.width),
        height: round(frame.height),
      },
      scrolls: surface ? surface.scrollHeight > surface.clientHeight + 1 : true,
      verticalOverflow: surface
        ? surface.scrollHeight - surface.clientHeight
        : Number.POSITIVE_INFINITY,
      horizontalOverflow: surface
        ? surface.scrollWidth - surface.clientWidth
        : Number.POSITIVE_INFINITY,
      shortestKey: Math.min(
        ...keys.map((button) => button.getBoundingClientRect().height),
      ),
      ringStyle: style.outlineStyle,
      ringColor: style.outlineColor,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
}

/** The tape band a panel holds, next to the one row it shows. */
async function tapeBand(scope: Locator) {
  return scope.evaluate((element) => {
    const round = (value: number) => Math.round(value * 100) / 100;
    const peek = element.querySelector(".calculator-tape-peek");
    const row = element.querySelector(".calculator-tape-line");
    const surface = element.querySelector(".calculator-surface");
    return {
      peek: peek ? round(peek.getBoundingClientRect().height) : 0,
      row: row ? round(row.getBoundingClientRect().height) : 0,
      overflow: surface ? surface.scrollHeight - surface.clientHeight : -1,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Phone: the calculator is a page of the shell                        */
/* ------------------------------------------------------------------ */

test("phone: Calculator is a full-screen page of the shell, never a popup", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone page");
  await page.goto("/orders");
  await openCalculator(page, true);

  // The workspace below keeps its mount and its drafts instead of being
  // replaced.
  await expect(
    page.getByRole("dialog", { name: "Calculator", exact: true }),
    "no popup is mounted at all",
  ).toHaveCount(0);
  await expect(
    page.locator(".app-shell-col"),
    "the column states that the page owns the screen",
  ).toHaveAttribute("data-calculator-page-open", "true");
  await expect(
    page.locator(".shell-scroll"),
    "the workspace below stops answering pointers and keys",
  ).toHaveAttribute("inert", "");

  const fit = await calculatorPage(page).evaluate((element) => ({
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    frame: element.getBoundingClientRect().toJSON(),
    stage: (() => {
      const stage = element.querySelector(".calculator-page-stage");
      return stage
        ? {
            scrollHeight: stage.scrollHeight,
            clientHeight: stage.clientHeight,
          }
        : null;
    })(),
    documentWidth: document.documentElement.scrollWidth,
    viewport: { width: window.innerWidth, height: window.innerHeight },
  }));
  expect(fit.frame.width, "the page spans the window").toBeCloseTo(
    fit.viewport.width,
    0,
  );
  expect(fit.frame.height, "the page spans the window").toBeCloseTo(
    fit.viewport.height,
    0,
  );
  expect(fit.frame.left, "the page reaches the start edge").toBeCloseTo(0, 0);
  expect(fit.frame.top, "the page reaches the top edge").toBeCloseTo(0, 0);
  expect(fit.scrollHeight, "the page never scrolls").toBeLessThanOrEqual(
    fit.clientHeight,
  );
  expect(
    fit.stage?.scrollHeight,
    "the stage never scrolls",
  ).toBeLessThanOrEqual(fit.stage?.clientHeight ?? 0);
  expect(
    fit.scrollWidth,
    "the page never scrolls sideways",
  ).toBeLessThanOrEqual(fit.clientWidth);
  expect(fit.documentWidth, "nothing widens the document").toBeLessThanOrEqual(
    fit.viewport.width,
  );
});

test("phone: the header keeps the Menu circle, the Calculator title and the X", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone header");
  await page.goto("/orders");
  await expect(topicPill(page)).toHaveText("Orders");
  await openCalculator(page, true);

  // The navigation circle keeps the start corner instead of handing it to a
  // work page's Back button, so the drawer stays one tap away over the page.
  const menu = menuCircle(page);
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute("aria-label", "Open navigation");
  await expect(backCircle(page), "no Back circle is painted").toHaveCount(0);
  await expect(topicPill(page)).toHaveText("Calculator");
  const close = page.locator(
    '.mobile-shell-header .mobile-calculator-trigger[aria-label="Close calculator"]',
  );
  await expect(close).toBeVisible();
  await expect(close).toHaveAttribute("aria-expanded", "true");

  const menuBox = await menu.boundingBox();
  const titleBox = await topicPill(page).boundingBox();
  const closeBox = await close.boundingBox();
  expect(overlaps(menuBox, titleBox), "Menu and title keep apart").toBe(false);
  expect(overlaps(titleBox, closeBox), "title and X keep apart").toBe(false);
  expect(closeBox?.width).toBeGreaterThanOrEqual(44);
  expect(closeBox?.height).toBeGreaterThanOrEqual(44);
  await close.click();
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect(topicPill(page)).toHaveText("Orders");
});

test("phone: rapid Calculator toggles settle the header on one label", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone header title");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  const topic = topicPill(page);
  await scrollBackPageAway(page);

  // Open, close, open and close again while the fade and crossfade are still
  // running: each leg cancels the previous one instead of stacking.
  await page.evaluate(async () => {
    for (const wait of [0, 30, 30, 30]) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      document
        .querySelector<HTMLButtonElement>(".mobile-calculator-trigger")
        ?.click();
    }
  });
  await expect(topic.locator(".shell-page-topic-label")).toHaveCount(1);
  await expect(topic).toHaveText("Orders");
  await expect(page.locator(".calculator-page")).toHaveCount(0);
});

test("phone: opening over a work page keeps the Menu circle and closing restores the draft", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "A work page on the phone");
  const form = await newOrder(page, "CALCULATOR-DRAFT");
  const url = page.url();
  // The work page owns its own Back circle in that corner before the page opens.
  await expect(backCircle(page)).toBeVisible();
  await expect(menuCircle(page)).toHaveCount(0);
  const scrolled = await page.evaluate(() => {
    const scroll = document.querySelector(".shell-scroll");
    if (!scroll) return null;
    scroll.scrollTop = 400;
    return scroll.scrollTop;
  });

  await openCalculator(page, true);
  // The corner belongs to the Menu circle again, never to Back: the page above
  // a draft is a place of its own, and its way out is the X.
  await expect(
    menuCircle(page),
    "the Menu circle owns the corner",
  ).toBeVisible();
  await expect(
    backCircle(page),
    "the work page's Back stands down",
  ).toHaveCount(0);
  await expect(topicPill(page)).toHaveText("Calculator");
  await expect(
    page.locator(
      '.mobile-shell-header .mobile-calculator-trigger[aria-label="Close calculator"]',
    ),
  ).toBeVisible();
  await expect(page).toHaveURL(url);

  await page
    .locator(
      '.mobile-shell-header .mobile-calculator-trigger[aria-label="Close calculator"]',
    )
    .click();
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect(backCircle(page), "Back takes the corner back").toBeVisible();
  await expect(menuCircle(page)).toHaveCount(0);
  // The pill hands its words back to the page it covers, which is scrolled far
  // enough for its own title to stay pinned there.
  await expect(topicPill(page)).not.toHaveText("Calculator");
  await expect(page).toHaveURL(url);
  // The draft and the scroll position under the page were never disturbed.
  await expect(form.getByLabel("Notes", { exact: true })).toHaveValue(
    "CALCULATOR-DRAFT",
  );
  expect(
    await page.evaluate(
      () => document.querySelector(".shell-scroll")?.scrollTop,
    ),
    "the workspace comes back where it was left",
  ).toBe(scrolled);
});

test("phone: one history entry carries the page, and every way out takes it back", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone page's own history entry");
  await page.goto("/orders");
  await expect(page.locator(".app-shell-col")).toBeVisible();
  const base = await entryState(page);

  // Opening pushes exactly one entry, never a second one from a doubled effect.
  await openCalculator(page, true);
  const opened = await entryState(page);
  expect(opened.length, "one open is one entry").toBe(base.length + 1);
  expect(opened.idx, "the entry sits directly on the one it repeats").toBe(
    base.idx + 1,
  );
  expect(opened.marked, "the entry is the page's own").toBe(true);

  // The X takes it back, so no dead entry looks like the same screen.
  await phoneCircle(page).click();
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect.poll(async () => (await entryState(page)).idx).toBe(base.idx);
  const closed = await entryState(page);
  expect(closed.marked).toBe(false);
  expect(
    closed.length,
    "closing never grows the history it returns through",
  ).toBe(opened.length);

  // A reopen replaces the forward entry instead of stacking a second one.
  await openCalculator(page, true);
  await expect
    .poll(async () => (await entryState(page)).idx)
    .toBe(base.idx + 1);
  expect((await entryState(page)).length).toBe(opened.length);
  await page.keyboard.press("Escape");
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect.poll(async () => (await entryState(page)).idx).toBe(base.idx);
});

test("wide: a window crossing 768px keeps Calculator open and strands no entry", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "One window crosses the breakpoint");
  await page.setViewportSize({ width: 700, height: 800 });
  await page.goto("/orders");
  await expect(page.locator(".app-shell-col")).toBeVisible();
  const base = await entryState(page);
  expect(
    await page.evaluate(() => matchMedia("(max-width: 767px)").matches),
    "the window starts on the phone layout",
  ).toBe(true);

  await openCalculator(page, true);
  await expect
    .poll(async () => (await entryState(page)).idx)
    .toBe(base.idx + 1);

  // Crossing to the wide layout swaps the page for the panel and keeps the
  // calculator open, with the page's entry taken back by the page itself.
  await page.setViewportSize({ width: 960, height: 800 });
  await expect(calculatorPanel(page)).toBeVisible();
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect.poll(async () => (await entryState(page)).idx).toBe(base.idx);
  const crossed = await entryState(page);
  expect(
    crossed.marked,
    "the page's own entry did not stay behind the panel",
  ).toBe(false);
  await expect(result(calculatorPanel(page))).toBeVisible();

  // Coming back reopens the page the same way, on one entry of its own.
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(calculatorPage(page)).toHaveAttribute("data-state", "open");
  await expect(calculatorPanel(page)).toHaveCount(0);
  await expect
    .poll(async () => (await entryState(page)).idx)
    .toBe(base.idx + 1);
  await page.keyboard.press("Escape");
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect.poll(async () => (await entryState(page)).idx).toBe(base.idx);
});

test("phone: Back with the drawer over the page closes the drawer first", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The drawer owns Back over the page");
  await page.goto("/orders");
  await openCalculator(page, true);
  await focusReading(calculatorPage(page));
  await page.keyboard.type("42");
  const before = await entryState(page);

  await menuCircle(page).click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();

  // The drawer is the nearer layer, so it is what Back closes: the calculator
  // stays open underneath with the entry this Back took pushed back.
  await page.goBack();
  await expect(drawer).toBeHidden();
  await expect(calculatorPage(page)).toHaveAttribute("data-state", "open");
  await expect(result(calculatorPage(page))).toHaveText("42");
  await expect.poll(async () => (await entryState(page)).marked).toBe(true);

  // The next Back is the page's own, and leaves it exactly where it started.
  await page.goBack();
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect
    .poll(async () => (await entryState(page)).idx)
    .toBe(before.idx - 1);
  await expect(page).toHaveURL(/\/orders$/);
});

test("phone: the Menu circle slides the drawer over the page and a route closes it", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone drawer");
  await page.goto("/orders");
  await openCalculator(page, true);
  await focusReading(calculatorPage(page));
  await page.keyboard.type("42");

  await menuCircle(page).click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();
  // The drawer is modal over the page: the column it lives in slides aside by
  // the drawer's own width and a scrim covers what is left.
  const over = await page.evaluate(() => {
    const column = document.querySelector(".app-shell-col");
    const scrim = document.querySelector(".shell-drawer-scrim");
    return {
      columnLeft: column ? column.getBoundingClientRect().left : 0,
      scrim: scrim ? getComputedStyle(scrim).opacity : "",
      page: document
        .querySelector(".calculator-page")
        ?.getAttribute("data-state"),
    };
  });
  expect(
    over.columnLeft,
    "the page slides aside for the drawer",
  ).toBeGreaterThan(0);
  expect(
    Number.parseFloat(over.scrim),
    "the drawer dims the app",
  ).toBeGreaterThan(0);
  expect(over.page, "the calculator page keeps its mount").toBe("open");

  // Escape belongs to the drawer while it is up, so the calculator page is
  // still there when the drawer goes.
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(menuCircle(page)).toBeFocused();
  await expect(calculatorPage(page)).toHaveAttribute("data-state", "open");
  await expect(result(calculatorPage(page))).toHaveText("42");

  // A route chosen from the drawer is the destination the person asked for, so
  // the page closes behind it and the next screen arrives clean.
  await menuCircle(page).click();
  await expect(drawer).toBeVisible();
  await drawer.getByRole("link", { name: "Masters", exact: true }).click();
  await expect(page).toHaveURL(/\/masters$/);
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect(
    page.locator(
      '.mobile-shell-header .mobile-calculator-trigger[aria-label="Calculator"]',
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
});

test("phone: the floating action and the bottom-left circles step out while the page is up", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone corner controls");
  await page.goto("/orders");
  const actionHost = page.locator(".mobile-primary-action-host");
  const searchHost = page.locator(".mobile-search-host");
  const filterHost = page.locator(".mobile-filter-action-host");
  const action = page.locator(".page-primary-action");
  const search = page.locator(".mobile-search-circle");
  const filter = page.locator(
    ".mobile-filter-action-host .mobile-filter-circle",
  );
  await expect(actionHost).toContainText("New order");
  for (const control of [action, search, filter]) {
    await expect(control).toHaveCSS("opacity", "1");
    await expect(control).toHaveCSS("pointer-events", "auto");
  }
  await expect(
    actionHost,
    "the resting action host is reachable",
  ).not.toHaveAttribute("inert");
  await expect(
    searchHost,
    "the resting Search host is reachable",
  ).not.toHaveAttribute("inert");
  await expect(
    filterHost,
    "the resting Filter / Sort host is reachable",
  ).not.toHaveAttribute("inert");

  await openCalculator(page, true);
  for (const host of [actionHost, searchHost, filterHost]) {
    await expect(
      host,
      "the page takes the corner controls out of reach",
    ).toHaveAttribute("inert", "");
    await expect(host).toHaveAttribute("aria-hidden", "true");
  }
  for (const [control, name] of [
    [action, "the floating action"],
    [search, "the Search circle"],
    [filter, "the Filter / Sort circle"],
  ] as const) {
    await expect(control, `${name} fades out in place`).toHaveCSS(
      "opacity",
      "0",
    );
    await expect(control, `${name} stops taking taps`).toHaveCSS(
      "pointer-events",
      "none",
    );
  }

  await phoneCircle(page).click();
  await expect(calculatorPage(page)).toHaveCount(0);
  for (const host of [actionHost, searchHost, filterHost]) {
    await expect(host, "the hosts hand the corner back").not.toHaveAttribute(
      "inert",
    );
    await expect(host).not.toHaveAttribute("aria-hidden", "true");
  }
  for (const control of [action, search, filter]) {
    await expect(control).toHaveCSS("opacity", "1");
    await expect(control).toHaveCSS("pointer-events", "auto");
  }
});

test("phone: Escape closes the History view first and Back closes the page", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone page's own exits");
  await page.goto("/orders");
  await openCalculator(page, true);
  await focusReading(calculatorPage(page));
  await page.keyboard.type("7+7=");
  const historyView = page.locator(".calculator-history-view");
  const toggle = page.locator(".calculator-history-toggle");
  await toggle.click();
  await expect(historyView).toHaveAttribute("data-open", "true");

  // The History view is the nearer surface, so it leaves first and the keypad
  // stays where the person was working.
  await page.keyboard.press("Escape");
  await expect(historyView).not.toHaveAttribute("data-open", "true");
  await expect(calculatorPage(page)).toHaveAttribute("data-state", "open");
  await expect(toggle).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect(
    page.locator(
      '.mobile-shell-header .mobile-calculator-trigger[aria-label="Calculator"]',
    ),
    "focus lands back on the circle that opened the page",
  ).toBeFocused();

  // Browser and Android Back close it the same way, because the page owns one
  // history entry of its own.
  const url = page.url();
  await openCalculator(page, true);
  await page.goBack();
  await expect(calculatorPage(page)).toHaveCount(0);
  await expect(page).toHaveURL(url);
  await expect(
    page.locator(
      '.mobile-shell-header .mobile-calculator-trigger[aria-label="Calculator"]',
    ),
  ).toBeFocused();
});

test("phone: the keypad is a 4 by 5 grid of pill keys above one display", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone keypad");
  await page.goto("/orders");
  await openCalculator(page, true);
  const metrics = await keyMetrics(calculatorPage(page));
  expectPillKeypad(metrics, 44);

  const roles = (role: string) =>
    metrics.keys.filter((box) => box.role === role);
  expect(roles("utility")).toHaveLength(3);
  expect(roles("operator")).toHaveLength(4);
  expect(roles("equals")).toHaveLength(1);
  expect(roles("digit")).toHaveLength(12);
  expect(
    metrics.keypad?.bottom,
    "the keys reach the page's own bottom edge",
  ).toBeLessThanOrEqual(metrics.frame.bottom);
  await expect(result(calculatorPage(page))).toHaveText("0");
});

test("phone: a short screen keeps the display and every key without scrolling", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "A phone in a short window");
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/orders");
  await openCalculator(page, true);
  const metrics = await keyMetrics(calculatorPage(page));
  expectPillKeypad(metrics, 44);
  const fit = await page.evaluate(() => {
    const pageElement = document.querySelector(".calculator-page");
    const stage = document.querySelector(".calculator-page-stage");
    const display = document.querySelector(".calculator-display");
    const keys = Array.from(
      document.querySelectorAll("[data-calculator-key]"),
      (element) => element.getBoundingClientRect(),
    );
    const frame = pageElement?.getBoundingClientRect();
    return {
      pageScrolls: pageElement
        ? pageElement.scrollHeight > pageElement.clientHeight + 1
        : true,
      stageScrolls: stage ? stage.scrollHeight > stage.clientHeight + 1 : true,
      displayInside: Boolean(
        frame &&
        display &&
        display.getBoundingClientRect().top >= frame.top - 1 &&
        display.getBoundingClientRect().bottom <= frame.bottom + 1,
      ),
      keysInside: Boolean(
        frame &&
        keys.every(
          (rect) =>
            rect.top >= frame.top - 1 && rect.bottom <= frame.bottom + 1,
        ),
      ),
    };
  });
  expect(fit, "a 390x600 window holds the whole instrument").toEqual({
    pageScrolls: false,
    stageScrolls: false,
    displayInside: true,
    keysInside: true,
  });
});

test("phone: the narrowest phone at 20 px text keeps a 16-digit readout on one line", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The narrow phone");
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() =>
    localStorage.setItem("kataria-text-size.v1", "20"),
  );
  await page.goto("/orders");
  await expect(page.locator("html")).toHaveAttribute("data-text-size", "20");
  await openCalculator(page, true);
  await focusReading(calculatorPage(page));
  await page.keyboard.type("9999999999999999");
  await expect(result(calculatorPage(page))).toHaveText(
    "9,99,99,99,99,99,99,999",
  );

  const metrics = await keyMetrics(calculatorPage(page));
  expectPillKeypad(metrics, 44);
  expect(metrics.readoutLines, "the grouped readout stays on one line").toBe(1);
  expect(
    metrics.readoutInsideDisplay,
    "the readout stays inside the display band",
  ).toBe(true);
  const overflow = await page.evaluate(() => {
    const pageElement = document.querySelector(".calculator-page");
    const stage = document.querySelector(".calculator-page-stage");
    return {
      page: pageElement
        ? pageElement.scrollWidth - pageElement.clientWidth
        : Number.POSITIVE_INFINITY,
      stage: stage
        ? stage.scrollWidth - stage.clientWidth
        : Number.POSITIVE_INFINITY,
      document: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  expect(overflow).toEqual({ page: 0, stage: 0, document: 0 });
});

test("phone: Copy, History and the live preview never collide on a narrow phone", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The narrow phone");
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() =>
    localStorage.setItem("kataria-text-size.v1", "20"),
  );
  await page.goto("/orders");
  await expect(page.locator("html")).toHaveAttribute("data-text-size", "20");
  await openCalculator(page, true);
  const scope = calculatorPage(page);
  await focusReading(scope);
  // Three finished sums fill the History pill's count, and the fourth waits on
  // the keypad so the preview reads its total on a line of its own.
  for (const sum of ["1+1=", "2+2=", "3+3=", "1250*18"])
    await page.keyboard.type(sum);
  await expect(scope.locator("[data-calculator-preview]")).toHaveText(
    "= 22,500",
  );

  const preview = await scope
    .locator("[data-calculator-preview]")
    .boundingBox();
  const copy = await key(scope, "Copy").boundingBox();
  const historyPill = scope.locator(".calculator-history-toggle");
  const history = await historyPill.boundingBox();
  const count = await historyPill
    .locator(".calculator-history-count")
    .boundingBox();
  const label = await historyPill.locator("span").first().boundingBox();

  expect(copy, "Copy is drawn").not.toBeNull();
  expect(history, "History is drawn").not.toBeNull();
  expect(count, "the count pill is drawn").not.toBeNull();
  expect(preview, "the preview is drawn").not.toBeNull();
  expect(overlaps(copy, history), "Copy and History keep apart").toBe(false);
  expect(overlaps(history, preview), "History and the preview keep apart").toBe(
    false,
  );
  expect(overlaps(copy, preview), "Copy and the preview keep apart").toBe(
    false,
  );
  expect(
    overlaps(label, count),
    "the History label never runs under its own count",
  ).toBe(false);
  expect(
    (count?.x ?? 0) > (label?.x ?? 0),
    "the count sits after the label",
  ).toBe(true);

  const overflow = await page.evaluate(() => {
    const pageBox = document.querySelector(".calculator-page");
    const stage = document.querySelector(".calculator-page-stage");
    return {
      pageWidth: pageBox
        ? pageBox.scrollWidth - pageBox.clientWidth
        : Number.POSITIVE_INFINITY,
      pageHeight: pageBox
        ? pageBox.scrollHeight - pageBox.clientHeight
        : Number.POSITIVE_INFINITY,
      stageWidth: stage
        ? stage.scrollWidth - stage.clientWidth
        : Number.POSITIVE_INFINITY,
      stageHeight: stage
        ? stage.scrollHeight - stage.clientHeight
        : Number.POSITIVE_INFINITY,
      documentWidth: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  expect(overflow, "the narrow phone scrolls in neither direction").toEqual({
    pageWidth: 0,
    pageHeight: 0,
    stageWidth: 0,
    stageHeight: 0,
    documentWidth: 0,
  });
});

/* ------------------------------------------------------------------ */
/* Wide: the calculator is a movable panel beside the workspace        */
/* ------------------------------------------------------------------ */

test("wide: the panel opens from the row above Settings and leaves the workspace usable", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide layouts open the movable panel");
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
  await expect(settings).toBeVisible();
  expect(
    await settings.evaluate((link) =>
      link.previousElementSibling?.textContent?.trim(),
    ),
    "Calculator keeps its row directly above Settings",
  ).toBe("Calculator");

  await row.click();
  const dialog = calculatorPanel(page);
  await expect(dialog).toBeVisible();
  // The panel takes focus when it opens and wears a thin --ring border flush
  // with the frame while it itself holds focus.
  const ring = await tokenColor(page.locator("html"), "--ring");
  const border = await tokenColor(page.locator("html"), "--border");
  await expect(dialog).toBeFocused();
  const openedFrame = await panelFrame(dialog);
  expect(openedFrame.outlineStyle).toBe("none");
  expect(openedFrame.borderWidth).toBe(1);
  expect(openedFrame.borderColor).toBe(ring);
  // The panel floats with no scrim, so the form beside it stays readable and
  // clickable while a figure is worked out.
  const search = page.getByRole("searchbox", {
    name: "Search order rows",
    exact: true,
  });
  await expect(search).toBeVisible();
  await search.click();
  await expect(search).toBeFocused();
  await page.keyboard.type("12+3");
  await expect(
    search,
    "typing in the page never reaches the keypad",
  ).toHaveValue("12+3");
  await expect(dialog).toBeVisible();
  // Escape belongs to the field the person is typing in, not to the panel.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(result(dialog)).toHaveText("0");

  // Only the panel's own focus paints the --ring border. A focused control
  // inside replaces it with the control's own ring, and page focus leaves the
  // panel on its normal hairline border.
  const pageFrame = await panelFrame(dialog);
  expect(pageFrame.outlineStyle).toBe("none");
  expect(pageFrame.borderColor).toBe(border);
  await dialog.click();
  await expect(dialog).toBeFocused();
  const pressedFrame = await panelFrame(dialog);
  expect(pressedFrame.outlineStyle).toBe("none");
  expect(pressedFrame.borderWidth).toBe(1);
  expect(pressedFrame.borderColor).toBe(ring);
  await focusReading(dialog);
  // Clear whatever the click above may have typed, so the sum is exact.
  await page.keyboard.press("Delete");
  await page.keyboard.type("7+2=");
  await expect(
    result(dialog),
    "typing reaches the focused calculator",
  ).toHaveText("9");
  await key(dialog, "4").focus();
  const keyFrame = await panelFrame(dialog);
  expect(keyFrame.outlineStyle).toBe("none");
  expect(keyFrame.borderColor).toBe(border);
  await page.keyboard.type("1");
  await expect(
    result(dialog),
    "typing reaches the panel while a key holds focus",
  ).toHaveText("1");
  await search.click();
  await expect(search).toBeFocused();
  const searchFrame = await panelFrame(dialog);
  expect(searchFrame.outlineStyle).toBe("none");
  expect(searchFrame.borderColor).toBe(border);
  // Escape above may have emptied the field, so type over whatever is there.
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("45");
  await expect(
    search,
    "typing in the page never reaches the keypad",
  ).toHaveValue("45");
  await expect(
    result(dialog),
    "the page's typing leaves the calculator alone",
  ).toHaveText("1");

  // The panel floats without a trap: Tab walks out to the page while the panel
  // stays open where it was.
  await dialog.click();
  const inside = () =>
    dialog.evaluate((element) => element.contains(document.activeElement));
  let escaped = false;
  for (let step = 0; step < 40 && !escaped; step += 1) {
    await page.keyboard.press("Tab");
    escaped = !(await inside());
  }
  expect(escaped, "Tab leaves the panel for the page").toBe(true);
  await expect(dialog).toBeVisible();
});

test("wide: the panel moves by drag and by arrow keys inside the window", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide layouts open the movable panel");
  await page.setViewportSize({ width: 911, height: 512 });
  await page.goto("/orders");
  await openCalculator(page, false);
  const dialog = calculatorPanel(page);
  const handle = dialog.locator(".calculator-panel-move");
  const header = dialog.locator(".calculator-panel-header");

  const dragFrom = async (
    from: { x: number; y: number },
    x: number,
    y: number,
  ) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 8 });
    await page.mouse.up();
  };
  const titleCenter = async () => {
    const box = await handle.boundingBox();
    if (!box) throw new Error("The panel needs a drag handle.");
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const dragTo = async (x: number, y: number) =>
    dragFrom(await titleCenter(), x, y);
  const gaps = async () => {
    const box = await dialog.boundingBox();
    const viewport = page.viewportSize();
    if (!box || !viewport) throw new Error("The panel needs a box.");
    return {
      left: Math.round(box.x),
      right: Math.round(viewport.width - (box.x + box.width)),
      top: Math.round(box.y),
      bottom: Math.round(viewport.height - (box.y + box.height)),
    };
  };

  // The title sits on the panel's center line, carries no grip icon, and the
  // header reads the same tone as the instrument under it.
  const panelBox = await dialog.boundingBox();
  const headerBox = await header.boundingBox();
  const titleBox = await handle.boundingBox();
  if (!panelBox || !headerBox || !titleBox)
    throw new Error("The panel needs a header, a title and a box.");
  expect(
    Math.abs(
      titleBox.x + titleBox.width / 2 - (panelBox.x + panelBox.width / 2),
    ),
    "the title sits on the panel's center line",
  ).toBeLessThanOrEqual(2);
  expect(
    await handle.locator("svg").count(),
    "the title carries no grip icon",
  ).toBe(0);
  const tones = await dialog.evaluate((element) => {
    const read = (selector: string) => {
      const node = element.querySelector(selector);
      return node ? getComputedStyle(node).backgroundColor : null;
    };
    return {
      header: read(".calculator-panel-header"),
      surface: read(".calculator-surface"),
    };
  });
  expect(tones.header, "the header is painted").not.toBeNull();
  expect(tones.header, "header and surface read one tone").toBe(tones.surface);

  // The whole header drags: a press on the empty band left of the title moves
  // the panel exactly as a press on the title does.
  const emptyHeader = {
    x: headerBox.x + 24,
    y: headerBox.y + headerBox.height / 2,
  };
  expect(emptyHeader.x, "the press lands left of the title").toBeLessThan(
    titleBox.x,
  );
  const beforeEmpty = await dialog.boundingBox();
  await dragFrom(emptyHeader, 100, 300);
  const afterEmpty = await dialog.boundingBox();
  if (!beforeEmpty || !afterEmpty) throw new Error("The panel needs a box.");
  expect(
    Math.abs(afterEmpty.x - (beforeEmpty.x + 100 - emptyHeader.x)),
    "the empty header moves the panel with the pointer",
  ).toBeLessThanOrEqual(2);
  const emptyGaps = await gaps();
  expect(
    emptyGaps.left,
    "the side gap survives the drag",
  ).toBeGreaterThanOrEqual(15);
  expect(
    emptyGaps.top,
    "the app bar still owns the top edge",
  ).toBeGreaterThanOrEqual(44);
  expect(
    emptyGaps.right,
    "the side gap survives the drag",
  ).toBeGreaterThanOrEqual(15);
  expect(
    emptyGaps.bottom,
    "the gap below the card survives the drag",
  ).toBeGreaterThanOrEqual(7);

  // A short window keeps `--space-4` at the side and `--space-2` below the
  // card, so a parked panel never sits on the window edge.
  await dragTo(2, 2);
  const topLeft = await gaps();
  await dragTo(909, 510);
  const bottomRight = await gaps();
  expect(topLeft.left, "the side gap survives the drag").toBeGreaterThanOrEqual(
    15,
  );
  expect(
    topLeft.top,
    "the app bar still owns the top edge",
  ).toBeGreaterThanOrEqual(44);
  expect(
    bottomRight.right,
    "the side gap survives the drag",
  ).toBeGreaterThanOrEqual(15);
  expect(
    bottomRight.bottom,
    "the gap below the card survives the drag",
  ).toBeGreaterThanOrEqual(7);

  // Arrow keys stop at the same edges instead of sliding the panel off screen.
  await handle.focus();
  for (let step = 0; step < 12; step += 1)
    await page.keyboard.press("ArrowDown");
  for (let step = 0; step < 40; step += 1)
    await page.keyboard.press("ArrowRight");
  expect(await gaps(), "arrow keys stop at the same edges").toEqual(
    bottomRight,
  );
});

test("wide: the panel resizes from corners and edges, clamps to bounds, and remembers size", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide layouts open the movable panel");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  await openCalculator(page, false);
  const dialog = calculatorPanel(page);

  // Every corner and edge is a grab zone with the cursor its direction names,
  // and none of them is announced as content.
  const edges = {
    n: "ns-resize",
    s: "ns-resize",
    e: "ew-resize",
    w: "ew-resize",
    nw: "nwse-resize",
    ne: "nesw-resize",
    sw: "nesw-resize",
    se: "nwse-resize",
  } as const;
  for (const [edge, cursor] of Object.entries(edges)) {
    const grab = dialog.locator(`[data-calculator-resize="${edge}"]`);
    await expect(grab, `the ${edge} grab zone is drawn`).toHaveCount(1);
    await expect(grab).toHaveAttribute("aria-hidden", "true");
    await expect(grab, `the ${edge} grab zone points ${cursor}`).toHaveCSS(
      "cursor",
      cursor,
    );
  }

  const box = async () => {
    const value = await dialog.boundingBox();
    if (!value) throw new Error("The panel needs a box.");
    return value;
  };
  const drag = async (
    from: { x: number; y: number },
    dx: number,
    dy: number,
  ) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 10 });
    await page.mouse.up();
  };
  const dragHandle = async (
    edge: keyof typeof edges,
    dx: number,
    dy: number,
  ) => {
    const grab = await dialog
      .locator(`[data-calculator-resize="${edge}"]`)
      .boundingBox();
    if (!grab) throw new Error(`The ${edge} grab zone needs a box.`);
    await drag(
      { x: grab.x + grab.width / 2, y: grab.y + grab.height / 2 },
      dx,
      dy,
    );
  };
  const dragTitleTo = async (x: number, y: number) => {
    const title = await dialog.locator(".calculator-panel-move").boundingBox();
    if (!title) throw new Error("The panel needs a drag handle.");
    const from = {
      x: title.x + title.width / 2,
      y: title.y + title.height / 2,
    };
    await drag(from, x - from.x, y - from.y);
  };

  const before = await box();
  const shortestBefore = Math.min(
    ...(await keyMetrics(dialog)).keys.map((entry) => entry.height),
  );

  // Top-left corner pulled up and left: both sides grow, the far corner stays
  // pinned, and the keypad scales with the taller panel instead of leaving
  // dead air.
  await dragHandle("nw", -120, -100);
  const grown = await box();
  expect(grown.width, "the west edge adds width").toBeGreaterThan(
    before.width + 60,
  );
  expect(grown.height, "the north edge adds height").toBeGreaterThan(
    before.height + 60,
  );
  expect(
    Math.abs(grown.x + grown.width - (before.x + before.width)),
    "the bottom-right corner stays pinned",
  ).toBeLessThanOrEqual(2);
  expect(
    Math.abs(grown.y + grown.height - (before.y + before.height)),
    "the bottom-right corner stays pinned",
  ).toBeLessThanOrEqual(2);
  let fit = await panelFit(dialog);
  expect(fit.verticalOverflow, "a bigger panel still never scrolls").toBe(0);
  expect(fit.horizontalOverflow).toBe(0);
  const grownKeys = (await keyMetrics(dialog)).keys;
  for (const entry of grownKeys)
    expect(
      entry.height,
      `${entry.role} key stays a capsule, never a strip`,
    ).toBeLessThanOrEqual(entry.width);
  expect(
    Math.min(...grownKeys.map((entry) => entry.height)),
    "the keys scale taller with the panel",
  ).toBeGreaterThan(shortestBefore);

  // Park it at the top-left so the next drags can reach the far limits instead
  // of growing into an edge they already touch.
  await dragTitleTo(2, 2);

  // Bottom-right corner past the window edge: the frame stops at the safe area
  // and at its own caps instead of leaving the window.
  await dragHandle("se", 800, 800);
  const clamped = await box();
  expect(
    clamped.x + clamped.width,
    "the east edge stops inside the window",
  ).toBeLessThanOrEqual(1440 - 15);
  expect(
    clamped.y + clamped.height,
    "the south edge stops inside the window",
  ).toBeLessThanOrEqual(900 - 15);
  expect(clamped.width, "the panel keeps its width cap").toBeLessThanOrEqual(
    642,
  );
  expect(clamped.height, "the panel keeps its height cap").toBeLessThanOrEqual(
    762,
  );

  // Bottom-left corner pulled inward past the floor: both sides stop near the
  // minimum that still holds the whole instrument.
  await dragHandle("sw", 500, -500);
  const smallest = await box();
  expect(
    smallest.width,
    "the panel keeps a usable width",
  ).toBeGreaterThanOrEqual(298);
  expect(
    smallest.height,
    "the panel keeps a usable height",
  ).toBeGreaterThanOrEqual(418);
  fit = await panelFit(dialog);
  expect(fit.verticalOverflow, "the smallest panel still fits").toBe(0);
  expect(fit.horizontalOverflow).toBe(0);

  // Shift with an arrow key resizes from the top-left, two steps per pair.
  const handle = dialog.locator(".calculator-panel-move");
  await handle.focus();
  const beforeKeys = await box();
  for (const press of [
    "Shift+ArrowRight",
    "Shift+ArrowRight",
    "Shift+ArrowDown",
    "Shift+ArrowDown",
  ])
    await page.keyboard.press(press);
  const afterKeys = await box();
  expect(
    Math.abs(afterKeys.width - beforeKeys.width - 32),
    "two Shift+Right add two steps of width",
  ).toBeLessThanOrEqual(4);
  expect(
    Math.abs(afterKeys.height - beforeKeys.height - 32),
    "two Shift+Down add two steps of height",
  ).toBeLessThanOrEqual(4);

  // The close circle still wins the top-right corner over the grab zone, and
  // the panel reopens at the size and place it settled at.
  await dialog
    .getByRole("button", { name: "Close Calculator", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await openCalculator(page, false);
  const reopened = await box();
  expect(Math.abs(reopened.width - afterKeys.width)).toBeLessThanOrEqual(2);
  expect(Math.abs(reopened.height - afterKeys.height)).toBeLessThanOrEqual(2);
  expect(Math.abs(reopened.x - afterKeys.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(reopened.y - afterKeys.y)).toBeLessThanOrEqual(2);
});

test("wide: re-clicking the sidebar row focuses the open panel and closing hands focus back", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide layouts open the movable panel");
  await page.goto("/orders");
  const row = await sidebarCalculatorRow(page);
  await row.click();
  const dialog = calculatorPanel(page);
  await expect(dialog).toBeVisible();
  await focusReading(dialog);
  await page.keyboard.type("12+");

  const search = page.getByRole("searchbox", {
    name: "Search order rows",
    exact: true,
  });
  await search.click();
  await expect(search).toBeFocused();

  // A second click on the row brings the open panel back into focus instead of
  // closing it or opening a second copy.
  await row.click();
  await expect(dialog).toBeVisible();
  expect(
    await dialog.evaluate((element) => element === document.activeElement),
    "the open panel takes the focus back",
  ).toBe(true);
  await expect(page.getByRole("dialog", { name: "Calculator" })).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(row, "focus returns to the row that opened it").toBeFocused();
  // The sum the person was in the middle of is still there on reopen.
  await row.click();
  await expect(dialog).toBeVisible();
  await expect(result(dialog)).toHaveText("12");
  await expect(dialog.locator(".calculator-expression")).toHaveText("12 +");
});

for (const size of [
  { width: 1440, height: 900 },
  { width: 1280, height: 600 },
  { width: 911, height: 512 },
]) {
  test(`wide: the panel fits ${size.width}x${size.height} with zero overflow`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Wide layouts open the movable panel");
    await page.setViewportSize(size);
    await page.goto("/orders");
    await openCalculator(page, false);
    const dialog = calculatorPanel(page);
    const before = await dialog.boundingBox();

    await focusReading(dialog);
    await page.keyboard.type("1+1=");
    await expect(result(dialog)).toHaveText("2");

    const fit = await panelFit(dialog);
    expect(fit.viewport).toEqual(size);
    expect(fit.verticalOverflow, "the panel never scrolls vertically").toBe(0);
    expect(fit.horizontalOverflow, "the panel never scrolls sideways").toBe(0);
    expect(fit.scrolls, "the surface keeps every row on screen").toBe(false);
    expect(
      fit.frame.top,
      "the panel clears the top of the window",
    ).toBeGreaterThanOrEqual(0);
    expect(fit.frame.left).toBeGreaterThanOrEqual(0);
    expect(
      fit.frame.bottom,
      "the panel stays inside the window",
    ).toBeLessThanOrEqual(size.height);
    expect(fit.frame.right).toBeLessThanOrEqual(size.width);
    expect(
      size.width - fit.frame.right,
      "the panel keeps its side gap",
    ).toBeGreaterThanOrEqual(15);
    expect(
      size.height - fit.frame.bottom,
      "the panel keeps its bottom gap",
    ).toBeGreaterThanOrEqual(7);
    // A short panel gives up chrome and one tape row before it gives up a key.
    const floor = fit.frame.height < 560 ? 36 : 44;
    expect(
      fit.shortestKey,
      `every key keeps a ${floor}px clickable row`,
    ).toBeGreaterThanOrEqual(floor);

    // Finishing a sum never resizes the panel under the pointer.
    const after = await dialog.boundingBox();
    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    expect(
      Math.abs((after?.height ?? 0) - (before?.height ?? 0)),
      "the tape band stays one height",
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs((after?.width ?? 0) - (before?.width ?? 0)),
    ).toBeLessThanOrEqual(1);

    const metrics = await keyMetrics(dialog);
    expectPillKeypad(metrics, floor);
  });
}

test.describe("the touchscreen panel at 911x512", () => {
  test.use({ viewport: { width: 911, height: 512 }, hasTouch: true });

  test("keeps 44px pill keys and no overflow at all", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "A touchscreen window is a wide layout");
    await page.goto("/orders");
    // The compact rules key off a coarse primary pointer, so the context states
    // that it really reports one instead of running as a mouse.
    expect(
      await page.evaluate(() => ({
        coarse: matchMedia("(pointer: coarse)").matches,
        hover: matchMedia("(hover: none)").matches,
      })),
      "the context reports a coarse pointer",
    ).toEqual({ coarse: true, hover: true });

    await openCalculator(page, false);
    const dialog = calculatorPanel(page);
    await focusReading(dialog);
    await page.keyboard.type("1+1=");
    const fit = await panelFit(dialog);
    expect(fit.verticalOverflow).toBe(0);
    expect(fit.horizontalOverflow).toBe(0);
    expect(
      fit.shortestKey,
      "a touch screen never gives up its target",
    ).toBeGreaterThanOrEqual(44);
    expectPillKeypad(await keyMetrics(dialog), 44);

    // The one tape row a touch screen keeps is a whole row: finishing sums
    // never squeezes it into a clipped sliver, and the panel still fits.
    const band = await tapeBand(dialog);
    expect(band.row, "a finished sum draws a real tape row").toBeGreaterThan(
      24,
    );
    expect(
      band.peek,
      "the tape band holds its whole row",
    ).toBeGreaterThanOrEqual(band.row - 1);
    expect(band.peek, "the band is one row, not two").toBeLessThanOrEqual(
      band.row + 8,
    );
    expect(band.overflow, "the short panel still never scrolls").toBe(0);
  });

  test("fits the tape under the header, never over the close circle", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "A touchscreen window is a wide layout");
    await page.goto("/orders");
    await openCalculator(page, false);
    const dialog = calculatorPanel(page);
    await focusReading(dialog);
    await page.keyboard.type("1+1=");
    await page.keyboard.type("2+2=");

    const stack = await dialog.evaluate((element) => {
      const round = (value: number) => Math.round(value * 100) / 100;
      const box = (node: Element | null) => {
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        return {
          top: round(rect.top),
          bottom: round(rect.bottom),
          height: round(rect.height),
        };
      };
      const surface = element.querySelector(".calculator-surface");
      const header = element.querySelector(".calculator-panel-header");
      const tape = element.querySelector(".calculator-tape-peek");
      const close = element.querySelector('[aria-label="Close Calculator"]');
      const keys = Array.from(
        element.querySelectorAll<HTMLElement>("[data-calculator-key]"),
      );
      return {
        header: box(header),
        tape: box(tape),
        close: box(close),
        surface: box(surface),
        surfaceOverflow: surface
          ? surface.scrollHeight - surface.clientHeight
          : Number.POSITIVE_INFINITY,
        shortestKey: Math.min(
          ...keys.map((button) => button.getBoundingClientRect().height),
        ),
      };
    });

    expect(stack.header).not.toBeNull();
    expect(stack.tape).not.toBeNull();
    expect(stack.close).not.toBeNull();
    // The instrument's own content starts below the header band, so no tape
    // line can climb over the drag handle or the X, and the whole row shows.
    expect(
      (stack.tape?.top ?? 0) - (stack.header?.bottom ?? 0),
      "the tape starts below the header",
    ).toBeGreaterThanOrEqual(0);
    expect(
      (stack.tape?.top ?? 0) - (stack.close?.bottom ?? 0),
      "the tape clears the close circle",
    ).toBeGreaterThanOrEqual(0);
    expect(
      stack.surfaceOverflow,
      "the whole instrument fits with nothing to scroll",
    ).toBe(0);
    expect(
      stack.shortestKey,
      "every key keeps its 44px target",
    ).toBeGreaterThanOrEqual(44);
  });

  test("a 20 px text window still paints no tape over the header", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "A touchscreen window is a wide layout");
    await page.addInitScript(() =>
      localStorage.setItem("kataria-text-size.v1", "20"),
    );
    await page.goto("/orders");
    await expect(page.locator("html")).toHaveAttribute("data-text-size", "20");
    await openCalculator(page, false);
    const dialog = calculatorPanel(page);
    await focusReading(dialog);
    await page.keyboard.type("1+1=");
    await page.keyboard.type("2+2=");

    const stack = await dialog.evaluate((element) => {
      const round = (value: number) => Math.round(value * 100) / 100;
      const box = (node: Element | null) => {
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        return { top: round(rect.top), bottom: round(rect.bottom) };
      };
      const surface = element.querySelector(".calculator-surface");
      const tape = element.querySelector(".calculator-tape-peek");
      const close = element.querySelector('[aria-label="Close Calculator"]');
      const header = element.querySelector(".calculator-panel-header");
      const surfaceBox = surface?.getBoundingClientRect();
      const style = surface ? getComputedStyle(surface) : null;
      return {
        header: box(header),
        close: box(close),
        tape: box(tape),
        surface: box(surface),
        clips: style
          ? {
              overflowY: style.overflowY,
              overflowX: style.overflowX,
            }
          : null,
        paintedTapeTop: surfaceBox
          ? Math.max(
              round(tape?.getBoundingClientRect().top ?? 0),
              round(surfaceBox.top),
            )
          : 0,
      };
    });

    expect(stack.clips?.overflowY, "the surface clips its own content").toBe(
      "auto",
    );
    expect(stack.clips?.overflowX).toBe("hidden");
    // Painted, the tape can never reach into the header band, whatever the
    // text size does to the instrument's height.
    expect(
      stack.paintedTapeTop - (stack.header?.bottom ?? 0),
      "nothing paints over the header",
    ).toBeGreaterThanOrEqual(0);
    expect(
      stack.paintedTapeTop - (stack.close?.bottom ?? 0),
      "nothing paints over the close circle",
    ).toBeGreaterThanOrEqual(0);
  });
});

test.describe("the short fine pointer panel at 911x512", () => {
  test.use({ viewport: { width: 911, height: 512 } });

  test("keeps 42px dial-pad keys, one full tape row and no overflow", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "A short PC window is a wide layout");
    await page.goto("/orders");
    expect(
      await page.evaluate(() => matchMedia("(pointer: fine)").matches),
      "the context reports a fine pointer",
    ).toBe(true);

    await openCalculator(page, false);
    const dialog = calculatorPanel(page);
    await focusReading(dialog);
    await page.keyboard.type("1+1=");
    await page.keyboard.type("2+2=");
    await page.keyboard.type("3+3=");
    const fit = await panelFit(dialog);
    expect(fit.viewport).toEqual({ width: 911, height: 512 });
    expect(fit.verticalOverflow, "the short panel never scrolls").toBe(0);
    expect(fit.horizontalOverflow).toBe(0);
    // A dial pad, never 2:1 strips: the fine-pointer floor is 42px here.
    expect(
      fit.shortestKey,
      "every key keeps a 42px row in the shortest window",
    ).toBeGreaterThanOrEqual(42);
    expectPillKeypad(await keyMetrics(dialog), 42);

    const band = await tapeBand(dialog);
    expect(band.row, "a finished sum draws a real tape row").toBeGreaterThan(
      24,
    );
    expect(
      band.peek,
      "the tape band holds its whole row",
    ).toBeGreaterThanOrEqual(band.row - 1);
    expect(band.peek, "the band is one row, not two").toBeLessThanOrEqual(
      band.row + 8,
    );
    expect(band.overflow, "the shortest window still never scrolls").toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Both presentations: a contrast step draws the edge on every key     */
/* ------------------------------------------------------------------ */

const TRANSPARENT = "rgba(0, 0, 0, 0)";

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
    const scope = await openCalculator(page, phone);
    await focusReading(scope);
    await page.keyboard.type("12+");
    for (const scheme of ["light", "dark"] as const) {
      await applyAppearance(page, scheme, "tokyo");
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

  test(`${presentation}: every calculator control is reachable by keyboard with a visible ring`, async ({
    page,
    isMobile,
  }) => {
    test.skip(phone ? !isMobile : isMobile, "One presentation per form factor");
    await page.goto("/orders");
    const scope = await openCalculator(page, phone);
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
    if (!phone) expect(visited).toContain("Close Calculator");
    expect(visited).toContain("Copy");
    expect(visited.some((label) => label.startsWith("History"))).toBe(true);
    expect(visited).toContain("7");
    expect(visited).toContain("Equals");
  });
}

/** The calculator panel frame's outline and border, for its thin focus edge. */
async function panelFrame(scope: Locator) {
  return scope.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      outlineStyle: style.outlineStyle,
      borderWidth: Number.parseFloat(style.borderTopWidth),
      borderColor: style.borderTopColor,
    };
  });
}

/** The active element's ring and the panel ring state around it. */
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
        color: style.outlineColor,
        offset: Number.parseFloat(style.outlineOffset),
      },
    };
  });
  if (!active) return null;
  active.inScope = await scope.evaluate((root) =>
    root.contains(document.activeElement),
  );
  return active;
}
