import type { Page, Route } from "@playwright/test";
import { test, expect } from "./fixtures/app";
import { openRowSheet } from "./fixtures/row-sheet";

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
      // Phone floats its Filter / Sort control as the circle beside the
      // Search circle, so the heading line carries no control; the row still
      // must hold its box across the swap.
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

for (const { path, request, label, summary, boardColumns } of [
  {
    path: "/",
    request: "**/api/overview?*",
    label: "Loading process records…",
    summary: true,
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
        const homeListOnPhone = path === "/" && phone;
        const isHomeBoard = path === "/" && view === "board" && !phone;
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
        if ((page.viewportSize()?.width ?? 0) >= 768) {
          await expect(
            page.locator(
              ".register-section .register-toolbar, .process-toolbar",
            ),
          ).toBeVisible();
        }
        if (homeListOnPhone) {
          await expect(
            register.locator(".register-loading-card").first(),
          ).toBeVisible();
          await expect(register.locator("table")).toHaveCount(0);
        } else if (isHomeBoard) {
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
        // swap fills in its count pill without moving a control. Phone
        // registers float their Filter / Sort control as the circle beside
        // the Search circle instead.
        if ((page.viewportSize()?.width ?? 0) >= 768) {
          expectStableBox(
            "the toolbar",
            loadingBoxes.toolbar,
            loadedBoxes.toolbar,
            "top and height",
          );
        }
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

test("challan validation returns to the first invalid field and keeps the draft", async ({
  page,
}) => {
  await page.goto("/challans?task=new");
  const form = page.locator('[data-work-page="challan-form"]');
  await expect(form).toBeVisible();
  const phone = (page.viewportSize()?.width ?? 1440) < 768;
  if (phone) {
    const sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add item", exact: true }),
      "Add item",
    );
    await sheet.getByLabel("Gross weight", { exact: true }).fill("10");
    await sheet.getByLabel("Cones", { exact: true }).fill("10");
    await sheet.getByRole("button", { name: "Add item", exact: true }).click();
    const lot = sheet.getByLabel("Lot number", { exact: true });
    await expect(lot).toHaveAttribute("aria-invalid", "true");
    await expect(lot).toBeFocused();
    await expect(lot).toBeInViewport();
    await lot.fill("RETAIN-DRAFT");
    await expect(lot).not.toHaveAttribute("aria-invalid", "true");
    return;
  }
  await form.getByRole("combobox", { name: "Party", exact: true }).click();
  await form.getByRole("combobox", { name: "Party", exact: true }).fill("Shah");
  await page
    .getByRole("option", { name: /Shah Textiles/ })
    .first()
    .click();
  const row = form.locator("tr.entry-row").first();
  await row.getByLabel(/^Gross weight/).fill("10");
  await row.getByLabel(/^Cones/).fill("10");
  await page.getByRole("button", { name: "Save challan", exact: true }).click();
  const lot = row.getByLabel(/^Lot number/);
  await expect(lot).toHaveAttribute("aria-invalid", "true");
  await expect(lot).toBeFocused();
  await expect(lot).toBeInViewport();
  await lot.fill("RETAIN-DRAFT");
  await expect(lot).not.toHaveAttribute("aria-invalid", "true");
});

test("registers have no manual refresh buttons", async ({ page }) => {
  for (const [path, name] of [
    ["/orders", "Refresh orders"],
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

test("the phone primary action holds its place while a register loads", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The floating action is the phone presentation");
  let release: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/orders?**", async (route) => {
    await pending;
    await route.fallback();
  });
  const action = page.locator(
    ".mobile-primary-action-host .page-primary-action",
  );
  const filterCircle = page.locator(
    ".mobile-filter-action-host .mobile-filter-circle",
  );
  let loadingBox: Awaited<ReturnType<typeof action.boundingBox>> = null;
  let loadingFilterBox: Awaited<ReturnType<typeof filterCircle.boundingBox>> =
    null;
  try {
    await page.goto("/orders");
    const register = page.locator(".ui-register").filter({
      has: page.locator(".register-loading"),
    });
    await expect(register).toBeVisible();
    // The action never waits for the rows: it is already the page's own
    // labelled capsule, in its final place, so nothing appears or moves once
    // the rows land.
    await expect(action).toHaveCount(1);
    await expect(action).toHaveAttribute("aria-label", "New order");
    // The capsule is disabled until the company arrives, and the account scope
    // that settles with sign-in remounts the shell first, so the enabled state
    // is the cue that the node a box is read from has settled.
    await expect(action).toBeEnabled();
    await expect(action).toBeVisible();
    // The register's Filter / Sort circle is already in its floating slot too:
    // the loading frame wears the loaded circle's own shape, disabled until
    // the rows land, so the handoff never pops a control in late.
    await expect(filterCircle).toHaveCount(1);
    await expect(filterCircle).toBeDisabled();
    // A scope settle can still detach the node between two reads, so the box
    // is polled until one read comes back from a node still attached.
    await expect
      .poll(async () => {
        loadingBox = await action.boundingBox();
        loadingFilterBox = await filterCircle.boundingBox();
        return loadingBox !== null && loadingFilterBox !== null;
      }, "the action paints while the skeleton stands")
      .toBe(true);
    // The skeleton must still stand over the box just captured.
    await expect(register).toBeVisible();
  } finally {
    release();
  }
  await expect(page.locator(".register-loading")).toHaveCount(0);
  const loadedBox = await action.boundingBox();
  expect(
    loadedBox,
    "the action stays mounted once the rows land",
  ).not.toBeNull();
  await expect(filterCircle).toBeEnabled();
  const loadedFilterBox = await filterCircle.boundingBox();
  expect(
    loadedFilterBox,
    "the Filter / Sort circle stays mounted once the rows land",
  ).not.toBeNull();
  if (!loadingBox || !loadedBox || !loadingFilterBox || !loadedFilterBox)
    return;
  // The capsule settles in the same box, so nothing jumps as the rows arrive.
  for (const key of ["x", "y", "width", "height"] as const) {
    expect(
      Math.abs(loadedBox[key] - loadingBox[key]),
      `the action keeps its ${key} across the loading swap`,
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(loadedFilterBox[key] - loadingFilterBox[key]),
      `the Filter / Sort circle keeps its ${key} across the loading swap`,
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
  /** Painted controls in that cell: the one three-dot trigger, nothing else. */
  controls: number;
  /** How many of those controls are the three-dot trigger. */
  triggers: number;
  /** How many of those triggers are disabled (the loading frame's). */
  disabledTriggers: number;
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
    // Every row action lives inside one three-dot trigger now, so the cell
    // paints exactly that trigger and no labelled action button beside it.
    const painted = [
      ...actionCell.querySelectorAll(".register-row-actions .ui-button"),
    ].filter((button) => button.getBoundingClientRect().width > 0);
    const triggers = painted.filter((button) =>
      button.classList.contains("register-more-button"),
    );
    return {
      headers,
      actionColumn: cells.findIndex((cell) =>
        cell.classList.contains("register-col-actions"),
      ),
      action: round(actionCell.getBoundingClientRect().width),
      controls: painted.length,
      triggers: triggers.length,
      disabledTriggers: triggers.filter((button) =>
        button.hasAttribute("disabled"),
      ).length,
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

// The loading frame renders each register's real three-dot trigger, disabled,
// so the action column asks for the width its loaded trigger does and no column
// moves as the rows land (design.md Section 4, "Register loading").
for (const { path, request } of [
  { path: "/orders", request: "**/api/orders?**" },
]) {
  // A row carries one three-dot trigger with every action inside it, so the
  // frame holds the loaded width at the content column's cap and under it
  // alike.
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
        // The boot frame hands over to the register's own loading frame, so a
        // read that lands between the two finds no table yet.
        await expect.poll(() => tableColumns(page)).not.toBeNull();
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

      // The frame paints the same single three-dot trigger the rows share,
      // disabled, and the action column takes exactly that trigger's width at
      // every container width (design.md, Register chrome), so the frame lands
      // on the loaded box and no column moves as the rows arrive. No stray
      // inline action button renders beside the trigger in either frame.
      expect(
        skeleton.triggers,
        "the frame paints the one three-dot trigger",
      ).toBe(1);
      expect(
        skeleton.controls,
        "the frame paints no stray inline action button",
      ).toBe(1);
      expect(
        skeleton.disabledTriggers,
        "the frame's trigger waits disabled",
      ).toBe(1);
      expect(
        loaded.triggers,
        "the loaded row paints the same one trigger",
      ).toBe(1);
      expect(
        loaded.controls,
        "the loaded row paints no stray inline action button",
      ).toBe(1);
      expect(loaded.disabledTriggers, "the loaded trigger is live").toBe(0);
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
    // The bin starts empty in the demo seed, so its loaded state paints the
    // empty notice rather than a table: wait for the navigation and for the
    // page to finish loading, past the skeleton and the reserve that stands
    // during the skeleton delay.
    await page.locator('a[href="/recycle-bin"]').first().click();
    await expect(page).toHaveURL(/\/recycle-bin/);
    await expect(
      page.getByRole("heading", { name: "Recycle bin", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".register-loading")).toHaveCount(0);
    await expect(page.locator(".register-loading-reserve")).toHaveCount(0);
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

test("phone Orders keeps its section chips and card in place while the first page loads", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone chips row only");
  let release: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/orders**", async (route) => {
    await pending;
    await route.fallback();
  });
  await page.goto("/masters?list=company");
  await expect(page.locator("button.receipt-title").first()).toBeVisible();
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  await page
    .getByRole("link", { name: "Orders", exact: true })
    .filter({ visible: true })
    .click();
  const loading = page.locator(".register-loading");
  await expect(loading).toBeVisible();
  const chips = page.getByRole("group", {
    name: "Order sections",
    exact: true,
  });
  await expect(chips).toBeVisible();
  const measure = () =>
    page.evaluate(() => {
      const box = (selector: string) => {
        const node = document.querySelector<HTMLElement>(selector);
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        return { top: rect.top, height: rect.height };
      };
      return {
        chips: box(".section-chips.register-section-chips"),
        card: box(".register-section .ui-register"),
      };
    });
  const before = await measure();
  release();
  await expect(
    page.locator(".receipt-card:not(.register-loading-card)").first(),
  ).toBeVisible();
  await expect(loading).toHaveCount(0);
  const after = await measure();
  expect(before.chips, "the chips row is mounted while loading").not.toBeNull();
  expect(
    after.chips,
    "the chips row stays mounted after loading",
  ).not.toBeNull();
  expect(before.card, "the card is mounted while loading").not.toBeNull();
  expect(after.card, "the card stays mounted after loading").not.toBeNull();
  expect(
    Math.abs((after.chips?.top ?? 0) - (before.chips?.top ?? 0)),
    "the chips row does not move when the rows arrive",
  ).toBeLessThanOrEqual(2);
  expect(
    Math.abs((after.card?.top ?? 0) - (before.card?.top ?? 0)),
    "the card does not move when the rows arrive",
  ).toBeLessThanOrEqual(2);
});
