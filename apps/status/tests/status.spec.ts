import { expect, test } from "@playwright/test";
import {
  components,
  DAY,
  SLOT,
  utcDayWindow,
  type Summary,
} from "../src/summary";

const now = Date.parse("2026-11-22T12:00:01Z");
function sample(checked = now - 1000): Summary {
  const slot = Math.floor(checked / SLOT) * SLOT;
  return {
    generatedAt: new Date(checked).toISOString(),
    monitorStart: new Date(checked - DAY).toISOString(),
    components: components.map((id) => ({
      id,
      lastCheck: new Date(checked).toISOString(),
      healthy: id !== "app_api",
      days: [
        {
          day: new Date(checked).toISOString().slice(0, 10),
          healthy: id === "app_api" ? 0 : 1,
          observed: 1,
          expected:
            Math.floor((slot - Math.floor(slot / DAY) * DAY) / SLOT) + 1,
        },
      ],
    })),
    incidents: [
      {
        component: "app_api",
        startedAt: new Date(checked).toISOString(),
        endedAt: null,
        previousCheck: new Date(checked - SLOT).toISOString(),
      },
    ],
  };
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`shows real component health and coverage in ${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.clock.install({ time: now });
    const snapshot = sample();
    const unknown = snapshot.components.find(
      (service) => service.id === "web_inquiry",
    );
    if (!unknown) throw new Error("Missing fixture service");
    unknown.healthy = null;
    unknown.lastCheck = null;
    unknown.days = [];
    await page.route("**/api/status", (route) =>
      route.fulfill({ json: snapshot }),
    );
    await page.goto("/");
    await expect(page.locator("#overall")).toHaveText(
      "Some services disrupted",
    );
    await expect(page.locator(".service")).toHaveCount(4);
    await expect(page.locator("#checked")).toContainText(
      "Some current service checks are unknown",
    );
    await expect(page.locator(".state.good")).toHaveCount(2);
    await expect(page.locator(".state.bad")).toHaveCount(1);
    await expect(page.locator(".state.unknown")).toHaveCount(1);
    await expect(page.locator(".bar")).toHaveCount(360);
    await expect(page.locator(".incident")).toHaveCount(1);
    await expect(
      page.getByText("Business API and database interruption"),
    ).toBeVisible();
    await expect(page.locator(".dot.partial")).toBeVisible();
    await expect(page.locator(".bar[tabindex='0']")).toHaveCount(4);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    const service = page.locator(".service").first();
    const bars = service.locator(".bar");
    const detail = service.locator(".day-detail");
    const current = bars.last();
    await expect(detail).toContainText("2026-11-22 UTC: 1 available");
    await current.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(bars.nth(88)).toBeFocused();
    await expect(detail).toContainText("2026-11-21 UTC: 0 available");
    await page.keyboard.press("ArrowRight");
    await expect(current).toBeFocused();
    await page.keyboard.press("Home");
    await expect(bars.first()).toBeFocused();
    await page.keyboard.press("End");
    await expect(current).toBeFocused();
    if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
      const picker = service.getByRole("combobox");
      const height = (await picker.boundingBox())?.height ?? 0;
      expect(height).toBeGreaterThanOrEqual(44);
      await picker.tap();
      await picker.selectOption("2026-11-21");
      await expect(detail).toContainText("2026-11-21 UTC");
      await expect(bars.nth(88)).toHaveAttribute("tabindex", "0");
    }
  });

  test(`missing or stale data never paints current services green in ${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.clock.install({ time: now });
    await page.route("**/api/status", (route) =>
      route.fulfill({ status: 503, json: { error: "status_unavailable" } }),
    );
    await page.goto("/");
    await expect(page.locator("#checked")).toContainText(
      "could not be refreshed",
    );
    await expect(page.locator(".state.unknown")).toHaveCount(4);
    await expect(page.locator(".bar.good")).toHaveCount(0);
    await page.unroute("**/api/status");
    await page.route("**/api/status", (route) =>
      route.fulfill({ json: sample(now - 16 * 60_000) }),
    );
    await page.reload();
    await expect(page.locator("#checked")).toContainText("Status is stale");
    await expect(page.locator(".state.unknown")).toHaveCount(4);
    await expect(page.locator("#overall")).toHaveText("Status unknown");
  });
}

test("failed refresh dates retained history and marks current service checks unknown", async ({
  page,
}) => {
  await page.clock.install({ time: now });
  let calls = 0;
  await page.route("**/api/status", (route) =>
    ++calls === 1
      ? route.fulfill({ json: sample() })
      : route.fulfill({ status: 503, json: { error: "status_unavailable" } }),
  );
  await page.goto("/");
  await expect(page.locator(".state.good")).toHaveCount(3);
  const timestamp = "Summary updated 22 Nov 2026, 12:00 UTC";
  await expect(page.locator("#checked")).toContainText(timestamp);
  const bar = page.locator(".bar.bad");
  await expect(bar).toHaveCount(1);
  await page.clock.runFor(60_100);
  await expect(page.locator(".state.unknown")).toHaveCount(4);
  await expect(page.locator("#overall")).toHaveText(
    "Some services disrupted at last update",
  );
  await expect(page.locator("#checked")).toContainText(
    "Status could not be refreshed",
  );
  await expect(page.locator("#checked")).toContainText(timestamp);
  await expect(bar).toHaveCount(1);
  await expect(page.locator(".incident")).toHaveCount(1);
});

test("bars and totals use the snapshot's UTC window across midnight", async ({
  page,
}) => {
  const snapshotTime = Date.parse("2026-11-21T23:59:00Z");
  await page.clock.install({ time: snapshotTime + 120_000 });
  const snapshot = sample(snapshotTime);
  const firstDay = utcDayWindow(snapshotTime)[0];
  for (const service of snapshot.components) {
    service.days.push({
      day: firstDay,
      healthy: 3,
      observed: 4,
      expected: 288,
    });
  }
  await page.route("**/api/status", (route) =>
    route.fulfill({ json: snapshot }),
  );
  await page.goto("/");
  const service = page.locator(".service").first();
  await expect(service.locator(".bar").last()).toHaveAttribute(
    "data-day",
    "2026-11-21",
  );
  await expect(service.locator(".bar").first()).toHaveAttribute(
    "data-day",
    firstDay,
  );
  await expect(service.locator(".bar.bad")).toHaveCount(1);
  await expect(service.getByText(/80\.0% available/)).toContainText(
    "5 of 25920 check slots",
  );
});
