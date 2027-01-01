import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/app";
import { DEV_CODE } from "../../scripts/dev-mode/records";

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

async function guest(page: Page) {
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ status: 401, json: { error: "unauthorized" } }),
  );
  await page.route("**/api/auth/config", (route) =>
    route.fulfill({ json: { turnstileSiteKey: "test-key" } }),
  );
  await page.addInitScript(() => {
    Object.assign(window, {
      turnstile: {
        render: (
          _element: HTMLElement,
          options: { callback: (token: string) => void },
        ) => {
          options.callback("test-token");
          return "widget";
        },
        remove: () => {},
      },
    });
  });
}

async function mockUserAgent(page: Page, ua: string, arch?: string) {
  await page.addInitScript(
    ({ userAgent, architecture }) => {
      Object.defineProperty(navigator, "userAgent", {
        configurable: true,
        get: () => userAgent,
      });
      Object.defineProperty(navigator, "userAgentData", {
        configurable: true,
        get: () =>
          architecture
            ? {
                getHighEntropyValues: async () => ({
                  architecture,
                  bitness: "64",
                }),
              }
            : undefined,
      });
    },
    { userAgent: ua, architecture: arch },
  );
}

async function mockElectron(page: Page) {
  await page.addInitScript(() => {
    const off = () => () => undefined;
    const known: Record<string, unknown> = {
      platform: "win32",
      api: async (path: string, init?: RequestInit) => {
        const response = await fetch(`/api${path}`, init);
        return {
          status: response.status,
          headers: { "X-Auth-Version": response.headers.get("X-Auth-Version") },
          body: (await response.json().catch(() => null)) as unknown,
        };
      },
      isMaximizedWindow: () => Promise.resolve(false),
      getWhatsAppState: () => Promise.resolve(null),
    };
    Object.assign(window, {
      desktop: new Proxy(known, {
        get: (target, name: string) =>
          target[name] ??
          (name.startsWith("on") ? off : () => Promise.resolve(undefined)),
      }),
    });
  });
}

test("signed-out visitors always land on sign-in and /downloads returns after sign-in", async ({
  page,
}) => {
  let downloadChunkRequests = 0;
  page.on("request", (request) => {
    if (/\/assets\/download-[^/]+\.js/.test(request.url())) {
      downloadChunkRequests += 1;
    }
  });
  await page.route("**/releases/app/android/latest.json", (route) =>
    route.fulfill({ json: MANIFEST }),
  );
  await guest(page);

  await page.goto("/");
  await expect(page).toHaveURL(/\/auth$/);
  await expect(
    page.getByRole("heading", { name: "Sign in", exact: true }),
  ).toBeVisible();
  expect(downloadChunkRequests).toBe(0);

  await page.goto("/downloads");
  await expect(page).toHaveURL(/\/auth\?next=%2Fdownloads$/);
  await expect(
    page.getByRole("heading", { name: "Sign in", exact: true }),
  ).toBeVisible();
  // Without its code the page can ask for nothing. The release manifest itself
  // is no measure: the app-wide update check reads it on every start.
  expect(downloadChunkRequests).toBe(0);

  await page.unroute("**/api/auth/me");
  await page.getByRole("button", { name: "Email", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill("operator");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Code", { exact: true }).fill(DEV_CODE);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  await expect(page).toHaveURL(/\/downloads$/);
  await expect(
    page.getByRole("heading", { name: "Download app" }),
  ).toBeAttached();
  await expect(page.getByText("Version 0.86", { exact: true })).toBeVisible();
  expect(downloadChunkRequests).toBeGreaterThanOrEqual(1);
});

test("Download app appears in wide sidebar and wide Search only, never in the phone drawer or phone Search", async ({
  page,
  isMobile,
}) => {
  await publish(page);
  await page.goto("/");
  if (isMobile) {
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    await page
      .getByRole("button", { name: /open navigation/i })
      .filter({ visible: true })
      .click();
    await expect(drawer).toBeVisible();
    await expect(
      drawer.getByRole("link", { name: "Download app", exact: true }),
    ).toHaveCount(0);
    await expect(page.locator(".mobile-search-circle")).toHaveCount(0);

    await drawer
      .locator(".shell-drawer-bottom")
      .getByRole("button", { name: "Search", exact: true })
      .click();
    const search = page.getByRole("dialog", { name: "Search", exact: true });
    await expect(search).toBeVisible();
    await search.getByRole("combobox", { name: "Search" }).fill("download");
    await expect(
      search.getByRole("option", { name: /Download app/ }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");

    // The page remains reachable by address on a phone browser.
    await page.goto("/downloads");
    await expect(page).toHaveURL(/\/downloads$/);
    await expect(page.getByText("Version 0.86", { exact: true })).toBeVisible();
    return;
  }

  const manageSection = page
    .locator(".shell-sidebar .shell-nav-section")
    .nth(1);
  const lastLink = manageSection.getByRole("link").last();
  await expect(lastLink).toHaveText("Download app");
  await expect(lastLink).toHaveAttribute("href", "/downloads");

  await page.getByRole("button", { name: "Search", exact: true }).click();
  const palette = page.getByRole("dialog", { name: "Search", exact: true });
  await expect(palette).toBeVisible();
  await palette.getByRole("combobox", { name: "Search" }).fill("download");
  await expect(
    palette.getByRole("option", { name: /Download app/ }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await lastLink.click();
  await expect(page).toHaveURL(/\/downloads$/);
  await expect(page.getByText("Version 0.86", { exact: true })).toBeVisible();
});

test("Download app is hidden and /downloads redirects home in Electron", async ({
  page,
  isMobile,
}) => {
  await mockElectron(page);
  await page.goto("/downloads");
  await expect(page).toHaveURL(/\/$/);
  const scope = isMobile
    ? page.getByRole("dialog", { name: "Main navigation" })
    : page.locator(".shell-sidebar");
  if (isMobile) {
    await page
      .getByRole("button", { name: /open navigation/i })
      .filter({ visible: true })
      .click();
    await expect(scope).toBeVisible();
  }
  await expect(
    scope.getByRole("link", { name: "Download app", exact: true }),
  ).toHaveCount(0);
});

test("detected Windows 64-bit shows main card and remaining builds in Other devices", async ({
  page,
}) => {
  await mockUserAgent(
    page,
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36",
    "x86",
  );
  await publish(page);
  await page.goto("/downloads");

  await expect(page.getByText("Version 0.86", { exact: true })).toBeVisible();
  await expect(page.getByText("Open web app")).toHaveCount(0);
  await expect(page.getByText("For your device")).toHaveCount(0);
  await expect(page.getByText(".exe")).toHaveCount(0);
  await expect(page.getByText(".dmg")).toHaveCount(0);
  await expect(page.getByText("AppImage")).toHaveCount(0);
  await expect(page.getByText(".apk")).toHaveCount(0);

  const primaryCard = page.locator(".download-primary");
  await expect(
    primaryCard.getByRole("heading", { name: "Windows", exact: true }),
  ).toBeVisible();
  const primaryButton = primaryCard.getByRole("button", {
    name: "Download for Windows, 64-bit",
    exact: true,
  });
  await expect(primaryButton).toHaveAttribute("data-variant", "default");
  await expect(primaryButton).toHaveAttribute(
    "href",
    "/releases/app/desktop/win/threads-0.86-x64.exe",
  );
  await expect(primaryButton).toHaveAttribute("download", "");

  const listCard = page.locator(".download-list-card");
  await expect(
    listCard.getByRole("heading", { name: "Other devices", exact: true }),
  ).toBeVisible();
  await expect(
    listCard.getByRole("button", {
      name: "Download for Windows, 64-bit",
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    listCard.getByRole("button", {
      name: "Download for Windows, ARM",
      exact: true,
    }),
  ).toHaveAttribute("href", "/releases/app/desktop/win/threads-0.86-arm64.exe");
  await expect(
    listCard.getByText("Apple Silicon", { exact: true }),
  ).toBeVisible();
  await expect(
    listCard.getByText("APK · 50 MB", { exact: true }),
  ).toBeVisible();
  await expect(
    listCard.getByRole("button", {
      name: "Download for Linux, 64-bit",
      exact: true,
    }),
  ).toHaveText("64-bit");
  await expect(
    listCard.getByRole("button", {
      name: "Download for Linux, ARM",
      exact: true,
    }),
  ).toHaveText("ARM");
  await expect(
    listCard.getByRole("button", {
      name: "Download for macOS, Apple Silicon",
      exact: true,
    }),
  ).toHaveText("Download");
  await expect(
    listCard.getByRole("button", {
      name: "Download for Android, APK",
      exact: true,
    }),
  ).toHaveText("Download");

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("detected Android highlights Android APK with size in the main card", async ({
  page,
}) => {
  await mockUserAgent(
    page,
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36",
  );
  await publish(page);
  await page.goto("/downloads");

  const primaryCard = page.locator(".download-primary");
  await expect(
    primaryCard.getByRole("heading", { name: "Android", exact: true }),
  ).toBeVisible();
  await expect(
    primaryCard.getByText("APK · 50 MB", { exact: true }),
  ).toBeVisible();
  await expect(
    primaryCard.getByRole("button", {
      name: "Download for Android, APK",
      exact: true,
    }),
  ).toHaveAttribute("data-variant", "default");
  await expect(
    page
      .locator(".download-list-card")
      .getByRole("heading", { name: "Other devices", exact: true }),
  ).toBeVisible();
});

test("unknown device (iPhone) shows no main card and lists All devices", async ({
  page,
}) => {
  await mockUserAgent(
    page,
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
  );
  await publish(page);
  await page.goto("/downloads");

  await expect(page.locator(".download-primary")).toHaveCount(0);
  const listCard = page.locator(".download-list-card");
  await expect(
    listCard.getByRole("heading", { name: "All devices", exact: true }),
  ).toBeVisible();
  await expect(listCard.locator(".download-row")).toHaveCount(4);
});

test("partial release lists only published builds and drops missing main card", async ({
  page,
}) => {
  await mockUserAgent(
    page,
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36",
    "x86",
  );
  await publish(page, {
    version: "0.86",
    releasedAt: "2026-12-20T10:00:00.000Z",
    android: MANIFEST.android,
  });
  await page.goto("/downloads");

  await expect(page.locator(".download-primary")).toHaveCount(0);
  const listCard = page.locator(".download-list-card");
  await expect(
    listCard.getByRole("heading", { name: "All devices", exact: true }),
  ).toBeVisible();
  await expect(listCard.locator(".download-row")).toHaveCount(1);
  await expect(
    listCard.getByRole("button", {
      name: "Download for Android, APK",
      exact: true,
    }),
  ).toBeVisible();
});

test("unavailable release shows quiet notice and retries in place", async ({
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
    page.getByText("Downloads are not available right now.", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".download-list-card")).toHaveCount(0);

  available = true;
  await page.getByRole("button", { name: "Check again", exact: true }).click();
  await expect(page.getByText("Version 0.86", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Download for Android, APK",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Downloads are not available right now.", { exact: true }),
  ).toHaveCount(0);
});

test("failed refresh on focus keeps working download links on screen", async ({
  page,
}) => {
  let fail = false;
  await page.route("**/releases/app/android/latest.json", (route) =>
    fail
      ? route.fulfill({ status: 503, json: { error: "unavailable" } })
      : route.fulfill({ json: MANIFEST }),
  );
  await page.goto("/downloads");

  const link = page.getByRole("button", {
    name: "Download for Android, APK",
    exact: true,
  });
  // The loading frame shows the same button, switched off.
  await expect(link).toBeEnabled();

  fail = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(100);
  await expect(link).toBeVisible();
  await expect(
    page.getByText("Downloads are not available right now.", { exact: true }),
  ).toHaveCount(0);
});

test("loading keeps card layout with disabled buttons and no shift", async ({
  page,
}) => {
  await mockUserAgent(
    page,
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36",
    "x86",
  );
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/releases/app/android/latest.json", async (route) => {
    await held;
    await route.fulfill({ json: MANIFEST });
  });
  let beforeHeight = 0;
  try {
    await page.goto("/downloads");
    await expect(page.locator(".download-version .ui-skeleton")).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Download for Windows, 64-bit",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", {
        name: "Download for Android, APK",
        exact: true,
      }),
    ).toBeDisabled();
    // The page may take the place of its loading frame while this measures.
    await expect
      .poll(async () => {
        beforeHeight = await page
          .locator(".download-cards")
          .evaluate((el) => el.getBoundingClientRect().height);
        return beforeHeight;
      })
      .toBeGreaterThan(0);
  } finally {
    release();
  }
  await expect(page.getByText("Version 0.86", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Download for Android, APK",
      exact: true,
    }),
  ).toBeEnabled();
  const afterHeight = await page
    .locator(".download-cards")
    .evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.abs(afterHeight - beforeHeight)).toBeLessThanOrEqual(2);
});
