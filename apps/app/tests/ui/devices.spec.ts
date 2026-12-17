import { expect, test, type Page } from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";
import { createDemoRecords } from "../../scripts/demo/content/records";
import { serveDemoApi } from "./fixtures/demo-api";

function isPhone(page: Page) {
  return (page.viewportSize()?.width ?? 1440) < 768;
}

/** The Settings-native session rows inside the Connected devices pane. */
function rows(page: Page) {
  return page.locator("#setting-devices .settings-list-row");
}

function popup(page: Page) {
  return page.locator(".device-popup");
}

/** The Settings surface: the wide dialog or the phone page. */
function settingsSurface(page: Page) {
  return page.locator("[data-settings-dialog], [data-settings-page]");
}

async function expectFits(page: Page) {
  const overflow = await page
    .locator(
      [
        ".settings-section",
        ".settings-section-header",
        ".settings-section-heading",
        ".settings-section-title",
        ".settings-section-hint",
        ".settings-list",
        ".settings-list-row",
        ".settings-list-main",
        ".settings-list-title",
        ".settings-list-meta",
        ".settings-list-actions",
        ".device-popup",
        ".device-popup-header",
        ".device-popup-heading",
        ".device-popup-subtitle",
        ".device-popup-body",
        ".device-popup-facts",
        ".device-popup-fact",
        ".device-popup-fact dt",
        ".device-popup-fact dd",
        ".device-popup-agent",
        ".device-popup-note",
        ".device-popup-footer",
        ".device-popup-revoke",
        ".device-popup-done",
      ].join(", "),
    )
    .evaluateAll((elements) =>
      elements.flatMap((element) => {
        if (!element.getClientRects().length) return [];
        return element.scrollWidth > element.clientWidth + 1
          ? [element.className]
          : [];
      }),
    );
  expect(overflow).toEqual([]);
}

/**
 * Settings-native chrome around the pane: one section heading, the Settings
 * breadcrumb on wide or the page title on phone, and no horizontal overflow.
 */
async function expectSettingsChrome(page: Page) {
  const surface = settingsSurface(page);
  await expect(surface).toBeVisible();
  // Exactly one top-level heading names the section, never a duplicate.
  if (isPhone(page)) {
    await expect(
      page.getByRole("heading", { level: 1, name: "Connected devices" }),
    ).toHaveCount(1);
  } else {
    const header = page.locator(".settings-dialog-header");
    await expect(header.locator('[data-slot="dialog-title"]')).toHaveText(
      "Settings",
    );
    await expect(header.locator(".settings-dialog-separator")).toHaveText("/");
    await expect(header.locator("h1")).toHaveText("Connected devices");
    await expect(page.locator(".settings-dialog h1")).toHaveCount(1);
  }
  // The pane's own section heading sits below the Settings chrome.
  await expect(
    page.getByRole("heading", { name: "Signed-in devices", exact: true }),
  ).toHaveCount(1);
  await expect(page.locator("#setting-devices .settings-list")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    "the Settings pane never scrolls sideways",
  ).toBe(true);
}

/** Centered compact dialog on wide; floating bottom island on phones. */
async function expectPopupGeometry(page: Page) {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing viewport");
  const dialog = popup(page);
  await expect
    .poll(async () => {
      const box = await dialog.boundingBox();
      if (!box) return "missing";
      if (isPhone(page)) {
        const left = Math.round(box.x);
        const right = Math.round(viewport.width - box.x - box.width);
        const bottom = Math.round(viewport.height - box.y - box.height);
        return left === 12 && right === 12 && bottom === 12
          ? "island"
          : `left ${left} right ${right} bottom ${bottom}`;
      }
      const centerX = box.x + box.width / 2;
      const centerY = box.y + box.height / 2;
      return box.width >= 470 &&
        box.width <= 481 &&
        Math.abs(centerX - viewport.width / 2) < 2 &&
        Math.abs(centerY - viewport.height / 2) < 60
        ? "centered"
        : `width ${box.width} center ${centerX},${centerY}`;
    })
    .toBe(isPhone(page) ? "island" : "centered");
}

/**
 * Outline Done is the last footer action: right of the destructive-outline
 * Revoke on a row (equal halves on phone), and above it once stacked.
 */
async function expectFooterOrder(page: Page) {
  const dialog = popup(page);
  const revoke = dialog.locator(".device-popup-revoke");
  const done = dialog.getByRole("button", { name: "Done", exact: true });
  await expect(done).toHaveAttribute("data-variant", "outline");
  await expect(revoke).toHaveAttribute("data-variant", "destructive-outline");
  const r = await revoke.boundingBox();
  const d = await done.boundingBox();
  if (!r || !d) throw new Error("Missing footer buttons");
  const width = page.viewportSize()?.width ?? 1440;
  const stacked = await page.evaluate(
    (narrow) =>
      narrow ||
      (window.innerWidth < 768 &&
        document.documentElement.hasAttribute("data-text-large")),
    width <= 360,
  );
  if (stacked) {
    expect(d.y + d.height).toBeLessThanOrEqual(r.y + 0.5);
  } else {
    expect(Math.abs(d.y - r.y)).toBeLessThanOrEqual(0.5);
    expect(d.x).toBeGreaterThan(r.x);
    if (isPhone(page)) expect(Math.abs(d.width - r.width)).toBeLessThan(1);
  }
}

test.beforeEach(async ({ page }) => {
  await serveDemoApi(page, createDemoApi());
});

test("the old /devices address forwards into Settings", async ({ page }) => {
  await page.goto("/devices");
  await expect(page).toHaveURL(/\/settings\?section=devices/);
  await expectSettingsChrome(page);
  await expect(rows(page)).toHaveCount(3);
});

test("sessions stay simple and open device details in a popup", async ({
  page,
}) => {
  await page.goto("/settings?section=devices");
  await expectSettingsChrome(page);
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).first()).toContainText("This device");
  await expect(
    rows(page)
      .first()
      .getByRole("button", { name: /^Revoke / }),
  ).toHaveCount(0);
  // Settings-native rows: no register toolbar, pagination or search field
  // inside the devices pane (the Settings rail keeps its own search).
  await expect(
    page.locator("#setting-devices").getByRole("searchbox"),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: /^(Filters|Sort by|Next page|Previous page)/,
    }),
  ).toHaveCount(0);
  await expect(
    settingsSurface(page).locator(
      ".register-toolbar, .register-pagination, .register-bar",
    ),
  ).toHaveCount(0);

  const device = page.getByRole("button", {
    name: "View Factory computer",
    exact: true,
  });
  await device.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Factory computer" });
  await expect(dialog).toBeVisible();
  await expect(page).not.toHaveURL(/task=/);
  await expect(
    dialog.getByRole("heading", { name: "Factory computer" }),
  ).toBeFocused();
  await expectPopupGeometry(page);
  await expect(dialog).toContainText("Desktop app");
  await expect(dialog).toContainText("Signed in");
  await expect(dialog).toContainText("Last active");
  // The page behind the modal is inert, so find the row by its data hook.
  await expect(
    page.locator('[data-device-open="demo-desktop"]'),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(dialog.locator("time.device-popup-primary")).toHaveText(
    /hr ago$/,
  );
  await expect(dialog.locator(".device-popup-secondary")).toHaveText(/\d/);
  await expect(dialog.locator(".device-popup-fact dt")).toHaveText([
    "Last active",
    "Device details",
  ]);
  await expect(dialog).toContainText("Windows 11");
  await expect(
    dialog.getByRole("button", { name: "Revoke Factory computer" }),
  ).toBeVisible();
  await expectFits(page);
  await expectFooterOrder(page);

  // Escape closes and returns focus to the row.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(device).toBeFocused();
  await expect(device).toHaveAttribute("aria-expanded", "false");

  // Footer Done button.
  await device.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(device).toBeFocused();

  // Header close button.
  await device.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(device).toBeFocused();

  // Backdrop.
  await device.click();
  await expect(dialog).toBeVisible();
  await expectPopupGeometry(page);
  await page.mouse.click(4, 60);
  await expect(dialog).toHaveCount(0);
  await expect(device).toBeFocused();

  // The session in use has no Revoke and explains why.
  const current = page.getByRole("button", {
    name: "View This browser",
    exact: true,
  });
  await current.click();
  const currentDialog = page.getByRole("dialog", { name: "This browser" });
  await expect(currentDialog).toContainText("This device");
  await expect(currentDialog).toContainText("Web browser");
  await expect(currentDialog).toContainText("Active now");
  await expect(currentDialog).toContainText("Local UI demo browser");
  await expect(currentDialog).toContainText("You are using this device now");
  await expect(
    currentDialog.getByRole("button", { name: /^Revoke / }),
  ).toHaveCount(0);
  await expectFits(page);
  await page.keyboard.press("Escape");
  await expect(currentDialog).toHaveCount(0);
  await expect(current).toBeFocused();
});

test("revoke from the popup keeps confirmation, cancel and session removal working", async ({
  page,
}) => {
  await page.goto("/settings?section=devices");
  await expect(rows(page)).toHaveCount(3);
  await page
    .getByRole("button", { name: "View Factory computer", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Factory computer" });
  await expect(dialog).toBeVisible();
  const revoke = dialog.getByRole("button", {
    name: "Revoke Factory computer",
    exact: true,
  });
  await expect(revoke).toHaveText("Revoke");
  await revoke.click();
  const confirmation = page.getByRole("alertdialog", {
    name: "Revoke Factory computer?",
    exact: true,
  });
  await expect(confirmation).toBeVisible();
  await confirmation
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(confirmation).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(revoke).toBeFocused();
  await expect(rows(page)).toHaveCount(3);

  // Escape inside the confirmation leaves the popup open.
  await revoke.click();
  await expect(confirmation).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirmation).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(revoke).toBeFocused();

  // A success notice lives four seconds by design, so a loaded run can watch it
  // expire between the revoke and this check. Record every title the stack
  // announces, then prove the notice was raised without racing its countdown.
  // The notification stack mounts only with its first notice, so watch the
  // document rather than a region that does not exist yet.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __toastTitles: string[] }).__toastTitles = seen;
    const record = () => {
      for (const node of document.querySelectorAll(".toast-title")) {
        const text = node.textContent?.trim();
        if (text && !seen.includes(text)) seen.push(text);
      }
    };
    new MutationObserver(record).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    record();
  });
  await revoke.click();
  await confirmation
    .getByRole("button", { name: "Revoke", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toContainText("This device");
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (window as unknown as { __toastTitles?: string[] }).__toastTitles ??
            [],
        ),
      { message: "the revoked device is announced" },
    )
    .toEqual(
      expect.arrayContaining([expect.stringContaining("Device signed out")]),
    );
  // The removed row is gone, so focus lands on the first remaining device.
  await expect(
    page.getByRole("button", { name: "View This browser", exact: true }),
  ).toBeFocused();
});

test("a slow revoke keeps the popup open and a failed one re-enables it", async ({
  page,
}) => {
  let release: (status: number) => void = () => undefined;
  let deletes = 0;
  await page.route("**/api/auth/devices/*", async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    deletes += 1;
    const status = await new Promise<number>((resolve) => {
      release = resolve;
    });
    await route.fulfill({ status, json: { error: "server_error" } });
  });
  await page.goto("/settings?section=devices");
  await expect(rows(page)).toHaveCount(3);
  const device = page.getByRole("button", {
    name: "View Factory computer",
    exact: true,
  });
  await device.click();
  const dialog = page.getByRole("dialog", { name: "Factory computer" });
  const revoke = dialog.getByRole("button", {
    name: "Revoke Factory computer",
    exact: true,
  });
  const done = dialog.getByRole("button", { name: "Done", exact: true });
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  await revoke.click();
  await page
    .getByRole("alertdialog", { name: "Revoke Factory computer?" })
    .getByRole("button", { name: "Revoke", exact: true })
    .click();
  await expect.poll(() => deletes).toBe(1);

  // While the request runs nothing dismisses the popup.
  await expect(revoke).toBeDisabled();
  await expect(done).toBeDisabled();
  await expect(close).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.mouse.click(4, 60);
  await expect(dialog).toBeVisible();
  // The row Revoke shares the same guard while the popup's revoke is in flight.
  await expect(
    page.locator(
      '#setting-devices .settings-list-row [aria-label="Revoke Android phone"]',
    ),
  ).toBeDisabled();

  // A failed request keeps the popup and its actions usable.
  release(500);
  await expect(revoke).toBeEnabled();
  await expect(done).toBeEnabled();
  await expect(close).toBeEnabled();
  await expect(dialog).toBeVisible();
  await expect(rows(page)).toHaveCount(3);
  expect(deletes).toBe(1);
  await done.click();
  await expect(dialog).toHaveCount(0);
  await expect(device).toBeFocused();
});

test("long device details stay reachable on a short screen with enlarged text", async ({
  page,
}) => {
  const devices = createDemoRecords().devices.map((device) => ({
    ...device,
    userAgent: `Mozilla/5.0 ${"LongDeviceInformation ".repeat(40)}LAST-LINE`,
  }));
  await page.route("**/api/auth/devices", (route) =>
    route.fulfill({ json: { devices } }),
  );
  await page.setViewportSize({ width: 320, height: 480 });
  await page.goto("/settings?section=devices");
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--text-scale", "1.5");
    document.documentElement.toggleAttribute("data-text-large", true);
  });
  await page
    .getByRole("button", { name: "View Factory computer", exact: true })
    .click();
  const dialog = popup(page);
  await expect(dialog).toBeVisible();
  const body = dialog.locator(".device-popup-body");
  await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  const reach = await dialog.evaluate((element) => {
    const rect = (selector: string) => {
      const found = element.querySelector(selector);
      if (!found) throw new Error(`Missing ${selector}`);
      return found.getBoundingClientRect();
    };
    const agent = rect(".device-popup-agent");
    const facts = rect(".device-popup-facts");
    const scroller = rect(".device-popup-body");
    return {
      clipped: agent.bottom > facts.bottom + 1,
      hidden: facts.bottom > scroller.bottom + 1,
    };
  });
  expect(reach).toEqual({ clipped: false, hidden: false });
  await expect(dialog.getByText(/LAST-LINE/)).toBeInViewport();
  await expectFits(page);
});

test("a row Revoke asks once and removes the session", async ({ page }) => {
  await page.goto("/settings?section=devices");
  await expect(rows(page)).toHaveCount(3);
  const revoke = page.getByRole("button", {
    name: "Revoke Android phone",
    exact: true,
  });
  await revoke.click();
  const confirmation = page.getByRole("alertdialog", {
    name: "Revoke Android phone?",
    exact: true,
  });
  await confirmation
    .getByRole("button", { name: "Revoke", exact: true })
    .click();
  await expect(rows(page)).toHaveCount(2);
});

test("opening and closing the popup leaves a long list where it was", async ({
  page,
}) => {
  const sample = createDemoRecords().devices[0];
  if (!sample) throw new Error("Missing demo device");
  const devices = Array.from({ length: 24 }, (_, index) => ({
    ...sample,
    id: `scroll-device-${index}`,
    label: `Work device ${index + 1}`,
    isCurrent: false,
    userAgent: "Factory browser",
  }));
  await page.route("**/api/auth/devices", (route) =>
    route.fulfill({ json: { devices } }),
  );
  await page.setViewportSize({
    width: page.viewportSize()?.width ?? 1440,
    height: 600,
  });
  await page.goto("/settings?section=devices");
  await expect(rows(page)).toHaveCount(24);
  const device = page.getByRole("button", {
    name: "View Work device 24",
    exact: true,
  });
  await device.scrollIntoViewIfNeeded();
  // The list scrolls inside the Settings pane on wide and the page scroller
  // on phone; read whichever container actually moved.
  const scroll = isPhone(page)
    ? page.locator(".shell-scroll:visible").first()
    : page.locator(".settings-dialog-pane");
  const position = await scroll.evaluate((element) => element.scrollTop);
  expect(position).toBeGreaterThan(100);
  await device.click();
  const dialog = page.getByRole("dialog", { name: "Work device 24" });
  await expect(dialog).toBeVisible();
  await expect(scroll).toHaveJSProperty("scrollTop", position);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(device).toBeFocused();
  await expect(scroll).toHaveJSProperty("scrollTop", position);
});

test("long device names, details and actions fit every skin and enlarged text", async ({
  page,
}) => {
  const devices = createDemoRecords().devices.map((device) => ({
    ...device,
    label: device.isCurrent
      ? device.label
      : "Factory computer used for yarn receiving and stock checks",
    userAgent: `Mozilla/5.0 ${"VeryLongDeviceInformation".repeat(12)}`,
  }));
  await page.route("**/api/auth/devices", (route) =>
    route.fulfill({ json: { devices } }),
  );
  await page.goto("/settings?section=devices");
  await expect(rows(page)).toHaveCount(3);
  await page
    .getByRole("button", {
      name: "View Factory computer used for yarn receiving and stock checks",
    })
    .first()
    .click();
  await expect(popup(page)).toBeVisible();
  for (const scale of ["1", "1.5"]) {
    await page.evaluate((scale) => {
      document.documentElement.style.setProperty("--text-scale", scale);
    }, scale);
    for (const skin of ["tokyo", "solar-blue", "matcha", "nord", "graphite"]) {
      for (const dark of [false, true]) {
        await page.evaluate(
          ({ skin, dark }) => {
            document.documentElement.dataset.skin = skin;
            document.documentElement.classList.toggle("dark", dark);
          },
          { skin, dark },
        );
        await expectFits(page);
      }
    }
  }
  await expectPopupGeometry(page);
});
