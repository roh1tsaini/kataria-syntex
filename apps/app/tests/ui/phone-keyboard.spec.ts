import type { Page } from "@playwright/test";
import { androidKeyboard, installAndroidShell } from "./fixtures/android-shell";
import { expect, test } from "./fixtures/app";

/**
 * The soft keyboard, and what a phone has to do while it moves. Laying the page
 * out on every frame of that movement is what makes a phone stutter, so the
 * page is laid out once and everything else is a transform.
 */
test.use({ contextOptions: { reducedMotion: "no-preference" } });

const KEYBOARD = 320;
const BAR = '.work-page-actions[data-placement="footer"]:visible';
const FIELD =
  '#main-content input:not([type="checkbox"], [type="radio"]):visible';

type Place = { bar: number; field: number; list: number | null };

/** Every place the bar, the focused field and its list are painted at. */
async function places(page: Page, act: () => Promise<unknown>) {
  await page.evaluate(() => {
    const seen: Place[] = [];
    Object.assign(window, { __places: seen });
    const until = performance.now() + 1500;
    const look = () => {
      const box = (selector: string) =>
        document.querySelector(selector)?.getBoundingClientRect();
      const bar = box('.work-page-actions[data-placement="footer"]');
      const active = document.activeElement;
      const field = (
        active?.closest('[data-slot="input-group"]') ?? active
      )?.getBoundingClientRect();
      const list = box('[data-slot="combobox-content"]');
      if (bar && field)
        seen.push({
          bar: bar.bottom,
          field: field.bottom,
          list: list ? list.top - field.bottom : null,
        });
      if (performance.now() < until) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await act();
  await page.waitForTimeout(1600);
  return page.evaluate(
    () => (window as unknown as { __places: Place[] }).__places,
  );
}

/** One movement, in one direction. A jump back is what a person notices. */
function expectOneWay(values: number[]) {
  const way = Math.sign((values.at(-1) ?? 0) - (values[0] ?? 0));
  const back = values.filter(
    (value, index) => (value - (values[index - 1] ?? value)) * way < -1,
  );
  expect(back, values.map(Math.round).join(" ")).toEqual([]);
}

async function layouts(page: Page, act: () => Promise<unknown>) {
  const client = await page.context().newCDPSession(page);
  await client.send("Performance.enable");
  const count = async () =>
    (await client.send("Performance.getMetrics")).metrics.find(
      ({ name }) => name === "LayoutCount",
    )?.value ?? 0;
  const before = await count();
  await act();
  await page.waitForTimeout(500);
  const cost = (await count()) - before;
  await client.detach();
  return cost;
}

test.beforeEach(async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 768, "Phone only.");
  await installAndroidShell(page);
  await page.goto("/challans?task=new");
  await expect(page.locator(BAR)).toBeVisible();
  await page.waitForLoadState("networkidle");
});

test("the keyboard costs a handful of layouts, not one per frame", async ({
  page,
}) => {
  await page.locator(FIELD).last().focus();
  // Opening and closing run for 17 frames each at 60 a second.
  expect(
    await layouts(page, () => androidKeyboard(page, KEYBOARD)),
  ).toBeLessThan(8);
  expect(await layouts(page, () => androidKeyboard(page, 0))).toBeLessThan(8);
});

test("the save bar glides one way with the keyboard and keeps its main button", async ({
  page,
}) => {
  const height = page.viewportSize()?.height ?? 0;
  const bar = page.locator(BAR);
  const buttons = bar.getByRole("button");
  const all = await buttons.count();
  await page.locator(FIELD).last().focus();

  const up = await places(page, () => androidKeyboard(page, KEYBOARD));
  expectOneWay(up.map((place) => place.bar));
  expect(up.at(-1)?.bar).toBeCloseTo(height - KEYBOARD, 0);
  await expect(buttons).toHaveCount(1);
  await expect(buttons).toHaveText("Save challan");
  expect(up.at(-1)?.field).toBeLessThanOrEqual(
    (await bar.boundingBox())?.y ?? 0,
  );

  const down = await places(page, () => androidKeyboard(page, 0));
  expectOneWay(down.map((place) => place.bar));
  expect(down.at(-1)?.bar).toBeCloseTo(height, 0);
  await expect(buttons).toHaveCount(all);
});

for (const name of ["Party", "Denier", "Color"])
  test(`the ${name} list hangs from its field on every frame, clear of the keyboard`, async ({
    page,
  }) => {
    const field = page.getByRole("combobox", { name }).first();
    const seen = await places(page, async () => {
      await field.tap();
      await androidKeyboard(page, KEYBOARD);
    });
    const open = seen.filter((place) => place.list !== null);
    expect(open.length).toBeGreaterThan(3);
    for (const { list } of open) {
      // Below the field by one small gap, never over it and never adrift.
      expect(list ?? 0).toBeGreaterThan(3);
      expect(list ?? 0).toBeLessThan(9);
    }
    expectOneWay(open.map((place) => place.field));
    const list = await page
      .locator('[data-slot="combobox-content"]')
      .boundingBox();
    expect((list?.y ?? 0) + (list?.height ?? 0)).toBeLessThanOrEqual(
      (page.viewportSize()?.height ?? 0) - KEYBOARD,
    );
  });

test("the page behind a sheet stands still while the sheet has the keyboard", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Add tare" }).first().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await sheet.locator("input").first().focus();
  await page.waitForTimeout(400);
  const seen = await places(page, async () => {
    await androidKeyboard(page, KEYBOARD);
    await page.waitForTimeout(350);
    await androidKeyboard(page, 0);
  });
  expect(new Set(seen.map((place) => Math.round(place.bar))).size).toBe(1);
});

test("a tap opens the list and leaves it open where nothing glides", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const name of ["Denier", "Color"]) {
    const field = page.getByRole("combobox", { name }).first();
    await field.tap();
    await expect(page.getByRole("option").first()).toBeVisible();
    await page.waitForTimeout(200);
    await expect(field).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
  }
});
