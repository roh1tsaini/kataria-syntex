import type { Page, Route } from "@playwright/test";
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
for (const { path, request, label, summary, boardColumns } of [
  {
    path: "/",
    request: "**/api/overview?*",
    label: "Loading process records…",
    summary: true,
    boardColumns: 4,
  },
  {
    path: "/raw-material",
    request: "**/api/raw-material/register?**",
    label: "Loading entries…",
    summary: true,
    boardColumns: 3,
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
  },
  {
    path: "/receive-from-job-worker",
    request: "**/api/job-work/arrivals?**",
    label: "Loading received yarn…",
    summary: true,
    // The demo seeds no arrivals, so this register loads into its empty state.
    // The toolbar stays mounted there too, so the count pill filling in and
    // the empty card landing move nothing above them.
    boardColumns: 3,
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
        // The toolbar never unmounts, the empty register included, so the
        // swap fills in its count pill without moving a control.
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

test("the phone primary action holds its place while a register loads", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The floating action is the phone presentation");
  let release: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/raw-material/register?**", async (route) => {
    await pending;
    await route.fallback();
  });
  const action = page.locator(
    ".mobile-primary-action-host .page-primary-action",
  );
  let loadingBox: Awaited<ReturnType<typeof action.boundingBox>> = null;
  try {
    await page.goto("/raw-material");
    const register = page.locator(".ui-register").filter({
      has: page.locator(".register-loading"),
    });
    await expect(register).toBeVisible();
    // The action never waits for the rows: it is already the page's own
    // labelled capsule, in its final place, so nothing appears or moves once
    // the rows land.
    await expect(action).toHaveCount(1);
    await expect(action).toHaveAttribute("aria-label", "New receipt");
    await expect(action).toBeVisible();
    loadingBox = await action.boundingBox();
    expect(
      loadingBox,
      "the action paints while the skeleton stands",
    ).not.toBeNull();
  } finally {
    release();
  }
  await expect(page.locator(".register-loading")).toHaveCount(0);
  const loadedBox = await action.boundingBox();
  expect(
    loadedBox,
    "the action stays mounted once the rows land",
  ).not.toBeNull();
  if (!loadingBox || !loadedBox) return;
  // The capsule settles in the same box, so nothing jumps as the rows arrive.
  for (const key of ["x", "y", "width", "height"] as const) {
    expect(
      Math.abs(loadedBox[key] - loadingBox[key]),
      `the action keeps its ${key} across the loading swap`,
    ).toBeLessThanOrEqual(1);
  }
});

/** One wide table's column widths by position, and its pinned action cell. */
type TableColumns = {
  /** Every header cell's painted width, in column order. */
  headers: number[];
  /** Where the action column sits in that list. */
  actionColumn: number;
  /** The first body row's action cell, the column the audit measured. */
  action: number;
  /** Which action group that cell paints, so the frame is compared on it. */
  group: "full" | "compact" | null;
};

async function tableColumns(page: Page): Promise<TableColumns | null> {
  return page.evaluate(() => {
    const table = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".ui-register .data-table, .register-loading .data-table",
      ),
    ).find((node) => node.getClientRects().length > 0);
    if (!table) return null;
    const round = (value: number) => Math.round(value * 10) / 10;
    const header = table.querySelector("thead tr");
    const headers = header
      ? Array.from(header.children).map((cell) =>
          round(cell.getBoundingClientRect().width),
        )
      : [];
    const cells = header ? Array.from(header.children) : [];
    const actionCell = table.querySelector("tbody td[data-actions]");
    if (!actionCell || !actionCell.getClientRects().length) return null;
    const painted = [
      ...actionCell.querySelectorAll(".register-row-actions .ui-button"),
    ].find((button) => button.getBoundingClientRect().width > 0);
    const group = painted
      ? painted.classList.contains("register-row-action-full")
        ? "full"
        : painted.classList.contains("register-row-action-compact")
          ? "compact"
          : null
      : null;
    return {
      headers,
      actionColumn: cells.findIndex((cell) =>
        cell.classList.contains("register-col-actions"),
      ),
      action: round(actionCell.getBoundingClientRect().width),
      group,
    };
  });
}

/**
 * Holds the next matching read until the test releases it, so the register's
 * loading frame stays on screen long enough to measure. Releasing also removes
 * the route, so a later read passes straight through.
 */
async function requestGate(page: Page, request: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const handler = async (route: Route) => {
    await held;
    await route.fallback();
  };
  await page.route(request, handler);
  return async () => {
    release();
    await page.unroute(request, handler);
  };
}

// The loading frame renders each register's real row action group, disabled, so
// the action column asks for the width its loaded group does and no column
// moves as the rows land (design.md Section 4, "Register loading").
for (const { path, request } of [
  { path: "/orders", request: "**/api/orders?**" },
  { path: "/raw-material", request: "**/api/raw-material/register?**" },
]) {
  // A row carries both action groups and CSS paints one, so the frame holds the
  // loaded width at the content column's cap (the full labelled group) and
  // under it (the compact first action and its More menu) alike.
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
  ] as const) {
    test(`${path} holds its action column on the first load at ${width}`, async ({
      page,
      viewport,
    }) => {
      test.skip((viewport?.width ?? 0) < 768, "The wide table only");
      await page.setViewportSize({ width, height });
      const release = await requestGate(page, request);
      let skeleton: TableColumns | null = null;
      try {
        await page.goto(path);
        await expect(page.locator(".register-loading")).toBeVisible();
        await expect(
          page.locator(".register-loading table thead"),
        ).toBeVisible();
        // A session's first load has no widths to keep, so the skeleton paints
        // its own layout instead of a stored colgroup.
        await expect(
          page.locator(".register-loading table colgroup"),
        ).toHaveCount(0);
        skeleton = await tableColumns(page);
      } finally {
        await release();
      }
      expect(skeleton, "the loading frame paints its own table").not.toBeNull();
      await expect(page.locator(".register-loading")).toHaveCount(0);
      await expect(page.locator(".ui-register table thead")).toBeVisible();
      const loaded = await tableColumns(page);
      expect(loaded, "the loaded rows paint their own table").not.toBeNull();
      if (!skeleton || !loaded) return;

      // The frame paints the group the rows share, disabled, and the action
      // column takes exactly that group's width at every container width
      // (design.md, Register chrome), so the frame lands on the loaded box and
      // no column moves as the rows arrive. The frame lists the actions a
      // register's rows can show, while one row narrows to the actions its own
      // status allows (a cancelled order offers Reopen and History only), so
      // the group is compared and the column width, never the button count.
      expect(
        skeleton.group,
        "the frame paints the group the loaded rows share",
      ).toBe(loaded.group);
      expect(
        Math.abs(loaded.action - skeleton.action),
        "the action column keeps the loaded width",
      ).toBeLessThanOrEqual(1);
      expect(skeleton.actionColumn).toBeGreaterThanOrEqual(0);
      expect(loaded.actionColumn).toBe(skeleton.actionColumn);
    });
  }

  // Once the rows have painted, the skeleton a register shows again at the same
  // container width keeps their column widths, so no column moves while the
  // next read is in flight (design.md Section 4, "Register loading").
  test(`${path} keeps the column widths its rows painted`, async ({
    page,
    viewport,
  }) => {
    test.skip((viewport?.width ?? 0) < 768, "The wide table only");
    // A register keeps its rows on screen while a search or a filter reloads,
    // so its loading frame can only return once the cached rows have expired.
    // The clock steps past that retention window inside one session instead of
    // waiting for it, which is what leaves the stored widths in place.
    await page.clock.install();
    await page.goto(path);
    await expect(page.locator(".ui-register table thead")).toBeVisible();
    // The table states its own overflow once its layout pass has settled the
    // columns, so that pass is the frame whose widths the skeleton keeps.
    await expect(
      page.locator(".ui-register .register-table-scroll[data-overflow]"),
    ).toBeVisible();
    const loaded = await tableColumns(page);
    expect(loaded, "the loaded rows paint their own table").not.toBeNull();
    if (!loaded) return;

    // Leave the register, then let its cached rows expire while it is gone.
    await page.locator('a[href="/devices"]').first().click();
    await expect(page.locator(".ui-register table thead")).toBeVisible();
    await page.clock.fastForward(6 * 60 * 1000);

    const release = await requestGate(page, request);
    let skeleton: TableColumns | null = null;
    try {
      await page.locator(`a[href="${path}"]`).first().click();
      await expect(page.locator(".register-loading table thead")).toBeVisible();
      skeleton = await tableColumns(page);
    } finally {
      await release();
    }
    expect(skeleton, "the loading frame paints its own table").not.toBeNull();
    if (!skeleton) return;

    const moved = skeleton.headers.flatMap((width, index) => {
      const delta = Math.abs((loaded.headers[index] ?? 0) - width);
      return delta > 1 ? [{ index, delta: Math.round(delta * 10) / 10 }] : [];
    });
    expect(
      moved,
      `every skeleton column equals the loaded one (${path}: skeleton ${skeleton.headers.join(
        " / ",
      )} px, loaded ${loaded.headers.join(" / ")} px)`,
    ).toEqual([]);
  });
}
