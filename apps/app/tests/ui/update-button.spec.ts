import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/**
 * The update in the wide sidebar: a browser reloads, the desktop app downloads, waits
 * for unsaved work, restarts by itself when nobody is there, and opens again
 * where it closed.
 */

type Bridge = {
  restarts: boolean[];
  idle: { seconds: number; away: boolean; busy: boolean };
  status: (status: unknown) => void;
};
type DesktopWindow = Window & { __bridge: Bridge };

const row = (page: Page) =>
  page.getByRole("button", {
    name: /^(Updating|Restart to update|Reload to update)/,
  });

/** The Electron bridge, answering from the same local API as the browser. */
async function desktop(page: Page) {
  await page.addInitScript(() => {
    let push: (status: unknown) => void = () => undefined;
    let answer: (status: unknown) => void = () => undefined;
    const staged = new Promise((resolve) => {
      answer = resolve;
    });
    const bridge = {
      restarts: [] as boolean[],
      idle: { seconds: 0, away: false, busy: false },
      status: (status: unknown) => {
        push(status);
        if ((status as { kind: string }).kind === "ready") answer(status);
      },
    };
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
      // Like the real updater, a check answers "ready" for a staged version.
      checkForUpdate: () => staged,
      onUpdateStatus: (listener: (status: unknown) => void) => {
        push = listener;
        return () => undefined;
      },
      restartToUpdate: (quiet: boolean) => {
        bridge.restarts.push(quiet);
        return Promise.resolve({ ok: true });
      },
      appIdle: () => Promise.resolve(bridge.idle),
      isMaximizedWindow: () => Promise.resolve(false),
      getWhatsAppState: () => Promise.resolve(null),
    };
    Object.assign(window, {
      __bridge: bridge,
      desktop: new Proxy(known, {
        get: (target, name: string) =>
          target[name] ??
          (name.startsWith("on") ? off : () => Promise.resolve(undefined)),
      }),
    });
  });
}

const status = (page: Page, value: unknown) =>
  page.evaluate(
    (next) => (window as unknown as DesktopWindow).__bridge.status(next),
    value,
  );
const restarts = (page: Page) =>
  page.evaluate(() => (window as unknown as DesktopWindow).__bridge.restarts);
const idle = (page: Page, seconds: number, away = false, busy = false) =>
  page.evaluate(
    (value) => {
      (window as unknown as DesktopWindow).__bridge.idle = value;
    },
    { seconds, away, busy },
  );

/** The store listens once its own chunk has loaded. */
async function ready(page: Page, version = "99.0") {
  await expect(async () => {
    await status(page, { kind: "ready", version });
    await expect(row(page)).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
}

test("a wide browser offers Reload, and a phone menu stays quiet", async ({
  page,
  isMobile,
}) => {
  const manifest = page.waitForResponse("**/releases/app/android/latest.json");
  await page.route("**/releases/app/android/latest.json", (route) =>
    route.fulfill({ json: { version: "99.0" } }),
  );
  await page.goto("/orders");
  if (isMobile) {
    await manifest;
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(
      page.getByRole("link", { name: "Masters", exact: true }),
    ).toBeVisible();
    await expect(row(page)).toHaveCount(0);
    return;
  }
  await expect(row(page)).toHaveText("Reload to update");
  await row(page).click();
  await page.waitForLoadState();
  await expect(page).toHaveURL(/\/orders/);
});

test("desktop shows the percentage, then Restart, and the rail keeps both", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop app");
  await desktop(page);
  await page.goto("/orders");
  await expect(async () => {
    await status(page, { kind: "available", version: "99.0" });
    await status(page, {
      kind: "downloading",
      percent: 42,
      transferred: 42_000_000,
      total: 100_000_000,
      bytesPerSecond: 1,
    });
    await expect(row(page)).toHaveText("Updating 42%", { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await expect(row(page)).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "Close sidebar" }).click();
  await expect(
    page.getByRole("button", { name: "Updating 42%", exact: true }),
  ).toBeVisible();

  await status(page, { kind: "ready", version: "99.0" });
  await page
    .getByRole("button", { name: "Restart to update", exact: true })
    .click();
  await expect.poll(() => restarts(page)).toEqual([false]);
});

test("desktop restarts by itself only when idle and nothing is unsaved", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop app");
  await page.clock.install();
  await desktop(page);
  await page.goto("/orders?task=new");
  await ready(page);
  const note = page.getByLabel("Notes", { exact: true });
  await note.fill("Half written");

  // Ten quiet minutes with a half-written form: it stays.
  await idle(page, 3_600);
  await page.clock.runFor(120_000);
  expect(await restarts(page)).toEqual([]);

  // Asked for by hand, it warns first and Cancel keeps the form.
  await row(page).click();
  const question = page.getByRole("alertdialog", {
    name: "Restart with unsaved changes?",
  });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(note).toHaveValue("Half written");
  expect(await restarts(page)).toEqual([]);

  // With the form clean again, someone working still holds it back.
  await note.fill("");
  await idle(page, 60);
  await page.clock.runFor(60_000);
  expect(await restarts(page)).toEqual([]);
  await idle(page, 600);
  await page.clock.runFor(60_000);
  await expect.poll(() => restarts(page)).toEqual([true]);

  // One try per version, so a failed install never restarts in circles.
  await page.clock.runFor(120_000);
  expect(await restarts(page)).toEqual([true]);
});

test("in the tray it restarts after one quiet minute, never mid-job", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop app");
  await page.clock.install();
  await desktop(page);
  await page.goto("/");
  await ready(page);
  await idle(page, 60);
  await page.clock.runFor(60_000);
  expect(await restarts(page), "on screen it waits longer").toEqual([]);
  await idle(page, 60, true, true);
  await page.clock.runFor(60_000);
  expect(await restarts(page), "printing or sending files").toEqual([]);

  // Ticked rows are half a job, and nothing could tick them again.
  await page.locator(".board-card[data-row-id] input").first().check();
  await idle(page, 60, true);
  await page.clock.runFor(60_000);
  expect(await restarts(page), "ticked rows").toEqual([]);
  await page.locator(".board-card[data-row-id] input").first().uncheck();

  // An open order reopens from its address, so it does not hold the update.
  await page.locator("a.board-card-title").first().click();
  await expect(page.locator('[data-work-page="order-details"]')).toBeVisible();
  await page.clock.runFor(60_000);
  await expect.poll(() => restarts(page)).toEqual([true]);
});

test("each tab comes back with its search, filters and scroll place", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop work tabs");
  await page.setViewportSize({ width: 1440, height: 520 });
  await desktop(page);
  await page.goto("/orders");
  await ready(page);
  await page.getByRole("button", { name: /^Completed/ }).click();
  await page.getByRole("button", { name: "New work tab", exact: true }).click();
  await page.getByRole("menuitem", { name: "Job work", exact: true }).click();
  await page.getByRole("button", { name: /^Returned/ }).click();
  await page.getByRole("searchbox", { name: "Search lots" }).fill("lot");
  await page.getByRole("button", { name: "New work tab", exact: true }).click();
  await page.getByRole("menuitem", { name: "Masters", exact: true }).click();
  await page.getByRole("link", { name: "Parties", exact: true }).click();
  await expect(page.locator(".data-table tbody tr").nth(5)).toBeVisible();
  const pane = page.locator(".shell-tab-pane.shell-scroll");
  await pane.evaluate((node) => {
    node.scrollTop = 140;
  });
  const place = await pane.evaluate((node) => node.scrollTop);
  expect(place).toBeGreaterThan(20);
  await page
    .getByRole("button", { name: "Restart to update", exact: true })
    .click();
  await expect.poll(() => restarts(page)).toEqual([false]);

  await page.goto("/");
  await expect(page).toHaveURL(/\/masters/);
  await expect.poll(() => pane.evaluate((node) => node.scrollTop)).toBe(place);
  const tabs = page.getByRole("tab");
  await tabs.nth(1).click();
  await expect(
    page.getByRole("searchbox", { name: "Search lots" }),
  ).toHaveValue("lot");
  await expect(page.getByRole("button", { name: /^Returned/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await tabs.nth(0).click();
  await expect(
    page.getByRole("button", { name: /^Completed/ }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("Settings opens again over the same tabs", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop work tabs");
  await page.clock.install();
  await desktop(page);
  await page.goto("/orders");
  await ready(page);
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page
    .getByRole("dialog")
    .locator(".settings-nav-item", { hasText: "Controls" })
    .click();
  await expect(page).toHaveURL(/section=controls/);
  await idle(page, 60, true);
  await page.clock.runFor(60_000);
  await expect.poll(() => restarts(page)).toEqual([true]);
  await page.goto("/");
  await expect(page.locator(".settings-dialog-section-title")).toHaveText(
    "Controls",
  );
  await page.getByRole("button", { name: "Close settings" }).click();
  await expect(page).toHaveURL(/\/orders/);
  await expect(page.getByRole("tab")).toHaveCount(1);
});

test("the app opens again on the same tabs with the calculator and its sum", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop work tabs");
  await desktop(page);
  await page.goto("/orders");
  await ready(page);
  await page.getByRole("button", { name: "New work tab", exact: true }).click();
  await page.getByRole("menuitem", { name: "Masters", exact: true }).click();
  await expect(page).toHaveURL(/\/masters/);
  await page
    .getByRole("complementary", { name: "Sidebar", exact: true })
    .getByRole("button", { name: "Calculator", exact: true })
    .click();
  const dock = page.getByRole("region", { name: "Calculator", exact: true });
  await dock.getByLabel("Result", { exact: true }).click();
  await page.keyboard.type("25+15=");
  await expect(dock.getByLabel("Result", { exact: true })).toHaveText("40");
  await page
    .getByRole("button", { name: "Restart to update", exact: true })
    .click();
  await expect.poll(() => restarts(page)).toEqual([false]);

  // The new version starts at its first page, as the desktop shell loads it.
  await page.goto("/");
  await expect(page).toHaveURL(/\/masters/);
  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(dock.getByLabel("Result", { exact: true })).toHaveText("40");

  // Used once: the next start is an ordinary one.
  await page.goto("/");
  await expect(page.getByRole("tab")).toHaveCount(1);
});
