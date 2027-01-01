import type { Page } from "@playwright/test";
import { androidKeyboard, installAndroidShell } from "./fixtures/android-shell";
import { expect, test as appTest } from "./fixtures/app";

/**
 * The soft keyboard, and what a phone has to do while it moves. Laying the page
 * out on every frame of that movement is what makes a phone stutter, so the
 * page is laid out once and everything else is a transform.
 */
const test = appTest.extend<{
  shell: "android" | "browser";
  path: string;
}>({
  path: ["/challans?task=new", { option: true }],
  shell: ["android", { option: true }],
});
test.use({ reducedMotion: "no-preference" });

const KEYBOARD = 320;
const BAR = '.work-page-actions[data-placement="footer"]:visible';
const FIELD =
  '#main-content input:not([type="checkbox"], [type="radio"], [aria-hidden]):visible';

/** `bar` is null while the bar is not painted. */
type Place = {
  bar: number | null;
  field: number;
  list: number | null;
  window: number;
};

/** Every place the bar, the focused field and its list are painted at. */
async function places(page: Page, act: () => Promise<unknown>) {
  await page.evaluate(() => {
    const seen: Place[] = [];
    Object.assign(window, { __places: seen });
    const until = performance.now() + 2500;
    // After the frame's own callbacks, so it reads what was painted.
    const next = () => requestAnimationFrame(() => setTimeout(look));
    const look = () => {
      const box = (selector: string) =>
        document.querySelector(selector)?.getBoundingClientRect();
      const bar = document.querySelector(
        '.work-page-actions[data-placement="footer"]',
      );
      const active = document.activeElement;
      const field = (
        active?.closest('[data-slot="input-group"]') ?? active
      )?.getBoundingClientRect();
      const list = box('[data-slot="combobox-content"]');
      if (bar && field)
        seen.push({
          bar: bar.checkVisibility({ visibilityProperty: true })
            ? bar.getBoundingClientRect().bottom
            : null,
          field: field.bottom,
          list: list ? list.top - field.bottom : null,
          window: window.innerHeight,
        });
      if (performance.now() < until) next();
    };
    next();
  });
  await page.waitForFunction(
    () => (window as unknown as { __places: Place[] }).__places.length > 0,
  );
  await act();
  await page.waitForTimeout(2600);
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

test.beforeEach(async ({ page, shell, path }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 768, "Phone only.");
  if (shell === "android") await installAndroidShell(page);
  await page.goto(path);
  if (path.startsWith("/challans"))
    // The first page of a cold browser can take a while to arrive.
    await expect(page.getByRole("combobox", { name: "Party" })).toBeVisible({
      timeout: 45_000,
    });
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

for (const place of ["first", "last"] as const)
  test(`the bottom bar stands still and the keys cover it, ${place} field`, async ({
    page,
  }) => {
    const height = page.viewportSize()?.height ?? 0;
    const save = page
      .locator(BAR)
      .getByRole("button", { name: "Save challan" });
    const field = page.locator(FIELD)[place]();
    await field.focus();

    let heldWhileRising = false;
    const up = await places(page, async () => {
      heldWhileRising = await page.evaluate((keys) => {
        (window as unknown as { __keyboard: (px: number) => void }).__keyboard(
          keys,
        );
        return (
          document
            .querySelector('.work-page-actions[data-placement="footer"]')
            ?.checkVisibility({ visibilityProperty: true }) ?? false
        );
      }, KEYBOARD);
    });
    // Painted in its own place until the keys are up, and not at all after.
    expect(heldWhileRising).toBe(true);
    for (const { bar } of up) expect(bar ?? height).toBeCloseTo(height, 0);
    expect(up.at(-1)?.bar).toBeNull();
    expectOneWay(up.map((seen) => seen.field));
    const block = await field
      .locator("xpath=ancestor-or-self::*[@data-slot='field'][1]")
      .or(field)
      .first()
      .boundingBox();
    expect((block?.y ?? 0) + (block?.height ?? 0)).toBeLessThanOrEqual(
      height - KEYBOARD,
    );
    await expect(save).toBeHidden();
    await page
      .locator('.work-page-actions [data-variant="default"]')
      .evaluate((button: HTMLElement) => button.focus());
    await expect(field).toBeFocused();

    const down = await places(page, () => androidKeyboard(page, 0));
    for (const { bar } of down) expect(bar ?? height).toBeCloseTo(height, 0);
    expect(down.at(-1)?.bar).not.toBeNull();
    await expect(save).toBeVisible();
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
  expect(
    new Set(seen.map((place) => place.bar && Math.round(place.bar))).size,
  ).toBe(1);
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

test.describe("a phone whose window shrinks for the keyboard", () => {
  test.use({ shell: "browser" });
  test("never paints the bottom bar above the keys", async ({ page }) => {
    const size = page.viewportSize();
    if (!size) throw new Error("This test needs a fixed window.");
    await page.locator(FIELD).first().focus();
    const seen = await places(page, async () => {
      await page.setViewportSize({
        ...size,
        height: size.height - KEYBOARD,
      });
      await page.waitForTimeout(500);
      await page.setViewportSize(size);
    });
    const short = seen.filter((place) => place.window < size.height);
    expect(short.length).toBeGreaterThan(3);
    expect(short.filter((place) => place.bar !== null)).toEqual([]);
    expect(seen.at(-1)?.bar).toBeCloseTo(size.height, 0);
  });
});

test.describe("a popup on a small phone", () => {
  test.use({ path: "/settings?section=account" });
  test("keeps its last field clear of the keys", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.getByRole("button", { name: "Edit profile" }).click();
    const email = page.getByRole("dialog").getByLabel("Email");
    await email.focus();
    await androidKeyboard(page, 250);
    await expect
      .poll(async () => {
        const box = await email.boundingBox();
        return (box?.y ?? 0) + (box?.height ?? 0);
      })
      .toBeLessThanOrEqual(568 - 250);
  });
});
