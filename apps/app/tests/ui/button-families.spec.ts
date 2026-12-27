import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures/app";

/**
 * Shared button families: touch targets, visible toggle state, and where the
 * safe and destructive actions sit in a footer.
 */

const FIXTURE = "/tests/ui/fixtures/buttons.html";

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  expect(rect).not.toBeNull();
  return rect ?? { x: 0, y: 0, width: 0, height: 0 };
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

test.describe("wide coarse pointer", () => {
  test.use({
    viewport: { width: 1024, height: 768 },
    isMobile: true,
    hasTouch: true,
  });

  test("touch screens keep every control at the 44px minimum", async ({
    page,
  }) => {
    await page.goto(FIXTURE);
    expect(
      await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
    ).toBe(true);
    for (const circle of Object.values(circles(page))) {
      const rect = await box(circle);
      expect(rect.width).toBeGreaterThanOrEqual(44);
      expect(rect.height).toBeGreaterThanOrEqual(44);
    }
    // The icon-only appearance choice sits beside Back on sign-in screens.
    const theme = page
      .getByRole("region", { name: "Theme" })
      .locator('[data-slot="select-trigger"]');
    expect((await box(theme)).height).toBeGreaterThanOrEqual(44);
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
  expect(c.y).toBeGreaterThanOrEqual(barBox.y);
  expect(Math.abs(a.y - c.y)).toBeLessThanOrEqual(1);
  expect(c.x + c.width).toBeLessThanOrEqual(t.x);
  expect(a.x).toBeGreaterThanOrEqual(t.x + t.width);

  await page.evaluate(() =>
    document.documentElement.setAttribute("data-text-large", ""),
  );
  const largeCancel = await box(cancel);
  expect(largeCancel.height).toBeGreaterThanOrEqual(c.height);
  expect(largeCancel.y).toBeGreaterThanOrEqual(barBox.y);
});
