import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/** Asserts the search surface has no category tabs or filter controls. */
async function expectNoCategoryFilter(page: Page) {
  const searchPage = page.getByRole("dialog", { name: "Search" });
  await expect(searchPage.locator(".search-chips")).toHaveCount(0);
  await expect(searchPage.locator(".search-filter-trigger")).toHaveCount(0);
  await expect(searchPage.locator(".search-active-filter")).toHaveCount(0);
  await expect(
    searchPage.getByRole("group", { name: "Search categories" }),
  ).toHaveCount(0);
}

/**
 * Opens the whole-app search. Wide keeps its sidebar trigger. Phone taps the
 * bottom-left circle, which opens the dedicated Search page.
 */
async function openWholeAppSearch(page: Page, isMobile: boolean) {
  if (!isMobile) {
    const trigger = page.getByRole("button", { name: "Search", exact: true });
    // The wide trigger states its shortcut in the shell's one styled label and
    // carries no native `title` beside it.
    await expect(trigger).not.toHaveAttribute("title");
    await trigger.hover();
    await expect(page.locator(".ui-tooltip")).toHaveText(
      "Search (Ctrl or Cmd + K)",
    );
    await page.mouse.move(0, 0);
    await expect(page.locator(".ui-tooltip")).toHaveCount(0);
    await trigger.click();
    await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
  } else {
    await page.locator(".mobile-search-circle").click();
    const searchPage = page.getByRole("dialog", { name: "Search" });
    await expect(
      searchPage.getByRole("combobox", { name: "Search" }),
    ).toBeFocused();
  }
  await expectNoCategoryFilter(page);
}

/** The distance a bottom-anchored bar keeps from the viewport's lower edge. */
function bottomInset(locator: Locator) {
  return locator.evaluate(
    (element) => innerHeight - element.getBoundingClientRect().bottom,
  );
}

/** Resolves one CSS length, a token or a calc of them, to whole pixels. */
function lengthPx(page: Page, length: string) {
  return page.evaluate((value) => {
    const probe = document.createElement("div");
    probe.style.position = "absolute";
    probe.style.height = value;
    document.body.append(probe);
    const height = probe.getBoundingClientRect().height;
    probe.remove();
    return height;
  }, length);
}

/** Splits a comma-separated CSS list without breaking inside parentheses. */
function splitCssList(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === "(") depth += 1;
    else if (ch === ")" && depth > 0) depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(value.slice(start).trim());
  return parts;
}

/** One entry of a computed transition list, by the property it animates. */
function transitionEntry(
  style: { properties: string; durations: string; easings: string },
  property: string,
) {
  const properties = splitCssList(style.properties);
  const index = properties.indexOf(property);
  if (index < 0) return null;
  const durations = splitCssList(style.durations);
  const easings = splitCssList(style.easings);
  return {
    duration: durations[index % durations.length],
    easing: easings[index % easings.length],
  };
}

/** The layers that emerge and recede as one Search page on the phone. */
const PHONE_SEARCH_LAYERS: string[] = [
  ".phone-search-surface",
  ".phone-search-results",
  ".phone-search-pill",
  ".phone-search-exit",
];

/** One layer's exit sample: its transition lists and the frame it lands on. */
type SearchLayerExit = {
  selector: string;
  properties: string;
  durations: string;
  easings: string;
  translateX: number;
  translateY: number;
  scale: number;
};

test("search shows grouped results and quick actions with no category tabs", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  await expectNoCategoryFilter(page);
  const listbox = page.getByRole("listbox", { name: "Search results" });
  await expect(
    listbox.getByRole("group", { name: "Quick actions" }),
  ).toBeVisible();
  await expect(listbox.getByRole("group", { name: "Navigate" })).toBeVisible();
  await expect(page.getByRole("option", { name: /New order/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /^Home/ })).toHaveCount(0);
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("color recipes");
  await expect(
    page.getByRole("option", { name: /Open Color recipes/ }),
  ).toBeVisible();
  await input.fill("Text size");
  await expect(listbox.getByRole("group", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
});

test("job work search offers its quick actions and finds sent and received records", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  // Quick actions and page shortcuts show before anything is typed.
  await expect(
    page.getByRole("option", { name: /New Job Work Challan/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("option", { name: /Receive from job worker/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("option", { name: /Open Match & Analysis/ }),
  ).toBeVisible();
  // A sent record is a job_work hit from the server, not only a catalog row.
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("JW1-1");
  const send = page.getByRole("option", { name: /JW1-1/ });
  await expect(send).toBeVisible();
  await expect(send).toContainText("Surat Dye Works");
  await expect(
    page
      .getByRole("listbox", { name: "Search results" })
      .getByRole("group", { name: "Job work" }),
  ).toBeVisible();
  // The receive series is searchable under the same group.
  await input.fill("JWR-1");
  await expect(page.getByRole("option", { name: /JWR-1/ })).toBeVisible();
});

test("search finds a challan and opens the challan record", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("DC1-1");
  const hit = page.getByRole("option", { name: /DC1-1/ });
  await expect(hit.first()).toBeVisible();
  const listbox = page.getByRole("listbox", { name: "Search results" });
  await expect(listbox.getByRole("group", { name: "Challans" })).toBeVisible();
  await expect(listbox.getByRole("group", { name: "Masters" })).toHaveCount(0);
  await hit.first().click();
  await expect(page).toHaveURL((url) => url.pathname === "/challans");
  await expect(page.locator('[data-work-page="challan-detail"]')).toBeVisible();
});

test("search finds settings and opens the first typed result with Enter", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("Account");
  await expect(
    page.getByRole("option", { name: /Account/ }).first(),
  ).toBeVisible();
  await input.fill("Text size");
  await expect(page.getByRole("option").first()).toContainText("Text size");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/settings\?section=appearance/);
});

test("phone search morphs from the bottom-left circle and fits 390px and 320px", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/recycle-bin");
    // The boot frame paints a disabled placeholder with the circle's class
    // until the loaded shell takes over, and a box read across that handoff
    // resolves the placeholder and comes back empty. Only the live circle is
    // enabled, so this waits for the element whose box the morph must match.
    const circle = page.locator(".mobile-search-circle:enabled");
    await expect(circle).toHaveCount(1);
    await expect(circle).toHaveAttribute("aria-label", "Search");
    await expect(circle).toHaveCSS("border-radius", "9999px");
    const circleBox = await circle.boundingBox();
    if (!circleBox) throw new Error("Missing phone search circle");
    expect(circleBox.width).toBeCloseTo(44, 0);
    expect(circleBox.height).toBeCloseTo(44, 0);
    await circle.click();
    const bar = page.locator(".phone-search-bar");
    await expect(bar).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    const pill = page.locator('[data-phone-search-pill="true"]');
    const close = bar.getByRole("button", {
      name: "Close search",
      exact: true,
    });
    await expect(pill).toBeVisible();
    await expect(close).toBeVisible();
    await expect(bar.locator(".search-filter-trigger")).toHaveCount(0);
    await expect(close).toHaveCSS("border-radius", "9999px");
    await expect(pill).toHaveCSS("border-radius", "9999px");
    const pillBox = await pill.boundingBox();
    const barBox = await bar.boundingBox();
    const closeBox = await close.boundingBox();
    if (!pillBox || !barBox || !closeBox)
      throw new Error("Missing search geometry");
    // The row takes the circle's own left edge, 44px line and bottom edge, so
    // opening is a pure horizontal morph with nothing jumping under the thumb.
    expect(Math.abs(barBox.x - circleBox.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(barBox.y - circleBox.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(barBox.height - circleBox.height)).toBeLessThanOrEqual(2);
    // The pill starts the row at the left gutter, fills the middle, and the
    // Close circle ends on the right gutter. Both share the 44px height.
    for (const box of [pillBox, closeBox]) {
      expect(Math.abs(box.height - circleBox.height)).toBeLessThanOrEqual(2);
    }
    expect(Math.abs(closeBox.width - circleBox.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(pillBox.x - barBox.x)).toBeLessThanOrEqual(2);
    expect(
      Math.abs(closeBox.x + closeBox.width - (barBox.x + barBox.width)),
    ).toBeLessThanOrEqual(2);
    const gap = closeBox.x - (pillBox.x + pillBox.width);
    expect(gap).toBeGreaterThan(0);
    expect(pillBox.width).toBeGreaterThan(0);
    await expect(
      pill.getByRole("button", { name: "Close search" }),
    ).toHaveCount(0);
    await expect(pill.getByRole("button", { name: /^Filters/ })).toHaveCount(0);
    // Results fill the page behind the row and stop above it.
    const results = await page.locator(".phone-search-results").boundingBox();
    if (!results) throw new Error("Missing search results");
    expect(results.y).toBeGreaterThanOrEqual(0);
    expect(results.y + results.height).toBeLessThanOrEqual(barBox.y + 1);
    expect(results.x).toBeGreaterThanOrEqual(0);
    expect(results.x + results.width).toBeLessThanOrEqual(width);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await close.click();
    await expect(pill).toBeHidden();
    // Focus returns to the bottom-left search circle itself, never to the page
    // body and never to the row's neighbouring circles.
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.activeElement?.className.includes(
              "mobile-search-circle",
            ) ?? false,
        ),
      )
      .toBe(true);
  }
});

test("the phone Search page bar rides above the keyboard", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.setViewportSize({ width: 390, height: 844 });
  // The tokens live in the app's own stylesheet, so the page has to be on it
  // before a probe can resolve them.
  await page.goto("/orders");
  const gap = await lengthPx(page, "var(--space-3)");
  // One baseline for the whole bottom line: the bar keeps the circle's own
  // `--space-group` lift with no height compensation, because the circle and
  // the floating action are both one `--control-h` box.
  const resting = await lengthPx(
    page,
    "calc(var(--space-group) + var(--safe-area-inset-bottom))",
  );
  expect(gap).toBeGreaterThan(0);
  expect(resting).toBeGreaterThan(0);
  const raiseKeyboard = () =>
    page.evaluate(() =>
      document.documentElement.style.setProperty("--keyboard-inset", "260px"),
    );
  const dropKeyboard = () =>
    page.evaluate(() =>
      document.documentElement.style.removeProperty("--keyboard-inset"),
    );

  // The Search page's bar keeps the circle's resting bottom line and rides the
  // keyboard up with one small gap above it.
  await page.locator(".mobile-search-circle").click();
  const bar = page.locator(".phone-search-bar");
  await expect(bar).toBeVisible();
  expect(Math.abs((await bottomInset(bar)) - resting)).toBeLessThanOrEqual(1);
  await raiseKeyboard();
  await expect
    .poll(() => bottomInset(bar))
    .toBeGreaterThanOrEqual(260 + gap - 1);
  expect(await bottomInset(bar)).toBeLessThanOrEqual(260 + gap + 1);
  await dropKeyboard();
  await page.getByRole("button", { name: "Close search" }).click();
  await expect(bar).toBeHidden();
});

test("the phone Search page keeps one 12px gap above a keyboard that resized the layout", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  const gap = await lengthPx(page, "var(--space-3)");
  const resting = await lengthPx(
    page,
    "calc(var(--space-group) + var(--safe-area-inset-bottom))",
  );
  expect(gap).toBeGreaterThan(0);
  // The resting slot is a different, larger line: the check below would pass
  // for the wrong reason if the two were equal.
  expect(resting).toBeGreaterThan(gap);

  await page.locator(".mobile-search-circle").click();
  const bar = page.locator(".phone-search-bar");
  const results = page.locator(".phone-search-results");
  await expect(bar).toBeVisible();
  // Let the app's own focus sample land before the attribute is staged, so
  // no later sample clears it under the test.
  await page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      ),
  );
  const stage = (open: boolean) =>
    page.evaluate((keyboard) => {
      const root = document.documentElement;
      if (keyboard) {
        // `resizes-content`: the layout already sits on the keyboard, so the
        // inset is 0 while the keyboard is open.
        root.style.setProperty("--keyboard-inset", "0px");
        root.setAttribute("data-keyboard-open", "true");
        return;
      }
      root.style.removeProperty("--keyboard-inset");
      root.removeAttribute("data-keyboard-open");
    }, open);

  await stage(true);
  // Exactly one `--space-3` above the keyboard, not the resting safe-area
  // slot stacked on top of it.
  await expect.poll(async () => Math.round(await bottomInset(bar))).toBe(gap);
  const barBox = await bar.boundingBox();
  const resultsBox = await results.boundingBox();
  if (!barBox || !resultsBox) throw new Error("Missing search geometry");
  expect(
    Math.abs(barBox.y - (resultsBox.y + resultsBox.height) - gap),
  ).toBeLessThanOrEqual(1);

  await stage(false);
  await expect
    .poll(async () => Math.round(await bottomInset(bar)))
    .toBe(Math.round(resting));
  await page.getByRole("button", { name: "Close search" }).click();
  await expect(bar).toBeHidden();
});

test("phone search is a dedicated full-screen page, not a dimmed popup", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  const circle = page.locator(".mobile-search-circle");
  await expect(circle).toHaveAttribute("aria-label", "Search");
  await circle.click();
  const searchPage = page.getByRole("dialog", { name: "Search" });
  await expect(searchPage).toBeVisible();

  // The page replaces the app with its own opaque surface: no dark scrim, no
  // backdrop and nothing dimming the screen behind it.
  const surface = page.locator(".phone-search-surface");
  await expect(surface).toBeVisible();
  expect(
    await surface.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    ),
  ).toBe(
    await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.color = "var(--background)";
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    }),
  );
  await expect(surface).toHaveCSS("backdrop-filter", "none");
  await expect(page.locator(".phone-search-backdrop")).toHaveCount(0);
  await expect(surface).toHaveCSS("opacity", "1");
  // The Search page owns the screen, so the register's Filter / Sort circle
  // hands over its slot beside the Search circle exactly like that circle
  // does: both fade out in place instead of painting under the page.
  await expect(page.locator(".mobile-search-circle")).toHaveCSS("opacity", "0");
  await expect(
    page.locator(".mobile-filter-action-host .mobile-filter-circle"),
  ).toHaveCSS("opacity", "0");

  // The page keeps one heading for assistive technology, clipped because the
  // search field names the screen and no visible title band sits above it.
  const heading = page.getByRole("heading", {
    level: 1,
    name: "Search",
    exact: true,
  });
  await expect(heading).toBeAttached();
  expect(
    await heading.evaluate((element) => element.getBoundingClientRect().width),
  ).toBeLessThanOrEqual(1);
  const results = page.locator(".phone-search-results");
  const box = await results.boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error("Missing search geometry");
  expect(box.x).toBe(0);
  expect(Math.abs(box.width - viewport.width)).toBeLessThanOrEqual(1);
  await expect(results).toHaveCSS("border-top-width", "0px");
  await expect(results).toHaveCSS("box-shadow", "none");

  // A record group is a grouped card: the first row carries the card's top
  // edge and rounded top corners, and the rows under it share edges.
  const group = page
    .getByRole("listbox", { name: "Search results" })
    .getByRole("group")
    .first();
  const rows = group.getByRole("option");
  expect(await rows.count()).toBeGreaterThan(0);
  const radius = (index: number) =>
    rows
      .nth(index)
      .evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).borderTopLeftRadius),
      );
  expect(await radius(0)).toBeGreaterThan(0);
  if ((await rows.count()) > 1) expect(await radius(1)).toBe(0);
  // Clearing the words and leaving the page are one control each.
  await expect(
    page.getByRole("button", { name: "Close search", exact: true }),
  ).toBeVisible();
});

test("phone search opens with no category filter on every route", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/orders", "/masters", "/recycle-bin"]) {
    await page.goto(path);
    await page.locator(".mobile-search-circle").click();
    const searchPage = page.getByRole("dialog", { name: "Search" });
    const input = searchPage.getByRole("combobox", { name: "Search" });
    await expect(input).toHaveAttribute("placeholder", "Search");
    await expect(input).toBeFocused();
    await expectNoCategoryFilter(page);
    if (path === "/orders") {
      // Typing never narrows the results to the page that opened Search.
      await input.fill("ORD-1");
      await expectNoCategoryFilter(page);
      await expect(input).toHaveAttribute("placeholder", "Search");
      const listbox = searchPage.getByRole("listbox", {
        name: "Search results",
      });
      const order = listbox.getByRole("option").first();
      await expect(order).toBeVisible();
      await expect(order).toContainText("ORD-1");
      await expect(
        listbox.getByRole("group", { name: "Orders" }),
      ).toBeVisible();
    }
    await page.getByRole("button", { name: "Close search" }).click();
    await expect(searchPage).toBeHidden();
  }
});

test("phone search keeps the pill and Close circle with no Filter circle", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  await page.locator(".mobile-search-circle").click();
  const searchPage = page.getByRole("dialog", { name: "Search" });
  const input = searchPage.getByRole("combobox", { name: "Search" });
  await expect(input).toBeFocused();
  await expect(searchPage.locator(".search-filter-trigger")).toHaveCount(0);
  const bar = searchPage.locator(".phone-search-bar");
  const pill = bar.locator('[data-phone-search-pill="true"]');
  const close = bar.getByRole("button", {
    name: "Close search",
    exact: true,
  });
  const pillBox = await pill.boundingBox();
  const closeBox = await close.boundingBox();
  if (!pillBox || !closeBox) throw new Error("Missing search geometry");
  // The pill starts on the left gutter with no dead slot before it, and the
  // Close circle ends the row.
  expect(pillBox.x).toBeLessThanOrEqual(20);
  expect(pillBox.height).toBeCloseTo(44, 0);
  expect(closeBox.height).toBeCloseTo(44, 0);
  expect(pillBox.x + pillBox.width).toBeLessThan(closeBox.x);
  await input.fill("test");
  const clear = searchPage.getByRole("button", {
    name: "Clear search",
    exact: true,
  });
  await expect(clear).toBeVisible();
  await expect(clear.locator("svg")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await clear.click();
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await close.click();
  await expect(searchPage).toBeHidden();
});

test("the phone drawer holds no Search row and the shortcut still opens search", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(
    drawer.getByRole("button", { name: "Search", exact: true }),
  ).toHaveCount(0);
  // The keyboard is the drawer's other way in.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(drawer).toBeHidden();
  const searchPage = page.getByRole("dialog", { name: "Search" });
  await expect(searchPage).toBeVisible();
  await expectNoCategoryFilter(page);
  await expect(
    searchPage.getByRole("combobox", { name: "Search" }),
  ).toHaveAttribute("placeholder", "Search");
});

test("phone search clears its words without leaving the page", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  const searchPage = page.getByRole("dialog", { name: "Search" });
  const input = searchPage.getByRole("combobox", { name: "Search" });
  await input.fill("Text size");
  await expect(
    searchPage.getByRole("option", { name: /Text size/ }),
  ).toBeVisible();
  const clear = searchPage.getByRole("button", {
    name: "Clear search",
    exact: true,
  });
  await expect(clear).toBeVisible();

  // One glyph means one action: the pill's clear is a small trailing X on the
  // 16px step, and only the Exit circle beside the bar carries the 20px X.
  // The clear's visible box is smaller than the touch minimum, so its target
  // reaches past it into the pill's own padding.
  const marks = await page.evaluate(() => {
    const read = (selector: string) => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) return null;
      const box = element.getBoundingClientRect();
      const glyph = element.querySelector("svg")?.getBoundingClientRect();
      const after = getComputedStyle(element, "::after");
      const inset = Number.parseFloat(after.inset);
      const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      return {
        name: element.getAttribute("aria-label"),
        width: box.width,
        height: box.height,
        glyph: glyph ? glyph.width : null,
        target: box.width + (Number.isFinite(inset) ? Math.abs(inset) * 2 : 0),
        reach:
          document
            .elementFromPoint(centre.x - 18, centre.y)
            ?.closest('[data-slot="button"]')
            ?.getAttribute("aria-label") ?? null,
      };
    };
    return {
      clear: read(".phone-search-clear"),
      exit: read(".phone-search-exit"),
    };
  });
  if (!marks.clear || !marks.exit)
    throw new Error("Both search controls must be on screen");
  expect(marks.clear.name).toBe("Clear search");
  expect(marks.exit.name).toBe("Close search");
  expect(marks.clear.glyph).toBe(16);
  expect(marks.exit.glyph).toBe(20);
  expect(marks.clear.width).toBeLessThan(marks.exit.width);
  expect(marks.clear.width).toBeLessThanOrEqual(28);
  expect(marks.exit.width).toBeGreaterThanOrEqual(44);
  expect(marks.clear.target).toBeGreaterThanOrEqual(44);
  expect(marks.clear.reach).toBe("Clear search");

  await clear.click();
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await expect(searchPage).toBeVisible();
  await expect(clear).toHaveCount(0);
  // Escape leaves the page and hands focus back to the bottom-left circle.
  await page.keyboard.press("Escape");
  await expect(searchPage).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className ?? ""))
    .toContain("mobile-search-circle");
});

test("Escape closes search from a focused control", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  const searchPage = page.getByRole("dialog", { name: "Search" });
  await searchPage
    .getByRole("button", { name: "Close search", exact: true })
    .focus();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "Search" })).toBeHidden();
});

test("history navigation and explicit dismissal handle forward differently", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  const input = page.getByRole("combobox", { name: "Search" });
  await openWholeAppSearch(page, isMobile);
  await expect(input).toBeVisible();
  await page.goBack();
  await expect(input).toBeHidden();
  await page.goForward();
  await expect(input).toBeVisible();
  if (isMobile)
    await page.getByRole("button", { name: "Close search" }).click();
  else await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
  await page.goForward();
  await expect(input).toBeHidden();
});

test("rapid dismissal and reopen leaves search responsive", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  if (isMobile)
    await page.getByRole("button", { name: "Close search" }).click();
  else await page.keyboard.press("Escape");
  await openWholeAppSearch(page, isMobile);
  const input = page.getByRole("combobox", { name: "Search" });
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(input).toBeFocused();
  await input.fill("Text size");
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
});

test("phone search takes the screen, traps Tab and hands focus back", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Every phone page opens search from the same bottom-left circle.
  await page.goto("/recycle-bin");
  const circle = page.locator(".mobile-search-circle");
  await circle.click();
  const searchPage = page.getByRole("dialog", { name: "Search" });
  const input = searchPage.getByRole("combobox", { name: "Search" });
  await expect(input).toBeFocused();
  await expect(
    page.locator('.phone-search-overlay[data-phase="open"]'),
  ).toBeVisible();
  const pill = searchPage.locator(".phone-search-pill");
  await expect(pill).toBeVisible();
  // The pill reaches its full width, so the morph has finished.
  await expect
    .poll(async () =>
      pill.evaluate(
        (element) =>
          element.getBoundingClientRect().width /
          (element instanceof HTMLElement ? element.offsetWidth : 1),
      ),
    )
    .toBeGreaterThan(0.99);

  // Tab never leaves the page: the field, its own controls and the results.
  const exit = searchPage.getByRole("button", {
    name: "Close search",
    exact: true,
  });
  await input.focus();
  for (let index = 0; index < 8; index++) {
    await page.keyboard.press("Tab");
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.activeElement?.closest(".phone-search-overlay") !== null,
        ),
      )
      .toBe(true);
  }
  await exit.click();
  await expect(searchPage).toBeHidden();
  // Focus lands back on the bottom-left search circle, never on the page body,
  // once the page has finished handing it back.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className ?? ""))
    .toContain("mobile-search-circle");

  // A result opens its record and leaves search behind.
  await circle.click();
  await searchPage.getByRole("combobox", { name: "Search" }).fill("Text size");
  await searchPage.getByRole("option", { name: /Text size/ }).click();
  await expect(page).toHaveURL(/\/settings\?section=appearance/);
  await expect(searchPage).toBeHidden();
});

test("phone: the Search layers emerge and recede like the Calculator page", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/orders");
  await page.locator(".mobile-search-circle").click();
  await expect(
    page.locator('.phone-search-overlay[data-phase="open"]'),
  ).toBeVisible();

  // The motion tokens as the app's own stylesheet resolves them.
  const tokens = await page.evaluate(() => {
    const probe = document.createElement("div");
    document.body.append(probe);
    const read = (property: string, value: string) => {
      probe.style.setProperty(property, value);
      const resolved = getComputedStyle(probe).getPropertyValue(property);
      probe.style.removeProperty(property);
      return resolved;
    };
    const tokens = {
      open: read("transition-duration", "var(--duration-morph-open)"),
      exit: read("transition-duration", "var(--duration-morph-exit)"),
      surface: read("transition-timing-function", "var(--ease-surface)"),
      exitEase: read("transition-timing-function", "var(--ease-exit)"),
    };
    probe.remove();
    return tokens;
  });

  // Arriving: every layer fades and grows from its own centre on the open step.
  const opening = await page.evaluate((selectors: string[]) => {
    return selectors.map((selector) => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) throw new Error(`Missing ${selector}`);
      const style = getComputedStyle(element);
      return {
        selector,
        properties: style.transitionProperty,
        durations: style.transitionDuration,
        easings: style.transitionTimingFunction,
      };
    });
  }, PHONE_SEARCH_LAYERS);
  for (const layer of opening) {
    expect(
      transitionEntry(layer, "opacity"),
      `${layer.selector} fades in on the open curve`,
    ).toEqual({ duration: tokens.open, easing: tokens.surface });
    expect(
      transitionEntry(layer, "transform"),
      `${layer.selector} grows in on the open curve`,
    ).toEqual({ duration: tokens.open, easing: tokens.surface });
  }

  // Leaving: the exit is taken on the frame it starts, before any frame can
  // finish it, by pausing every layer's transitions in that mutation.
  const closing = await page.evaluate<SearchLayerExit[] | null, string[]>(
    (selectors) => {
      const overlay = document.querySelector<HTMLElement>(
        ".phone-search-overlay",
      );
      const exit =
        document.querySelector<HTMLButtonElement>(".phone-search-exit");
      if (!overlay || !exit) throw new Error("The Search page is not open.");
      return new Promise<SearchLayerExit[] | null>((resolve) => {
        let deadline = 0;
        const observer = new MutationObserver(() => {
          if (overlay.getAttribute("data-state") !== "closing") return;
          observer.disconnect();
          window.clearTimeout(deadline);
          const readings = selectors.map((selector): SearchLayerExit => {
            const element = document.querySelector<HTMLElement>(selector);
            if (!element) throw new Error(`Missing ${selector}`);
            // The style read settles the change, so its transitions are
            // already on the element when they are paused.
            const style = getComputedStyle(element);
            const animations = element.getAnimations();
            for (const animation of animations) animation.pause();
            for (const animation of animations) {
              const end = animation.effect?.getComputedTiming().endTime;
              if (typeof end === "number") animation.currentTime = end;
            }
            const transform = getComputedStyle(element).transform;
            const matrix = new DOMMatrixReadOnly(
              transform === "none" ? "" : transform,
            );
            const reading = {
              selector,
              properties: style.transitionProperty,
              durations: style.transitionDuration,
              easings: style.transitionTimingFunction,
              translateX: matrix.e,
              translateY: matrix.f,
              scale: matrix.a,
            };
            // Let the exit run to its end, so the page leaves the screen.
            for (const animation of animations) animation.play();
            return reading;
          });
          resolve(readings);
        });
        observer.observe(overlay, {
          attributes: true,
          attributeFilter: ["data-state"],
        });
        deadline = window.setTimeout(() => {
          observer.disconnect();
          resolve(null);
        }, 5_000);
        exit.click();
      });
    },
    PHONE_SEARCH_LAYERS,
  );
  expect(closing, "the exit is taken before it can finish").not.toBeNull();
  if (!closing) return;
  for (const layer of closing) {
    expect(
      transitionEntry(layer, "opacity"),
      `${layer.selector} fades out on the exit curve`,
    ).toEqual({ duration: tokens.exit, easing: tokens.exitEase });
    expect(
      transitionEntry(layer, "transform"),
      `${layer.selector} recedes on the exit curve`,
    ).toEqual({ duration: tokens.exit, easing: tokens.exitEase });
    expect(layer.translateX, `${layer.selector} never slides sideways`).toBe(0);
    expect(
      layer.translateY,
      `${layer.selector} settles below its own centre`,
    ).toBeGreaterThan(0);
    expect(layer.scale, `${layer.selector} recedes to 96 percent`).toBeCloseTo(
      0.96,
      2,
    );
  }
  await expect(page.locator(".phone-search-overlay")).toHaveCount(0);
});

test("wide search is a spacious command palette with a fixed search field", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide command palette only");
  await page.goto("/orders");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const palette = page.getByRole("dialog", { name: "Search" });
  const input = palette.getByRole("combobox", { name: "Search" });
  await expect(input).toBeFocused();
  const box = await palette.boundingBox();
  if (!box) throw new Error("Missing search palette");
  expect(box.width).toBeGreaterThanOrEqual(620);
  expect(box.width).toBeLessThanOrEqual(640);
  // Vertically centered in the middle of the viewport.
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing viewport");
  expect(
    Math.abs(box.y + box.height / 2 - viewport.height / 2),
  ).toBeLessThanOrEqual(2);

  // No category tabs sit between the field and the grouped results.
  await expect(palette.locator(".search-chips")).toHaveCount(0);
  await expect(
    palette.getByRole("group", { name: "Search categories" }),
  ).toHaveCount(0);
  await expect(
    palette.getByRole("group", { name: "Quick actions" }),
  ).toBeVisible();
  await expect(palette.getByRole("group", { name: "Navigate" })).toBeVisible();

  const footer = palette.locator(".command-palette-footer");
  await expect(footer.locator("kbd", { hasText: "↵" })).toBeVisible();
  await expect(
    palette.getByRole("button", { name: "Close search" }),
  ).toBeVisible();
  await expect(footer).toContainText(/\d+ results/);

  const header = palette.locator(".command-palette-header");
  const inputBox = await input.boundingBox();
  const iconBox = await palette
    .locator(".command-palette-search-icon")
    .boundingBox();
  const headerBox = await header.boundingBox();
  if (!inputBox || !iconBox || !headerBox)
    throw new Error("Missing integrated search field");
  expect(iconBox.x).toBeGreaterThanOrEqual(headerBox.x);
  expect(iconBox.x + iconBox.width).toBeLessThanOrEqual(inputBox.x);
  expect(iconBox.y).toBeGreaterThanOrEqual(headerBox.y);
  expect(iconBox.y + iconBox.height).toBeLessThanOrEqual(
    headerBox.y + headerBox.height,
  );
  await expect(palette.getByRole("group", { name: "Navigate" })).toBeVisible();
  const activeEnter = palette
    .getByRole("option")
    .first()
    .locator(".choice-option-enter");
  await expect(activeEnter).toBeVisible();
  await expect(activeEnter).toHaveText("↵");

  // The active row steps one tonal notch above the pane instead of painting
  // only a bare outline, so the keyboard row reads as a filled surface.
  const activeBg = await palette
    .getByRole("option")
    .first()
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  const idleBg = await palette
    .getByRole("option")
    .nth(1)
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(activeBg).not.toBe("rgba(0, 0, 0, 0)");
  expect(activeBg).not.toBe(idleBg);

  // The results pane scrolls vertically with no visible scrollbar rail.
  await expect(palette.locator(".search-results-pane")).toHaveCSS(
    "scrollbar-width",
    "none",
  );

  // If the viewport ends inside a row, the whole row is clipped instead of
  // leaving a sliced line of text above the footer.
  const cutRows = await palette.getByRole("option").evaluateAll((elements) => {
    const pane = document.querySelector(".search-results-pane");
    if (!pane) throw new Error("Missing search results pane");
    const paneBounds = pane.getBoundingClientRect();
    return elements
      .filter((element) => {
        const bounds = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const bottomRoom =
          Number.parseFloat(style.paddingBottom) +
          Number.parseFloat(style.borderBottomWidth);
        return (
          bounds.top < paneBounds.bottom - 1 &&
          bounds.bottom - paneBounds.bottom > bottomRoom + 1
        );
      })
      .map((element) => ({
        clipped: element.getAttribute("data-edge-clipped"),
        clipPath: getComputedStyle(element).clipPath,
      }));
  });
  for (const row of cutRows) {
    expect(row.clipped).toBe("true");
    expect(row.clipPath).not.toBe("none");
  }

  const inputTop = (await input.boundingBox())?.y;
  await input.fill("Text size");
  await expect(palette.getByRole("group", { name: "Settings" })).toBeVisible();
  await expect(
    palette.getByRole("option", { name: /Text size/ }),
  ).toBeVisible();
  expect((await input.boundingBox())?.y).toBe(inputTop);
  await input.fill("zz no such record");
  await expect(palette.getByText("No results found.")).toBeVisible();
  expect((await input.boundingBox())?.y).toBe(inputTop);
  // The footer never leaves its left half blank: an empty result set states
  // the outcome beside the keycap hints.
  await expect(footer).toContainText("No matches");

  // The clear button carries a styled tooltip, never a native title bubble.
  const clearButton = palette.getByRole("button", { name: "Clear search" });
  await expect(clearButton).not.toHaveAttribute("title");
  await clearButton.click();
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await expect(
    palette.getByRole("button", { name: "Clear search" }),
  ).toHaveCount(0);

  await palette.getByRole("button", { name: "Close search" }).click();
  await expect(palette).toBeHidden();
});

test("wide search palette keeps the header seamless above the results", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide command palette only");
  await page.goto("/orders");
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  const input = palette.getByRole("combobox", { name: "Search" });
  const header = palette.locator(".command-palette-header");
  await expect(input).toBeFocused();

  const primary = await palette.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.display = "none";
    probe.style.color = "var(--primary)";
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });

  // The command input is frameless with no inner box border, bar or shadow.
  const fieldStyle = await input.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      outlineStyle: style.outlineStyle,
      borderTopWidth: style.borderTopWidth,
      boxShadow: style.boxShadow,
    };
  });
  expect(fieldStyle.outlineStyle).toBe("none");
  expect(fieldStyle.borderTopWidth).toBe("0px");
  expect(fieldStyle.boxShadow).toBe("none");

  // No divider between input and results; the grouped results start below.
  await expect(header).toHaveCSS("border-bottom-width", "0px");
  await expect(header).toHaveCSS("box-shadow", "none");
  await expect(palette.locator(".command-palette-search-icon")).toHaveCSS(
    "color",
    primary,
  );
  await expect(palette.locator(".search-chips")).toHaveCount(0);
  const listbox = palette.getByRole("listbox", { name: "Search results" });
  await expect(listbox).toBeVisible();
  const headerBox = await header.boundingBox();
  const listboxBox = await listbox.boundingBox();
  if (!headerBox || !listboxBox) throw new Error("Missing palette geometry");
  expect(listboxBox.y).toBeGreaterThanOrEqual(
    headerBox.y + headerBox.height - 1,
  );
});

test("wide search palette moves the highlight with the keyboard", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide command palette only");
  await page.goto("/orders");
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  const input = palette.getByRole("combobox", { name: "Search" });
  await expect(input).toBeFocused();
  const options = palette.getByRole("option");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  const count = await options.count();
  expect(count).toBeGreaterThan(2);
  await input.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(options.first()).toHaveAttribute("aria-selected", "false");
  await expect(input).toHaveAttribute(
    "aria-activedescendant",
    (await options.nth(1).getAttribute("id")) ?? "",
  );
  // With an empty field, Home and End jump to the first and last option.
  await input.press("End");
  await expect(options.nth(count - 1)).toHaveAttribute("aria-selected", "true");
  await input.press("Home");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await input.press("ArrowUp");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");

  // Options stay out of the Tab order: Tab leaves the field for Close.
  for (const option of await options.all())
    await expect(option).toHaveAttribute("tabindex", "-1");
  await input.press("Tab");
  await expect(
    palette.getByRole("button", { name: "Close search", exact: true }),
  ).toBeFocused();
  await input.focus();

  // The pointer moves the single highlight instead of painting a second row.
  await options.nth(2).hover();
  await expect(options.nth(2)).toHaveAttribute("aria-selected", "true");
  await input.press("ArrowDown");
  await expect(options.nth(3)).toHaveAttribute("aria-selected", "true");
  await expect(palette.locator('[data-highlighted="true"]')).toHaveCount(1);
  await expect(palette.locator('[aria-selected="true"]')).toHaveCount(1);
  const hoveredBackground = await options
    .nth(2)
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  const plainBackground = await options
    .nth(1)
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(hoveredBackground).toBe(plainBackground);

  // With typed text, Home and End move the caret and keep the highlight.
  await input.fill("Text size");
  await expect(options.first()).toContainText("Text size");
  await input.press("Home");
  expect(
    await input.evaluate((element) =>
      element instanceof HTMLInputElement ? element.selectionStart : -1,
    ),
  ).toBe(0);
  await input.press("End");
  expect(
    await input.evaluate((element) =>
      element instanceof HTMLInputElement ? element.selectionStart : -1,
    ),
  ).toBe("Text size".length);
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await input.press("Escape");
  await expect(palette).toBeHidden();
});

test("search exposes grouped options and announces results", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  await expectNoCategoryFilter(page);
  const listbox = page.getByRole("listbox", { name: "Search results" });
  await expect(
    listbox.getByRole("group", { name: "Quick actions" }),
  ).toBeVisible();
  // Only groups sit directly in the listbox, and only a heading and
  // options sit in each group; status text and Try again stay outside.
  expect(
    await listbox.evaluate((element) =>
      Array.from(element.children).every(
        (group) =>
          group.getAttribute("role") === "group" &&
          Array.from(group.children).every((child) =>
            ["option", "presentation"].includes(
              child.getAttribute("role") ?? "",
            ),
          ),
      ),
    ),
  ).toBe(true);
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("zz no such record");
  await expect(
    page.getByRole("status").filter({ hasText: "No results found." }),
  ).toBeVisible();
});

test("search retry returns focus to the search field", async ({
  page,
  isMobile,
}) => {
  await page.route("**/api/search?**", (route) => route.abort());
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("ORD retry");
  const retry = page.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  await expect(
    page.getByRole("listbox", { name: "Search results" }).getByRole("button", {
      name: "Try again",
    }),
  ).toHaveCount(0);
  await retry.click();
  await expect(input).toBeFocused();
});

test("wide search footer states the outcome in loading, error and empty", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide command palette only");
  await page.goto("/orders");
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  const input = palette.getByRole("combobox", { name: "Search" });
  const footer = palette.locator(".command-palette-footer");
  await expect(input).toBeFocused();

  // Loading: the footer mirrors the pane's Searching… instead of going blank.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/search?**", async (route) => {
    await gate;
    await route.continue();
  });
  await input.fill("ORD loading");
  await expect(footer).toContainText("Searching…");
  release();

  // Error: the footer states the outage next to the Try again action.
  await page.unroute("**/api/search?**");
  await page.route("**/api/search?**", (route) => route.abort());
  await input.fill("ORD retry");
  await expect(
    palette.getByRole("button", { name: "Try again" }),
  ).toBeVisible();
  await expect(footer).toContainText("Search unavailable");

  // Empty: the footer states the outcome next to the keycap hints.
  await page.unroute("**/api/search?**");
  await input.fill("zz no such record");
  await expect(palette.getByText("No results found.")).toBeVisible();
  await expect(footer).toContainText("No matches");
});

test("wide search returns focus to the trigger after Escape and Close", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide command palette only");
  await page.goto("/orders");
  const trigger = page.getByRole("button", { name: "Search", exact: true });
  const palette = page.getByRole("dialog", { name: "Search" });
  await trigger.click();
  await expect(palette.getByRole("combobox", { name: "Search" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await palette.getByRole("button", { name: "Close search" }).click();
  await expect(palette).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("wide search uses the shared dialog scrim and blur", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide command palette only");
  await page.goto("/orders");
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  await expect(palette.getByRole("combobox", { name: "Search" })).toBeFocused();
  await expect(page.locator(".page-launcher-overlay")).toHaveCount(0);
  const close = palette.getByRole("button", { name: "Close search" });
  const closeBox = await close.boundingBox();
  expect(closeBox?.height ?? 0).toBeGreaterThanOrEqual(31.5);
});

test("search keeps the typed query across the phone and wide breakpoint", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Resizes a wide window down to phone width");
  await page.goto("/orders");
  await page.keyboard.press("ControlOrMeta+k");
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("Text size");
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
  await page.setViewportSize({ width: 600, height: 900 });
  await expect(page.locator(".phone-search-overlay")).toBeVisible();
  await expect(input).toHaveValue("Text size");
  await expectNoCategoryFilter(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
  await expect(input).toHaveValue("Text size");
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
});

test("search results stay usable at 150% text on a short window", async ({
  page,
  isMobile,
}) => {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing viewport");
  if (!isMobile) await page.setViewportSize({ width: 1024, height: 560 });
  await page.goto("/orders");
  await page.evaluate(() =>
    document.documentElement.style.setProperty("--text-scale", "1.5"),
  );
  await openWholeAppSearch(page, isMobile);
  const input = page.getByRole("combobox", { name: "Search" });
  await expect(input).toBeFocused();
  const first = page.getByRole("option").first();
  await expect(first).toBeVisible();
  const listbox = page.getByRole("listbox", { name: "Search results" });
  const pane = page.locator(".search-results-pane");
  const paneBox = await pane.boundingBox();
  expect(paneBox?.height ?? 0).toBeGreaterThan(40);
  expect((await listbox.boundingBox())?.height ?? 0).toBeGreaterThan(40);
  await first.scrollIntoViewIfNeeded();
  await expect(first).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  if (!isMobile) {
    const kbd = page.locator(".command-palette-footer kbd").first();
    await kbd.scrollIntoViewIfNeeded();
    expect(
      await kbd.evaluate(
        (element) => element.scrollHeight <= element.clientHeight + 1,
      ),
    ).toBe(true);
  }
});

test("search palette stays inside a narrow wide window", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide command palette only");
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto("/orders");
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  await expect(palette.getByRole("combobox", { name: "Search" })).toBeFocused();
  const box = await palette.boundingBox();
  if (!box) throw new Error("Missing search palette");
  expect(box.x).toBeGreaterThanOrEqual(16 - 1);
  expect(box.x + box.width).toBeLessThanOrEqual(800 - 16 + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(600);
  await expect(palette.locator(".search-chips")).toHaveCount(0);
  await expect(
    palette.getByRole("listbox", { name: "Search results" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("phone search shows grouped results with no category filter", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone search only");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  await page.locator(".mobile-search-circle").click();
  const searchPage = page.getByRole("dialog", { name: "Search" });
  const input = searchPage.getByRole("combobox", { name: "Search" });
  await expect(input).toBeFocused();
  await expectNoCategoryFilter(page);
  // A touch open must not paint its first quick action as chosen.
  const panel = page.locator(".phone-search-results");
  await expect(panel.locator('[data-highlighted="true"]')).toHaveCount(0);
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing viewport");
  const panelBox = await panel.boundingBox();
  if (!panelBox) throw new Error("Missing search results");
  expect(panelBox.x).toBeGreaterThanOrEqual(0);
  expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(viewport.width);
  const listbox = searchPage.getByRole("listbox", { name: "Search results" });
  await expect(
    listbox.getByRole("group", { name: "Quick actions" }),
  ).toBeVisible();
  await expect(listbox.getByRole("group", { name: "Navigate" })).toBeVisible();
  // Typing searches every category and groups the hits under their headings.
  await input.fill("Text size");
  await expect(listbox.getByRole("group", { name: "Settings" })).toBeVisible();
  await expect(
    searchPage.getByRole("option", { name: /Text size/ }),
  ).toBeVisible();
  await expect(page.locator(".command-palette-footer")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(searchPage).toBeHidden();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("empty search shows no results and no Clear filter action", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("zz no such record");
  await expect(page.locator(".search-empty-icon")).toBeVisible();
  await expect(page.getByText("No results found.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Clear filter", exact: true }),
  ).toHaveCount(0);
  await expect(input).toBeFocused();
});
