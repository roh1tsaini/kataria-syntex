import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/app";
import {
  closeSoftKeyboard,
  keyboardInset,
  openSoftKeyboard,
  sheetKeyboardState,
  sheetTapFrames,
  trackSheetTap,
} from "./fixtures/sheet-tap";

declare global {
  interface Window {
    /** Vertical pill positions sampled across frames while switching weight fields. */
    __pillFrames?: Array<number | null>;
  }
}

/**
 * Phone Scan weight. Full pages float one pill above the soft keyboard, or
 * above the page's pinned action bar while the keyboard is closed, for as
 * long as a weight field holds focus. Sheets dock one persistent Scan weight
 * button inside their own card instead, so nothing floats over the page and
 * the card never reserves a gap for it.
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

/** Adds the camera stream the scanner reads, so a tap really opens it. */
async function setUpWithStream(page: Page) {
  await setUp(page);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const context = canvas.getContext("2d");
      const draw = () => {
        if (context) {
          context.fillStyle = "#101010";
          context.fillRect(0, 0, 640, 360);
          context.fillStyle = "#e03030";
          context.fillRect(200, 150, 240, 60);
        }
        requestAnimationFrame(draw);
      };
      draw();
      return canvas.captureStream(15);
    };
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

/** Opens the fixture sheet that docks a Scan button for two weight fields. */
async function openScanSheet(page: Page) {
  await page.goto("/tests/ui/fixtures/overlays.html?kind=scan");
  await page.getByTestId("toggle").click();
  const sheet = page.getByRole("dialog", {
    name: "Scan weight sheet",
    exact: true,
  });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** The shop's reference phone; the narrow-phone project keeps 320 wide. */
const PIXEL_7 = { width: 412, height: 915 };

const liftOf = (page: Page) =>
  sheetKeyboardState(page).then((state) => state.lift);

/** The pill's and the scan button's box against the keyboard's visible bottom. */
async function visibleBottom(page: Page) {
  return page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error("This browser has no visual viewport.");
    return viewport.offsetTop + viewport.height;
  });
}

test("the island holds still when the top-bar Tick is tapped while the keyboard holds it up", async ({
  page,
  isMobile,
}, testInfo) => {
  test.skip(
    !isMobile,
    "The in-card Scan button and the row island are phone controls.",
  );
  if (testInfo.project.name === "phone") await page.setViewportSize(PIXEL_7);
  await setUp(page);
  const sheet = await openBoxSheet(page);
  const gross = sheet.getByLabel("Gross weight", { exact: true });
  await gross.tap();
  await gross.fill("13");

  // The Scan action is docked in the island's own strip, not floated.
  const scan = sheet.locator(".weight-scan-sheet-button");
  await expect(scan).toBeVisible();
  await expect(page.locator(".weight-scan-pill")).toHaveCount(0);

  // The keyboard opens under the island, so it holds a lift through the tap.
  await openSoftKeyboard(page, 380);
  await expect.poll(() => keyboardInset(page)).toBe("380px");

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
    new Set(frames.map((frame) => frame.lift)).size,
    "The island keeps its keyboard lift from the press to the click.",
  ).toBe(1);

  // The press reached the Tick: the box committed and the island closed.
  await expect(sheet).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Edit box 1", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Gross 13 kg")).toBeVisible();
  // The docked button leaves with the island it belongs to.
  await expect(scan).toBeHidden();
});

test("one persistent in-card Scan button serves every weight field in the sheet", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The in-card Scan button is a phone control.");
  await setUp(page);
  const sheet = await openScanSheet(page);

  // Rendered before any weight field was focused: persistent, not focus-gated.
  const scan = sheet.locator(".weight-scan-sheet-button");
  await expect(scan).toBeVisible();
  // Docked inside the card's strip, never a pill floating over the page:
  // the pill only ever portals into the page body for a full-page field,
  // so nothing of it renders in `document.body` for a sheet.
  await expect(page.locator(".weight-scan-pill")).toHaveCount(0);
  // Two weight fields, one shared button.
  await expect(
    sheet.locator('[data-slot="sheet-scan-slot"] .weight-scan-sheet-button'),
  ).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Scan weight", exact: true }),
  ).toHaveCount(1);

  // The hidden description targets the first weight field until staff focus
  // another editable weight field.
  await expect(
    sheet.getByRole("button", {
      name: "Scan weight",
      description: "For First weight",
    }),
  ).toBeVisible();
  await sheet.getByRole("textbox", { name: "Second weight" }).tap();
  await expect(
    sheet.getByRole("button", {
      name: "Scan weight",
      description: "For Second weight",
    }),
  ).toBeVisible();

  // A non-weight field keeps the button and its target.
  await sheet.getByRole("textbox", { name: "Cones", exact: true }).tap();
  await expect(
    sheet.getByRole("button", {
      name: "Scan weight",
      description: "For Second weight",
    }),
  ).toBeVisible();

  // The button is completely inside the sheet card.
  const boxes = await page.evaluate(() => {
    const sheetBox = document
      .querySelector('[data-slot="dialog-content"]')
      ?.getBoundingClientRect();
    const buttonBox = document
      .querySelector(".weight-scan-sheet-button")
      ?.getBoundingClientRect();
    if (!sheetBox || !buttonBox) throw new Error("Missing sheet geometry");
    return {
      sheet: {
        top: sheetBox.top,
        bottom: sheetBox.bottom,
        left: sheetBox.left,
        right: sheetBox.right,
      },
      button: {
        top: buttonBox.top,
        bottom: buttonBox.bottom,
        left: buttonBox.left,
        right: buttonBox.right,
      },
    };
  });
  expect(boxes.button.top).toBeGreaterThanOrEqual(boxes.sheet.top);
  expect(boxes.button.bottom).toBeLessThanOrEqual(boxes.sheet.bottom);
  expect(boxes.button.left).toBeGreaterThanOrEqual(boxes.sheet.left);
  expect(boxes.button.right).toBeLessThanOrEqual(boxes.sheet.right);
});

test("the in-card Scan button hides while its scanner or a choice fills the island", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The in-card Scan button is a phone control.");
  await setUpWithStream(page);
  const sheet = await openScanSheet(page);
  const scan = sheet.locator(".weight-scan-sheet-button");
  await expect(scan).toBeVisible();

  // A tap opens the scanner for the sheet's first weight field.
  await scan.tap();
  const scanner = page.getByRole("dialog", {
    name: "Scan weight",
    exact: true,
  });
  await expect(scanner).toBeVisible();
  await expect(scanner.getByText("For First weight")).toBeVisible();
  // The card's button is gone while its own scanner is open.
  await expect(scan).toBeHidden();
  await scanner.getByRole("button", { name: "Back from scanner" }).tap();
  await expect(scanner).toBeHidden();
  await expect(scan).toBeVisible();

  // A nested choice fills the island: the strip stands down until it closes.
  await sheet.getByRole("combobox", { name: "Weight unit" }).tap();
  // The choice re-labels the island itself ("Weight unit"), so the named
  // dialog locator no longer matches anything: address the card directly.
  const dialog = page.locator('[data-slot="dialog-content"]');
  const choiceScan = dialog.locator(".weight-scan-sheet-button");
  await expect(dialog).toHaveAttribute("data-choosing", "true");
  await expect(choiceScan).toBeHidden();
  await dialog.getByRole("button", { name: "Back to form" }).tap();
  await expect(dialog).not.toHaveAttribute("data-choosing", "true");
  await expect(choiceScan).toBeVisible();
});

test("the in-card Scan button hides while the Android camera prompt sheet is open", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The in-card Scan button is a phone control.");
  await setUp(page);
  await page.addInitScript(() =>
    localStorage.setItem("ks-permissions-setup.v1", "1"),
  );
  await page.goto(
    "/tests/ui/fixtures/overlays.html?kind=scan&androidPermissions=1&permCamera=prompt",
  );
  await page.getByTestId("toggle").click();
  const sheet = page.getByRole("dialog", {
    name: "Scan weight sheet",
    exact: true,
  });
  await expect(sheet).toBeVisible();
  const scan = sheet.locator(".weight-scan-sheet-button");
  await expect(scan).toBeVisible();

  // On Android the camera is explained before the scanner opens.
  await scan.tap();
  const prompt = page.getByRole("dialog", { name: "Allow camera access" });
  await expect(prompt).toBeVisible();
  await expect(scan).toBeHidden();
  await prompt.getByRole("button", { name: "Type instead" }).tap();
  await expect(prompt).toBeHidden();
  await expect(scan).toBeVisible();
});

test("the scan strip rides the keyboard inside the card with no gap", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The in-card Scan button is a phone control.");
  await setUp(page);
  const sheet = await openScanSheet(page);
  const scan = sheet.locator(".weight-scan-sheet-button");
  await sheet.getByRole("textbox", { name: "Second weight" }).tap();
  await openSoftKeyboard(page, 320);
  await expect.poll(() => keyboardInset(page)).toBe("320px");
  // The island lifted for its covered field: by a real positive minimum.
  await expect.poll(() => liftOf(page)).toMatch(/^[1-9]\d*px$/);
  // The rect read below belongs to the focused weight field only while
  // that field still holds the caret.
  await expect(
    sheet.getByRole("textbox", { name: "Second weight" }),
  ).toBeFocused();

  const geo = await page.evaluate(() => {
    const viewport = window.visualViewport;
    const sheetBox = document
      .querySelector('[data-slot="dialog-content"]')
      ?.getBoundingClientRect();
    const slotBox = document
      .querySelector('[data-slot="sheet-scan-slot"]')
      ?.getBoundingClientRect();
    const buttonBox = document
      .querySelector(".weight-scan-sheet-button")
      ?.getBoundingClientRect();
    const fieldBox = document.activeElement?.getBoundingClientRect();
    if (!viewport || !sheetBox || !slotBox || !buttonBox || !fieldBox)
      throw new Error("Missing keyboard scan geometry");
    return {
      visibleBottom: viewport.offsetTop + viewport.height,
      sheetBottom: sheetBox.bottom,
      slotBottom: slotBox.bottom,
      buttonBottom: buttonBox.bottom,
      fieldBottom: fieldBox.bottom,
    };
  });
  // The strip sits on the keyboard's top edge, still inside the card.
  expect(Math.abs(geo.slotBottom - geo.visibleBottom)).toBeLessThanOrEqual(1);
  expect(geo.slotBottom).toBeLessThanOrEqual(geo.sheetBottom + 1);
  // The button stays visible above the keyboard, and so does the field.
  expect(geo.buttonBottom).toBeLessThanOrEqual(geo.visibleBottom + 1);
  expect(geo.fieldBottom).toBeLessThanOrEqual(geo.visibleBottom + 1);
  // The lift is the minimum for the covered field, well below the keys.
  const lift = parseFloat(await liftOf(page));
  expect(lift).toBeGreaterThan(0);
  expect(lift).toBeLessThan(320);
});

test("the sheet's Scan button sits in the tab order after the fields and stays put", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The in-card Scan button is a phone control.");
  await setUp(page);
  const sheet = await openScanSheet(page);
  const scan = sheet.locator(".weight-scan-sheet-button");
  await expect(scan).toBeVisible();

  // Tab from the last field reaches the card's Scan button.
  await sheet.getByRole("textbox", { name: "Cones", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(scan).toBeFocused();
  await expect(scan).toBeVisible();

  // Moving focus past it keeps it docked: it is persistent, not focus-gated.
  await page.keyboard.press("Tab");
  await expect(scan).not.toBeFocused();
  await expect(scan).toBeVisible();
});

test("the in-card Scan button echoes a press without opening the scanner", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The in-card Scan button is a phone control.");
  await setUp(page);
  const sheet = await openBoxSheet(page);
  const gross = sheet.getByLabel("Gross weight", { exact: true });
  await gross.tap();
  await gross.fill("13");
  const scan = sheet.locator(".weight-scan-sheet-button");
  await expect(scan).toBeVisible();
  await expect(scan).not.toHaveAttribute("data-pressed", "");

  // A tap cancels the pointerdown default to keep the keyboard on the field,
  // which also suppresses `:active`; the press echo comes from state.
  await scan.dispatchEvent("pointerdown", { isPrimary: true });
  await expect(scan).toHaveAttribute("data-pressed", "");
  await page.evaluate(() =>
    window.dispatchEvent(new PointerEvent("pointerup")),
  );
  await expect(scan).not.toHaveAttribute("data-pressed", "");

  // The dispatch never reached click, so the field kept its value and the
  // scanner stayed closed.
  await expect(gross).toHaveValue("13");
  await expect(
    page.getByRole("dialog", { name: "Scan weight", exact: true }),
  ).toHaveCount(0);
  await expect(scan).toBeVisible();
});
