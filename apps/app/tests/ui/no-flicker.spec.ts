import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import { hold } from "./fixtures/hold";

type WatchResult = {
  skeletons: string[];
  mainReplaced: boolean;
  hostReplaced: boolean;
  chromeReplaced: boolean;
  emptyFrames: number;
  /** Animation frames where the visible page frame went blank or faded. */
  blankFrames: number;
  /** Lowest computed opacity the visible page frame ever reached. */
  minOpacity: number;
};

async function observeContent(page: Page) {
  return page.evaluateHandle(() => {
    const main = document.querySelector("#main-content");
    const hosts = [...(main?.querySelectorAll(".work-page-host") ?? [])];
    const host = hosts.find((node) => node.getClientRects().length) ?? hosts[0];
    const header = host?.querySelector(".page-header");
    const toolbar = host?.querySelector(".register-toolbar");
    const findings = {
      skeletons: [] as string[],
      mainReplaced: false,
      hostReplaced: false,
      chromeReplaced: false,
      emptyFrames: 0,
      // Per-animation-frame sampling of the visible page frame: a sibling
      // navigation must keep it opaque and holding real content, so any
      // future opacity-0 entrance or blank swap frame lands in these two.
      blankFrames: 0,
      minOpacity: 1,
    };
    const visible = (node: Element) =>
      node.getClientRects().length > 0 && !node.closest(".shell-page-exit");
    const observer = new MutationObserver(() => {
      if (document.querySelector("#main-content") !== main)
        findings.mainReplaced = true;
      if (host && !host.isConnected) findings.hostReplaced = true;
      if ((header && !header.isConnected) || (toolbar && !toolbar.isConnected))
        findings.chromeReplaced = true;
      for (const node of main?.querySelectorAll(
        '.register-loading, [role="status"][aria-label^="Loading"]',
      ) ?? []) {
        if (visible(node))
          findings.skeletons.push(node.getAttribute("aria-label") ?? "");
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden", "style"],
    });
    const rows =
      ".data-table tbody tr[data-index], .register-virtual-list li[data-index]";
    const sampleFrame = () => {
      const frames = [...(main?.querySelectorAll(".shell-page-frame") ?? [])];
      const active = frames.find(visible);
      if (!(active instanceof HTMLElement)) return;
      const opacity = Number.parseFloat(getComputedStyle(active).opacity);
      if (Number.isFinite(opacity))
        findings.minOpacity = Math.min(findings.minOpacity, opacity);
      // A frame is blank when it faded below near-full opacity or holds
      // neither a visible heading nor the skeleton or rows replacing it.
      const heading = active.querySelector("h1, h2");
      const content = active.querySelector(`${rows}, .register-loading`);
      const holdsContent =
        (heading ? visible(heading) : false) ||
        (content ? visible(content) : false);
      if (opacity < 0.98 || !holdsContent) findings.blankFrames++;
    };
    let frame = requestAnimationFrame(function checkRows() {
      sampleFrame();
      if (host && visible(host) && !host.querySelector(rows))
        findings.emptyFrames++;
      frame = requestAnimationFrame(checkRows);
    });
    return {
      stop() {
        observer.disconnect();
        cancelAnimationFrame(frame);
        return findings;
      },
    };
  });
}

/**
 * A sibling navigation keeps the page's own DOM and rows in place, with every
 * visible frame opaque and holding real content.
 */
function expectSteadyNavigation(result: WatchResult) {
  expect(result.skeletons).toEqual([]);
  expect(result.mainReplaced).toBe(false);
  expect(result.hostReplaced).toBe(false);
  expect(result.chromeReplaced).toBe(false);
  expect(result.emptyFrames).toBe(0);
  expect(result.blankFrames).toBe(0);
  expect(result.minOpacity).toBeGreaterThanOrEqual(0.98);
}

test("Masters swaps lists without replacing the header, toolbar or register", async ({
  page,
}) => {
  const parties = hold();
  await page.route("**/api/masters/party/register?*", async (route) => {
    await parties.promise;
    await route.fallback();
  });
  await page.goto("/masters");
  await expect(
    page.getByRole("button", { name: "Kataria Syntex", exact: true }),
  ).toBeVisible();
  const masterLists = page.getByRole("navigation", { name: "Master lists" });
  const monitor = await observeContent(page);
  try {
    await masterLists.getByRole("link", { name: "Parties" }).click();
    await expect(page).toHaveURL(/list=party$/);
    // Another list never shows the old one's rows while it waits.
    await expect(
      page
        .locator(".master-register")
        .getByText("Kataria Syntex", { exact: true }),
    ).toHaveCount(0);
  } finally {
    parties.release();
  }
  await expect(
    page.getByRole("heading", { name: "Parties", exact: true }),
  ).toBeVisible();
  await masterLists.getByRole("link", { name: "Colors" }).click();
  await expect(
    page.getByRole("heading", { name: "Colors", exact: true }),
  ).toBeVisible();
  await masterLists.getByRole("link", { name: "Companies" }).click();
  await expect(
    page.getByRole("button", { name: "Kataria Syntex", exact: true }),
  ).toBeVisible();
  const { skeletons, ...result } = await monitor.evaluate((watch) =>
    watch.stop(),
  );
  // Only the held list waits, and only inside its own rows.
  expect([...new Set(skeletons)]).toEqual(["Loading parties…"]);
  expectSteadyNavigation({ ...result, skeletons: [], emptyFrames: 0 });
});

/** Samples every scrim and dialog on each frame while `open` runs. */
async function popupFrames(page: Page, open: () => Promise<void>) {
  await page.evaluate(() => {
    const log: { scrim: number; popup: number; height: number }[] = [];
    const state = { log, stop: false };
    Object.assign(window, { __popupFrames: state });
    const sample = () => {
      const scrim = document.querySelector('[data-slot="dialog-overlay"]');
      const popup = document.querySelector('[data-slot="dialog-content"]');
      if (scrim && popup && popup.getClientRects().length > 0)
        log.push({
          scrim: Number(getComputedStyle(scrim).opacity),
          popup: Number(getComputedStyle(popup).opacity),
          height: popup.getBoundingClientRect().height,
        });
      if (!state.stop) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await open();
  await expect(page.locator('[data-slot="dialog-content"]')).toBeVisible();
  // Past the whole enter, so the last sample is the popup at rest.
  await page.waitForTimeout(500);
  return page.evaluate(() => {
    const state = (
      window as unknown as {
        __popupFrames: {
          log: { scrim: number; popup: number; height: number }[];
          stop: boolean;
        };
      }
    ).__popupFrames;
    state.stop = true;
    return state.log;
  });
}

test("a popup and its scrim arrive together, without a dark flash or a resize", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "Centered dialogs only");
  await page.goto("/orders");
  const search = page.locator(".shell-search-trigger");
  await expect(search).toBeVisible();
  const settings = page
    .locator(".shell-sidebar-footer")
    .getByRole("link", { name: "Settings", exact: true });
  for (const [name, trigger] of [
    ["Search", search],
    ["Search again", search],
    ["Settings", settings],
  ] as const) {
    const frames = await popupFrames(page, () => trigger.click());
    expect(frames.length, name).toBeGreaterThan(1);
    let last = { scrim: 0, popup: 0 };
    for (const frame of frames) {
      // The scrim never runs ahead of its popup, and neither ever dips back.
      expect(frame.scrim, `${name} scrim leads`).toBeLessThanOrEqual(
        frame.popup + 0.05,
      );
      expect(frame.scrim, `${name} scrim dips`).toBeGreaterThanOrEqual(
        last.scrim - 0.01,
      );
      expect(frame.popup, `${name} popup dips`).toBeGreaterThanOrEqual(
        last.popup - 0.01,
      );
      // A scaled card would redraw its text sharp on the last frame.
      expect(Math.abs(frame.height - frames[0].height), name).toBeLessThan(1);
      last = frame;
    }
    expect(last, name).toMatchObject({ scrim: 1, popup: 1 });
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0);
  }
});
