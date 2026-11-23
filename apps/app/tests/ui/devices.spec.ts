import { expect, test, type Page } from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";
import { createDemoRecords } from "../../scripts/demo/content/records";

function rows(page: Page) {
  return page.locator(
    (page.viewportSize()?.width ?? 0) < 768
      ? ".device-session"
      : ".device-table tbody tr",
  );
}

async function expectFits(page: Page) {
  const overflow = await page
    .locator(
      ".devices-register, .device-open, .device-session, .device-table td, .device-revoke, .device-info-meta, .device-info-body, .device-agent",
    )
    .evaluateAll((elements) =>
      elements.flatMap((element) => {
        if (!element.getClientRects().length) return [];
        return element.scrollWidth > element.clientWidth + 1
          ? [element.textContent]
          : [];
      }),
    );
  expect(overflow).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  const api = createDemoApi();
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const result = await api.request(request.url(), {
      method: request.method(),
      headers: { "Content-Type": "application/json" },
      body: request.postData() ?? undefined,
    });
    await route.fulfill({
      status: result.status,
      contentType: "application/json",
      body: await result.text(),
    });
  });
});

test("sessions stay simple and open device information from the identity row", async ({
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
  const information = page.locator('[data-work-page="device-info"]');
  await expect(information).toBeVisible();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("task") === "device-info:demo-desktop",
  );
  await expect(information).toContainText("Windows 11");
  await expect(information).toContainText("Last active");
  await expect(information.locator(".page-title")).toBeFocused();
  await expectFits(page);
  // Browser Back walks the task before leaving Devices.
  await page.goBack();
  await expect(information).toHaveCount(0);
  await expect(page).not.toHaveURL(/task=/);
  await expect(device).toBeFocused();
  await device.click();
  const reopened = page.locator('[data-work-page="device-info"]');
  await expect(reopened).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(reopened).toHaveCount(0);
  await expect(page).not.toHaveURL(/task=/);
  await expect(device).toBeFocused();
});

test("revoke keeps confirmation, cancel and session removal working", async ({
  page,
}) => {
  await page.goto("/devices");
  const revoke = page.getByRole("button", {
    name: "Revoke Factory computer",
    exact: true,
  });
  await expect(revoke).toHaveText("Revoke");
  await revoke.click();
  const confirmation = page.getByRole("alertdialog", {
    name: "Revoke Factory computer?",
    exact: true,
  });
  await confirmation
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(rows(page)).toHaveCount(3);
  await revoke.click();
  await confirmation
    .getByRole("button", { name: "Revoke", exact: true })
    .click();
  await expect(rows(page)).toHaveCount(2);
  await expect(revoke).toHaveCount(0);
  await expect(rows(page).first()).toContainText("This device");
});

test("a short device page starts at the top and restores the long list on return", async ({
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
  const shellScroll = page.locator(".shell-scroll:visible").first();
  const scroll =
    (page.viewportSize()?.width ?? 0) >= 768
      ? page.getByRole("region", { name: "Signed-in sessions" })
      : shellScroll;
  const position = await scroll.evaluate((element) => element.scrollTop);
  expect(position).toBeGreaterThan(100);
  await device.click();
  const information = page.locator('[data-work-page="device-info"]');
  await expect(information).toBeVisible();
  await expect(shellScroll).toHaveJSProperty("scrollTop", 0);
  await page.goBack();
  await expect(information).toHaveCount(0);
  await expect(device).toBeFocused();
  await expect
    .poll(() => scroll.evaluate((element) => element.scrollTop))
    .toBeCloseTo(position, 0);
  await page.goForward();
  await expect(information).toBeVisible();
  await expect(shellScroll).toHaveJSProperty("scrollTop", 0);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(information).toHaveCount(0);
  await expect
    .poll(() => scroll.evaluate((element) => element.scrollTop))
    .toBeCloseTo(position, 0);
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
      name: "View This browser",
      exact: true,
    })
    .click();
  for (const size of [16, 32]) {
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = `${size}px`;
    }, size);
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
});
