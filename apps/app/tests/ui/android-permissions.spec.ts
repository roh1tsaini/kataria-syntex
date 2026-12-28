import type { Page, TestInfo } from "@playwright/test";
import { test, expect } from "./fixtures/app";

/** Camera scanning is phone-only; camera-prompt flows skip the wide project. */
function skipOnWide(testInfo: TestInfo): void {
  test.skip(testInfo.project.name === "wide", "Camera scanning is phone-only.");
}

/**
 * Opens the device sign-in QR scanner from Settings > Connected devices. The
 * camera is phone-only, so these flows run on the phone projects.
 */
async function openScanner(page: Page) {
  await page.goto("/settings?section=devices&androidPermissions=1");
  await page.getByRole("button", { name: "Sign in device" }).click();
  await page.getByRole("button", { name: "Scan QR code", exact: true }).click();
  return page.getByRole("dialog", { name: "Scan QR code" });
}

/**
 * Android permissions through the test preview bridge
 * (`?androidPermissions=1`): the guided one-by-one setup, Settings >
 * Permissions and the in-app prompt. Web and desktop never show any of it.
 */

async function skipGuidedSetup(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem("threads-permissions-setup.v1", "1"),
  );
}

/** Permission actions live in a wide menu or a phone action sheet. */
async function choosePermissionAction(
  page: Page,
  trigger: string,
  action: string,
) {
  await page.getByRole("button", { name: trigger, exact: true }).click();
  const item = page
    .getByRole("menuitem", { name: action, exact: true })
    .or(page.getByRole("button", { name: action, exact: true }));
  await item.first().click();
}

test("guided setup walks one permission at a time, then enters the app", async ({
  page,
}) => {
  await page.goto("/?androidPermissions=1");
  await expect(
    page.getByRole("heading", { name: "Allow camera access" }),
  ).toBeVisible();
  await expect(page.getByText("Step 1 of 2")).toBeVisible();
  await expect(page.getByText("Not allowed yet")).toBeVisible();

  await page.getByRole("button", { name: "Allow camera" }).click();
  await expect(page.getByText("Allowed", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Not now" })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(
    page.getByRole("heading", { name: "Allow app updates" }),
  ).toBeVisible();
  await expect(page.getByText("Step 2 of 2")).toBeVisible();
  await page.getByRole("button", { name: "Previous step" }).click();
  await expect(
    page.getByRole("heading", { name: "Allow camera access" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Not now" }).click();

  await expect(
    page.getByRole("heading", { name: "Setup complete" }),
  ).toBeVisible();
  const summary = page.getByRole("list", { name: "Permissions" });
  await expect(summary.getByRole("listitem")).toHaveCount(2);
  await expect(
    summary.getByText("Skipped. You can allow it later in Settings."),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "Continue to app" }).click();

  await expect(page.locator(".perm-setup")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".perm-setup")).toHaveCount(0);
});

test("a blocked camera offers Android settings and Skip setup never nags again", async ({
  page,
}) => {
  await page.goto("/?androidPermissions=1&permCamera=denied");
  await expect(page.getByText("Blocked in Android settings")).toBeVisible();
  await expect(
    page.getByText("Turn camera access back on in Android settings."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open Android settings" }).click();
  await expect(page.getByText("Allowed", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Skip setup" }).click();
  await expect(page.locator(".perm-setup")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".perm-setup")).toHaveCount(0);
});

test("setup never opens when every permission is already allowed", async ({
  page,
}) => {
  await page.goto(
    "/challans?androidPermissions=1&permCamera=granted&permInstallPackages=granted",
  );
  await expect(
    page.getByRole("button", { name: "New challan", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".perm-setup")).toHaveCount(0);
});

test("Settings lists permissions with live actions and reopens guided setup", async ({
  page,
}) => {
  await skipGuidedSetup(page);
  await page.goto(
    "/settings?section=permissions&androidPermissions=1&permCamera=denied",
  );
  const list = page.locator("[data-permissions-list]");
  const camera = list.locator('[data-permission="camera"]');
  const updates = list.locator('[data-permission="install_packages"]');
  await expect(camera.getByText("Blocked", { exact: true })).toBeVisible();
  await expect(updates.getByText("Not set", { exact: true })).toBeVisible();
  await expect(page.getByText("Later when needed.")).toBeVisible();

  // Update installs are settings-only, so their steps show before the tap.
  await expect(
    updates.getByText(/Turn on “Allow from this source”/),
  ).toBeVisible();
  await expect(
    updates.getByRole("button", {
      name: "Actions for Install app updates",
    }),
  ).toHaveAttribute("data-variant", "outline");
  await choosePermissionAction(
    page,
    "Actions for Camera",
    "Open Android settings",
  );
  await expect(camera.getByText("Allowed", { exact: true })).toBeVisible();
  await choosePermissionAction(page, "Actions for Camera", "Manage");

  await page.getByRole("button", { name: "Guided setup" }).click();
  await expect(page).toHaveURL(/\/permissions\/setup$/);
  await expect(page.getByRole("button", { name: "Skip setup" })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to Settings" }).click();
  await expect(page).toHaveURL(/section=permissions/);
  await expect(page.locator("[data-permissions-list]")).toBeVisible();
});

test("web and desktop keep three Settings sections and no Permissions", async ({
  page,
}) => {
  await page.goto("/settings?section=permissions");
  await expect(page.locator("[data-permissions-list]")).toHaveCount(0);
  await expect(page.locator(".perm-setup")).toHaveCount(0);
});

test("the QR scanner explains the camera before starting it", async ({
  page,
}, testInfo) => {
  skipOnWide(testInfo);
  await skipGuidedSetup(page);
  const scanner = await openScanner(page);
  const panel = scanner.locator("[data-camera-access]");
  await expect(
    panel.getByRole("heading", { name: "Allow camera access" }),
  ).toBeVisible();
  await expect(
    panel.getByText(
      "The camera is used to scan the sign-in QR code on the other device. Nothing is recorded or saved.",
    ),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Allow camera" }).click();
  await expect(scanner.locator("[data-camera-access]")).toHaveCount(0);
});

/**
 * Makes the preview bridge's status check fail until the test lets it
 * succeed. The bridge reads `__ksPermissionCheckFails` per call, so the flag
 * set before any script runs is all it takes.
 */
async function failPermissionChecks(page: Page) {
  await page.addInitScript(() => {
    Object.assign(globalThis, { __ksPermissionCheckFails: true });
  });
}

async function letPermissionChecksSucceed(page: Page) {
  await page.evaluate(() => {
    Object.assign(globalThis, { __ksPermissionCheckFails: false });
  });
}

test("a failed permission check offers Try again instead of loading forever", async ({
  page,
}) => {
  await skipGuidedSetup(page);
  await failPermissionChecks(page);
  await page.goto("/settings?section=permissions&androidPermissions=1");
  const failure = page.getByText(
    "Could not check device permissions. Try again.",
  );
  await expect(failure).toBeVisible();
  await letPermissionChecksSucceed(page);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(failure).toHaveCount(0);
  await expect(
    page
      .locator('[data-permission="camera"]')
      .getByText("Not set", { exact: true }),
  ).toBeVisible();
});

test("guided setup recovers from a failed check with Try again or Continue", async ({
  page,
}) => {
  await skipGuidedSetup(page);
  await failPermissionChecks(page);
  await page.goto("/permissions/setup?androidPermissions=1");
  await expect(
    page.getByRole("heading", { name: "Allow camera access" }),
  ).toBeVisible();
  await expect(
    page.getByText("Could not check device permissions. Try again."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
  await letPermissionChecksSucceed(page);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Not allowed yet")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Allow camera" }),
  ).toBeVisible();
});

test("the QR scanner offers Try again when the camera check fails", async ({
  page,
}, testInfo) => {
  skipOnWide(testInfo);
  await skipGuidedSetup(page);
  await failPermissionChecks(page);
  const scanner = await openScanner(page);
  await expect(
    scanner.getByRole("heading", { name: "Couldn’t check camera access" }),
  ).toBeVisible();
  await letPermissionChecksSucceed(page);
  await scanner.getByRole("button", { name: "Try again" }).click();
  await expect(
    scanner.getByRole("heading", { name: "Allow camera access" }),
  ).toBeVisible();
});

test("guided setup stays centred and inside the screen at large text", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("threads-text-size.v1", "20"),
  );
  await page.goto("/?androidPermissions=1");
  await expect(page.getByRole("button", { name: "Skip setup" })).toBeVisible();
  for (const step of ["camera", "updates"]) {
    const layout = await page.evaluate(() => {
      const progress = document.querySelector(".perm-progress");
      const rect = progress?.getBoundingClientRect();
      return {
        overflow:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
        offCentre: rect
          ? Math.abs(
              rect.left +
                rect.width / 2 -
                document.documentElement.clientWidth / 2,
            )
          : Infinity,
      };
    });
    expect(layout.overflow, `${step}: no sideways scroll`).toBeLessThanOrEqual(
      0,
    );
    expect(layout.offCentre, `${step}: progress centred`).toBeLessThanOrEqual(
      1,
    );
    if (step === "camera")
      await page.getByRole("button", { name: "Not now" }).click();
  }
  // Step 2's Android steps stay readable above the pinned actions.
  const hint = page.getByText(/Turn on “Allow from this source”/);
  await hint.scrollIntoViewIfNeeded();
  const [hintBox, barBox] = await Promise.all([
    hint.boundingBox(),
    page.locator(".perm-setup-actions").boundingBox(),
  ]);
  expect(hintBox && barBox).toBeTruthy();
  if (hintBox && barBox)
    expect(hintBox.y + hintBox.height).toBeLessThanOrEqual(barBox.y);
});

test("the permission setup keeps its primary action on top when stacked", async ({
  page,
}) => {
  await skipGuidedSetup(page);
  await page.goto("/permissions/setup?androidPermissions=1");
  // Step 1 is the camera; step 2 is the install setting, whose actions stack.
  await page.getByRole("button", { name: "Not now" }).click();
  const setup = page.locator(".perm-setup");
  await expect(
    setup.getByRole("heading", { name: "Allow app updates" }),
  ).toBeVisible();
  const primary = await setup
    .getByRole("button", { name: "Open update settings" })
    .boundingBox();
  const fallback = await setup
    .getByRole("button", { name: "Not now" })
    .boundingBox();
  expect(primary && fallback).toBeTruthy();
  // The primary action sits above the quieter way out, never beneath it.
  if (primary && fallback && primary.y !== fallback.y)
    expect(primary.y).toBeLessThan(fallback.y);
});

test("wide PC web never offers camera scanning, even with a webcam and the permissions preview", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "wide",
    "Runs on the wide PC web project.",
  );
  await skipGuidedSetup(page);
  // A fake webcam (videoinput) is present, but camera scanning is phone-only.
  await page.addInitScript(() => {
    navigator.mediaDevices.enumerateDevices = async () => [
      {
        deviceId: "test-camera",
        groupId: "test",
        kind: "videoinput",
        label: "",
        toJSON: () => ({}),
      } as MediaDeviceInfo,
    ];
  });
  await page.goto("/settings?section=devices&androidPermissions=1");
  await page.getByRole("button", { name: "Sign in device" }).click();
  // Device approval opens straight on code entry with no scan action.
  await expect(page.getByRole("button", { name: /Scan QR code/ })).toHaveCount(
    0,
  );
  await expect(page.getByLabel("Login code")).toBeVisible();
});
