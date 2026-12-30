import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import {
  installFrameRecorder,
  settledFrames,
  startFrames,
  unsteadyIn,
} from "./fixtures/frame-recorder";

/**
 * What a person does inside a page, recorded the same way as the page changes
 * in `steady-screens.spec.ts`: tabs, search, a record, a window over a window.
 */
test.use({ contextOptions: { reducedMotion: "no-preference" } });

type Step = [string, (page: Page) => Promise<unknown>];

const press = (page: Page, name: string | RegExp) =>
  page
    .locator("#main-content, [role='dialog']")
    .getByRole("button", { name })
    .or(page.locator("#main-content").getByRole("link", { name }))
    .first()
    .click();

const WORK: { name: string; path: string; steps: Step[] }[] = [
  {
    name: "Order rows",
    path: "/orders",
    steps: [
      ["to Ready to deliver", (page) => press(page, /^Ready to deliver/)],
      ["to Finished", (page) => press(page, /^Finished/)],
      ["to All open", (page) => press(page, /^All open/)],
      ["to the orders view", (page) => press(page, "Orders")],
      ["back to the rows view", (page) => press(page, "Rows")],
    ],
  },
  {
    name: "Job work lots",
    path: "/job-work",
    steps: [
      ["to Returned", (page) => press(page, /^Returned/)],
      ["to All", (page) => press(page, /^All/)],
      ["to Rejected", (page) => press(page, /^Rejected/)],
      ["to Job workers", (page) => press(page, /^Job workers/)],
      ["to With job worker", (page) => press(page, /^With job worker/)],
    ],
  },
  {
    name: "Tracker",
    path: "/tracker",
    steps: [
      ["to By job worker", (page) => press(page, "By job worker")],
      ["to No order", (page) => press(page, /^No order/)],
      ["to By order", (page) => press(page, "By order")],
    ],
  },
  {
    name: "Settings",
    path: "/orders",
    steps: [
      [
        "open",
        (page) =>
          page
            .evaluate(() => history.pushState({}, "", "/settings"))
            .then(() =>
              page.evaluate(() => dispatchEvent(new PopStateEvent("popstate"))),
            ),
      ],
      ["close", (page) => page.goBack()],
    ],
  },
];

for (const { name, path, steps } of WORK)
  test(`${name}: moving inside the page never flickers`, async ({ page }) => {
    await page.route("**/api/**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      await route.fallback();
    });
    await installFrameRecorder(page);
    await page.goto(path);
    await settledFrames(page);
    for (const [step, act] of steps) {
      await startFrames(page);
      await act(page);
      expect
        .soft(
          unsteadyIn(await settledFrames(page), {
            from: "screen",
            unknown: true,
          }).map(({ kind, detail }) => `${kind}: ${detail}`),
          `${name}: ${step}`,
        )
        .toEqual([]);
    }
  });

test("a search keeps the rows on screen until the new ones are in", async ({
  page,
}) => {
  const rows = page.locator("[data-index]:visible");
  for (const path of ["/job-work", "/logs", "/tracker", "/challans"]) {
    await page.goto(path);
    await expect(page.locator("#main-content")).toBeVisible();
    await page.waitForLoadState("networkidle");
    if ((await rows.count()) === 0) continue;
    await page.evaluate(() => {
      const seen = { least: Infinity };
      Object.assign(window, { __rows: seen });
      const look = () => {
        seen.least = Math.min(
          seen.least,
          document.querySelectorAll("[data-index]").length +
            document.querySelectorAll('#main-content [data-slot="empty"]')
              .length,
        );
        requestAnimationFrame(look);
      };
      look();
    });
    await page.route("**/api/**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      await route.fallback();
    });
    const search = page
      .locator('#main-content input[type="search"]:visible')
      .first();
    if ((await search.count()) === 0) continue;
    await search.fill("a");
    await page.waitForTimeout(1200);
    expect(
      await page.evaluate(
        () => (window as unknown as { __rows: { least: number } }).__rows.least,
      ),
      path,
    ).toBeGreaterThan(0);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});
