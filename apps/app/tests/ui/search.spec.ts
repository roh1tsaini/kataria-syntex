import type { Locator, Page } from "@playwright/test";
import { expect, receiptRows, test } from "./fixtures/app";
import { createDemoApi } from "../../scripts/demo/api";

/**
 * Opens the whole-app search. Wide keeps its sidebar trigger. Phone taps the
 * bottom-left circle, which searches the whole app on a page without a list,
 * and opens the navigation drawer's own Search row on a list page, where that
 * circle filters the register instead.
 */
async function openWholeAppSearch(page: Page, isMobile: boolean) {
  if (!isMobile) {
    await page.getByRole("button", { name: "Search", exact: true }).click();
    return;
  }
  const circle = page.locator(".mobile-search-circle");
  if ((await circle.getAttribute("aria-label")) === "Search") {
    await circle.click();
  } else {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Main navigation" })
      .locator("button.shell-search-trigger")
      .click();
  }
  await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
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

test("search shows categories and quick actions", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  await openWholeAppSearch(page, isMobile);
  for (const name of [
    "All",
    "Orders",
    "Receipts",
    "Job work",
    "Packing",
    "Challans",
    "Color recipes",
    "Masters",
    "Settings",
  ]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByText("Quick actions", { exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: /New order/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /^Home/ })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Search" }).fill("Text size");
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
});

async function seedPackingRecord(
  demoApi: ReturnType<typeof createDemoApi>,
): Promise<{ id: string; boxNo: string }> {
  const headers = {
    "Content-Type": "application/json",
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  };
  const stock = await demoApi.request(
    "http://localhost/api/packing/stock?company=demo-company",
  );
  const source = ((await stock.json()) as { stock: { id: string }[] }).stock[0];
  if (!source) throw new Error("Missing demo stock");
  const saved = await demoApi.request("http://localhost/api/packing", {
    method: "POST",
    headers,
    body: JSON.stringify({
      revision: null,
      reason: "",
      fields: {
        companyId: "demo-company",
        sourceBatchId: source.id,
        date: "2026-11-26",
        lotNo: "KS-UI-SEARCH",
        colorId: null,
        colorLabel: "Sunrise Orange",
        denier: "150D/48",
        tubeTareId: null,
        tubeTareLabel: "",
        tubeGrams: 0,
        boxTareId: null,
        boxTareLabel: "",
        boxGrams: 0,
        remarks: "",
        boxes: [
          {
            key: crypto.randomUUID(),
            boxNo: "",
            unit: "kg",
            gross: "12",
            cones: "12",
            manualLess: false,
            less: "",
            isReject: false,
            rejectNote: "",
          },
        ],
      },
    }),
  });
  if (saved.status !== 201) throw new Error("Could not seed packing");
  const { id } = (await saved.json()) as { id: string };
  const detail = await demoApi.request(
    `http://localhost/api/packing/${id}?company=demo-company`,
  );
  const record = (await detail.json()) as {
    record: { boxes: { boxNo: string }[] };
  };
  return { id, boxNo: record.record.boxes[0]?.boxNo ?? "" };
}

test("search finds a packed box and opens the packing record", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const packed = await seedPackingRecord(demoApi);
  await page.goto("/raw-material");
  await openWholeAppSearch(page, isMobile);
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill(packed.boxNo);
  const hit = page.getByRole("option", {
    name: new RegExp(packed.boxNo, "i"),
  });
  await expect(hit.first()).toBeVisible();

  // Each register chip keeps only its own records for the same words.
  await page
    .getByRole("button", { name: "Color recipes", exact: true })
    .click();
  await expect(page.getByText("No results found.")).toBeVisible();
  await page.getByRole("button", { name: "Packing", exact: true }).click();
  await expect(hit.first()).toBeVisible();

  await hit.first().click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/packing" &&
      url.searchParams.get("task") === `view:${packed.id}`,
  );
  await expect(page.locator('[data-work-page="packing-detail"]')).toBeVisible();
});

test("search filters settings and opens the first typed result with Enter", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  await openWholeAppSearch(page, isMobile);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
  const input = page.getByRole("combobox", { name: "Search" });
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
    await page.goto("/devices");
    const circle = page.locator(".mobile-search-circle");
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
    await expect(pill).toBeVisible();
    const pillBox = await pill.boundingBox();
    const barBox = await bar.boundingBox();
    const exit = page.getByRole("button", { name: "Exit search" });
    const exitBox = await exit.boundingBox();
    if (!pillBox || !barBox || !exitBox)
      throw new Error("Missing search geometry");
    // The bar takes the circle's own left edge, 44px line and bottom edge, so
    // opening is a pure horizontal morph with nothing jumping under the thumb.
    expect(Math.abs(barBox.x - circleBox.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(barBox.y - circleBox.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(barBox.height - circleBox.height)).toBeLessThanOrEqual(2);
    expect(Math.abs(pillBox.x - barBox.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(pillBox.height - barBox.height)).toBeLessThanOrEqual(2);
    // The X is detached from the pill and keeps the circle's own size.
    await expect(pill.getByRole("button", { name: "Exit search" })).toHaveCount(
      0,
    );
    expect(Math.abs(exitBox.width - circleBox.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(exitBox.height - circleBox.height)).toBeLessThanOrEqual(2);
    expect(
      Math.abs(exitBox.x - (barBox.x + barBox.width - exitBox.width)),
    ).toBeLessThanOrEqual(2);
    expect(Math.abs(exitBox.y - barBox.y)).toBeLessThanOrEqual(2);
    expect(exitBox.x).toBeGreaterThan(pillBox.x + pillBox.width);
    // Results fill from the top edge down to just above the floating bar.
    const results = await page.locator(".phone-search-results").boundingBox();
    if (!results) throw new Error("Missing search results");
    expect(results.y + results.height).toBeLessThanOrEqual(barBox.y + 1);
    expect(results.x).toBeGreaterThanOrEqual(0);
    expect(results.x + results.width).toBeLessThanOrEqual(width);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await exit.click();
    await expect(pill).toBeHidden();
    // Focus returns to the shell's circle row, never to the page body.
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.activeElement?.className.includes("mobile-shell-circle") ??
            false,
        ),
      )
      .toBe(true);
  }
});

test("phone bottom search bars ride above the keyboard", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.setViewportSize({ width: 390, height: 844 });
  // The tokens live in the app's own stylesheet, so the page has to be on it
  // before a probe can resolve them.
  await page.goto("/raw-material");
  const gap = await lengthPx(page, "var(--space-3)");
  const resting = await lengthPx(
    page,
    "calc(var(--space-group) + var(--safe-area-inset-bottom) + (var(--control-h-lg) - var(--control-h)) / 2)",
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

  // A register's own bar shares the circle's resting bottom line and rides the
  // keyboard up with one small gap above it.
  const circle = page.locator(".mobile-search-circle");
  await expect(circle).toHaveAttribute(
    "aria-label",
    "Search raw material entries",
  );
  await circle.click();
  const pageBar = page.locator(".phone-page-search-bar");
  await expect(pageBar).toBeVisible();
  expect(Math.abs((await bottomInset(pageBar)) - resting)).toBeLessThanOrEqual(
    1,
  );
  await raiseKeyboard();
  await expect
    .poll(() => bottomInset(pageBar))
    .toBeGreaterThanOrEqual(260 + gap - 1);
  expect(await bottomInset(pageBar)).toBeLessThanOrEqual(260 + gap + 1);
  await page.getByRole("button", { name: "Cancel search" }).click();
  await expect(pageBar).toBeHidden();
  await dropKeyboard();

  // The whole-app bar is the same slot and moves the same way.
  await page.goto("/devices");
  await circle.click();
  const appBar = page.locator(".phone-search-bar");
  await expect(appBar).toBeVisible();
  expect(Math.abs((await bottomInset(appBar)) - resting)).toBeLessThanOrEqual(
    1,
  );
  await raiseKeyboard();
  await expect
    .poll(() => bottomInset(appBar))
    .toBeGreaterThanOrEqual(260 + gap - 1);
  expect(await bottomInset(appBar)).toBeLessThanOrEqual(260 + gap + 1);
  await dropKeyboard();
  await page.getByRole("button", { name: "Exit search" }).click();
  await expect(appBar).toBeHidden();
});

test("phone bottom-left circle filters the register and folds back on Cancel", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/raw-material");
  const rows = receiptRows(page);
  await expect(rows.first()).toBeVisible();
  const seeded = await rows.count();
  const circle = page.locator(".mobile-search-circle");
  await expect(circle).toHaveAttribute(
    "aria-label",
    "Search raw material entries",
  );
  await circle.click();
  const bar = page.locator(".phone-page-search-bar");
  await expect(bar).toBeVisible();
  const input = page.getByRole("searchbox", {
    name: "Search raw material entries",
  });
  await expect(input).toBeFocused();
  const exit = page.getByRole("button", { name: "Cancel search" });
  const circleBox = await circle.boundingBox();
  const barBox = await bar.boundingBox();
  const exitBox = await exit.boundingBox();
  if (!circleBox || !barBox || !exitBox)
    throw new Error("Missing page search geometry");
  // The bar keeps the circle's left edge, 44px line and bottom line, and its
  // detached X keeps the circle's own size at the far end.
  expect(Math.abs(barBox.x - circleBox.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(barBox.y - circleBox.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(barBox.height - circleBox.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(exitBox.width - circleBox.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(exitBox.height - circleBox.height)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(exitBox.x - (barBox.x + barBox.width - exitBox.width)),
  ).toBeLessThanOrEqual(1);
  expect(Math.abs(exitBox.y - barBox.y)).toBeLessThanOrEqual(1);
  // The circle hands its slot to the bar instead of sitting beside it.
  await expect(circle).toHaveCSS("opacity", "0");

  // Typing filters the list live, with no further tap.
  await input.fill("KS-1048");
  await expect(rows.filter({ hasNotText: "KS-1048" })).toHaveCount(0);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("KS-1048");

  // Enter dismisses the keyboard and keeps a filter that found something.
  await input.press("Enter");
  await expect(input).not.toBeFocused();
  await expect(bar).toHaveAttribute("data-phase", "open");
  await expect(rows).toHaveCount(1);

  // The detached X clears the filter and folds the bar back into the circle.
  await exit.click();
  await expect(bar).toBeHidden();
  await expect(circle).toHaveCSS("opacity", "1");
  await expect(circle).toBeFocused();
  await expect(rows).toHaveCount(seeded);
});

test("Escape closes search from a category chip", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  await openWholeAppSearch(page, isMobile);
  await page.getByRole("button", { name: "Settings", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "Search" })).toBeHidden();
});

test("history navigation and explicit dismissal handle forward differently", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const input = page.getByRole("combobox", { name: "Search" });
  await openWholeAppSearch(page, isMobile);
  await expect(input).toBeVisible();
  await page.goBack();
  await expect(input).toBeHidden();
  await page.goForward();
  await expect(input).toBeVisible();
  if (isMobile) await page.getByRole("button", { name: "Exit search" }).click();
  else await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
  await page.goForward();
  await expect(input).toBeHidden();
});

test("rapid dismissal and reopen leaves search responsive", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  await openWholeAppSearch(page, isMobile);
  if (isMobile) await page.getByRole("button", { name: "Exit search" }).click();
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

test("phone search scrim and focus behavior", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Phone controls only");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // A page without a list hands its bottom-left circle to the whole-app
  // search, so the circle itself is the trigger and the focus return target.
  await page.goto("/devices");
  const circle = page.locator(".mobile-search-circle");
  await circle.click();
  const dialog = page.getByRole("dialog", { name: "Search" });
  await expect(
    dialog
      .locator(".phone-search-bar")
      .getByRole("combobox", { name: "Search" }),
  ).toBeVisible();
  await expect(
    dialog
      .locator(".phone-search-bar")
      .getByRole("button", { name: "Exit search" }),
  ).toBeVisible();
  await expect(
    page.locator('.phone-search-overlay[data-phase="open"]'),
  ).toBeVisible();
  const pill = dialog.locator(".phone-search-pill");
  await expect(pill).toBeVisible();
  await expect
    .poll(async () =>
      pill.evaluate(
        (element) =>
          element.getBoundingClientRect().width /
          (element instanceof HTMLElement ? element.offsetWidth : 1),
      ),
    )
    .toBeGreaterThan(0.99);
  expect(
    await pill.evaluate(
      (element) =>
        element.getBoundingClientRect().width /
        (element instanceof HTMLElement ? element.offsetWidth : 1),
    ),
  ).toBeGreaterThan(0.99);
  await expect(page.locator(".phone-search-backdrop")).toHaveCSS(
    "backdrop-filter",
    "none",
  );
  await page
    .getByRole("button", { name: "Close search" })
    .click({ position: { x: 2, y: 600 } });
  await expect(dialog).toBeHidden();
  // Focus lands back on the shell's circle row, never on the page body, once
  // the dialog has finished handing it back.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className ?? ""))
    .toContain("mobile-shell-circle");
  await circle.click();
  await page.getByRole("combobox", { name: "Search" }).fill("Text size");
  await page.getByRole("option", { name: /Text size/ }).click();
  await expect(page).toHaveURL(/\/settings\?section=appearance/);
  await expect(circle).not.toBeFocused();
});

const SEARCH_CHIPS = [
  "All",
  "Orders",
  "Receipts",
  "Job work",
  "Packing",
  "Challans",
  "Color recipes",
  "Masters",
  "Settings",
];

test("wide search is a spacious command palette with a fixed search field", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide command palette only");
  await page.goto("/raw-material");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const palette = page.getByRole("dialog", { name: "Search" });
  const input = palette.getByRole("combobox", { name: "Search" });
  await expect(input).toBeFocused();
  const box = await palette.boundingBox();
  if (!box) throw new Error("Missing search palette");
  expect(box.width).toBeGreaterThanOrEqual(640);
  expect(box.width).toBeLessThanOrEqual(680);
  // Anchored toward the upper middle, not vertically centred.
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing viewport");
  expect(box.y).toBeLessThan(viewport.height * 0.25);

  const chips = palette.locator(".search-chips");
  const touchMin = await page.evaluate(() =>
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--touch-min",
      ),
    ),
  );
  for (const name of SEARCH_CHIPS) {
    const chip = chips.getByRole("button", { name, exact: true });
    await expect(chip).toBeVisible();
    const chipBox = await chip.boundingBox();
    if (!chipBox) throw new Error(`Missing ${name} chip`);
    expect(chipBox.x).toBeGreaterThanOrEqual(box.x);
    expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(box.x + box.width);
    // A short label such as All still fills the touch minimum.
    expect(chipBox.width).toBeGreaterThanOrEqual(touchMin);
    expect(chipBox.height).toBeGreaterThanOrEqual(touchMin);
  }
  expect(
    await chips.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);

  const footer = palette.locator(".command-palette-footer");
  for (const key of ["Enter", "Esc"])
    await expect(footer.locator("kbd", { hasText: key })).toBeVisible();
  await expect(footer).toContainText("Search by order, challan");

  const inputTop = (await input.boundingBox())?.y;
  await input.fill("Text size");
  await expect(
    palette.getByRole("option", { name: /Text size/ }),
  ).toBeVisible();
  expect((await input.boundingBox())?.y).toBe(inputTop);
  await input.fill("zz no such record");
  await expect(palette.getByText("No results found.")).toBeVisible();
  expect((await input.boundingBox())?.y).toBe(inputTop);

  await palette.getByRole("button", { name: "Clear search" }).click();
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await expect(
    palette.getByRole("button", { name: "Clear search" }),
  ).toHaveCount(0);

  await palette.getByRole("button", { name: "Close search" }).click();
  await expect(palette).toBeHidden();
});

test("wide search palette shows keyboard focus on the header, not the field", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide command palette only");
  await page.goto("/raw-material");
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  const input = palette.getByRole("combobox", { name: "Search" });
  const header = palette.locator(".command-palette-header");
  await expect(input).toBeFocused();

  // The field stays frameless while focused: no outline box of its own.
  const fieldOutline = await input.evaluate((element) => {
    const style = getComputedStyle(element);
    return { style: style.outlineStyle, width: style.outlineWidth };
  });
  expect(fieldOutline.style).toBe("none");
  expect(fieldOutline.width).toBe("0px");

  // The header row carries the accent instead. Its bottom divider takes the
  // skin's own ring colour and paints a crisp inner hairline edge to edge,
  // so the cue never collides with the palette's rounded corner.
  const [ring, border] = await palette.evaluate(() => {
    const resolve = (token: string) => {
      const probe = document.createElement("div");
      probe.style.display = "none";
      probe.style.color = `var(${token})`;
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    };
    return [resolve("--ring"), resolve("--border")];
  });
  await expect(header).toHaveCSS("border-bottom-color", ring);
  expect(
    await header.evaluate((element) => getComputedStyle(element).boxShadow),
  ).not.toBe("none");

  // Moving focus to a category chip clears the accent from the header.
  await input.press("Tab");
  await expect(
    palette.getByRole("button", { name: "All", exact: true }),
  ).toBeFocused();
  await expect(header).toHaveCSS("box-shadow", "none");
  await expect(header).toHaveCSS("border-bottom-color", border);
});

test("wide search palette moves the highlight with the keyboard", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide command palette only");
  await page.goto("/raw-material");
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

  // Options stay out of the Tab order: Tab leaves the field for the chips.
  for (const option of await options.all())
    await expect(option).toHaveAttribute("tabindex", "-1");
  await input.press("Tab");
  await expect(
    palette.getByRole("button", { name: "All", exact: true }),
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
  await page.goto("/raw-material");
  await openWholeAppSearch(page, isMobile);
  const chips = page.getByRole("group", { name: "Search categories" });
  await expect(chips).toBeVisible();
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
  await page.goto("/raw-material");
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

test("wide search returns focus to the trigger after Escape and Close", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide command palette only");
  await page.goto("/raw-material");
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
  await page.goto("/raw-material");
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
  await page.goto("/raw-material");
  await page.keyboard.press("ControlOrMeta+k");
  const input = page.getByRole("combobox", { name: "Search" });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await input.fill("Text size");
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
  await page.setViewportSize({ width: 600, height: 900 });
  await expect(page.locator(".phone-search-overlay")).toBeVisible();
  await expect(input).toHaveValue("Text size");
  await expect(
    page.getByRole("button", { name: "Settings", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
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
  await page.goto("/raw-material");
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
  await page.goto("/raw-material");
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  await expect(palette.getByRole("combobox", { name: "Search" })).toBeFocused();
  const box = await palette.boundingBox();
  if (!box) throw new Error("Missing search palette");
  expect(box.x).toBeGreaterThanOrEqual(16 - 1);
  expect(box.x + box.width).toBeLessThanOrEqual(800 - 16 + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(600);
  for (const name of SEARCH_CHIPS)
    await expect(
      palette.getByRole("button", { name, exact: true }),
    ).toBeInViewport({ ratio: 1 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("phone search filters scroll inside the results panel without page overflow", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone search only");
  await page.goto("/raw-material");
  await openWholeAppSearch(page, isMobile);
  const panel = page.locator(".phone-search-results");
  await expect(panel).toBeVisible();
  // A touch open must not paint its first quick action as chosen.
  await expect(panel.locator('[data-highlighted="true"]')).toHaveCount(0);
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing viewport");
  const panelBox = await panel.boundingBox();
  if (!panelBox) throw new Error("Missing search results");
  expect(panelBox.x).toBeGreaterThanOrEqual(0);
  expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(viewport.width);
  // Chips wrap onto another row instead of scrolling, so no label is ever cut
  // off mid-word and every chip fills the touch minimum.
  const chipsRow = panel.locator(".search-chips");
  expect(
    await chipsRow.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  const touchMin = await page.evaluate(() =>
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--touch-min",
      ),
    ),
  );
  expect(
    await chipsRow.evaluate(
      (element, minimum) =>
        Array.from(element.querySelectorAll("button")).filter(
          (chip) =>
            chip.scrollWidth > chip.clientWidth + 1 ||
            chip.getBoundingClientRect().width < minimum,
        ).length,
      touchMin,
    ),
  ).toBe(0);
  const settings = panel.getByRole("button", { name: "Settings", exact: true });
  await settings.scrollIntoViewIfNeeded();
  await expect(settings).toBeInViewport({ ratio: 1 });
  await settings.click();
  await expect(settings).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
  await expect(page.locator(".command-palette-footer")).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
