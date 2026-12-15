import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/**
 * Every cut edge in the app is a plain clip now: no scroll edge fade mask, no
 * shade strip, no fact feather and no drop shadow. These checks keep the
 * functional edges that outlived the vignettes: keyboard focus stays clear of
 * the pinned action column, phone sheets keep the keyboard's scroll room, and
 * the registers, boards, lists, tabs and drawers that used to fade paint
 * `mask-image: none` and `box-shadow: none` while still scrolling.
 */

type EdgeState = {
  mask: string;
  shadow: string;
  /** The container's own end scroll padding: the room it keeps. */
  paddingEnd: number;
  scroll: number;
  overflow: number;
};

async function edgeOf(
  locator: Locator,
  axis: "x" | "y" = "x",
): Promise<EdgeState> {
  return locator.evaluate((element, axis) => {
    const node = element as HTMLElement;
    const style = getComputedStyle(node);
    return {
      mask: style.maskImage,
      shadow: style.boxShadow,
      paddingEnd:
        Number.parseFloat(
          axis === "x"
            ? style.scrollPaddingInlineEnd
            : style.scrollPaddingBlockEnd,
        ) || 0,
      scroll: axis === "x" ? node.scrollLeft : node.scrollTop,
      overflow:
        axis === "x"
          ? node.scrollWidth - node.clientWidth
          : node.scrollHeight - node.clientHeight,
    };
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

/**
 * The trailing edge of the pinned action column. The gradient shade strip is
 * gone; a crisp hairline now marks the cut while data columns travel under the
 * column, and it clears at the table's sideways end.
 */
function actionEdge(table: Locator): Promise<{
  shades: number;
  painted: boolean;
  borderWidth: number;
  borderAlpha: number;
}> {
  return table.evaluate((element) => {
    const node = element as HTMLElement;
    const cell = node.querySelector("td[data-actions]");
    const style = cell ? getComputedStyle(cell) : null;
    const before = cell ? getComputedStyle(cell, "::before") : null;
    const generated =
      before !== null &&
      before.content !== "none" &&
      before.content !== "normal" &&
      before.display !== "none";
    const alpha = (color: string) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext("2d");
      if (!context) return 0;
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3];
    };
    return {
      shades: node.querySelectorAll(".register-table-shade").length,
      painted: generated,
      borderWidth: style
        ? Number.parseFloat(style.borderInlineStartWidth) || 0
        : 0,
      borderAlpha: style ? alpha(style.borderInlineStartColor) : 0,
    };
  });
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

test("phone board tabs paint no fade or shadow", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Phone board column tabs");
  await page.goto("/?view=board");
  const board = page.locator(".register-board-scroll");
  // The board swaps its loading row for the loaded one, so the checks below
  // only run once the loaded board owns the scroller.
  await expect(board).toBeVisible();
  const row = page.locator(".register-board-tabs");
  await expect(row).toBeVisible();
  await expect(row).not.toHaveClass(/scroll-edge-fade/);
  const strip = await edgeOf(row);
  expect(strip.mask, "the tab strip paints no vignette").toBe("none");
  expect(strip.shadow, "the tab strip casts no drop shadow").toBe("none");
  await expect
    .poll(async () => (await edgeOf(row)).overflow)
    .toBeGreaterThan(32);

  // The phone board stacks its columns and keeps no fit marker or mask.
  await expect(board).toHaveAttribute("data-phone", "");
  expect(
    await board.getAttribute("data-board-fit"),
    "the phone board states no fit marker",
  ).toBeNull();
  const boardState = await edgeOf(board);
  expect(boardState.mask, "the board paints no vignette").toBe("none");
  expect(boardState.shadow, "the board casts no drop shadow").toBe("none");

  // A focused chip stays fully in the strip, with no band to hide under.
  const last = row.locator(".register-board-tab").last();
  await last.focus();
  await settle(page);
  const focused = await last.evaluate((element) => {
    const chip = element as HTMLElement;
    const strip = chip.closest(".register-board-tabs") as HTMLElement;
    const chipBox = chip.getBoundingClientRect();
    const stripBox = strip.getBoundingClientRect();
    return {
      focused: document.activeElement === chip,
      leftGap: chipBox.left - stripBox.left,
      rightGap: stripBox.right - chipBox.right,
    };
  });
  expect(focused.focused, "the chip keeps keyboard focus").toBe(true);
  expect(
    Math.min(focused.leftGap, focused.rightGap),
    "the focused chip sits inside the strip",
  ).toBeGreaterThanOrEqual(-1);
});

test("the wide board states its own fit marker instead of a fade", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The wide board");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=board");
  const board = page.locator(".register-board-scroll");
  await expect(board).toBeVisible();
  await expect
    .poll(async () =>
      board.evaluate((element) => {
        const node = element as HTMLElement;
        const row = node.firstElementChild;
        const overflows =
          (row?.scrollWidth ?? node.scrollWidth) > node.clientWidth + 1;
        return (
          (node.getAttribute("data-board-fit") === "true") === !overflows &&
          getComputedStyle(node).overflowX === (overflows ? "auto" : "clip")
        );
      }),
    )
    .toBe(true);
  const state = await edgeOf(board);
  expect(state.mask, "the wide board paints no vignette").toBe("none");
  expect(state.shadow, "the wide board casts no drop shadow").toBe("none");
});

test("keyboard focus in a scrollable column keeps its whole ring", async ({
  page,
  isMobile,
}) => {
  // A keyboard ring reaches outside its control. The column clips plainly now,
  // and these checks keep the ring's geometry intact at a cut edge.
  if (isMobile) {
    // The phone drawer body holds the navigation groups and Settings, so Tab
    // walks from the header into the scrolling rows.
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto("/");
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    await expect(drawer).toBeVisible();
    const body = drawer.locator(".shell-drawer-scroll");
    await expect(body).not.toHaveClass(/scroll-edge-fade/);
    await expect
      .poll(async () => (await edgeOf(body, "y")).overflow)
      .toBeGreaterThan(64);
    const edge = await edgeOf(body, "y");
    expect(edge.mask, "the drawer body paints no vignette").toBe("none");
    expect(edge.shadow, "the drawer body casts no drop shadow").toBe("none");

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
  await page.setViewportSize({ width: 1440, height: 560 });
  await page.goto("/");
  const nav = page.locator(".shell-navigation");
  await expect(nav).not.toHaveClass(/scroll-edge-fade/);
  await expect
    .poll(async () => (await edgeOf(nav, "y")).overflow)
    .toBeGreaterThan(64);
  const edge = await edgeOf(nav, "y");
  expect(edge.mask, "the sidebar paints no vignette").toBe("none");
  expect(edge.shadow, "the sidebar casts no drop shadow").toBe("none");
  await nav.evaluate((element) => {
    (element as HTMLElement).scrollTop = 90;
  });
  const row = nav.getByRole("link", { name: "Raw material", exact: true });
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

test("a register table marks its cut edge with a crisp hairline, never a shade", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The wide register table");
  // A table that fits paints nothing, so the edge is read where the last
  // column really stands off screen.
  await page.setViewportSize({ width: 820, height: 900 });
  await page.goto("/job-work");
  const table = page.locator(".register-table-scroll:visible").first();
  await expect(table).toBeVisible();
  // The register table states its own overflow mode once it has measured the
  // table, which is also when the pinned columns answer for the cut edge.
  await expect(table).toHaveAttribute("data-overflow", "scroll");
  await expect(table).not.toHaveClass(/scroll-edge-fade/);
  await expect
    .poll(async () => (await edgeOf(table)).overflow)
    .toBeGreaterThan(32);
  const start = await edgeOf(table);
  expect(start.mask, "the table keeps the plain clip").toBe("none");
  expect(start.shadow, "the table casts no drop shadow").toBe("none");

  // The action column marks the edge with its hairline while data columns
  // travel under it; no gradient shade element or pseudo-element is left.
  await expect
    .poll(async () => (await actionEdge(table)).borderAlpha)
    .toBe(255);
  const startEdge = await actionEdge(table);
  expect(startEdge.shades, "no shade strip element exists").toBe(0);
  expect(startEdge.painted, "no ::before shade strip paints").toBe(false);
  expect(startEdge.borderWidth, "the hairline keeps its width").toBe(1);

  await table.evaluate((node) => {
    (node as HTMLElement).scrollLeft = Math.round(
      ((node as HTMLElement).scrollWidth - (node as HTMLElement).clientWidth) /
        2,
    );
  });
  await settle(page);
  const middle = await edgeOf(table);
  expect(middle.mask, "the table paints no mask mid-scroll").toBe("none");
  expect(middle.shadow, "the table casts no shadow mid-scroll").toBe("none");
  expect(
    (await actionEdge(table)).borderAlpha,
    "the hairline stays while columns travel",
  ).toBe(255);
  expect((await actionEdge(table)).shades).toBe(0);

  await table.evaluate((node) => {
    (node as HTMLElement).scrollLeft = (node as HTMLElement).scrollWidth;
  });
  await settle(page);
  await expect
    .poll(() => table.evaluate((node) => node.hasAttribute("data-scroll-end")))
    .toBe(true);
  const end = await actionEdge(table);
  expect(
    end.borderAlpha,
    "the hairline clears once nothing travels under the column",
  ).toBe(0);
  expect(end.shades, "the end still holds no shade element").toBe(0);

  // Back at the start the hairline returns with the travelling columns.
  await table.evaluate((node) => {
    (node as HTMLElement).scrollLeft = 0;
  });
  await settle(page);
  await expect
    .poll(async () => (await actionEdge(table)).borderAlpha)
    .toBe(255);

  // A focused row action is never under a painted band or strip: there is no
  // band, and the action sits inside the pinned cell, past its hairline.
  const action = table
    .locator("tbody tr .register-row-actions button:visible")
    .last();
  await action.focus();
  await settle(page);
  const focusedAction = await action.evaluate((element) => {
    const button = element as HTMLElement;
    const scroller = button.closest(".register-table-scroll") as HTMLElement;
    const cell = button.closest("td[data-actions]") as HTMLElement;
    const buttonBox = button.getBoundingClientRect();
    const cellBox = cell.getBoundingClientRect();
    const style = getComputedStyle(scroller);
    return {
      focused: document.activeElement === button,
      mask: style.maskImage,
      shadow: style.boxShadow,
      borderWidth:
        Number.parseFloat(getComputedStyle(cell).borderInlineStartWidth) || 0,
      insideCell: Math.round(buttonBox.left - cellBox.left),
    };
  });
  expect(focusedAction.focused, "the row action keeps keyboard focus").toBe(
    true,
  );
  expect(focusedAction.mask, "the table paints no mask over an action").toBe(
    "none",
  );
  expect(focusedAction.shadow, "the table casts no shadow over an action").toBe(
    "none",
  );
  expect(
    focusedAction.insideCell,
    "the action sits inside its pinned cell, past the hairline",
  ).toBeGreaterThanOrEqual(focusedAction.borderWidth);

  // A table that fits has no edge to mark: no hairline on the pinned column.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  const fitted = page.locator(".register-table-scroll:visible").first();
  await expect(fitted).toBeVisible();
  await expect(fitted).toHaveAttribute("data-overflow", "fit");
  const fittedState = await edgeOf(fitted);
  expect(fittedState.mask, "a fitted table keeps the plain clip").toBe("none");
  expect(fittedState.shadow, "a fitted table casts no shadow").toBe("none");
  const fittedEdge = await actionEdge(fitted);
  expect(fittedEdge.shades, "a fitted table holds no shade strip").toBe(0);
  expect(fittedEdge.borderAlpha, "a fitted table marks no edge").toBe(0);
});

/** The wide sidebar starts closed below 1024 pixels, so a narrow window opens it. */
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

/**
 * How a focused control in a travelling cell meets the pinned action column:
 * its right edge plus the ring it paints, the column's inner edge, and the room
 * its own end scroll margin and that column's hairline ask for.
 */
function focusClearance(control: Locator): Promise<{
  actionsPosition: string;
  ringRight: number;
  actionsLeft: number;
  actionsWidth: number;
  edgeWidth: number;
  marginEnd: number;
}> {
  return control.evaluate((element) => {
    const node = element as HTMLElement;
    const table = node.closest(".register-table-scroll");
    const actions = table?.querySelector("td[data-actions]");
    if (!(table instanceof HTMLElement) || !(actions instanceof HTMLElement))
      throw new Error("The control needs a register table.");
    const style = getComputedStyle(node);
    const edge = getComputedStyle(actions);
    // An inset ring paints inside the control's own box, so only a ring drawn
    // outside it adds to the edge a column can cover.
    const ring =
      (Number.parseFloat(style.outlineWidth) || 0) +
      (Number.parseFloat(style.outlineOffset) || 0);
    const box = node.getBoundingClientRect();
    const actionsBox = actions.getBoundingClientRect();
    return {
      actionsPosition: edge.position,
      ringRight: Math.round(box.right + Math.max(0, ring)),
      actionsLeft: Math.round(actionsBox.left),
      actionsWidth: Math.round(actionsBox.width),
      edgeWidth:
        edge.borderInlineStartStyle === "none"
          ? 0
          : Number.parseFloat(edge.borderInlineStartWidth) || 0,
      marginEnd: Number.parseFloat(style.scrollMarginInlineEnd) || 0,
    };
  });
}

test("a keyboard focus in a travelling cell stops clear of the pinned action column", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The wide register table");
  // A control that travels under the pinned action column keeps its own end
  // scroll margin, so a keyboard focus lands left of that column and the
  // hairline it paints, even where the table only overflows by a little. These
  // two registers carry more labelled columns than a 708px scroller holds, so
  // their figures still travel under the pinned column there.
  for (const width of [1024, 820]) {
    for (const path of ["/job-work", "/pvc-tubes"]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await openWideSidebar(page);
      const table = page.locator(".register-table-scroll:visible").first();
      await expect(table).toHaveAttribute("data-overflow", "scroll");
      await expect(table.locator("tbody tr").first()).toBeVisible();

      // A real keyboard walk: from the region's own ring into the sortable
      // headings, then once more into the first row's record link.
      await table.focus();
      await expect(table).toBeFocused();
      const lastHeading = table
        .locator("thead th:not(:first-child) .table-sort-button")
        .last();
      for (
        let step = 0;
        step < 8 &&
        !(await lastHeading.evaluate(
          (node) => node === document.activeElement,
        ));
        step += 1
      )
        await page.keyboard.press("Tab");
      await expect(
        lastHeading,
        `${path} at ${width}: Tab reaches the last sortable heading`,
      ).toBeFocused();
      const heading = await focusClearance(lastHeading);
      expect(heading.actionsPosition, "the action column stays pinned").toBe(
        "sticky",
      );
      expect(
        heading.marginEnd,
        "the heading reserves the pinned column and its hairline",
      ).toBeGreaterThanOrEqual(heading.actionsWidth + heading.edgeWidth);
      expect(
        heading.ringRight,
        `${path} at ${width}: the focused heading clears the pinned column`,
      ).toBeLessThanOrEqual(heading.actionsLeft);

      await page.keyboard.press("Tab");
      const rowLink = table.locator("tbody :focus");
      await expect(
        rowLink,
        `${path} at ${width}: Tab steps into a row link`,
      ).toHaveCount(1);
      const link = await focusClearance(rowLink);
      expect(
        link.ringRight,
        `${path} at ${width}: the focused row link clears the pinned column`,
      ).toBeLessThanOrEqual(link.actionsLeft);
    }
  }
});

test("a sheet keeps the phone keyboard's room with no fade band", async ({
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

    const edge = await edgeOf(scroller, "y");
    expect(edge.mask, `${name} paints no vignette`).toBe("none");
    expect(edge.shadow, `${name} casts no drop shadow`).toBe("none");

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

  // The form island's choice list, opened from the field's select.
  await page.goto("/tests/ui/fixtures/overlays.html?kind=morph");
  await page.locator('[data-testid="toggle"]').click();
  await page.getByRole("combobox", { name: "Weight unit" }).click();
  await expect(
    page.locator('[data-slot="form-sheet-choice"]:visible'),
  ).toBeVisible();
  await checkSheet(
    "the form sheet choice list",
    ".ui-form-sheet-choice-scroll",
  );

  // The row sheet behind one Scan button.
  await page.goto("/tests/ui/fixtures/overlays.html?kind=scan&rows=2");
  await page.locator('[data-testid="toggle"]').click();
  await checkSheet("the row sheet", ".row-sheet-body");
});
