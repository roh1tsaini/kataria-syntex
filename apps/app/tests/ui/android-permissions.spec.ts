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
 * (`?androidPermissions=1`): the one-screen setup, Settings > Permissions and
 * the camera panel. Web and desktop never show any of it.
 */

async function skipGuidedSetup(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem("threads-permissions-setup.v1", "1"),
  );
}

test("setup shows every permission on one screen and Continue enters the app", async ({
  page,
}) => {
  await page.goto("/?androidPermissions=1");
  const setup = page.locator(".perm-setup");
  await expect(
    setup.getByRole("heading", { name: "Set up this phone" }),
  ).toBeVisible();
  const camera = setup.locator('[data-permission="camera"]');
  const updates = setup.locator('[data-permission="install_packages"]');
  const before = await camera.boundingBox();
  // The wordmark, the heading and the card share one left edge.
  const [mark, title, card] = await Promise.all([
    page.locator(".brand-lockup").boundingBox(),
    setup.getByRole("heading").boundingBox(),
    setup.locator(".settings-list").boundingBox(),
  ]);
  expect(Math.abs((mark?.x ?? 0) - (card?.x ?? 0))).toBeLessThanOrEqual(1);
  expect(title?.x).toBe(card?.x);

  await camera.getByRole("button", { name: "Allow camera" }).click();
  await expect(camera.getByText("Allowed", { exact: true })).toBeVisible();
  await expect(camera.getByRole("button")).toHaveCount(0);
  // The answer takes the button's own room, so nothing moves.
  expect(await camera.boundingBox()).toEqual(before);

  await updates.getByRole("button", { name: "Allow app updates" }).click();
  await expect(updates.getByText("Allowed", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(setup).toHaveCount(0);
  await page.reload();
  await expect(page.locator("#main-content")).toBeVisible();
  await expect(setup).toHaveCount(0);
});

test("setup picks up where it was when Android restarts the app", async ({
  page,
}) => {
  await page.goto("/?androidPermissions=1");
  const setup = page.locator(".perm-setup");
  await setup.getByRole("button", { name: "Allow app updates" }).click();
  await expect(setup.getByText("Allowed", { exact: true })).toBeVisible();
  await page.goto("/");
  await expect(
    setup
      .locator('[data-permission="install_packages"]')
      .getByText("Allowed", { exact: true }),
  ).toBeVisible();
  await expect(
    setup.getByRole("button", { name: "Allow camera" }),
  ).toBeVisible();
});

test("a blocked camera says so, can still be allowed, and Continue never nags again", async ({
  page,
}) => {
  await page.goto("/?androidPermissions=1&permCamera=denied");
  const setup = page.locator(".perm-setup");
  const blocked = setup.getByText("Blocked in Android settings.");
  await expect(blocked).toBeVisible();
  await setup.getByRole("button", { name: "Allow camera" }).click();
  await expect(setup.getByText("Allowed", { exact: true })).toBeVisible();
  await expect(blocked).toHaveCount(0);

  await page.getByRole("button", { name: "Continue" }).click();
  await expect(setup).toHaveCount(0);
  await page.reload();
  await expect(page.locator("#main-content")).toBeVisible();
  await expect(setup).toHaveCount(0);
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

test("Settings lists each permission once with its own Allow button", async ({
  page,
}) => {
  await skipGuidedSetup(page);
  await page.goto(
    "/settings?section=permissions&androidPermissions=1&permCamera=denied",
  );
  const list = page.locator("#setting-permissions");
  const camera = list.locator('[data-permission="camera"]');
  const updates = list.locator('[data-permission="install_packages"]');
  await expect(camera.getByText("Blocked in Android settings.")).toBeVisible();
  await expect(updates.getByText("Install new versions.")).toBeVisible();
  await camera.getByRole("button", { name: "Allow camera" }).click();
  await expect(camera.getByText("Allowed", { exact: true })).toBeVisible();
  await updates.getByRole("button", { name: "Allow app updates" }).click();
  await expect(updates.getByText("Allowed", { exact: true })).toBeVisible();
});

test("web and desktop keep three Settings sections and no Permissions", async ({
  page,
}) => {
  await page.goto("/settings?section=permissions");
  await expect(page.locator("#setting-permissions")).toHaveCount(0);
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
    panel.getByRole("heading", { name: "Allow camera" }),
  ).toBeVisible();
  await expect(
    panel.getByText(
      "The camera is used to scan the sign-in QR code on the other device. Nothing is recorded or saved.",
    ),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Allow" }).click();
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
      .getByRole("button", { name: "Allow camera" }),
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
    scanner.getByRole("heading", { name: "Could not check camera access" }),
  ).toBeVisible();
  await letPermissionChecksSucceed(page);
  await scanner.getByRole("button", { name: "Try again" }).click();
  await expect(
    scanner.getByRole("heading", { name: "Allow camera" }),
  ).toBeVisible();
});

test("setup stays inside the screen at large text, with Continue in reach", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("threads-text-size.v1", "20"),
  );
  await page.goto("/?androidPermissions=1&permCamera=denied");
  const next = page.getByRole("button", { name: "Continue" });
  await expect(next).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  await next.scrollIntoViewIfNeeded();
  await expect(next).toBeInViewport({ ratio: 1 });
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
