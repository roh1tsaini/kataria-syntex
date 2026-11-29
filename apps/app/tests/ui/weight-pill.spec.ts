import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/app";
import { sheetTapFrames, trackSheetTap } from "./fixtures/sheet-tap";

declare global {
  interface Window {
    /** Vertical pill positions sampled across frames while switching weight fields. */
    __pillFrames?: Array<number | null>;
  }
}

/**
 * Phone Scan weight pill. It floats just above the soft keyboard and lifts a
 * row island by its own height, so the island must keep that gap until the tap
 * that ends the field's focus has landed; otherwise the island drops under the
 * finger and the pressed control is no longer where it was.
 */

async function setUp(page: Page) {
  await page.addInitScript(() => {
    const devices = navigator.mediaDevices;
    if (!devices) return;
    devices.enumerateDevices = async () => [
      {
        deviceId: "test-camera",
        groupId: "test",
        kind: "videoinput",
        label: "",
        toJSON: () => ({}),
      } as MediaDeviceInfo,
    ];
  });
}

async function openBoxSheet(page: Page) {
  await page.goto("/packing?task=new");
  await page.getByRole("button", { name: "Add box", exact: true }).tap();
  const sheet = page.getByRole("dialog", { name: "Add box", exact: true });
  await expect(sheet).toBeVisible();
  await sheet.getByLabel("Cones", { exact: true }).fill("12");
  return sheet;
}

/** The shop's reference phone; the narrow-phone project keeps 320 wide. */
const PIXEL_7 = { width: 412, height: 915 };

const pillSpace = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.style.getPropertyValue(
        "--weight-scan-pill-space",
      ) || "none",
  );

test("the island holds still when the top-bar Tick is tapped after typing a weight", async ({
  page,
  isMobile,
}, testInfo) => {
  test.skip(!isMobile, "The pill and the row island are phone controls.");
  if (testInfo.project.name === "phone") await page.setViewportSize(PIXEL_7);
  await setUp(page);
  const sheet = await openBoxSheet(page);
  const gross = sheet.getByLabel("Gross weight", { exact: true });
  await gross.tap();
  await gross.fill("13");

  // The pill is up and the island has given it room to sit clear of the keys.
  await expect(page.locator(".weight-scan-pill")).toBeVisible();
  await expect.poll(() => pillSpace(page)).not.toBe("none");

  await trackSheetTap(page);
  await sheet.getByRole("button", { name: "Add box", exact: true }).tap();
  const frames = await sheetTapFrames(page);

  expect(frames.map((frame) => frame.stage)).toEqual([
    "pointerdown",
    "pointerup",
    "click",
  ]);
  expect(
    new Set(frames.map((frame) => frame.top)).size,
    "The island's top edge never moves under the finger.",
  ).toBe(1);
  expect(
    new Set(frames.map((frame) => frame.space)).size,
    "The island keeps the pill's gap from the press to the click.",
  ).toBe(1);
  expect(
    frames.at(-1)?.space,
    "The pill's gap is still reserved when the click lands.",
  ).not.toBe("none");

  // The press reached the Tick: the box committed and the island closed.
  await expect(sheet).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Edit box 1", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Gross 13 kg")).toBeVisible();
  await expect(page.locator(".weight-scan-pill")).toHaveCount(0);
  // The gap goes with the field that needed it.
  await expect.poll(() => pillSpace(page)).toBe("none");
});

test("keyboard Tab moves from the weight field to the pill and then out", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The pill is a phone control.");
  await setUp(page);
  const sheet = await openBoxSheet(page);
  const gross = sheet.getByLabel("Gross weight", { exact: true });
  await gross.tap();
  await gross.fill("13");
  const pill = page.locator(".weight-scan-pill");
  await expect(pill).toBeVisible();
  await expect.poll(() => pillSpace(page)).not.toBe("none");

  // Tabbing once reaches the Scan weight pill while keeping it mounted.
  await page.keyboard.press("Tab");
  await expect(pill).toBeVisible();
  await expect(pill).toBeFocused();
  await expect.poll(() => pillSpace(page)).not.toBe("none");

  // Tabbing again moves focus past both and unmounts the pill and its gap.
  await page.keyboard.press("Tab");
  await expect(pill).toHaveCount(0);
  await expect.poll(() => pillSpace(page)).toBe("none");
});

test("moving to the next weight field keeps the pill on screen", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The pill is a phone control.");
  await setUp(page);
  await page.goto("/raw-material");
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const gross = page.getByLabel("Gross weight", { exact: false }).first();
  const tare = page.getByLabel("Tare weight", { exact: false }).first();
  await gross.tap();
  await gross.fill("13");

  const pill = page.locator(".weight-scan-pill");
  await expect(pill).toBeVisible();
  const before = await pill.boundingBox();
  await page.evaluate(() => {
    window.__pillFrames = [];
    const sample = () => {
      const rect = document
        .querySelector(".weight-scan-pill")
        ?.getBoundingClientRect();
      window.__pillFrames?.push(rect ? Math.round(rect.top) : null);
      if ((window.__pillFrames?.length ?? 0) < 60)
        requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });

  await tare.tap();
  await tare.fill("1");
  await page.waitForTimeout(200);
  const frames = await page.evaluate(() => window.__pillFrames ?? []);
  expect(
    frames.filter((top) => top === null),
    "The pill stays on screen while the next weight field takes over.",
  ).toEqual([]);
  // Sub-pixel layout rounding may move the pill by one pixel; anything more
  // would be a visible jump.
  const after = await pill.boundingBox();
  if (!before || !after) throw new Error("Missing pill geometry");
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
  expect(after.width).toBe(before.width);
  expect(after.height).toBe(before.height);
});

test("the pill echoes a press while keeping the keyboard on the field", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The pill is a phone control.");
  await setUp(page);
  const sheet = await openBoxSheet(page);
  const gross = sheet.getByLabel("Gross weight", { exact: true });
  await gross.tap();
  await gross.fill("13");
  const pill = page.locator(".weight-scan-pill");
  await expect(pill).toBeVisible();
  await expect(pill).not.toHaveAttribute("data-pressed", "");

  // A tap cancels the pointerdown default to keep the keyboard on the field,
  // which also suppresses `:active`; the press echo comes from state.
  await pill.dispatchEvent("pointerdown", { isPrimary: true });
  await expect(pill).toHaveAttribute("data-pressed", "");
  await page.evaluate(() =>
    window.dispatchEvent(new PointerEvent("pointerup")),
  );
  await expect(pill).not.toHaveAttribute("data-pressed", "");

  // Pressing the pill never filled the field or opened the scanner by itself.
  await expect(gross).toHaveValue("13");
  await expect(
    page.getByRole("dialog", { name: "Scan weight", exact: true }),
  ).toHaveCount(0);
  await expect(pill).toBeVisible();
});
