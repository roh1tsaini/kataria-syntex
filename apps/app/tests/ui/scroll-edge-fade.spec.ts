import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/**
 * Cut edges keep working: keyboard focus stays whole at the edge of a
 * scrolling column and clear of the pinned action column, and phone sheets
 * keep the keyboard's scroll room.
 */

function overflowOf(locator: Locator, axis: "x" | "y" = "x") {
  return locator.evaluate((element, axis) => {
    const node = element as HTMLElement;
    return axis === "x"
      ? node.scrollWidth - node.clientWidth
      : node.scrollHeight - node.clientHeight;
  }, axis);
}

/** Waits for a frame at the new scroll offset. */
async function settle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

/** The covered height a phone keyboard reaches in these sheet checks. */
const KEYBOARD_PAD = 240;

/** Focusable rows, so a sheet's scroller really overflows under that pad. */
const padRows = (count: number) =>
  Array.from(
    { length: count },
    (_, index) =>
      `<button type="button" data-testid="pad-row" style="display:block;width:100%;height:32px;margin:8px 0">Pad row ${index + 1}</button>`,
  ).join("");

/**
 * Holds the sheet keyboard's room at `pad` CSS pixels. The sheet controller
 * writes `--sheet-keyboard-pad` on the island and the scroller inherits it, so
 * writing it on the scroller reproduces exactly the computed values the island
 * gives it without stubbing a viewport or waiting on the controller.
 */
function padSheet(scroller: Locator, pad: number): Promise<void> {
  return scroller.evaluate((element, value) => {
    (element as HTMLElement).style.setProperty(
      "--sheet-keyboard-pad",
      `${value}px`,
    );
  }, pad);
}

/** The scroller's own block scroll padding, in CSS pixels. */
function sheetPadding(scroller: Locator): Promise<{
  start: number;
  end: number;
  contentEnd: number;
  overflow: number;
}> {
  return scroller.evaluate((element) => {
    const style = getComputedStyle(element);
    const length = (value: string) => Number.parseFloat(value) || 0;
    return {
      start: length(style.scrollPaddingBlockStart),
      end: length(style.scrollPaddingBlockEnd),
      contentEnd: length(style.paddingBottom),
      overflow: element.scrollHeight - element.clientHeight,
    };
  });
}

/** How far the focused row rests above the scroller's bottom edge. */
function restAboveBottom(scroller: Locator): Promise<number> {
  return scroller.evaluate((element) => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return Number.NaN;
    return Math.round(
      element.getBoundingClientRect().bottom -
        active.getBoundingClientRect().bottom,
    );
  });
}

test("keyboard focus in a scrollable column keeps its whole ring", async ({
  page,
  isMobile,
}) => {
  // A keyboard ring reaches outside its control. The column clips plainly now,
  // and these checks keep the ring's geometry intact at a cut edge.
  if (isMobile) {
    // The phone drawer scroller holds the company pill and navigation groups,
    // so Tab walks from the company pill into the scrolling rows.
    await page.setViewportSize({ width: 360, height: 360 });
    await page.goto("/");
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    await expect(drawer).toBeVisible();
    const body = drawer.locator(".shell-drawer-scroll");
    await expect.poll(() => overflowOf(body, "y")).toBeGreaterThan(64);

    const inside = () =>
      body.evaluate((element) => {
        const active = document.activeElement;
        return (
          active instanceof HTMLElement &&
          element.contains(active) &&
          active.matches(".shell-nav-link")
        );
      });
    const reached = async (direction: "Tab" | "Shift+Tab") => {
      for (let step = 0; step < 8; step += 1) {
        await page.keyboard.press(direction);
        if (await inside()) return true;
      }
      return false;
    };
    expect(await reached("Tab"), "Tab walks into the drawer body").toBe(true);
    const ring = await page.evaluate(() => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement)) return null;
      const style = getComputedStyle(active);
      return {
        focusVisible: active.matches(":focus-visible"),
        ringWidth: Number.parseFloat(style.outlineWidth) || 0,
        ringOffset: Number.parseFloat(style.outlineOffset) || 0,
      };
    });
    expect(ring?.focusVisible, "the row shows a keyboard ring").toBe(true);
    expect(ring?.ringWidth, "the ring keeps its width").toBeGreaterThan(0);
    expect(ring?.ringOffset, "the ring keeps its offset").toBeGreaterThan(0);

    let out = false;
    for (let step = 0; step < 8 && !out; step += 1) {
      await page.keyboard.press("Shift+Tab");
      out = !(await inside());
    }
    expect(out, "Shift+Tab steps back out to the header").toBe(true);
    return;
  }

  // A short window cuts the wide sidebar's own column off at both ends.
  await page.setViewportSize({ width: 1440, height: 360 });
  await page.goto("/");
  const nav = page.locator(".shell-navigation");
  await expect.poll(() => overflowOf(nav, "y")).toBeGreaterThan(64);
  await nav.evaluate((element) => {
    (element as HTMLElement).scrollTop = 90;
  });
  const row = nav.getByRole("link", { name: "Orders", exact: true });
  await row.focus();
  await expect(row).toBeFocused();

  // The row keeps its ring geometry, including the part outside its own box.
  const focused = await row.evaluate((element) => {
    const chip = element as HTMLElement;
    const strip = chip.closest(".shell-navigation") as HTMLElement;
    const style = getComputedStyle(chip);
    const box = chip.getBoundingClientRect();
    const stripBox = strip.getBoundingClientRect();
    return {
      focusVisible: chip.matches(":focus-visible"),
      ringWidth: Number.parseFloat(style.outlineWidth) || 0,
      ringOffset: Number.parseFloat(style.outlineOffset) || 0,
      ringTop: Math.round(
        box.top -
          stripBox.top -
          (Number.parseFloat(style.outlineOffset) || 0) -
          (Number.parseFloat(style.outlineWidth) || 0),
      ),
    };
  });
  expect(focused.focusVisible, "the row draws a keyboard ring").toBe(true);
  expect(focused.ringWidth, "the ring keeps its width").toBeGreaterThan(0);
  expect(focused.ringOffset, "the ring keeps its offset").toBeGreaterThan(0);
  expect(
    focused.ringTop,
    "the whole ring sits inside the column",
  ).toBeGreaterThanOrEqual(0);

  // A real Tab step carries the same whole ring to the next row.
  await page.keyboard.press("Tab");
  await expect
    .poll(() =>
      nav.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);
  await nav.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.blur(),
  );
  await expect(row).not.toBeFocused();
});

/** Opens the wide sidebar when a saved choice leaves it closed. */
async function openWideSidebar(page: Page) {
  const open = page.getByRole("button", { name: "Open sidebar", exact: true });
  const close = page.getByRole("button", {
    name: "Close sidebar",
    exact: true,
  });
  await expect
    .poll(async () => (await close.isVisible()) || (await open.isVisible()))
    .toBe(true);
  if (await close.isVisible()) return;
  await open.click();
  await expect(close).toBeVisible();
}

/** Where a focused control's ring ends against the pinned action column. */
function focusClearance(control: Locator): Promise<{
  actionsPosition: string;
  ringRight: number;
  actionsLeft: number;
}> {
  return control.evaluate((element) => {
    const node = element as HTMLElement;
    const table = node.closest(".register-table-scroll");
    const actions = table?.querySelector("td[data-actions]");
    if (!(table instanceof HTMLElement) || !(actions instanceof HTMLElement))
      throw new Error("The control needs a register table.");
    const style = getComputedStyle(node);
    // An inset ring paints inside the control's own box, so only a ring drawn
    // outside it adds to the edge a column can cover.
    const ring =
      (Number.parseFloat(style.outlineWidth) || 0) +
      (Number.parseFloat(style.outlineOffset) || 0);
    return {
      actionsPosition: getComputedStyle(actions).position,
      ringRight: Math.round(
        node.getBoundingClientRect().right + Math.max(0, ring),
      ),
      actionsLeft: Math.round(actions.getBoundingClientRect().left),
    };
  });
}

test("a keyboard focus in a travelling cell stops clear of the pinned action column", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The wide register table");
  // A control that travels under the pinned action column keeps its own end
  // scroll margin, so a keyboard focus lands left of that column. The job work
  // table carries more columns than a narrow wide window holds.
  for (const width of [900, 820]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/job-work");
    await openWideSidebar(page);
    const table = page.locator(".register-table-scroll:visible").first();
    await expect(table).toHaveAttribute("data-overflow", "scroll");
    await expect(table.locator("tbody tr").first()).toBeVisible();

    // A real keyboard walk from the region into the first row's record link.
    await table.focus();
    const rowLink = table.locator("tbody .record-link:focus");
    for (let step = 0; step < 8 && !(await rowLink.count()); step += 1)
      await page.keyboard.press("Tab");
    await expect(rowLink, `${width}: Tab steps into a row link`).toHaveCount(1);
    const link = await focusClearance(rowLink);
    expect(link.actionsPosition, "the action column stays pinned").toBe(
      "sticky",
    );
    expect(
      link.ringRight,
      `${width}: the focused row link clears the pinned column`,
    ).toBeLessThanOrEqual(link.actionsLeft);
  }
});

test("a sheet keeps room for the phone keyboard", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheets hold the keyboard's scroll room");

  // The sheet scrollers declare their keyboard scroll padding in the
  // components layer. These checks hold the room at the 240px a phone keyboard
  // covers and read where a control lands on focus and on `scrollIntoView`,
  // then repeat both with no pad.
  const checkSheet = async (name: string, selector: string) => {
    const scroller = page.locator(`${selector}:visible`).first();
    await expect(scroller, `${name} opens`).toBeVisible();
    // Rows of its own, so the scroller really overflows under the pad.
    await scroller.evaluate((element, markup) => {
      element.insertAdjacentHTML("beforeend", markup);
    }, padRows(40));
    const row = scroller.locator('[data-testid="pad-row"]').last();
    await expect
      .poll(async () => (await sheetPadding(scroller)).overflow, {
        message: `${name} overflows by more than the keyboard covers`,
      })
      .toBeGreaterThan(KEYBOARD_PAD + 100);

    await padSheet(scroller, KEYBOARD_PAD);
    const padded = await sheetPadding(scroller);
    expect(
      padded.end,
      `${name} keeps the keyboard pad as its end scroll padding`,
    ).toBeGreaterThanOrEqual(KEYBOARD_PAD);

    // Focus scrolling honors the scroll padding, so the row lands above the
    // covered strip instead of behind it.
    await row.focus();
    await settle(page);
    expect(
      await restAboveBottom(scroller),
      `${name} keeps a focused row clear of the keyboard`,
    ).toBeGreaterThanOrEqual(KEYBOARD_PAD - 1);

    // `scrollIntoView` aligns to the same padded edge.
    await scroller.evaluate((element) => {
      element.scrollTop = 0;
    });
    await row.evaluate((element) => element.scrollIntoView({ block: "end" }));
    await settle(page);
    expect(
      await restAboveBottom(scroller),
      `${name} lands scrollIntoView clear of the keyboard`,
    ).toBeGreaterThanOrEqual(KEYBOARD_PAD - 1);

    // With the keyboard closed no band stands in for it, so the end scroll
    // padding is the sheet's own room again and the fix never takes normal
    // focus or scrolling with it.
    await padSheet(scroller, 0);
    const resting = await sheetPadding(scroller);
    // The row sheet keeps its own grid inset under the pad; the islands hold
    // nothing else once the keyboard closes.
    expect(resting.end, `${name} drops the keyboard padding`).toBe(
      selector === ".row-sheet-body" ? 16 : 0,
    );
    expect(resting.contentEnd, `${name} drops the keyboard's content pad`).toBe(
      selector === ".row-sheet-body" ? 16 : 0,
    );
    await scroller.evaluate((element) => {
      element.scrollTop = 0;
    });
    // A fresh focus target: the row already holds focus, and focusing it again
    // starts no scroll.
    await scroller.locator('[data-testid="pad-row"]').first().focus();
    await settle(page);
    await row.focus();
    await settle(page);
    expect(
      await restAboveBottom(scroller),
      `${name} still scrolls the row into the box`,
    ).toBeGreaterThanOrEqual(0);
    await scroller.evaluate((element) => {
      element.scrollTop = 0;
    });
    await row.evaluate((element) => element.scrollIntoView({ block: "end" }));
    await settle(page);
    expect(
      await restAboveBottom(scroller),
      `${name} still lands scrollIntoView in the box`,
    ).toBeGreaterThanOrEqual(0);
  };

  // The field option sheet.
  await page.goto("/tests/ui/fixtures/overlays.html?kind=sheet");
  await page.locator('[data-testid="toggle"]').click();
  await checkSheet("the field sheet", ".ui-field-sheet-scroll");

  // The picker choice filling the form island in place.
  await page.goto("/tests/ui/fixtures/overlays.html?kind=morph");
  await page.locator('[data-testid="toggle"]').click();
  await page.getByRole("combobox", { name: "Weight unit" }).click();
  await expect(page.locator('[data-slot="dialog-content"]')).toHaveAttribute(
    "data-choosing",
    "true",
  );
  await checkSheet(
    "the form island picker choice",
    ".ui-form-sheet-choice-scroll",
  );

  // The row sheet behind one Scan button.
  await page.goto("/tests/ui/fixtures/overlays.html?kind=scan&rows=2");
  await page.locator('[data-testid="toggle"]').click();
  await checkSheet("the row sheet", ".row-sheet-body");
});
