import type { Page } from "@playwright/test";
import { expect, registerRows, test } from "./fixtures/app";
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
      const content = active.querySelector(
        `${rows}, .register-loading, .register-board-loading`,
      );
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

/** A navigation kept the page's own DOM and rows in place. */
function expectRetainedContent(result: WatchResult) {
  expect(result.skeletons).toEqual([]);
  expect(result.mainReplaced).toBe(false);
  expect(result.hostReplaced).toBe(false);
  expect(result.chromeReplaced).toBe(false);
  expect(result.emptyFrames).toBe(0);
}

/**
 * A sibling navigation also kept every visible frame opaque and holding
 * real content. The phone push and pop transitions that follow a `?task=`
 * depth change are designed motion, not sibling navigation, so they keep
 * their own near-full-opacity floor and are checked with the helper above.
 */
function expectSteadyNavigation(result: WatchResult) {
  expectRetainedContent(result);
  expect(result.blankFrames).toBe(0);
  expect(result.minOpacity).toBeGreaterThanOrEqual(0.98);
}

async function sidebar(page: Page, name: string) {
  if ((page.viewportSize()?.width ?? 0) < 768)
    await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("link", { name, exact: true }).click();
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
    page.getByRole("button", { name: "Edit Kataria Syntex" }),
  ).toBeVisible();
  const masterLists = page.getByRole("navigation", { name: "Master lists" });
  const monitor = await observeContent(page);
  try {
    await masterLists.getByRole("link", { name: "Parties" }).click();
    await expect(page).toHaveURL(/list=party$/);
    await expect(
      page
        .locator(".master-register")
        .getByText("Kataria Syntex", { exact: true }),
    ).toBeVisible();
  } finally {
    parties.release();
  }
  await expect(
    page.getByRole("heading", { name: "Parties", exact: true }),
  ).toBeVisible();
  await masterLists.getByRole("link", { name: "Color book" }).click();
  await expect(
    page.getByRole("heading", { name: "Color book", exact: true }),
  ).toBeVisible();
  await masterLists.getByRole("link", { name: "Companies" }).click();
  await expect(
    page.getByRole("button", { name: "Edit Kataria Syntex" }),
  ).toBeVisible();
  expectSteadyNavigation(await monitor.evaluate((watch) => watch.stop()));
});
