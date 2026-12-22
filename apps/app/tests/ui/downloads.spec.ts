import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/app";

const MANIFEST = {
  version: "0.86",
  releasedAt: "2026-12-20T10:00:00.000Z",
  android: {
    apk: "/releases/app/android/threads-0.86.apk",
    sha256: "abc",
    size: 52_428_800,
  },
  desktop: {
    win: {
      x64: "/releases/app/desktop/win/threads-0.86-x64.exe",
      arm64: "/releases/app/desktop/win/threads-0.86-arm64.exe",
    },
    mac: "/releases/app/desktop/mac/threads-0.86-arm64.dmg",
    linux: {
      x64: "/releases/app/desktop/linux/threads-0.86-x64.AppImage",
      arm64: "/releases/app/desktop/linux/threads-0.86-arm64.AppImage",
    },
  },
};

async function publish(page: Page, manifest: unknown = MANIFEST) {
  await page.route("**/releases/app/android/latest.json", (route) =>
    route.fulfill({ json: manifest }),
  );
}

test("the download page lists published installers and the web app link", async ({
  page,
}) => {
  await publish(page);
  await page.goto("/downloads");

  await expect(page).toHaveTitle("threads.");
  await expect(
    page.getByRole("img", { name: "threads.", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Get the app", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Version 0.86", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Open web app/ }),
  ).toHaveAttribute("href", "/auth");

  const apk = page.getByRole("button", {
    name: "Download Universal APK (.apk)",
    exact: true,
  });
  await expect(apk).toHaveAttribute(
    "href",
    "/releases/app/android/threads-0.86.apk",
  );
  await expect(apk).toHaveAttribute("download", "");
  await expect(page.getByText("Universal APK · 50 MB")).toBeVisible();

  for (const [name, path] of [
    [
      "Download macOS (Apple Silicon) (.dmg)",
      "/releases/app/desktop/mac/threads-0.86-arm64.dmg",
    ],
    [
      "Download Windows (64-bit) (.exe)",
      "/releases/app/desktop/win/threads-0.86-x64.exe",
    ],
    [
      "Download Windows (ARM64) (.exe)",
      "/releases/app/desktop/win/threads-0.86-arm64.exe",
    ],
    [
      "Download Linux x64 (AppImage)",
      "/releases/app/desktop/linux/threads-0.86-x64.AppImage",
    ],
    [
      "Download Linux ARM64 (AppImage)",
      "/releases/app/desktop/linux/threads-0.86-arm64.AppImage",
    ],
  ] as const) {
    const link = page.getByRole("button", { name, exact: true });
    await expect(link).toHaveAttribute("href", path);
    await expect(link).toHaveAttribute("download", "");
  }

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("the download page marks the Android build for an Android device", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      get: () =>
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36",
    });
  });
  await publish(page);
  await page.goto("/downloads");

  const android = page.locator(".download-android");
  await expect(android).toHaveAttribute("data-recommended", "true");
  await expect(
    android.getByText("For your device", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Download Universal APK (.apk)",
      exact: true,
    }),
  ).toHaveAttribute("data-variant", "default");
  await expect(
    page.getByRole("button", { name: /Open web app/ }),
  ).toHaveAttribute("data-variant", "outline");
});

test("only published installers are listed", async ({ page }) => {
  await publish(page, {
    version: "0.86",
    releasedAt: "2026-12-20T10:00:00.000Z",
    android: MANIFEST.android,
  });
  await page.goto("/downloads");

  await expect(page.getByText("Version 0.86", { exact: true })).toBeVisible();
  await expect(page.locator(".download-android")).toBeVisible();
  await expect(page.locator(".download-desktop")).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Download Universal APK (.apk)",
      exact: true,
    }),
  ).toBeVisible();
});

test("an unavailable release keeps the web app and retries in place", async ({
  page,
}) => {
  let available = false;
  await page.route("**/releases/app/android/latest.json", (route) =>
    available
      ? route.fulfill({ json: MANIFEST })
      : route.fulfill({ status: 404, json: { error: "not_found" } }),
  );
  await page.goto("/downloads");

  await expect(
    page.getByText("Download links are unavailable right now.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Open web app/ }),
  ).toBeVisible();
  await expect(page.locator(".download-desktop")).toHaveCount(0);

  available = true;
  await page.getByRole("button", { name: "Check again", exact: true }).click();
  await expect(page.getByText("Version 0.86", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Download Universal APK (.apk)",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Download links are unavailable right now.", {
      exact: true,
    }),
  ).toHaveCount(0);
});

test("loading keeps the web app ready and disables installer actions", async ({
  page,
}) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/releases/app/android/latest.json", async (route) => {
    await held;
    await route.fulfill({ json: MANIFEST });
  });
  try {
    await page.goto("/downloads");
    await expect(page.locator(".download-version .ui-skeleton")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Open web app/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Download Universal APK (.apk)",
        exact: true,
      }),
    ).toBeDisabled();
  } finally {
    release();
  }
  await expect(page.getByText("Version 0.86", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Download Universal APK (.apk)",
      exact: true,
    }),
  ).toBeVisible();
});
