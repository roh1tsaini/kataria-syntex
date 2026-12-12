import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/**
 * The shared scroll edge fade: a scroll-driven mask that feathers only an edge
 * that still holds content. These checks read the two lengths the mask uses
 * (`--scroll-fade-start` and `--scroll-fade-end`) at the start, middle and end
 * of a real scroller, then the shared fitted-container marker, reduced motion
 * and forced colors. The mask itself is drawn by CSS; the marker is the one
 * companion pass in [scroll-edge-fades.ts](../src/main/ui/lib/scroll-edge-fades.ts).
 * A container is watched only by the component that mounts it, so the probe
 * cases read [scroll-fade.tsx](fixtures/scroll-fade.tsx), a page that mounts
 * its scrollers the way the app does, portals included.
 */

type FadeState = {
  start: number;
  end: number;
  size: number;
  /** The container's own end scroll padding: the band it keeps clear. */
  paddingEnd: number;
  mask: string;
  marker: string | null;
  scroll: number;
  overflow: number;
};

async function fadeOf(
  locator: Locator,
  axis: "x" | "y" = "x",
): Promise<FadeState> {
  return locator.evaluate((element, axis) => {
    const node = element as HTMLElement;
    const style = getComputedStyle(node);
    const length = (name: string) =>
      Number.parseFloat(style.getPropertyValue(name)) || 0;
    return {
      start: length("--scroll-fade-start"),
      end: length("--scroll-fade-end"),
      size: length("--scroll-fade-size"),
      paddingEnd:
        Number.parseFloat(
          axis === "x"
            ? style.scrollPaddingInlineEnd
            : style.scrollPaddingBlockEnd,
        ) || 0,
      mask: style.maskImage,
      marker: node.getAttribute("data-scroll-fade"),
      scroll: axis === "x" ? node.scrollLeft : node.scrollTop,
      overflow:
        axis === "x"
          ? node.scrollWidth - node.clientWidth
          : node.scrollHeight - node.clientHeight,
    };
  }, axis);
}

/** Waits for the scroll-driven animation to paint a frame at the new offset. */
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

test("phone Home board tabs feather only the edge with content left", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone board column tabs");
  await page.goto("/?view=board");
  const row = page.locator(".register-board-tabs");
  // The board swaps its loading row for the loaded one, so the scroll offsets
  // below only run once the loaded board owns the row.
  await expect(page.locator(".register-board-scroll")).toBeVisible();
  await expect(row).toBeVisible();
  await expect(row).toHaveClass(/scroll-edge-fade-x/);
  await expect
    .poll(async () => (await fadeOf(row)).overflow)
    .toBeGreaterThan(32);

  // At the start the start edge is untouched and only the cut end fades. The
  // board swaps its loading row for the loaded one, so the painted mask is
  // polled rather than read once from a row that may have just been replaced.
  await expect.poll(async () => (await fadeOf(row)).end).toBeGreaterThan(0);
  await expect
    .poll(async () => (await fadeOf(row)).mask)
    .toContain("linear-gradient");
  const start = await fadeOf(row);
  expect(start.start, "no start fade at the start").toBe(0);
  expect(start.marker, "an overflowing row is not marked as fitted").toBeNull();

  // In the middle both edges hold cut content, so both bands are full.
  await row.evaluate((node) => {
    (node as HTMLElement).style.scrollSnapType = "none";
    (node as HTMLElement).scrollLeft = 60;
  });
  await settle(page);
  const middle = await fadeOf(row);
  expect(middle.start, "the start band reaches full size").toBeCloseTo(
    middle.size,
    1,
  );
  expect(middle.end, "the end band keeps its full size").toBeCloseTo(
    middle.size,
    1,
  );

  // At the end the end edge is untouched and only the start fades.
  await row.evaluate((node) => {
    (node as HTMLElement).scrollLeft = (node as HTMLElement).scrollWidth;
  });
  await settle(page);
  const end = await fadeOf(row);
  expect(end.end, "no end fade at the end").toBe(0);
  expect(end.start, "the start band holds at the end").toBeCloseTo(end.size, 1);

  // A focused chip is never under a painted band, so its outline keeps its
  // ink. A hidden chip scrolled in by focus lands at the scroll padding, the
  // full start band width in; the last chip rests at the end, where that band
  // is already zero, so its smaller resting inset is clear too.
  await row.evaluate((node) => {
    (node as HTMLElement).scrollLeft = 0;
  });
  const last = row.locator(".register-board-tab").last();
  await last.focus();
  await settle(page);
  const focused = await last.evaluate((element) => {
    const chip = element as HTMLElement;
    const strip = chip.closest(".register-board-tabs") as HTMLElement;
    const style = getComputedStyle(strip);
    const chipBox = chip.getBoundingClientRect();
    const stripBox = strip.getBoundingClientRect();
    return {
      focused: document.activeElement === chip,
      leftGap: chipBox.left - stripBox.left,
      rightGap: stripBox.right - chipBox.right,
      start: Number.parseFloat(style.getPropertyValue("--scroll-fade-start")),
      end: Number.parseFloat(style.getPropertyValue("--scroll-fade-end")),
    };
  });
  expect(focused.focused, "the chip keeps keyboard focus").toBe(true);
  expect(
    focused.start === 0 || focused.leftGap >= focused.start - 1,
    "a focused chip is never under the start band",
  ).toBe(true);
  expect(
    focused.end === 0 || focused.rightGap >= focused.end - 1,
    "a focused chip is never under the end band",
  ).toBe(true);
});

test("the shared fade drops out when content fits and returns when it grows", async ({
  page,
}) => {
  await page.goto("/tests/ui/fixtures/scroll-fade.html");

  // The mounted scroller hands its own node to the shared pass on the ref, so
  // the end band reports the cut rows with no page-wide discovery.
  const probe = page.locator("#fade-probe");
  await expect(probe).toBeVisible();
  await expect
    .poll(async () => (await fadeOf(probe, "y")).end)
    .toBeGreaterThan(0);
  const overflowing = await fadeOf(probe, "y");
  expect(overflowing.start, "the top edge is untouched at the top").toBe(0);
  expect(overflowing.mask, "the upright mask reads both bands").toContain(
    "linear-gradient",
  );

  // Growing the box until the rows fit states the fitted marker, and the mask
  // and both bands stand down.
  await page.getByTestId("grow").click();
  await expect(probe).toHaveAttribute("data-scroll-fade", "none");
  const fitted = await fadeOf(probe, "y");
  expect(fitted.mask, "a fitted scroller paints no mask").toBe("none");
  expect(fitted.start, "a fitted scroller has no start band").toBe(0);
  expect(fitted.end, "a fitted scroller has no end band").toBe(0);

  // Shrinking it again clears the marker and the scroll timeline starts fresh.
  await page.getByTestId("shrink").click();
  await expect(probe).not.toHaveAttribute("data-scroll-fade", "none");
  await expect
    .poll(async () => (await fadeOf(probe, "y")).end)
    .toBeGreaterThan(0);

  // A row that fits from the first frame never carries a mask or a band.
  const fittedRow = page.locator("#fade-row");
  await expect(fittedRow).toHaveAttribute("data-scroll-fade", "none");
  const row = await fadeOf(fittedRow);
  expect(row.mask, "a row that fits paints no mask").toBe("none");
  expect(row.start, "a row that fits has no start band").toBe(0);
  expect(row.end, "a row that fits has no end band").toBe(0);

  // Unmounting releases the container with its ref, and mounting it again
  // attaches a fresh node: the fade is back without a stale marker or a
  // second watch left behind.
  await page.getByTestId("unmount").click();
  await expect(probe).toHaveCount(0);
  await page.getByTestId("mount").click();
  await expect(probe).toBeVisible();
  await expect(probe).not.toHaveAttribute("data-scroll-fade", "none");
  await expect
    .poll(async () => (await fadeOf(probe, "y")).end)
    .toBeGreaterThan(0);

  // A list portalled outside the React root asks for its own fade, so a menu
  // or popover keeps the mask the shell never renders itself.
  const portal = page.locator("#fade-portal");
  await expect(portal).toBeVisible();
  await expect
    .poll(async () => (await fadeOf(portal, "y")).end)
    .toBeGreaterThan(0);
  expect(
    (await fadeOf(portal, "y")).marker,
    "an overflowing portal list is not marked as fitted",
  ).toBeNull();
});

test("reduced motion keeps the fade while forced colors or stronger contrast drop it", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "none" });
  await page.goto("/tests/ui/fixtures/scroll-fade.html");
  const probe = page.locator("#fade-probe");
  await expect(probe).toBeVisible();
  await expect
    .poll(async () => (await fadeOf(probe, "y")).end)
    .toBeGreaterThan(0);
  await probe.evaluate((node) => {
    (node as HTMLElement).scrollTop = (node as HTMLElement).scrollHeight;
  });
  await settle(page);
  const end = await fadeOf(probe, "y");
  expect(
    end.start,
    "reduced motion still tracks the start band",
  ).toBeGreaterThan(0);
  expect(end.end, "reduced motion still clears the end band").toBe(0);

  // Forced colors keeps system ink and edges crisp, so the mask stands down.
  await page.emulateMedia({ forcedColors: "active" });
  await expect.poll(async () => (await fadeOf(probe, "y")).mask).toBe("none");
  await page.emulateMedia({ forcedColors: "none" });
  await expect
    .poll(async () => (await fadeOf(probe, "y")).mask)
    .toContain("linear-gradient");

  // A stronger contrast preference asks for its own edge, so the mask stands
  // down there too and returns when the preference goes away. The rows still
  // overflow, so the plain clip keeps the list as it was.
  await page.emulateMedia({ contrast: "more" });
  await expect.poll(async () => (await fadeOf(probe, "y")).mask).toBe("none");
  expect(
    (await fadeOf(probe, "y")).overflow,
    "the rows still overflow under the plain edge",
  ).toBeGreaterThan(0);
  await page.emulateMedia({ contrast: "no-preference" });
  await expect
    .poll(async () => (await fadeOf(probe, "y")).mask)
    .toContain("linear-gradient");

  // The app's own stronger contrast setting trades the fade for a plain edge.
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-contrast", "high");
  });
  await expect.poll(async () => (await fadeOf(probe, "y")).mask).toBe("none");
  await page.evaluate(() => {
    document.documentElement.removeAttribute("data-contrast");
  });
  await expect
    .poll(async () => (await fadeOf(probe, "y")).mask)
    .toContain("linear-gradient");
});

test("keyboard focus inside a masked column keeps its whole ring", async ({
  page,
  isMobile,
}) => {
  test.skip(
    !(await page.evaluate(() => CSS.supports("animation-timeline: scroll()"))),
    "This browser keeps the plain clip",
  );
  // A keyboard ring reaches outside its control, so a band can never be sized
  // to leave it whole. A `:focus-visible` control inside a decorated scroller
  // stands the mask down instead, and the fade returns when focus leaves.

  if (isMobile) {
    // The phone drawer body holds Search, the groups and Settings, so Tab
    // walks from the header into masked rows.
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto("/");
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    await expect(drawer).toBeVisible();
    const body = drawer.locator(".shell-drawer-scroll");
    await expect(body).toHaveClass(/scroll-edge-fade-y/);
    await expect
      .poll(async () => (await fadeOf(body, "y")).overflow)
      .toBeGreaterThan(64);
    await expect
      .poll(async () => (await fadeOf(body, "y")).mask)
      .toContain("linear-gradient");

    const inside = () =>
      body.evaluate((element) => {
        const active = document.activeElement;
        return (
          active instanceof HTMLElement &&
          element.contains(active) &&
          active.matches(".shell-nav-link, .shell-search-trigger")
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
    await expect.poll(async () => (await fadeOf(body, "y")).mask).toBe("none");
    expect(
      await page.evaluate(() => {
        const active = document.activeElement;
        return (
          active instanceof HTMLElement && active.matches(":focus-visible")
        );
      }),
      "the row inside the body shows a keyboard ring",
    ).toBe(true);
    // The timeline keeps running while the mask stands down, so a band still
    // tracks whichever edge holds cut rows.
    const masked = await fadeOf(body, "y");
    expect(
      masked.start + masked.end,
      "the bands keep tracking the list under the standing-down mask",
    ).toBeGreaterThan(0);

    let out = false;
    for (let step = 0; step < 8 && !out; step += 1) {
      await page.keyboard.press("Shift+Tab");
      out = !(await inside());
    }
    expect(out, "Shift+Tab steps back out to the header").toBe(true);
    await expect
      .poll(async () => (await fadeOf(body, "y")).mask)
      .toContain("linear-gradient");
    return;
  }

  // A short window cuts the wide sidebar's own column off at both ends.
  await page.setViewportSize({ width: 1440, height: 560 });
  await page.goto("/");
  const nav = page.locator(".shell-navigation");
  await expect(nav).toHaveClass(/scroll-edge-fade-y/);
  await expect
    .poll(async () => (await fadeOf(nav, "y")).overflow)
    .toBeGreaterThan(64);
  await nav.evaluate((element) => {
    (element as HTMLElement).scrollTop = 90;
  });
  await expect
    .poll(async () => (await fadeOf(nav, "y")).start)
    .toBeGreaterThan(0);
  const row = nav.getByRole("link", { name: "Raw material", exact: true });
  await row.focus();
  await expect(row).toBeFocused();

  // The row keeps its ring geometry, and the mask stands down so the whole
  // ring paints, including the part outside the row's own box.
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
  await expect.poll(async () => (await fadeOf(nav, "y")).mask).toBe("none");

  // A real Tab step carries the same whole ring to the next row.
  await page.keyboard.press("Tab");
  await expect
    .poll(() =>
      nav.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);
  await expect.poll(async () => (await fadeOf(nav, "y")).mask).toBe("none");

  // Focus leaves, and the fade returns with its band over the cut rows.
  await nav.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.blur(),
  );
  await expect(row).not.toBeFocused();
  await expect
    .poll(async () => (await fadeOf(nav, "y")).mask)
    .toContain("linear-gradient");
  await expect
    .poll(async () => (await fadeOf(nav, "y")).start)
    .toBeGreaterThan(0);
});

test("a register table fades its cut end and leaves the identity column alone", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The wide register table");
  // A table that fits paints nothing, so the fade is read where the last
  // column really stands off screen.
  await page.setViewportSize({ width: 820, height: 900 });
  await page.goto("/job-work");
  const table = page.locator(".register-table-scroll:visible").first();
  await expect(table).toBeVisible();
  await expect(table).toHaveClass(/scroll-edge-fade-trailing/);
  await expect
    .poll(async () => (await fadeOf(table)).overflow)
    .toBeGreaterThan(32);

  // The start edge holds the pinned identity column and its shade, so the
  // start band never grows, at the start or mid-scroll.
  const start = await fadeOf(table);
  expect(start.start, "the identity edge never fades").toBe(0);
  expect(start.end, "the cut end fades").toBeGreaterThan(0);
  expect(start.mask, "the leading edge of the mask stays opaque").not.toContain(
    "rgba(0, 0, 0, 0) 0px",
  );
  expect(
    start.paddingEnd,
    "a focused control lands clear of the end band",
  ).toBeCloseTo(20, 1);

  await table.evaluate((node) => {
    (node as HTMLElement).scrollLeft = Math.round(
      ((node as HTMLElement).scrollWidth - (node as HTMLElement).clientWidth) /
        2,
    );
  });
  await settle(page);
  const middle = await fadeOf(table);
  expect(middle.start, "no band grows once the table moved").toBe(0);
  expect(middle.end, "the cut end keeps its full band").toBeCloseTo(
    middle.paddingEnd,
    1,
  );

  await table.evaluate((node) => {
    (node as HTMLElement).scrollLeft = (node as HTMLElement).scrollWidth;
  });
  await settle(page);
  const end = await fadeOf(table);
  expect(end.end, "the last column is never faded").toBe(0);
  expect(end.start, "the identity edge stays opaque at the end").toBe(0);
  expect(end.marker, "an overflowing table is not marked as fitted").toBeNull();

  // Keyboard focus lands clear of the band, so the row's control keeps its ink.
  await table.evaluate((node) => {
    (node as HTMLElement).scrollLeft = 0;
  });
  const action = table.locator("tbody tr .register-row-actions button").last();
  await action.focus();
  await settle(page);
  const focused = await action.evaluate((element) => {
    const button = element as HTMLElement;
    const strip = button.closest(".register-table-scroll") as HTMLElement;
    const box = button.getBoundingClientRect();
    const stripBox = strip.getBoundingClientRect();
    const style = getComputedStyle(strip);
    return {
      focused: document.activeElement === button,
      rightGap: stripBox.right - box.right,
      end: Number.parseFloat(style.getPropertyValue("--scroll-fade-end")) || 0,
      band: Number.parseFloat(style.scrollPaddingInlineEnd) || 0,
    };
  });
  expect(focused.focused, "the row action keeps keyboard focus").toBe(true);
  expect(
    focused.end === 0 || focused.rightGap >= focused.band - 1,
    "the focused action is never under a painted band",
  ).toBe(true);

  // The table region draws its own inset ring, so focus keeps the plain clip.
  await table.evaluate((node) => (node as HTMLElement).focus());
  await expect.poll(async () => (await fadeOf(table)).mask).toBe("none");
  await table.evaluate((node) => (node as HTMLElement).blur());
  await expect
    .poll(async () => (await fadeOf(table)).mask)
    .toContain("linear-gradient");
});

test("a sheet keeps the phone keyboard's room under its fade", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheets hold the keyboard's scroll room");

  // The sheet scrollers declare their keyboard scroll padding in the
  // components layer, while the fade's own rule is unlayered. Each scroller
  // therefore states that room again as `--scroll-fade-inset-block-*`, and the
  // fade keeps whichever of the band and the room is larger. These checks hold
  // the room at the 240px a phone keyboard covers and read where a control
  // lands on focus and on `scrollIntoView`, then repeat both with no pad.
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
    expect(
      padded.start,
      `${name} keeps at least the fade band at its start scroll padding`,
    ).toBeGreaterThanOrEqual(20);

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

    // With the keyboard closed the fade band alone sizes the end scroll
    // padding again, so the fix never takes normal focus or scrolling with it.
    // The last row then rests at the cut end, where the band has shrunk to
    // zero, so the check is the same one the chips row keeps: a focused row is
    // never under a painted band.
    await padSheet(scroller, 0);
    const resting = await sheetPadding(scroller);
    expect(resting.end, `${name} falls back to the fade band`).toBe(20);
    // The row sheet keeps its own grid inset under the pad; the islands hold
    // nothing else once the keyboard closes.
    expect(resting.contentEnd, `${name} drops the keyboard's content pad`).toBe(
      selector === ".row-sheet-body" ? 16 : 0,
    );
    const clearOfBand = async (step: string) => {
      const band = (await fadeOf(scroller, "y")).end;
      const gap = await restAboveBottom(scroller);
      expect(
        gap,
        `${name} ${step} scrolls the row into the box`,
      ).toBeGreaterThanOrEqual(0);
      expect(
        band === 0 || gap >= band - 1,
        `${name} ${step} never lands the row under a painted band`,
      ).toBe(true);
    };
    await scroller.evaluate((element) => {
      element.scrollTop = 0;
    });
    // A fresh focus target: the row already holds focus, and focusing it again
    // starts no scroll.
    await scroller.locator('[data-testid="pad-row"]').first().focus();
    await settle(page);
    await row.focus();
    await settle(page);
    await clearOfBand("still");
    await scroller.evaluate((element) => {
      element.scrollTop = 0;
    });
    await row.evaluate((element) => element.scrollIntoView({ block: "end" }));
    await settle(page);
    await clearOfBand("with scrollIntoView");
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
