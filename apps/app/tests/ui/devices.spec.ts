import { expect, test, type Page } from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";
import { createDemoRecords } from "../../scripts/demo/content/records";
import { serveDemoApi } from "./fixtures/demo-api";

function isPhone(page: Page) {
  return (page.viewportSize()?.width ?? 1440) < 768;
}

function rows(page: Page) {
  return page.locator(
    isPhone(page) ? ".device-session" : ".device-table tbody tr",
  );
}

function popup(page: Page) {
  return page.locator(".device-popup");
}

async function expectFits(page: Page) {
  const overflow = await page
    .locator(
      [
        ".devices-register",
        ".device-open",
        ".device-session",
        ".device-table td",
        ".device-revoke",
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

test("sessions stay simple and open device details in a popup", async ({
  page,
}) => {
  await page.goto("/devices");
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).first()).toContainText("This device");
  await expect(
    rows(page)
      .first()
      .getByRole("button", { name: /^Revoke / }),
  ).toHaveCount(0);
  await expect(page.getByRole("searchbox")).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: /^(Filters|Sort by|Next page|Previous page)/,
    }),
  ).toHaveCount(0);
  await expect(
    page.locator(".register-toolbar, .register-pagination"),
  ).toHaveCount(0);
  await expect(page.getByText("Details", { exact: true })).toHaveCount(0);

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
  await page.goto("/devices");
  await expect(rows(page)).toHaveCount(3);
  if (isPhone(page)) {
    // Phone rows omit Revoke; it lives in the device popup.
    await expect(
      page.getByRole("button", {
        name: "Revoke Factory computer",
        exact: true,
      }),
    ).toHaveCount(0);
  }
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
  await expect(page.locator(".register-bar")).toContainText("2");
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
  await page.goto("/devices");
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
  if (!isPhone(page)) {
    // The wide row Revoke shares the same guard.
    await expect(
      // The page behind the modal is inert, so query it by label directly.
      page.locator('.device-revoke[aria-label="Revoke Android phone"]'),
    ).toBeDisabled();
  }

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
  await page.goto("/devices");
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

test("wide rows keep the quick Revoke beside the popup", async ({ page }) => {
  test.skip(isPhone(page), "Phone rows open the popup for Revoke");
  await page.goto("/devices");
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
  await page.goto("/devices");
  await expect(rows(page)).toHaveCount(24);
  const device = page.getByRole("button", {
    name: "View Work device 24",
    exact: true,
  });
  await device.scrollIntoViewIfNeeded();
  const scroll = page.locator(".shell-scroll:visible").first();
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
  await page.goto("/devices");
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

/**
 * The identity button is the row's link, so its chevron closes the row at the
 * identity column's trailing edge in every row, whatever the device name's
 * length: one x for the table, never a glyph trailing each name's own text in
 * the middle of a wide cell.
 */
test("every device row link ends its chevron at the identity column's edge", async ({
  page,
}) => {
  test.skip(isPhone(page), "A phone row keeps its own trailing edge");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/devices");
  await expect(rows(page)).toHaveCount(3);
  const measured = await page
    .locator(".device-table tbody")
    .evaluate((body) => {
      const round = (value: number) => Math.round(value * 10) / 10;
      const table = body.closest("table");
      if (!table) throw new Error("The device table is missing its table.");
      const scroller = table.closest(".register-table-scroll");
      if (!scroller) throw new Error("The device table needs its scroller.");
      const scrollerRight = scroller.getBoundingClientRect().right;
      return [...body.querySelectorAll("tr")].map((row) => {
        const cell = row.cells[0];
        const chevron = row.querySelector(".device-open-chevron");
        const copy = row.querySelector(".device-identity-copy");
        if (!cell || !chevron || !copy)
          throw new Error("A device row needs its cell, copy and chevron.");
        const cellBox = cell.getBoundingClientRect();
        const cellStyle = getComputedStyle(cell);
        // The copy fills the row and its child lines are full-width flex
        // boxes, so neither box says where the text ends: the rects of the
        // text nodes inside it do.
        const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
        const ends: number[] = [];
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const rect of range.getClientRects()) ends.push(rect.right);
        }
        const textRight = Math.max(...ends);
        return {
          text: (copy.textContent ?? "").replace(/\s+/g, " ").trim(),
          chevronLeft: round(chevron.getBoundingClientRect().left),
          chevronRight: round(chevron.getBoundingClientRect().right),
          cellRight: round(cellBox.right),
          contentRight: round(
            cellBox.right - Number.parseFloat(cellStyle.paddingRight),
          ),
          textRight: round(textRight),
          insideScroller:
            chevron.getBoundingClientRect().right <= scrollerRight,
        };
      });
    });
  const rowsMeasured = measured.filter((row) => row.text);
  expect(rowsMeasured.length, "the table shows its rows").toBe(3);
  const firstLeft = rowsMeasured[0].chevronLeft;
  for (const row of rowsMeasured) {
    expect(
      Math.abs(row.chevronLeft - firstLeft),
      `${row.text}: the chevron holds one x for the whole table`,
    ).toBeLessThanOrEqual(1);
    expect(
      row.contentRight - row.chevronRight,
      `${row.text}: the chevron ends at the identity column's edge`,
    ).toBeLessThanOrEqual(1);
    expect(
      row.cellRight - row.chevronRight,
      `${row.text}: the chevron sits inside the cell's own padding`,
    ).toBeGreaterThan(0);
    expect(
      row.insideScroller,
      `${row.text}: the chevron stays inside the scroller`,
    ).toBe(true);
  }
  // Two rows of different text length close at the same place, so the arrow
  // follows the column and never a name's own end.
  const short = rowsMeasured.reduce((left, row) =>
    row.textRight < left.textRight ? row : left,
  );
  const long = rowsMeasured.reduce((left, row) =>
    row.textRight > left.textRight ? row : left,
  );
  expect(short.textRight).toBeLessThan(long.textRight - 20);
  expect(short.chevronLeft).toBe(long.chevronLeft);
});
