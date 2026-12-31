import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/**
 * Opens the whole-app search. Wide keeps its sidebar trigger. Phone opens the
 * navigation menu and taps its bottom-bar Search capsule.
 */
async function openWholeAppSearch(page: Page, isMobile: boolean) {
  if (!isMobile) {
    const trigger = page.getByRole("button", { name: "Search", exact: true });
    await trigger.click();
    await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
  } else {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    await expect(drawer).toBeVisible();
    await drawer
      .locator(".shell-drawer-bottom")
      .getByRole("button", { name: "Search", exact: true })
      .click();
    await expect(drawer).toBeHidden();
    const searchPage = page.getByRole("dialog", { name: "Search" });
    await expect(
      searchPage.getByRole("combobox", { name: "Search" }),
    ).toBeFocused();
  }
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

test("search shows grouped results and quick actions", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  const listbox = page.getByRole("listbox", { name: "Search results" });
  await expect(
    listbox.getByRole("group", { name: "Quick actions" }),
  ).toBeVisible();
  await expect(page.getByRole("option", { name: /New order/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /^Home/ })).toHaveCount(0);
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("color recipes");
  await expect(listbox.getByRole("group", { name: "Navigate" })).toBeVisible();
  await expect(
    page.getByRole("option", { name: /Open Color recipes/ }),
  ).toBeVisible();
  await input.fill("Text size");
  await expect(listbox.getByRole("group", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
});

test("job work search offers its quick actions and finds a sent record", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  // Quick actions and page shortcuts show before anything is typed.
  await expect(
    page.getByRole("option", { name: /New job work challan/ }),
  ).toBeVisible();
  // A sent record is a job_work hit from the server, not only a catalog row.
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("JW1-1");
  const send = page.getByRole("option", { name: /JW1-1/ }).first();
  await expect(send).toBeVisible();
  await expect(send).toContainText("Surat Dye Works");
  await expect(
    page
      .getByRole("listbox", { name: "Search results" })
      .getByRole("group", { name: "Job work" }),
  ).toBeVisible();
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

  // The Search page's bar keeps the floating controls' resting bottom line and
  // rides the keyboard up with one small gap above it.
  await openWholeAppSearch(page, true);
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

  await openWholeAppSearch(page, true);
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

test("phone search fits 320px with its field and Close side by side", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/orders");
  await openWholeAppSearch(page, true);
  const searchPage = page.getByRole("dialog", { name: "Search" });
  const input = searchPage.getByRole("combobox", { name: "Search" });
  await expect(input).toBeFocused();
  const bar = searchPage.locator(".phone-search-bar");
  const pill = bar.locator('[data-phone-search-pill="true"]');
  const close = bar.getByRole("button", {
    name: "Close search",
    exact: true,
  });
  const pillBox = await pill.boundingBox();
  const closeBox = await close.boundingBox();
  if (!pillBox || !closeBox) throw new Error("Missing search geometry");
  expect(pillBox.x).toBeGreaterThanOrEqual(0);
  expect(pillBox.x + pillBox.width).toBeLessThan(closeBox.x);
  expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(320);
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

test("the search shortcut closes the phone drawer and opens search", async ({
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
  await expect(drawer).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(drawer).toBeHidden();
  const searchPage = page.getByRole("dialog", { name: "Search" });
  await expect(searchPage).toBeVisible();
  await expect(
    searchPage.getByRole("combobox", { name: "Search" }),
  ).toBeFocused();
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

  await clear.click();
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await expect(searchPage).toBeVisible();
  await expect(clear).toHaveCount(0);
  // Escape leaves the page and hands focus back to the Menu circle.
  await page.keyboard.press("Escape");
  await expect(searchPage).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className ?? ""))
    .toContain("mobile-nav-trigger");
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
  // Phone opens Search from the menu's bottom bar; there is no floating Search circle.
  await page.goto("/recycle-bin");
  await expect(page.locator(".mobile-search-circle")).toHaveCount(0);
  await openWholeAppSearch(page, true);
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
  // Focus lands back on the Menu circle, never on the page body,
  // once the page has finished handing it back.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className ?? ""))
    .toContain("mobile-nav-trigger");

  // A result opens its record and leaves search behind.
  await openWholeAppSearch(page, true);
  await searchPage.getByRole("combobox", { name: "Search" }).fill("Text size");
  await searchPage.getByRole("option", { name: /Text size/ }).click();
  await expect(page).toHaveURL(/\/settings\?section=appearance/);
  await expect(searchPage).toBeHidden();
});

test("the wide command palette keeps its field in place while results change", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide command palette only");
  await page.goto("/orders");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const palette = page.getByRole("dialog", { name: "Search" });
  const input = palette.getByRole("combobox", { name: "Search" });
  await expect(input).toBeFocused();
  await expect(palette).toBeInViewport({ ratio: 1 });
  await expect(
    palette.getByRole("group", { name: "Quick actions" }),
  ).toBeVisible();
  const footer = palette.locator(".command-palette-footer");
  await expect(footer).toContainText(/\d+ results/);

  const inputTop = (await input.boundingBox())?.y;
  await input.fill("color recipes");
  await expect(palette.getByRole("group", { name: "Navigate" })).toBeVisible();
  await expect(
    palette.getByRole("option", { name: /Open Color recipes/ }),
  ).toBeVisible();
  expect((await input.boundingBox())?.y).toBe(inputTop);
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

  const clearButton = palette.getByRole("button", { name: "Clear search" });
  await clearButton.click();
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await expect(
    palette.getByRole("button", { name: "Clear search" }),
  ).toHaveCount(0);

  await palette.getByRole("button", { name: "Close search" }).click();
  await expect(palette).toBeHidden();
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
  await options.nth(1).hover();
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await input.press("ArrowDown");
  await expect(options.nth(2)).toHaveAttribute("aria-selected", "true");
  await expect(palette.locator('[data-highlighted="true"]')).toHaveCount(1);
  await expect(palette.locator('[aria-selected="true"]')).toHaveCount(1);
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
  await expect(
    palette.getByRole("listbox", { name: "Search results" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("an empty search says so and keeps the field focused", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("zz no such record");
  await expect(page.getByText("No results found.")).toBeVisible();
  await expect(input).toBeFocused();
});
