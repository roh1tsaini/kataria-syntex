import type { Locator, Page } from "@playwright/test";
import { test, expect, receiptPage } from "./fixtures/app";

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768;

/**
 * Wide places the scan button inside the field. Phone floats a "Scan weight"
 * pill above the keyboard on full pages, while a weight field holds focus, and
 * docks one persistent button inside a sheet's card. These flows run on the
 * full-page receipt form, so phone reaches the focus-anchored pill.
 */
async function scanGrossWeight(page: Page, gross: Locator) {
  if (isPhone(page)) {
    await gross.focus();
    const pill = page.getByRole("button", {
      name: "Scan weight",
      description: "For Gross weight",
    });
    await expect(pill).toBeVisible();
    await pill.click();
    return;
  }
  await receiptPage(page)
    .getByRole("button", {
      name: "Scan from scale",
      description: "For Gross weight",
    })
    .click();
}

/**
 * Android permissions through the demo preview bridge
 * (`?androidPermissions=1`): the guided one-by-one setup, Settings >
 * Permissions and the in-app prompt. Web and desktop never show any of it.
 */

async function skipGuidedSetup(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem("ks-permissions-setup.v1", "1"),
  );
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
    "/raw-material?androidPermissions=1&permCamera=granted&permInstallPackages=granted",
  );
  await expect(
    page.getByRole("button", { name: "New receipt", exact: true }),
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
      name: "Open update settings: Install app updates",
    }),
  ).toHaveAttribute("data-variant", "outline");
  await camera
    .getByRole("button", { name: "Open Android settings: Camera" })
    .click();
  await expect(camera.getByText("Allowed", { exact: true })).toBeVisible();
  await expect(
    camera.getByRole("button", { name: "Manage Camera in Android settings" }),
  ).toBeVisible();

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

test("the in-app prompt explains the camera before scanning a weight", async ({
  page,
}) => {
  await skipGuidedSetup(page);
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
  await page.goto("/raw-material?androidPermissions=1");
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = receiptPage(page);
  const gross = form.getByRole("textbox", { name: /^Gross weight/ });
  await scanGrossWeight(page, gross);

  const sheet = page.getByRole("dialog", { name: "Allow camera access" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Type instead" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(gross).toBeFocused();

  await scanGrossWeight(page, gross);
  await page
    .getByRole("dialog", { name: "Allow camera access" })
    .getByRole("button", { name: "Allow camera" })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Allow camera access" }),
  ).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Scan weight" })).toBeVisible();
});

/**
 * Makes the preview bridge's status check fail until the test lets it
 * succeed, by rewriting the served module; the real bridge is untouched.
 */
async function failPermissionChecks(page: Page) {
  await page.addInitScript(() => {
    Object.assign(globalThis, { __ksPermissionCheckFails: true });
  });
  await page.route(/\/src\/main\/lib\/platform\.ts(\?|$)/, async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const preview = /checkAll: \(\)\s*=>\s*Promise\.resolve\(\{/;
    expect(source, "the preview bridge's check is patchable").toMatch(preview);
    await route.fulfill({
      response,
      body: source.replace(
        preview,
        'checkAll: () => globalThis.__ksPermissionCheckFails ? Promise.reject(new Error("check failed")) : Promise.resolve({',
      ),
    });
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

test("the weight scanner offers Try again when the camera check fails", async ({
  page,
}) => {
  await skipGuidedSetup(page);
  await failPermissionChecks(page);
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
  await page.goto("/raw-material?androidPermissions=1");
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  await scanGrossWeight(
    page,
    receiptPage(page).getByRole("textbox", { name: /^Gross weight/ }),
  );
  const scanner = page.getByRole("dialog", { name: "Scan weight" });
  await expect(
    scanner.getByRole("heading", { name: "Couldn’t check camera access" }),
  ).toBeVisible();
  await expect(
    scanner.getByRole("button", { name: "Type instead" }),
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
    localStorage.setItem("kataria-text-size.v1", "150"),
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

test("the in-app prompt keeps its primary action on top when stacked", async ({
  page,
}) => {
  await skipGuidedSetup(page);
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
  await page.goto("/raw-material?androidPermissions=1");
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  await scanGrossWeight(
    page,
    receiptPage(page).getByRole("textbox", { name: /^Gross weight/ }),
  );
  const sheet = page.getByRole("dialog", { name: "Allow camera access" });
  const primary = await sheet
    .getByRole("button", { name: "Allow camera" })
    .boundingBox();
  const fallback = await sheet
    .getByRole("button", { name: "Type instead" })
    .boundingBox();
  expect(primary && fallback).toBeTruthy();
  if (primary && fallback && primary.y !== fallback.y)
    expect(primary.y).toBeLessThan(fallback.y);
  const title = await sheet
    .getByRole("heading", { name: "Allow camera access" })
    .boundingBox();
  const description = await sheet
    .getByText("Scan weighing-scale displays and device sign-in QR codes.")
    .boundingBox();
  const box = await sheet.boundingBox();
  expect(title && description && box).toBeTruthy();
  // The shared system-notice header: one lead tile, then the title and its
  // one plain sentence in the same column, so the copy starts beside the tile
  // instead of spanning the sheet beneath it.
  if (title && description && box) {
    expect(Math.abs(description.x - title.x)).toBeLessThan(1);
    expect(Math.abs(description.width - title.width)).toBeLessThan(1);
    expect(title.x - box.x).toBeGreaterThan(0);
  }
});
