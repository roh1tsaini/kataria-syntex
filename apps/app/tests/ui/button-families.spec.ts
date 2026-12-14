import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures/app";

/**
 * Shared button families (design.md "Circular buttons" and "Buttons"): every
 * circle stays round, toggles show their on state, destructive outlines use
 * their own edge, and the responsive footer stacks the safe action on top.
 */

const FIXTURE = "/tests/ui/fixtures/buttons.html";

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  expect(rect).not.toBeNull();
  return rect ?? { x: 0, y: 0, width: 0, height: 0 };
}

async function expectCircle(locator: Locator) {
  const rect = await box(locator);
  expect(Math.abs(rect.width - rect.height)).toBeLessThanOrEqual(0.5);
  const radius = await locator.evaluate(
    (element) => getComputedStyle(element).borderTopLeftRadius,
  );
  expect(parseFloat(radius)).toBeGreaterThanOrEqual(rect.height / 2 - 0.5);
  return rect;
}

const style = (locator: Locator, property: string) =>
  locator.evaluate(
    (element, name) => getComputedStyle(element).getPropertyValue(name),
    property,
  );

function circles(page: Page) {
  const section = page.getByRole("region", { name: "Circles" });
  return {
    pageBack: section.getByRole("button", { name: "Page back" }),
    overlayBack: section.getByRole("button", { name: "Overlay back" }),
    overlayClose: section.getByRole("button", { name: "Overlay close" }),
    torchOff: section.getByRole("button", { name: "Torch off" }),
    torchOn: section.getByRole("button", { name: "Torch on" }),
    quiet: section.getByRole("button", { name: "Quiet clear" }),
  };
}

test("circular families stay round and overlay Back matches Close", async ({
  page,
}) => {
  await page.goto(FIXTURE);
  const c = circles(page);
  for (const circle of Object.values(c)) await expectCircle(circle);

  const back = await box(c.overlayBack);
  const close = await box(c.overlayClose);
  expect(back.width).toBe(close.width);
  expect(await style(c.overlayBack, "background-color")).toBe(
    await style(c.overlayClose, "background-color"),
  );
  // Overlay circles are soft muted fills with no edge colour or shadow.
  expect(await style(c.overlayBack, "border-top-color")).toBe(
    "rgba(0, 0, 0, 0)",
  );
  expect(await style(c.overlayBack, "box-shadow")).toBe("none");
  // Page Back is a flat outline circle on the card surface.
  expect(await style(c.pageBack, "border-top-color")).not.toBe(
    "rgba(0, 0, 0, 0)",
  );
  expect(await style(c.pageBack, "background-color")).not.toBe(
    "rgba(0, 0, 0, 0)",
  );
});

test.describe("wide coarse pointer", () => {
  test.use({
    viewport: { width: 1024, height: 768 },
    isMobile: true,
    hasTouch: true,
  });

  test("raising the touch minimum keeps every circle 1:1", async ({ page }) => {
    await page.goto(FIXTURE);
    expect(
      await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
    ).toBe(true);
    // The small control token takes the touch minimum on a touch screen, so
    // the dense 32px size never reaches a tablet (design.md Section 2.2).
    expect(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--control-h-sm")
          .trim(),
      ),
    ).toBe("44px");
    for (const circle of Object.values(circles(page))) {
      const rect = await expectCircle(circle);
      expect(rect.height).toBeGreaterThanOrEqual(44);
    }
    // The icon-only appearance choice sits beside Back on sign-in screens.
    const theme = page
      .getByRole("region", { name: "Theme" })
      .locator('[data-slot="select-trigger"]');
    const rect = await expectCircle(theme);
    expect(rect.height).toBeGreaterThanOrEqual(44);
    // Small labelled controls follow the touch minimum on a coarse tablet,
    // where the dense 32px size would sit under the target.
    const small = page.getByRole("region", { name: "Small controls" });
    for (const name of ["Sort records", "Clear"]) {
      const control = await box(small.getByRole("button", { name }));
      expect(control.height).toBeGreaterThanOrEqual(44);
    }
  });
});

test("a pressed circular toggle is visible in every contrast mode", async ({
  page,
}) => {
  await page.goto(FIXTURE);
  const { torchOff, torchOn } = circles(page);
  expect(await style(torchOn, "background-color")).not.toBe(
    await style(torchOff, "background-color"),
  );
  expect(await style(torchOn, "border-top-color")).not.toBe(
    await style(torchOff, "border-top-color"),
  );

  await page.evaluate(() =>
    document.documentElement.setAttribute("data-contrast", "max"),
  );
  expect(await style(torchOn, "background-color")).not.toBe(
    await style(torchOff, "background-color"),
  );

  await page.emulateMedia({ forcedColors: "active" });
  expect(await style(torchOn, "background-color")).not.toBe(
    await style(torchOff, "background-color"),
  );

  // Hovering or pressing an on toggle keeps the system highlight.
  const highlight = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.cssText =
      "background: Highlight; color: HighlightText; forced-color-adjust: none";
    document.body.append(probe);
    const colors = getComputedStyle(probe);
    const result = { background: colors.backgroundColor, color: colors.color };
    probe.remove();
    return result;
  });
  await torchOn.hover();
  expect(await style(torchOn, "background-color")).toBe(highlight.background);
  expect(await style(torchOn, "color")).toBe(highlight.color);
  await page.mouse.down();
  expect(await style(torchOn, "background-color")).toBe(highlight.background);
  await page.mouse.up();
});

test("pressing an on toggle changes its fill while held", async ({ page }) => {
  await page.goto(FIXTURE);
  const { torchOn } = circles(page);
  const resting = await style(torchOn, "background-color");
  await torchOn.hover();
  await page.mouse.down();
  await expect.poll(() => style(torchOn, "background-color")).not.toBe(resting);
  await page.mouse.up();
});

test.describe("full motion", () => {
  test.use({ reducedMotion: "no-preference" });

  test("buttons press with compositor depth and never shift their layout", async ({
    page,
  }) => {
    await page.goto(FIXTURE);
    const section = page.getByRole("region", { name: "Destructive" });
    // Hover fills sit under the (hover: hover) guard by design, so on a
    // touch-primary project there is no hover fill to settle into; the
    // press fill still has to differ from resting there.
    const canHover = await page.evaluate(
      () => matchMedia("(hover: hover)").matches,
    );
    // The two depth steps the press rules read: a boundary control in a dense
    // bar takes the subtle one, a filled one takes the full step.
    const depth = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const read = (name: string) =>
        Number.parseFloat(root.getPropertyValue(name));
      return {
        subtle: read("--press-scale-subtle"),
        full: read("--press-scale"),
      };
    });
    expect(depth.subtle).toBeLessThan(1);
    expect(depth.full).toBeLessThan(depth.subtle);
    expect(depth.full).toBeGreaterThan(0.9);

    for (const name of ["Plain outline", "Delete"]) {
      const control = section.getByRole("button", { name });
      const resting = await style(control, "background-color");
      const restingBox = await box(control);
      // `offsetWidth` and `offsetHeight` are the layout box, which a composited
      // `scale` never touches, so the page around a press cannot reflow.
      const layout = (locator: typeof control) =>
        locator.evaluate((element) => ({
          width: (element as HTMLElement).offsetWidth,
          height: (element as HTMLElement).offsetHeight,
        }));
      const restingLayout = await layout(control);
      const variant = await control.getAttribute("data-variant");
      const expected =
        variant === "destructive-solid" ? depth.full : depth.subtle;

      await control.hover();
      // Let the hover fill settle so the press fill is a separate change.
      await page.waitForTimeout(160);
      const hovered = await style(control, "background-color");
      if (canHover) expect(hovered).not.toBe(resting);

      await page.mouse.down();
      // A press reads through the semantic fill and the tactile depth, never
      // through size: `scale` shrinks the paint, the layout box stays put.
      await expect
        .poll(() => style(control, "background-color"))
        .not.toBe(hovered);
      await expect
        .poll(async () => Number.parseFloat(await style(control, "scale")))
        .toBeCloseTo(expected, 3);
      expect(await style(control, "transform")).toBe("none");
      expect(await layout(control)).toEqual(restingLayout);
      // The painted box is the layout box at the depth step, so the shrink is
      // the visible press and nothing else on the page moved.
      const held = await box(control);
      expect(held.width).toBeCloseTo(restingBox.width * expected, 0);
      expect(held.height).toBeCloseTo(restingBox.height * expected, 0);

      await page.mouse.up();
      await expect.poll(() => style(control, "background-color")).toBe(hovered);
      await expect.poll(() => style(control, "scale")).toBe("none");
      expect(await style(control, "transform")).toBe("none");
      expect(await layout(control)).toEqual(restingLayout);
    }
  });
});

test("destructive outline uses its own edge and strengthens with contrast", async ({
  page,
}) => {
  await page.goto(FIXTURE);
  const section = page.getByRole("region", { name: "Destructive" });
  const plain = section.getByRole("button", { name: "Plain outline" });
  const revoke = section.getByRole("button", { name: "Revoke" });
  const solid = section.getByRole("button", { name: "Delete" });

  const destructive = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--destructive)";
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  expect(await style(revoke, "color")).toBe(destructive);
  expect(await style(revoke, "background-color")).toBe(
    await style(plain, "background-color"),
  );
  const standardEdge = await style(revoke, "border-top-color");
  expect(standardEdge).not.toBe(await style(plain, "border-top-color"));

  await page.evaluate(() =>
    document.documentElement.setAttribute("data-contrast", "high"),
  );
  expect(await style(revoke, "border-top-color")).not.toBe(standardEdge);

  // Pressing a filled destructive button drops its shadow like Primary.
  await solid.hover();
  await page.mouse.down();
  await expect(solid).toHaveCSS(
    "box-shadow",
    /^(none|rgba\(0, 0, 0, 0\) 0px 0px 0px 0px(, rgba\(0, 0, 0, 0\) 0px 0px 0px 0px)*)$/,
  );
  await page.mouse.up();
});

test("the responsive footer keeps the safe action last and on top when stacked", async ({
  page,
}) => {
  await page.goto(FIXTURE);
  const footer = page.getByRole("region", { name: "Footer" });
  const revoke = footer.getByRole("button", { name: "Revoke device" });
  const done = footer.getByRole("button", { name: "Done" });
  const width = page.viewportSize()?.width ?? 1440;

  const check = async (stacked: boolean) => {
    const r = await box(revoke);
    const d = await box(done);
    if (stacked) {
      expect(d.y + d.height).toBeLessThanOrEqual(r.y + 0.5);
      expect(Math.abs(d.width - r.width)).toBeLessThanOrEqual(1);
    } else {
      expect(Math.abs(d.y - r.y)).toBeLessThanOrEqual(0.5);
      expect(d.x).toBeGreaterThan(r.x);
    }
  };

  if (width >= 768) {
    await check(false);
    // Wide footers stay right-aligned and content-sized.
    const section = await box(footer);
    const d = await box(done);
    expect(section.x + section.width - (d.x + d.width)).toBeLessThan(40);
    return;
  }
  if (width <= 360) {
    await check(true);
    return;
  }
  await check(false);
  const r = await box(revoke);
  const d = await box(done);
  expect(Math.abs(r.width - d.width)).toBeLessThanOrEqual(1);
  await page.evaluate(() =>
    document.documentElement.setAttribute("data-text-large", ""),
  );
  await check(true);
});

test("three footer actions stack full width on phone, final action on top", async ({
  page,
}) => {
  await page.goto(FIXTURE);
  const width = page.viewportSize()?.width ?? 1440;
  const footer = page
    .getByRole("region", { name: "Three actions" })
    .locator('[data-slot="dialog-footer"]');
  const keep = footer.getByRole("button", { name: "Keep order" });
  const remaining = footer.getByRole("button", { name: "Cancel remaining" });
  const whole = footer.getByRole("button", { name: "Cancel whole order" });
  const k = await box(keep);
  const r = await box(remaining);
  const w = await box(whole);
  if (width >= 768) {
    expect(Math.abs(k.y - w.y)).toBeLessThanOrEqual(0.5);
    expect(w.x).toBeGreaterThan(r.x);
    return;
  }
  const row = await box(footer);
  for (const rect of [k, r, w]) {
    expect(Math.abs(rect.width - row.width)).toBeLessThanOrEqual(1);
  }
  expect(w.y + w.height).toBeLessThanOrEqual(r.y + 0.5);
  expect(r.y + r.height).toBeLessThanOrEqual(k.y + 0.5);
});

test("the phone row sheet pins its actions in the top bar", async ({
  page,
}) => {
  const width = page.viewportSize()?.width ?? 1440;
  test.skip(width >= 768, "The row sheet is a phone island.");
  await page.goto(`${FIXTURE}?row-sheet`);
  const sheet = page.getByRole("dialog", { name: "Add item" });
  await expect(sheet).toBeVisible();
  // A nested field choice keeps its own hidden bar in the same island.
  const bar = sheet.locator('[data-slot="sheet-top-bar"]:visible');
  const cancel = sheet.getByRole("button", { name: "Cancel", exact: true });
  const add = sheet.getByRole("button", { name: "Add item", exact: true });
  const title = sheet.getByRole("heading", { name: "Add item", exact: true });
  // No bottom footer holds the actions any more.
  await expect(sheet.locator('[data-slot="dialog-footer"]')).toHaveCount(0);

  const barBox = await box(bar);
  const c = await box(cancel);
  const a = await box(add);
  const t = await box(title);
  // X, title and Tick share one pinned row at the top of the island.
  expect(
    Math.abs(c.y + c.height / 2 - (barBox.y + barBox.height / 2)),
  ).toBeLessThanOrEqual(1);
  expect(Math.abs(a.y - c.y)).toBeLessThanOrEqual(0.5);
  expect(c.x).toBeLessThan(t.x);
  expect(a.x).toBeGreaterThan(t.x + t.width);
  // The two circles stay a matched pair, and the title keeps its center.
  expect(Math.abs(c.width - a.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(c.height - a.height)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(t.x + t.width / 2 - (barBox.x + barBox.width / 2)),
  ).toBeLessThanOrEqual(1);

  await page.evaluate(() =>
    document.documentElement.setAttribute("data-text-large", ""),
  );
  const largeCancel = await box(cancel);
  expect(largeCancel.height).toBeGreaterThanOrEqual(c.height);
  expect(largeCancel.y).toBeGreaterThanOrEqual(barBox.y);
});
