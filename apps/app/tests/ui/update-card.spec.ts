import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/**
 * The update in the menu: a browser reloads, the desktop app downloads, waits
 * for unsaved work, restarts by itself when nobody is there, and opens again
 * where it closed.
 */

type Bridge = {
  restarts: boolean[];
  idle: number;
  status: (status: unknown) => void;
};
type DesktopWindow = Window & { __bridge: Bridge };

const card = (page: Page) =>
  page.getByRole("region", { name: "App update", exact: true });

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
      idle: 0,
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
      idleSeconds: () => Promise.resolve(bridge.idle),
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
const idle = (page: Page, seconds: number) =>
  page.evaluate((value) => {
    (window as unknown as DesktopWindow).__bridge.idle = value;
  }, seconds);

/** The store listens once its own chunk has loaded. */
async function ready(page: Page, version = "99.0") {
  await expect(async () => {
    await status(page, { kind: "ready", version });
    await expect(card(page)).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
}

test("a browser offers Reload once a newer version is published", async ({
  page,
  isMobile,
}) => {
  await page.route("**/releases/app/android/latest.json", (route) =>
    route.fulfill({ json: { version: "99.0" } }),
  );
  await page.goto("/orders");
  if (isMobile)
    await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(card(page)).toContainText("New version available");
  await expect(card(page)).toContainText("Version 99.0");
  await card(page).getByRole("button", { name: "Reload", exact: true }).click();
  await page.waitForLoadState();
  await expect(page).toHaveURL(/\/orders/);
});

test("desktop shows the download, then Restart, and the rail keeps both", async ({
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
    await expect(card(page)).toContainText("Downloading update", {
      timeout: 500,
    });
  }).toPass({ timeout: 15_000 });
  await expect(card(page)).toContainText("42%");
  await expect(card(page).getByRole("progressbar")).toHaveAttribute(
    "aria-valuenow",
    "42",
  );
  await page.getByRole("button", { name: "Close sidebar" }).click();
  await expect(
    page.getByRole("button", { name: "Downloading update, 42%" }),
  ).toBeVisible();

  await status(page, { kind: "ready", version: "99.0" });
  await page
    .getByRole("button", { name: "Restart to update, version 99.0" })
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
  await expect(card(page)).toContainText("Installs while you are away");
  const note = page.getByLabel("Notes", { exact: true });
  await note.fill("Half written");
  await expect(card(page)).toContainText("Waits for your unsaved form");

  // Ten quiet minutes with a half-written form: it stays.
  await idle(page, 3_600);
  await page.clock.runFor(120_000);
  expect(await restarts(page)).toEqual([]);

  // Asked for by hand, it warns first and Cancel keeps the form.
  await card(page).getByRole("button", { name: "Restart to update" }).click();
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
  await expect(card(page)).toContainText("Installs while you are away");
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
    .getByRole("button", { name: "Restart to update, version 99.0" })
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
