import type { Locator, Page, TestInfo } from "@playwright/test";
import { test, expect } from "./fixtures/app";
import type { ScaleScript } from "./fixtures/fake-scale-reading";

/**
 * Camera weight scan on a real weight field. Camera scanning is phone-only:
 * the flow tests run on the phone projects, while the wide PC web project
 * never offers a scan action. The camera is a moving canvas stream and the
 * reader is scripted (tests/ui/fixtures/fake-scale-reading.ts), so these
 * cover the screen's behaviour, not recognition accuracy.
 */

type Camera = "working" | "blocked" | "none";

/** Camera scanning is phone-only; flow tests skip the wide PC web project. */
function skipOnWide(testInfo: TestInfo): void {
  test.skip(testInfo.project.name === "wide", "Camera scanning is phone-only.");
}

async function setUp(
  page: Page,
  camera: Camera,
  script?: ScaleScript,
  torch = false,
) {
  await page.addInitScript(
    ({ camera, script, torch }) => {
      if (script) window.__kcScaleScript = script;
      const devices = navigator.mediaDevices;
      devices.enumerateDevices = async () =>
        camera === "none"
          ? []
          : [
              {
                deviceId: "test-camera",
                groupId: "test",
                kind: "videoinput",
                label: "",
                toJSON: () => ({}),
              } as MediaDeviceInfo,
            ];
      devices.getUserMedia = async () => {
        if (camera === "blocked")
          throw new DOMException("Blocked in test", "NotAllowedError");
        if (camera === "none")
          throw new DOMException("No camera in test", "NotFoundError");
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 360;
        const context = canvas.getContext("2d");
        let tick = 0;
        const draw = () => {
          tick += 1;
          if (context) {
            context.fillStyle = "#101010";
            context.fillRect(0, 0, 640, 360);
            context.fillStyle = "#e03030";
            context.fillRect(200 + (tick % 4), 150, 240, 60);
          }
          requestAnimationFrame(draw);
        };
        draw();
        const stream = canvas.captureStream(15);
        if (torch) {
          // A rear camera with a flash: report torch and accept the toggle.
          for (const track of stream.getVideoTracks()) {
            track.getCapabilities = () =>
              ({ torch: true }) as MediaTrackCapabilities;
            track.applyConstraints = async () => {};
          }
        }
        return stream;
      };
    },
    { camera, script, torch },
  );
}

async function openPackingBox(page: Page) {
  await page.goto("/packing?task=new");
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    await page.getByRole("button", { name: "Add box", exact: true }).tap();
    const form = page.getByRole("dialog", { name: "Add box", exact: true });
    await expect(form).toBeVisible();
    const gross = form.getByRole("textbox", { name: /^Gross weight/ });
    await expect(gross).toBeVisible();
    return { form, gross };
  }
  const form = page.locator('[data-work-page="packing-form"]');
  const gross = form.getByLabel("Gross weight", { exact: true }).first();
  await expect(gross).toBeVisible();
  return { form, gross };
}

/**
 * The scan affordance for one weight field on phone: a floating "Scan weight"
 * pill above the keyboard on full pages (while the field has focus) or one
 * persistent button docked inside a sheet's card. Wide PC web and Desktop
 * never offer any scan affordance.
 */
async function scanFrom(page: Page, field: Locator) {
  const docked = page.locator(".weight-scan-sheet-button");
  if (await docked.isVisible()) {
    await docked.click();
    return;
  }
  await field.focus();
  const pill = page.getByRole("button", {
    name: "Scan weight",
    description: "For Gross weight",
  });
  await expect(pill).toBeVisible();
  await pill.click();
}

/** Whether the phone scan affordance is offered at all, without opening the scanner. */
async function expectScanOffered(page: Page, field: Locator, offered: boolean) {
  await field.focus();
  const scan = page.getByRole("button", {
    name: "Scan weight",
    description: "For Gross weight",
  });
  await expect(scan).toHaveCount(offered ? 1 : 0);
}

test("typing stays the default and Scan hides without a camera", async ({
  page,
}, testInfo) => {
  skipOnWide(testInfo);
  await setUp(page, "none");
  const { gross } = await openPackingBox(page);
  await gross.fill("12.5");
  await expect(gross).toHaveValue("12.5");
  await expectScanOffered(page, gross, false);
});

test("locks a steady reading and fills the field only when used", async ({
  page,
}, testInfo) => {
  skipOnWide(testInfo);
  await setUp(page, "working", {
    reads: ["18.380", "18.380", "18.400"],
    loadDelayMs: 300,
  });
  const { gross } = await openPackingBox(page);
  await gross.fill("1");
  const id = await gross.getAttribute("id");
  await scanFrom(page, gross);
  const dialog = page.getByRole("dialog", { name: "Scan weight" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("For Gross weight")).toBeVisible();
  const use = dialog.getByRole("button", { name: "Use 18.400 kg" });
  await expect(use).toBeVisible();
  await expect(use).toBeFocused();
  await expect(
    dialog.getByText("Weight locked", { exact: true }),
  ).toBeVisible();
  // Nothing fills until staff choose Use (the field sits behind the modal).
  await expect(page.locator(`[id="${id}"]`)).toHaveValue("1");

  await dialog.getByRole("button", { name: "Scan again" }).click();
  await expect(use).toBeVisible();
  await use.click();
  await expect(dialog).toBeHidden();
  await expect(gross).toHaveValue("18.400");
  await expect(gross).toBeFocused();
  // Still an ordinary field: staff can correct the scanned value.
  await gross.fill("18.45");
  await expect(gross).toHaveValue("18.45");
});

test("explains a reading the form would reject and leaves it to fix", async ({
  page,
}, testInfo) => {
  skipOnWide(testInfo);
  await setUp(page, "working", { reads: ["2.3455"] });
  const { form, gross } = await openPackingBox(page);
  await scanFrom(page, gross);
  const dialog = page.getByRole("dialog", { name: "Scan weight" });
  await expect(dialog.getByRole("alert")).toContainText("3 decimal places");
  await dialog.getByRole("button", { name: "Use 2.3455 kg" }).click();
  await expect(gross).toHaveValue("2.3455");
  await expect(form.getByText(/saved to 3 decimal places/)).toBeVisible();
  await gross.fill("2.346");
  await expect(form.getByText(/saved to 3 decimal places/)).toHaveCount(0);
});

test("guides staff when the display stays unreadable", async ({
  page,
}, testInfo) => {
  skipOnWide(testInfo);
  await setUp(page, "working", { reads: [null] });
  const { gross } = await openPackingBox(page);
  await gross.fill("7");
  await scanFrom(page, gross);
  const dialog = page.getByRole("dialog", { name: "Scan weight" });
  await expect(
    dialog.getByText("Fit the scale display in the box"),
  ).toBeVisible();
  await expect(dialog.getByText("Can’t read the display")).toBeVisible({
    timeout: 8_000,
  });
  await expect(dialog.getByText(/avoid glare/)).toBeVisible();
  await dialog.getByRole("button", { name: "Type instead" }).click();
  await expect(dialog).toBeHidden();
  await expect(gross).toHaveValue("7");
  await expect(gross).toBeFocused();
});

test("explains blocked camera access in plain words", async ({
  page,
}, testInfo) => {
  skipOnWide(testInfo);
  await setUp(page, "blocked", { reads: [null] });
  const { gross } = await openPackingBox(page);
  await scanFrom(page, gross);
  const dialog = page.getByRole("dialog", { name: "Scan weight" });
  await expect(dialog.getByRole("alert")).toContainText(
    "Camera access blocked",
  );
  await expect(
    dialog.getByRole("button", { name: "Try camera again" }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Type instead" }),
  ).toBeVisible();
});

test("offers a retry when the reader cannot start", async ({
  page,
}, testInfo) => {
  skipOnWide(testInfo);
  await setUp(page, "working", { reads: [null], failLoad: true });
  const { gross } = await openPackingBox(page);
  await scanFrom(page, gross);
  const dialog = page.getByRole("dialog", { name: "Scan weight" });
  await expect(dialog.getByRole("alert")).toContainText(
    "Weight reader didn’t start",
  );
  await expect(dialog.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("the scanner Back is a visible outline circle and Torch shows when it is on", async ({
  page,
}, testInfo) => {
  skipOnWide(testInfo);
  await setUp(page, "working", { reads: [] }, true);
  const { gross } = await openPackingBox(page);
  await scanFrom(page, gross);
  const dialog = page.getByRole("dialog", { name: "Scan weight" });
  await expect(dialog).toBeVisible();
  const circle = dialog.getByRole("button", { name: "Back from scanner" });
  await expect(circle).toBeVisible();
  const look = await circle.evaluate((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      ratio: rect.width / rect.height,
      background: style.backgroundColor,
      border: style.borderTopColor,
      borderWidth: parseFloat(style.borderTopWidth),
    };
  });
  expect(look.ratio).toBeCloseTo(1, 2);
  expect(look.background).not.toBe("rgba(0, 0, 0, 0)");
  // Same page Back as the QR scanner: --card fill and a visible edge.
  expect(look.borderWidth).toBeGreaterThan(0);
  expect(look.border).not.toBe("rgba(0, 0, 0, 0)");

  const torch = dialog.getByRole("button", { name: "Torch" });
  await expect(torch).toHaveAttribute("aria-pressed", "false");
  const off = await torch.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  await torch.click();
  await expect(torch).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() =>
      torch.evaluate((element) => getComputedStyle(element).backgroundColor),
    )
    .not.toBe(off);
});

test("Torch stays tappable while the reading tips are open", async ({
  page,
}, testInfo) => {
  skipOnWide(testInfo);
  await setUp(page, "working", { reads: [null] }, true);
  const { gross } = await openPackingBox(page);
  await scanFrom(page, gross);
  const dialog = page.getByRole("dialog", { name: "Scan weight" });
  await expect(dialog.getByText("Can’t read the display")).toBeVisible({
    timeout: 8_000,
  });
  const torch = dialog.getByRole("button", { name: "Torch" });
  // Nothing covers the centre of Torch, so a tap reaches it.
  const onTop = await torch.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    return hit !== null && element.contains(hit);
  });
  expect(onTop).toBe(true);
  const tips = await dialog
    .locator(".weight-scan-help")
    .evaluate((element) => element.getBoundingClientRect().top);
  const torchBottom = await torch.evaluate(
    (element) => element.getBoundingClientRect().bottom,
  );
  expect(tips).toBeGreaterThanOrEqual(torchBottom);
  await torch.click();
  await expect(torch).toHaveAttribute("aria-pressed", "true");
});

test("wide PC web never offers a scan action, even when a webcam exists", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "wide",
    "Runs on the wide PC web project.",
  );
  // A fake webcam (videoinput) is present, but camera scanning is phone-only.
  await setUp(page, "working");
  const { gross } = await openPackingBox(page);
  await expect(
    page.getByRole("button", { name: "Scan from scale", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Scan weight" })).toHaveCount(
    0,
  );
  // Typing stays the default on PC web.
  await gross.fill("12.5");
  await expect(gross).toHaveValue("12.5");
});
