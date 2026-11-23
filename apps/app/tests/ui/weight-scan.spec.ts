import type { Page } from "@playwright/test";
import { test, expect, receiptPage, receiptRows } from "./fixtures/app";
import type { ScaleScript } from "./fixtures/fake-scale-reading";

/**
 * Camera weight scan on a real weight field. The camera is a moving canvas
 * stream and the reader is scripted (tests/ui/fixtures/fake-scale-reading.ts),
 * so these cover the screen's behaviour, not recognition accuracy.
 */

type Camera = "working" | "blocked" | "none";

async function setUp(page: Page, camera: Camera, script?: ScaleScript) {
  await page.addInitScript(
    ({ camera, script }) => {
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
        return canvas.captureStream(15);
      };
    },
    { camera, script },
  );
}

async function openReceipt(page: Page) {
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  const form = receiptPage(page);
  const gross = form.getByRole("textbox", { name: /^Gross weight/ });
  await expect(gross).toBeVisible();
  return { form, gross };
}

const scanButton = (page: Page) =>
  receiptPage(page).getByRole("button", {
    name: "Scan from scale",
    description: "For Gross weight",
  });

test("typing stays the default and Scan hides without a camera", async ({
  page,
}) => {
  await setUp(page, "none");
  const { gross } = await openReceipt(page);
  await gross.fill("12.5");
  await expect(gross).toHaveValue("12.5");
  await expect(scanButton(page)).toHaveCount(0);
});

test("locks a steady reading and fills the field only when used", async ({
  page,
}) => {
  await setUp(page, "working", {
    reads: ["18.380", "18.380", "18.400"],
    loadDelayMs: 300,
  });
  const { gross } = await openReceipt(page);
  await gross.fill("1");
  const id = await gross.getAttribute("id");
  await scanButton(page).click();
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
}) => {
  await setUp(page, "working", { reads: ["2.3455"] });
  const { form, gross } = await openReceipt(page);
  await scanButton(page).click();
  const dialog = page.getByRole("dialog", { name: "Scan weight" });
  await expect(dialog.getByRole("alert")).toContainText("3 decimal places");
  await dialog.getByRole("button", { name: "Use 2.3455 kg" }).click();
  await expect(gross).toHaveValue("2.3455");
  await expect(form.getByText(/saved to 3 decimal places/)).toBeVisible();
  await gross.fill("2.346");
  await expect(form.getByText(/saved to 3 decimal places/)).toHaveCount(0);
});

test("guides staff when the display stays unreadable", async ({ page }) => {
  await setUp(page, "working", { reads: [null] });
  const { gross } = await openReceipt(page);
  await gross.fill("7");
  await scanButton(page).click();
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

test("explains blocked camera access in plain words", async ({ page }) => {
  await setUp(page, "blocked", { reads: [null] });
  await openReceipt(page);
  await scanButton(page).click();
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

test("offers a retry when the reader cannot start", async ({ page }) => {
  await setUp(page, "working", { reads: [null], failLoad: true });
  await openReceipt(page);
  await scanButton(page).click();
  const dialog = page.getByRole("dialog", { name: "Scan weight" });
  await expect(dialog.getByRole("alert")).toContainText(
    "Weight reader didn’t start",
  );
  await expect(dialog.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("job-work send weights offer Scan too", async ({ page }) => {
  await setUp(page, "working", { reads: ["25.000"] });
  await page.goto("/send-to-job-worker");
  await page.getByRole("button", { name: "Send yarn", exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: "Scan from scale",
      description: "For Gross (kg)",
    }),
  ).toBeVisible();
});
