import type { Page } from "@playwright/test";
import { test, expect, receiptPage, receiptRows } from "./fixtures/app";

/** One measured element box: its offset from the viewport top and height. */
type Box = { top: number; height: number };
type ChromeBoxes = {
  header: Box | null;
  heading: Box | null;
  toolbar: Box | null;
  register: Box | null;
};

/** Bounding boxes of the chrome that must not move when real rows land. */
async function chromeBoxes(page: Page): Promise<ChromeBoxes> {
  return page.evaluate(() => {
    // Retained work tabs keep their hidden panes in the DOM, so the first
    // match for a selector can belong to a hidden tab. Measure the first
    // node that actually paints, so a hidden pane can never shadow the
    // visible page's chrome.
    const box = (
      nodes: NodeListOf<Element>,
    ): { top: number; height: number } | null => {
      for (const node of nodes) {
        if (!node.getClientRects().length) continue;
        const rect = node.getBoundingClientRect();
        return { top: rect.top, height: rect.height };
      }
      return null;
    };
    const main = document.querySelector("#main-content");
    if (!main)
      return { header: null, heading: null, toolbar: null, register: null };
    return {
      header: box(main.querySelectorAll(".page-header")),
      // Phone puts the compact Filter or Sort button on this heading line, so
      // the row it owns must hold its box across the swap.
      heading: box(main.querySelectorAll(".register-heading")),
      toolbar: box(
        main.querySelectorAll(
          ".register-section .register-toolbar, .process-toolbar",
        ),
      ),
      register: box(main.querySelectorAll(".ui-register")),
    };
  });
}

/**
 * A box measured over the loading skeleton and again after the data lands
 * stays put: the swap may only change what sits inside the register, never
 * the geometry of the chrome above it.
 */
function expectStableBox(
  name: string,
  before: Box | null,
  after: Box | null,
  measures: "top" | "top and height",
) {
  expect(before, `${name} is mounted while loading`).not.toBeNull();
  expect(after, `${name} stays mounted after loading`).not.toBeNull();
  if (!before || !after) return;
  expect(
    Math.abs(after.top - before.top),
    `${name} top stays within 2px across the loading swap`,
  ).toBeLessThanOrEqual(2);
  if (measures === "top and height") {
    expect(
      Math.abs(after.height - before.height),
      `${name} height stays within 2px across the loading swap`,
    ).toBeLessThanOrEqual(2);
  }
}

// `/send-to-job-worker` and `/receive-from-job-worker` are the legacy paths
// App.tsx redirects to `/job-work` and `/job-work/received`.
for (const { path, request, label, summary, boardColumns, keepsToolbar } of [
  {
    path: "/",
    request: "**/api/overview?*",
    label: "Loading process records…",
    summary: true,
    boardColumns: 4,
    keepsToolbar: true,
  },
  {
    path: "/raw-material",
    request: "**/api/raw-material/register?**",
    label: "Loading entries…",
    summary: true,
    boardColumns: 3,
    keepsToolbar: true,
  },
  {
    path: "/send-to-job-worker",
    request: "**/api/job-work/sends?**",
    label: "Loading sent yarn…",
    summary: true,
    // The demo seeds no sends, so the board paints its normal two columns
    // (open and closed) while the list loads; only real missing balances
    // add the third. The register toolbar stays mounted through the swap:
    // it carries the loading state itself.
    boardColumns: 2,
    keepsToolbar: true,
  },
  {
    path: "/receive-from-job-worker",
    request: "**/api/job-work/arrivals?**",
    label: "Loading received yarn…",
    summary: true,
    boardColumns: 3,
    keepsToolbar: false,
  },
]) {
  for (const view of ["list", "board"] as const) {
    test(`${path} keeps its ${view} presentation while data loads`, async ({
      page,
    }) => {
      let release: () => void = () => undefined;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(request, async (route) => {
        await pending;
        await route.fallback();
      });
      let loadingBoxes: ChromeBoxes | null = null;
      try {
        await page.goto(`${path}?view=${view}`);
        const phone = (page.viewportSize()?.width ?? 0) < 768;
        const isHomeBoard = path === "/" && view === "board";
        const register = isHomeBoard
          ? page
              .locator(".ui-register")
              .filter({ has: page.locator(".register-board-loading").first() })
          : page.locator(".ui-register").filter({
              has: page
                .locator(".register-loading")
                .getByText(label, { exact: true }),
            });
        await expect(register).toBeVisible();
        if (summary) {
          await expect(page.locator(".register-summary")).toBeVisible();
        }
        await expect(
          page.locator(".register-section .register-toolbar, .process-toolbar"),
        ).toBeVisible();
        if (isHomeBoard) {
          await expect(
            register.locator(".register-board-loading").first(),
          ).toBeVisible();
          if (phone) {
            await expect(
              register.locator(".register-board-tabs"),
            ).toBeVisible();
            await expect(
              register.locator(".register-board-column"),
            ).toHaveCount(1);
          } else {
            await expect(
              register.locator(".register-board-column"),
            ).toHaveCount(boardColumns);
          }
        } else if (view === "board") {
          await expect(
            register.locator(".register-loading-column"),
          ).toHaveCount(phone ? 1 : boardColumns);
        } else if (phone) {
          await expect(
            register.locator(".register-loading-card").first(),
          ).toBeVisible();
          await expect(register.locator("table")).toHaveCount(0);
        } else {
          await expect(register.locator("table thead")).toBeVisible();
        }
        const issues = await register.evaluate((node) => ({
          width: node.clientWidth,
          content: node.scrollWidth,
          hiddenFromPage: node.getBoundingClientRect().right > innerWidth + 1,
        }));
        expect(issues.content).toBeLessThanOrEqual(issues.width + 1);
        expect(issues.hiddenFromPage).toBe(false);
        // The skeleton holds the exact geometry the loaded chrome will keep.
        loadingBoxes = await chromeBoxes(page);
      } finally {
        release();
      }
      await expect(
        page.locator(".register-loading, .register-board-loading"),
      ).toHaveCount(0);
      await expect(page.locator(".app-shell-root")).toBeVisible();
      const loadedBoxes = await chromeBoxes(page);
      expect(loadingBoxes, "the loading chrome was measured").not.toBeNull();
      if (loadingBoxes) {
        expectStableBox(
          ".page-header",
          loadingBoxes.header,
          loadedBoxes.header,
          "top and height",
        );
        expectStableBox(
          ".register-heading",
          loadingBoxes.heading,
          loadedBoxes.heading,
          "top",
        );
        if (keepsToolbar) {
          expectStableBox(
            "the toolbar",
            loadingBoxes.toolbar,
            loadedBoxes.toolbar,
            "top and height",
          );
          expectStableBox(
            ".ui-register",
            loadingBoxes.register,
            loadedBoxes.register,
            "top",
          );
        } else {
          // The demo's empty job-work registers offer nothing to search, so
          // the toolbar leaves with the empty state by design and the card
          // moves up with it; the header still holds its exact box.
          expect(loadedBoxes.toolbar).toBeNull();
          expect(
            loadedBoxes.register,
            "the register card stays mounted",
          ).not.toBeNull();
        }
      }
    });
  }
}

test("receipt validation returns to the first invalid field and keeps the draft", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = receiptPage(page);
  await expect(form).toBeVisible();
  const net = form.getByLabel("Net weight", { exact: false });
  await net.fill("-1");
  await net.blur();
  await form.getByRole("button", { name: "More details", exact: true }).click();
  await form.getByLabel("Lot number", { exact: false }).fill("RETAIN-DRAFT");
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(net).toHaveAttribute("aria-invalid", "true");
  await expect(net).toBeFocused();
  await expect(net).toBeInViewport();
  await expect(form.getByLabel("Lot number", { exact: false })).toHaveValue(
    "RETAIN-DRAFT",
  );
  await net.fill("12");
  await expect(net).not.toHaveAttribute("aria-invalid", "true");
});

test("registers have no manual refresh buttons", async ({ page }) => {
  for (const [path, name] of [
    ["/orders", "Refresh orders"],
    ["/send-to-job-worker", "Refresh job work"],
    ["/receive-from-job-worker", "Refresh worker arrivals"],
    ["/masters", "Refresh masters"],
  ]) {
    await page.goto(path);
    await expect(page.locator(".ui-register")).toBeVisible();
    await expect(page.locator(".register-loading")).toHaveCount(0);
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(
      0,
    );
  }
});

test("job-work load failure can be retried", async ({ page }) => {
  let fail = true;
  await page.route("**/api/job-work/sends?**", async (route) => {
    if (fail) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: '{"error":"service_unavailable"}',
      });
    } else {
      await route.fallback();
    }
  });
  await page.goto("/send-to-job-worker");
  const retry = page.getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeVisible();
  fail = false;
  await retry.click();
  await expect(retry).toHaveCount(0);
});
