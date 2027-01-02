import { expect, test, type Page } from "@playwright/test";
import { createSampleApi } from "../fixtures/sample-api";
import { hold, skipWarmWorkspace } from "./fixtures/hold";
import { serveSampleApi } from "./fixtures/serve-api";

/**
 * Every screen paints a loading frame shaped like itself, so nothing on it
 * moves when the data lands, and it never says "choose a company" or "nothing
 * here" while it is only waiting (design.md Section 4, "Register loading").
 */
const SCREENS: { name: string; path: string }[] = [
  { name: "Home", path: "/" },
  { name: "Orders", path: "/orders" },
  { name: "Job work", path: "/job-work" },
  { name: "Challans", path: "/challans" },
  { name: "Companies", path: "/masters" },
  { name: "Parties", path: "/masters?list=party" },
  { name: "Colors", path: "/masters?list=color" },
  { name: "Color recipes", path: "/color-recipes" },
  { name: "Recycle bin", path: "/recycle-bin" },
  { name: "Logs", path: "/logs" },
  { name: "Users", path: "/users" },
  { name: "Connected devices", path: "/settings?section=devices" },
  { name: "New order", path: "/orders?task=new" },
  { name: "New challan", path: "/challans?task=new" },
  { name: "New job work", path: "/challans?task=new&type=job_work" },
  { name: "Order settings", path: "/settings?section=orders" },
  { name: "Challan settings", path: "/settings?section=challans" },
  {
    name: "One challan's settings",
    path: "/settings?section=challans&challan=delivery",
  },
  {
    name: "Tare item view",
    path: "/masters?list=tare_item&task=view:test-tube",
  },
  { name: "Color recipe view", path: "/color-recipes?task=view:test-recipe-1" },
];

/** What a screen may only say once it knows. */
const ANSWERS =
  /choose a company|pick a company|add a company|no \w+( \w+)? yet|nothing (here|to|in|with|needs)|not found/i;

type Shift = { value: number; moved: string[] };

async function watchShifts(page: Page) {
  await page.addInitScript(() => {
    const shifts: Shift[] = [];
    Object.defineProperty(window, "__shifts", { value: shifts });
    type Entry = PerformanceEntry & {
      value: number;
      sources: {
        node: Node | null;
        previousRect: DOMRect;
        currentRect: DOMRect;
      }[];
    };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Entry[])
        shifts.push({
          value: entry.value,
          moved: entry.sources.map(({ node, previousRect, currentRect }) => {
            const name =
              node instanceof Element
                ? node.className || node.tagName
                : (node?.textContent ?? "?");
            return `${name}: ${Math.round(previousRect.x)},${Math.round(previousRect.y)} to ${Math.round(currentRect.x)},${Math.round(currentRect.y)}`;
          }),
        });
    }).observe({ type: "layout-shift", buffered: true });
  });
}

const shiftsOf = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __shifts: Shift[] }).__shifts ?? [],
  );

/**
 * Where each named part stands: headings, labels, tabs, columns and bars. The
 * browser reports a shift only for a node that survives, so a frame swapped
 * for the loaded page is compared by what it says instead.
 */
const landmarksOf = (page: Page) =>
  page.evaluate(() => {
    const spots: Record<string, [number, number]> = {};
    const seen = new Map<string, number>();
    for (const node of document.querySelectorAll<HTMLElement>(
      "#main-content :is(h1, h2, h3, th, label, dt, .section-chip, .home-lane-title, .register-status-line, .register-toolbar, .register-figures, .receipt-cards, [role='columnheader']), :is(.settings-dialog, .work-window) :is(h1, h2, h3, label, dt, th)",
    )) {
      const box = node.getBoundingClientRect();
      if (!node.getClientRects().length || box.width < 2) continue;
      // Below the first screenful nobody sees a part land.
      if (box.top > window.innerHeight * 0.85) continue;
      const words =
        node.className.includes?.("register-") ||
        node.className.includes?.("jw-") ||
        node.className.includes?.("receipt-cards")
          ? node.className
          : (node.textContent ?? "").replace(/[\d,.\u2007\s]+/g, " ").trim();
      if (!words) continue;
      const count = seen.get(words) ?? 0;
      seen.set(words, count + 1);
      spots[`${words} #${count}`] = [Math.round(box.left), Math.round(box.top)];
    }
    return spots;
  });

for (const { name, path } of SCREENS) {
  test(`${name} keeps still while its data lands`, async ({ page }) => {
    let gate: ReturnType<typeof hold> | null = null;
    await skipWarmWorkspace(page);
    await watchShifts(page);
    await serveSampleApi(page, createSampleApi());
    await page.route("**/api/**", async (route) => {
      if (!/auth\/(me|config)/.test(route.request().url())) await gate?.promise;
      await route.fallback();
    });

    // The first visit teaches the device what this screen holds.
    await page.goto(path);
    await expect(page.locator("#main-content")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.locator(".ui-skeleton:visible")).toHaveCount(0);

    gate = hold();
    await page.reload();
    await expect(
      page.locator(".ui-skeleton:visible").first(),
      "a waiting screen shows its loading frame, never a blank page",
    ).toBeVisible();
    const waiting = await page.locator("body").innerText();
    expect(waiting, "a waiting screen gives no answer yet").not.toMatch(
      ANSWERS,
    );

    const before = await landmarksOf(page);
    expect(Object.keys(before).length).toBeGreaterThan(0);

    gate.release();
    await page.waitForLoadState("networkidle");
    await expect(page.locator(".ui-skeleton:visible")).toHaveCount(0);
    const after = await landmarksOf(page);
    const moved = Object.entries(before).flatMap(([part, [left, top]]) => {
      const now = after[part];
      if (!now) return [];
      return Math.abs(now[0] - left) > 3 || Math.abs(now[1] - top) > 3
        ? [`${part}: ${left},${top} to ${now[0]},${now[1]}`]
        : [];
    });
    expect(moved, "every named part stays where it was").toEqual([]);
    const shifts = await shiftsOf(page);
    const total = shifts.reduce((sum, shift) => sum + shift.value, 0);
    expect(
      total,
      `moved while loading:\n${shifts.map((shift) => `${shift.value.toFixed(4)} ${shift.moved.join("; ")}`).join("\n")}`,
    ).toBeLessThan(0.001);
  });
}
