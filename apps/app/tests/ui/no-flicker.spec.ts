import type { Page } from "@playwright/test";
import { expect, newReceipt, receiptRows, test } from "./fixtures/app";

function hold() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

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
    let frame = requestAnimationFrame(function checkRows() {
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

async function sidebar(page: Page, name: string) {
  if ((page.viewportSize()?.width ?? 0) < 768)
    await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("link", { name, exact: true }).click();
}

test("navigation retains the visible register while a route chunk loads", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  const chunk = hold();
  await page.route("**/src/main/ui/pages/masters.tsx*", async (route) => {
    await chunk.promise;
    await route.continue();
  });
  const monitor = await observeContent(page);
  try {
    await sidebar(page, "Masters");
    await expect(page).toHaveURL(/\/masters$/);
    await expect(
      page.getByRole("heading", { name: "Raw material", exact: true }),
    ).toBeVisible();
    await expect(receiptRows(page)).toHaveCount(8);
  } finally {
    chunk.release();
  }
  await expect(
    page.getByRole("heading", { name: "Companies", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Edit Kataria Syntex" }),
  ).toBeVisible();
  const result = await monitor.evaluate((watch) => watch.stop());
  expect(result.mainReplaced).toBe(false);
  expect(result.skeletons).toEqual([]);
  expect(result.emptyFrames).toBe(0);

  if ((page.viewportSize()?.width ?? 0) >= 768) {
    await page.getByRole("button", { name: "New work tab" }).click();
    await page
      .getByRole("menuitem", { name: "Raw material", exact: true })
      .click();
    await expect(receiptRows(page)).toHaveCount(8);
    const retained = await observeContent(page);
    await page.getByRole("tab", { name: "Masters", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Edit Kataria Syntex" }),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Raw material", exact: true }).click();
    await expect(receiptRows(page)).toHaveCount(8);
    expect(await retained.evaluate((watch) => watch.stop())).toEqual({
      skeletons: [],
      mainReplaced: false,
      hostReplaced: false,
      chromeReplaced: false,
      emptyFrames: 0,
    });
  } else {
    const cached = await observeContent(page);
    await sidebar(page, "Raw material");
    await expect(receiptRows(page)).toHaveCount(8);
    const result = await cached.evaluate((watch) => watch.stop());
    expect(result.mainReplaced).toBe(false);
    expect(result.skeletons).toEqual([]);
  }
});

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
  expect(await monitor.evaluate((watch) => watch.stop())).toEqual({
    skeletons: [],
    mainReplaced: false,
    hostReplaced: false,
    chromeReplaced: false,
    emptyFrames: 0,
  });
});

test("a saved receipt reveals the retained rows during a background refresh", async ({
  page,
}) => {
  const form = await newReceipt(page, "NO-FLICKER");
  const refresh = hold();
  await page.route("**/api/raw-material/register?**", async (route) => {
    await refresh.promise;
    await route.fallback();
  });
  const requested = page.waitForRequest("**/api/raw-material/register?**");
  const monitor = await observeContent(page);
  try {
    await form
      .getByRole("button", { name: "Save receipt", exact: true })
      .click();
    await requested;
    await expect(form).toBeHidden();
    await expect(receiptRows(page)).toHaveCount(8);
    await expect(page.locator(".shell-scroll:visible")).toHaveJSProperty(
      "scrollTop",
      0,
    );
  } finally {
    refresh.release();
  }
  await expect(receiptRows(page)).toHaveCount(9);
  await expect(
    receiptRows(page).filter({ hasText: "NO-FLICKER" }),
  ).toBeVisible();
  expect(await monitor.evaluate((watch) => watch.stop())).toEqual({
    skeletons: [],
    mainReplaced: false,
    hostReplaced: false,
    chromeReplaced: false,
    emptyFrames: 0,
  });
});
