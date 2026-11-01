import { expect, test } from "@playwright/test";
import { components, DAY, SLOT, type Summary } from "../src/summary";

function sample(stale = false): Summary {
  const checked = Date.now() - (stale ? 16 * 60_000 : 1000);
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
    await page.route("**/api/status", (route) =>
      route.fulfill({ json: sample() }),
    );
    await page.goto("/");
    await expect(page.locator("#overall")).toHaveText(
      "Some services disrupted",
    );
    await expect(page.locator(".service")).toHaveCount(4);
    await expect(page.locator(".state.good")).toHaveCount(3);
    await expect(page.locator(".state.bad")).toHaveCount(1);
    await expect(page.locator(".bar")).toHaveCount(360);
    await expect(page.locator(".incident")).toHaveCount(1);
    await expect(
      page.getByText("Business API and database interruption"),
    ).toBeVisible();
    await expect(page.locator("a,button")).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    const bar = page.locator(".bar").first();
    await bar.focus();
    await expect(bar).toBeFocused();
    await expect(bar).toHaveAttribute("aria-label", /unknown/);
  });

  test(`missing or stale data never paints current services green in ${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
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
      route.fulfill({ json: sample(true) }),
    );
    await page.reload();
    await expect(page.locator("#checked")).toContainText("Status is stale");
    await expect(page.locator(".state.unknown")).toHaveCount(4);
    await expect(page.locator("#overall")).toHaveText("Status unknown");
  });
}

test("a failed refresh clears a previously operational service label", async ({
  page,
}) => {
  await page.clock.install();
  let calls = 0;
  await page.route("**/api/status", (route) =>
    ++calls === 1
      ? route.fulfill({ json: sample() })
      : route.fulfill({ status: 503, json: { error: "status_unavailable" } }),
  );
  await page.goto("/");
  await expect(page.locator(".state.good")).toHaveCount(3);
  await page.clock.runFor(60_100);
  await expect(page.locator(".state.unknown")).toHaveCount(4);
  await expect(page.locator("#overall")).toHaveText("Status unknown");
});
