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
      ".devices-register, .device-open, .device-session, .device-table td, .device-revoke, .device-info-header, .device-info-body, .device-agent",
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
  const information = page.getByRole("dialog", {
    name: "Factory computer",
    exact: true,
  });
  await expect(information).toBeVisible();
  await expect(information).toContainText("Windows 11");
  await expect(information).toContainText("Last active");
  await expectFits(page);
  await page.keyboard.press("Escape");
  await expect(information).toBeHidden();
  await expect(device).toBeFocused();
  await device.click();
  await information.getByRole("button", { name: "Close", exact: true }).click();
  await expect(information).toBeHidden();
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
  await expect(page.locator(".device-info-dialog")).toBeHidden();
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
