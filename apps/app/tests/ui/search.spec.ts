import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import { createDemoApi } from "../../scripts/demo/api";

/** Opens the phone Search filter sheet from the row's Filter circle. */
async function openPhoneFilterSheet(page: Page) {
  const searchPage = page.getByRole("dialog", { name: "Search" });
  await searchPage.locator(".search-filter-trigger").click();
  const sheet = page.getByRole("dialog", { name: "Search filters" });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Picks one scope in the phone filter sheet and waits for it to close. */
async function pickPhoneFilter(page: Page, label: string) {
  const sheet = await openPhoneFilterSheet(page);
  await sheet.getByRole("radio", { name: label, exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(
    page
      .getByRole("dialog", { name: "Search" })
      .getByRole("combobox", { name: "Search" }),
  ).toBeFocused();
}

/** The phone Search page states its scope on the Filter circle and one chip. */
async function expectPhoneActiveFilter(page: Page, label: string | null) {
  const searchPage = page.getByRole("dialog", { name: "Search" });
  const trigger = searchPage.locator(".search-filter-trigger");
  await expect(searchPage.locator(".search-chips")).toHaveCount(0);
  if (label === null) {
    await expect(trigger).toHaveAttribute("aria-label", "Filters");
    await expect(trigger).not.toHaveAttribute("data-active", "true");
    await expect(trigger.locator(".mobile-filter-badge")).toHaveCount(0);
    await expect(searchPage.locator(".search-active-filter")).toHaveCount(0);
    return;
  }
  await expect(trigger).toHaveAttribute(
    "aria-label",
    `Filters, ${label} active`,
  );
  await expect(trigger).toHaveAttribute("data-active", "true");
  await expect(trigger.locator(".mobile-filter-badge")).toHaveText("1");
  const chip = searchPage.getByRole("button", {
    name: `Remove ${label} filter`,
    exact: true,
  });
  await expect(chip).toBeVisible();
  await expect(chip).toContainText(label);
}

/**
 * Opens the whole-app search. Wide keeps its sidebar trigger. Phone taps the
 * bottom-left circle, which always opens the dedicated Search page; that page
 * starts on the workspace route's own scope, so a generic search test picks
 * All in the filter sheet first. Screens without a register Filter control
 * omit the Filter circle, so any route-seeded scope clears from its chip.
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
    return;
  }
  await page.locator(".mobile-search-circle").click();
  const searchPage = page.getByRole("dialog", { name: "Search" });
  const trigger = searchPage.locator(".search-filter-trigger");
  if ((await trigger.count()) === 0) {
    const chip = searchPage.locator(".search-active-filter-chip");
    if ((await chip.count()) > 0) await chip.click();
    await expect(searchPage.locator(".search-active-filter")).toHaveCount(0);
  } else {
    if ((await trigger.getAttribute("aria-label")) !== "Filters") {
      await pickPhoneFilter(page, "All");
    }
    await expectPhoneActiveFilter(page, null);
  }
  // The sheet returns focus straight to the field, so the page stays ready to
  // type instead of dropping the soft keyboard.
  await expect(
    searchPage.getByRole("combobox", { name: "Search" }),
  ).toBeFocused();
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
  ".search-filter-trigger",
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

test("search shows categories and quick actions", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  const categories = [
    "All",
    "Orders",
    "Packing",
    "Job work",
    "Challans",
    "Match & Analysis",
    "Masters",
    "Settings",
  ];
  if (isMobile) {
    // Phone keeps its scopes in the filter sheet, never in an inline chip wall.
    await expect(page.locator(".search-chips")).toHaveCount(0);
    const sheet = await openPhoneFilterSheet(page);
    for (const name of categories) {
      await expect(
        sheet.getByRole("radio", { name, exact: true }),
      ).toBeVisible();
    }
    await expect(
      sheet.getByRole("radio", { name: "Color recipes", exact: true }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(page.getByRole("combobox", { name: "Search" })).toBeFocused();
  } else {
    for (const name of categories) {
      await expect(
        page.getByRole("button", { name, exact: true }),
      ).toBeVisible();
    }
    // Color recipes has no search-result category chip of its own; the page
    // shortcut stays in the catalog.
    await expect(
      page.getByRole("button", { name: "Color recipes", exact: true }),
    ).toHaveCount(0);
  }
  await expect(page.getByText("Quick actions", { exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: /New order/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /^Home/ })).toHaveCount(0);
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("color recipes");
  await expect(
    page.getByRole("option", { name: /Open Color recipes/ }),
  ).toBeVisible();
  await input.fill("Text size");
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
});

test("job work search offers its quick actions and finds sent and received records", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  if (isMobile) {
    await pickPhoneFilter(page, "Job work");
    await expectPhoneActiveFilter(page, "Job work");
  } else {
    const chip = page.getByRole("button", { name: "Job work", exact: true });
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
  }
  // The filter's own quick actions come before anything is typed.
  await expect(
    page.getByRole("option", { name: /New Job Work Challan/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("option", { name: /Receive from job worker/ }),
  ).toBeVisible();
  // A sent record is a job_work hit from the server, not only a catalog row.
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("JW1-1");
  const send = page.getByRole("option", { name: /JW1-1/ });
  await expect(send).toBeVisible();
  await expect(send).toContainText("Surat Dye Works");
  // The receive series is searchable under the same chip.
  await input.fill("JWR-1");
  await expect(page.getByRole("option", { name: /JWR-1/ })).toBeVisible();
  // Match & Analysis keeps the analysis filter's own quick action.
  await input.fill("");
  if (isMobile) {
    await pickPhoneFilter(page, "Match & Analysis");
    await expectPhoneActiveFilter(page, "Match & Analysis");
  } else {
    await page
      .getByRole("button", { name: "Match & Analysis", exact: true })
      .click();
  }
  await expect(
    page.getByRole("option", { name: /Open Match & Analysis/ }),
  ).toBeVisible();
});

async function seedPackingRecord(
  demoApi: ReturnType<typeof createDemoApi>,
): Promise<{ id: string; boxNo: string }> {
  const headers = {
    "Content-Type": "application/json",
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  };
  const saved = await demoApi.request("http://localhost/api/packing", {
    method: "POST",
    headers,
    body: JSON.stringify({
      revision: null,
      reason: "",
      fields: {
        companyId: "demo-company",
        date: "2026-11-26",
        lotNo: "KS-UI-SEARCH",
        colorId: null,
        colorLabel: "Sunrise Orange",
        denier: "150D/48",
        tareItems: [],
        remarks: "",
        boxes: [
          {
            key: crypto.randomUUID(),
            boxNo: "",
            cones: "12",
            grossKg: "12",
            baseTareKg: "",
            lessKg: null,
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
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill(packed.boxNo);
  const hit = page.getByRole("option", {
    name: new RegExp(packed.boxNo, "i"),
  });
  await expect(hit.first()).toBeVisible();

  // Each register filter keeps only its own records for the same words.
  if (isMobile) {
    await pickPhoneFilter(page, "Masters");
    await expectPhoneActiveFilter(page, "Masters");
  } else {
    await page.getByRole("button", { name: "Masters", exact: true }).click();
  }
  await expect(page.getByText("No results found.")).toBeVisible();
  await expect(page.locator(".search-empty-icon")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Clear filter", exact: true }),
  ).toBeVisible();
  if (isMobile) {
    await pickPhoneFilter(page, "Packing");
    await expectPhoneActiveFilter(page, "Packing");
  } else {
    await page.getByRole("button", { name: "Packing", exact: true }).click();
  }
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
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  if (isMobile) {
    await pickPhoneFilter(page, "Settings");
    await expectPhoneActiveFilter(page, "Settings");
  } else {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
  }
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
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
    const filter = bar.getByRole("button", { name: /^Filters/ });
    const close = bar.getByRole("button", {
      name: "Close search",
      exact: true,
    });
    await expect(pill).toBeVisible();
    await expect(filter).toBeVisible();
    await expect(close).toBeVisible();
    await expect(filter).toHaveCSS("border-radius", "9999px");
    await expect(close).toHaveCSS("border-radius", "9999px");
    await expect(pill).toHaveCSS("border-radius", "9999px");
    const pillBox = await pill.boundingBox();
    const barBox = await bar.boundingBox();
    const filterBox = await filter.boundingBox();
    const closeBox = await close.boundingBox();
    if (!pillBox || !barBox || !filterBox || !closeBox)
      throw new Error("Missing search geometry");
    // The row takes the circle's own left edge, 44px line and bottom edge, so
    // opening is a pure horizontal morph with nothing jumping under the thumb.
    expect(Math.abs(barBox.x - circleBox.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(barBox.y - circleBox.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(barBox.height - circleBox.height)).toBeLessThanOrEqual(2);
    // The Filter circle starts the row at the circle's own size, the pill fills
    // the middle, and the Close circle ends on the right gutter. Both gaps are
    // the same width and every element shares the 44px height.
    for (const box of [filterBox, pillBox, closeBox]) {
      expect(Math.abs(box.height - circleBox.height)).toBeLessThanOrEqual(2);
    }
    expect(Math.abs(filterBox.width - circleBox.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(closeBox.width - circleBox.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(filterBox.x - barBox.x)).toBeLessThanOrEqual(2);
    expect(
      Math.abs(closeBox.x + closeBox.width - (barBox.x + barBox.width)),
    ).toBeLessThanOrEqual(2);
    const leftGap = pillBox.x - (filterBox.x + filterBox.width);
    const rightGap = closeBox.x - (pillBox.x + pillBox.width);
    expect(leftGap).toBeGreaterThan(0);
    expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(1);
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

test("phone search opens on the route's own scope and returns to All from the filter sheet", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.setViewportSize({ width: 390, height: 844 });
  const cases = [
    {
      path: "/orders",
      scope: "Orders",
      placeholder: "Search orders",
      filter: true,
    },
    // Masters only sorts, so its Search row omits the Filter circle and the
    // route-seeded scope clears from the active chip.
    {
      path: "/masters",
      scope: "Masters",
      placeholder: "Search masters",
      filter: false,
    },
    // A page without records of one scope starts on everything.
    {
      path: "/recycle-bin",
      scope: null,
      placeholder: "Search",
      filter: true,
    },
  ];
  for (const item of cases) {
    await page.goto(item.path);
    await page.locator(".mobile-search-circle").click();
    const searchPage = page.getByRole("dialog", { name: "Search" });
    const input = searchPage.getByRole("combobox", { name: "Search" });
    await expect(input).toHaveAttribute("placeholder", item.placeholder);
    await expect(input).toBeFocused();
    if (item.filter) {
      await expectPhoneActiveFilter(page, item.scope);
    } else {
      await expect(searchPage.locator(".search-filter-trigger")).toHaveCount(0);
      const chip = searchPage.getByRole("button", {
        name: `Remove ${item.scope} filter`,
        exact: true,
      });
      await expect(chip).toBeVisible();
    }
    if (item.path === "/orders") {
      // Typing on a route-seeded session keeps that route's scope: the words
      // narrow to orders instead of quietly widening the page to All.
      await input.fill("ORD-1");
      await expectPhoneActiveFilter(page, "Orders");
      await expect(input).toHaveAttribute("placeholder", "Search orders");
      const order = searchPage
        .getByRole("listbox", { name: "Search results" })
        .getByRole("option")
        .first();
      await expect(order).toBeVisible();
      await expect(order).toContainText("ORD-1");
      // The sheet hands focus back to the field after choosing a scope.
      await expect(input).toBeFocused();
      await input.fill("");
    }
    if (item.filter) {
      await pickPhoneFilter(page, "All");
      await expectPhoneActiveFilter(page, null);
    } else {
      await searchPage
        .getByRole("button", {
          name: `Remove ${item.scope} filter`,
          exact: true,
        })
        .click();
      await expect(searchPage.locator(".search-active-filter")).toHaveCount(0);
    }
    await expect(input).toHaveAttribute("placeholder", "Search");
    await expect(input).toBeFocused();
    await page.getByRole("button", { name: "Close search" }).click();
    await expect(searchPage).toBeHidden();
  }
});

test("phone search omits the Filter circle on Color recipes and keeps the pill and Close circle", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone controls only");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/color-recipes");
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
  // The pill starts on the left gutter where the Filter circle would sit, so
  // there is no dead slot between it and the Close circle.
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

test("the phone drawer holds no Search row and the shortcut still opens All", async ({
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
  // The keyboard is the drawer's other way in, and it still opens on All.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(drawer).toBeHidden();
  const searchPage = page.getByRole("dialog", { name: "Search" });
  await expect(searchPage).toBeVisible();
  // The drawer is not standing in an area, so it never narrows the page.
  await expectPhoneActiveFilter(page, null);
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
  if (isMobile) await searchPage.locator(".search-filter-trigger").focus();
  else
    await page.getByRole("button", { name: "Settings", exact: true }).focus();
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
  await pickPhoneFilter(page, "Settings");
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

const SEARCH_CHIPS = [
  "All",
  "Orders",
  "Packing",
  "Job work",
  "Challans",
  "Match & Analysis",
  "Masters",
  "Settings",
];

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
  expect(box.width).toBeGreaterThanOrEqual(640);
  expect(box.width).toBeLessThanOrEqual(680);
  // Anchored toward the upper middle, not vertically centred.
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing viewport");
  expect(box.y).toBeLessThan(viewport.height * 0.25);

  const chips = palette.locator(".search-chips");
  await expect(chips).toHaveCSS("scrollbar-width", "none");
  const touchMin = await page.evaluate(() =>
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--touch-min",
      ),
    ),
  );
  // The wide palette keeps its categories on one scrolling strip so the
  // results stay inside the first fold. Every shared section chip is 36px tall
  // with 15px text, rides that single line, and scrolls fully into the palette
  // when the strip is scrolled to it; the strip clips its overflow inside the
  // palette rather than widening the page.
  const chipTops: number[] = [];
  for (const name of SEARCH_CHIPS) {
    const chip = chips.getByRole("button", { name, exact: true });
    await expect(chip).toBeVisible();
    await expect(chip).toHaveClass(/\bsection-chip\b/);
    const chipBox = await chip.boundingBox();
    if (!chipBox) throw new Error(`Missing ${name} chip`);
    // A short label such as All still fills the touch minimum.
    expect(chipBox.width).toBeGreaterThanOrEqual(touchMin);
    expect(chipBox.height).toBeCloseTo(36, 0);
    expect(
      await chip.evaluate((element) => getComputedStyle(element).fontSize),
    ).toBe("15px");
    chipTops.push(chipBox.y);
    await chip.scrollIntoViewIfNeeded();
    const scrolled = await chip.boundingBox();
    if (!scrolled) throw new Error(`Missing ${name} chip after scroll`);
    expect(scrolled.x).toBeGreaterThanOrEqual(box.x);
    expect(scrolled.x + scrolled.width).toBeLessThanOrEqual(box.x + box.width);
  }
  expect(Math.max(...chipTops) - Math.min(...chipTops)).toBeLessThanOrEqual(1);
  const chipsBox = await chips.boundingBox();
  if (!chipsBox) throw new Error("Missing chip strip");
  expect(chipsBox.x).toBeGreaterThanOrEqual(box.x);
  expect(chipsBox.x + chipsBox.width).toBeLessThanOrEqual(box.x + box.width);
  expect(
    await chips.evaluate((element) => getComputedStyle(element).flexWrap),
  ).toBe("nowrap");

  const footer = palette.locator(".command-palette-footer");
  for (const key of ["↵", "Esc"])
    await expect(footer.locator("kbd", { hasText: key })).toBeVisible();
  await expect(footer).toContainText(/\d+ results/);

  const inputBox = await input.boundingBox();
  const iconBox = await palette
    .locator(".command-palette-search-icon")
    .boundingBox();
  if (!inputBox || !iconBox) throw new Error("Missing integrated search field");
  expect(iconBox.x).toBeGreaterThanOrEqual(inputBox.x);
  expect(iconBox.y).toBeGreaterThanOrEqual(inputBox.y);
  expect(iconBox.x + iconBox.width).toBeLessThanOrEqual(
    inputBox.x + inputBox.width,
  );
  expect(iconBox.y + iconBox.height).toBeLessThanOrEqual(
    inputBox.y + inputBox.height,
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

test("wide search palette rings the launcher field and leaves the header a quiet divider", async ({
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

  // The launcher field paints one shared 2px edge over its resting border in
  // the ring colour, without a halo, blur or translucent second band.
  const fieldRing = await input.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      style: style.outlineStyle,
      width: style.outlineWidth,
      color: style.outlineColor,
      offset: style.outlineOffset,
      borderColor: style.borderTopColor,
      boxShadow: style.boxShadow,
    };
  });
  expect(fieldRing.style).toBe("solid");
  expect(fieldRing.width).toBe("2px");
  expect(fieldRing.offset).toBe("-2px");
  expect(fieldRing.color).toBe(ring);
  expect(fieldRing.borderColor).toBe(ring);
  expect(fieldRing.boxShadow).toBe("none");
  expect(
    parseFloat(fieldRing.offset),
    "the ring is pulled inside the field by its own width",
  ).toBe(-parseFloat(fieldRing.width));

  // The header keeps only its quiet divider: the border token, no shadow and
  // no accent of its own, so the field's edge is the whole focus cue.
  await expect(header).toHaveCSS("border-bottom-color", border);
  await expect(header).toHaveCSS("box-shadow", "none");

  // Moving focus to a category chip drops the field's ring with the focus.
  await input.press("Tab");
  await expect(
    palette.getByRole("button", { name: "All", exact: true }),
  ).toBeFocused();
  expect(
    await input.evaluate((element) => getComputedStyle(element).outlineStyle),
  ).toBe("none");
  await expect(header).toHaveCSS("box-shadow", "none");
  await expect(header).toHaveCSS("border-bottom-color", border);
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
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  const chips = page.getByRole("group", { name: "Search categories" });
  if (isMobile) {
    await expect(chips).toHaveCount(0);
    await expectPhoneActiveFilter(page, null);
  } else {
    await expect(chips).toBeVisible();
  }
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
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await input.fill("Text size");
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
  await page.setViewportSize({ width: 600, height: 900 });
  await expect(page.locator(".phone-search-overlay")).toBeVisible();
  await expect(input).toHaveValue("Text size");
  await expectPhoneActiveFilter(page, "Settings");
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
  const chips = palette.locator(".search-chips");
  const strip = await chips.boundingBox();
  if (!strip) throw new Error("Missing chip strip");
  expect(strip.x).toBeGreaterThanOrEqual(box.x);
  expect(strip.x + strip.width).toBeLessThanOrEqual(box.x + box.width);
  // A narrow wide window cannot fit every category, so the strip scrolls
  // sideways. Each chip still has to land whole inside the palette once the
  // strip is scrolled to it, and nothing may widen the page.
  for (const name of SEARCH_CHIPS) {
    const chip = palette.getByRole("button", { name, exact: true });
    await chip.scrollIntoViewIfNeeded();
    await expect(chip).toBeInViewport({ ratio: 1 });
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("phone search picks a scope in the filter sheet and clears it from the active chip", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone search only");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  await page.locator(".mobile-search-circle").click();
  const searchPage = page.getByRole("dialog", { name: "Search" });
  const input = searchPage.getByRole("combobox", { name: "Search" });
  const trigger = page.locator(".phone-search-overlay .search-filter-trigger");
  await expect(input).toBeFocused();
  await expectPhoneActiveFilter(page, "Orders");
  // A touch open must not paint its first quick action as chosen.
  const panel = page.locator(".phone-search-results");
  await expect(panel.locator('[data-highlighted="true"]')).toHaveCount(0);
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing viewport");
  const panelBox = await panel.boundingBox();
  if (!panelBox) throw new Error("Missing search results");
  expect(panelBox.x).toBeGreaterThanOrEqual(0);
  expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(viewport.width);

  // The Filter circle opens one radio row per scope with a check on the active
  // scope. Escape closes the sheet first, leaving Search open on the field.
  const sheet = await openPhoneFilterSheet(page);
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const group = sheet.getByRole("radiogroup", { name: "Search scope" });
  await expect(group).toBeVisible();
  for (const name of SEARCH_CHIPS) {
    await expect(group.getByRole("radio", { name, exact: true })).toBeVisible();
  }
  const orders = group.getByRole("radio", { name: "Orders", exact: true });
  await expect(orders).toHaveAttribute("aria-checked", "true");
  await expect(orders.locator(".search-filter-option-check")).toBeVisible();
  await expect(
    group.getByRole("radio", { name: "All", exact: true }),
  ).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(searchPage).toBeVisible();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(input).toBeFocused();
  await expectPhoneActiveFilter(page, "Orders");

  // Choosing a radio row closes the sheet, sets the scope and updates the
  // Filter circle's badge and label plus the single removable chip.
  await pickPhoneFilter(page, "Settings");
  await expectPhoneActiveFilter(page, "Settings");
  await expect(input).toHaveAttribute("placeholder", "Search settings");
  await expect(page.getByRole("option", { name: /Text size/ })).toBeVisible();
  await expect(page.locator(".command-palette-footer")).toHaveCount(0);

  // The active chip clears the scope back to All and returns focus to the field.
  await searchPage
    .getByRole("button", { name: "Remove Settings filter", exact: true })
    .click();
  await expectPhoneActiveFilter(page, null);
  await expect(input).toHaveAttribute("placeholder", "Search");
  await expect(input).toBeFocused();

  // A second Escape, after the sheet closes, leaves the Search page.
  await openPhoneFilterSheet(page);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("dialog", { name: "Search filters" }),
  ).toBeHidden();
  await expect(searchPage).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(searchPage).toBeHidden();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("empty filtered search offers Clear filter and returns focus to the field", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await openWholeAppSearch(page, isMobile);
  if (isMobile) {
    await pickPhoneFilter(page, "Masters");
    await expectPhoneActiveFilter(page, "Masters");
  } else {
    await page.getByRole("button", { name: "Masters", exact: true }).click();
  }
  const input = page.getByRole("combobox", { name: "Search" });
  await input.fill("zz no such record");
  await expect(page.locator(".search-empty-icon")).toBeVisible();
  const clear = page.getByRole("button", { name: "Clear filter", exact: true });
  await expect(clear).toBeVisible();
  await clear.click();
  await expect(clear).toHaveCount(0);
  await expect(input).toBeFocused();
  if (isMobile) {
    await expectPhoneActiveFilter(page, null);
  } else {
    await expect(
      page.getByRole("button", { name: "All", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  }
});
