import { expect, test, type Page } from "@playwright/test";
import { createSampleApi } from "../fixtures/sample-api";
import { serveSampleApi } from "./fixtures/serve-api";

type Rect = {
  top: number;
  bottom: number;
  left: number;
  right: number;
  height: number;
  width: number;
  centerY: number;
};

type PageMeasure = {
  chips: Rect | null;
  controlLine: Rect | null;
  figures: Rect | null;
  count: Rect | null;
  list: Rect | null;
  mainButton: (Rect & { inPageHeader: boolean; inControlLine: boolean }) | null;
  firstTop: number;
  docScrollWidth: number;
  innerWidth: number;
};

type RegisterPageDef = {
  name: string;
  path: string;
  actionName?: string;
  switchToOrders?: boolean;
};

const PAGES: readonly RegisterPageDef[] = [
  { name: "Masters", path: "/masters", actionName: "Add company" },
  { name: "Orders (rows)", path: "/orders", actionName: "New order" },
  {
    name: "Orders (orders)",
    path: "/orders",
    actionName: "New order",
    switchToOrders: true,
  },
  { name: "Job work", path: "/job-work", actionName: "New challan" },
  { name: "Challans", path: "/challans", actionName: "New challan" },
  { name: "Tracker", path: "/tracker" },
  { name: "Color recipes", path: "/color-recipes", actionName: "Add recipe" },
  { name: "Recycle bin", path: "/recycle-bin" },
  { name: "Logs", path: "/logs" },
  { name: "Users", path: "/users", actionName: "Add user" },
];

async function measurePage(
  page: Page,
  actionName?: string,
): Promise<PageMeasure> {
  return page.evaluate((buttonLabel) => {
    const rectOf = (element: Element | null): Rect | null => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return null;
      return {
        top: box.top,
        bottom: box.bottom,
        left: box.left,
        right: box.right,
        height: box.height,
        width: box.width,
        centerY: box.top + box.height / 2,
      };
    };

    const tools = document.querySelector(".register-tools");
    const chipRow = tools?.querySelector(".register-lead .section-chips");
    const firstChip = chipRow?.querySelector(".section-chip") ?? null;
    const chips = firstChip
      ? (() => {
          const rowBox = rectOf(chipRow ?? null);
          const chipBox = rectOf(firstChip);
          if (!rowBox || !chipBox) return chipBox;
          return {
            top: chipBox.top,
            bottom: chipBox.bottom,
            left: chipBox.left,
            right: rowBox.right,
            height: chipBox.height,
            width: rowBox.width,
            centerY: chipBox.centerY,
          };
        })()
      : null;

    const controlLine = rectOf(
      tools?.querySelector(".register-toolbar") ?? null,
    );
    const figures = rectOf(tools?.querySelector(".register-figures") ?? null);
    const statusLine = tools?.querySelector(".register-status-line") ?? null;
    const count = statusLine
      ? (() => {
          const box = rectOf(statusLine);
          if (!box) return null;
          const style = getComputedStyle(statusLine);
          const padTop = parseFloat(style.paddingTop) || 0;
          const padBottom = parseFloat(style.paddingBottom) || 0;
          return {
            ...box,
            top: box.top + padTop,
            bottom: box.bottom - padBottom,
            height: box.height - padTop - padBottom,
          };
        })()
      : null;
    const list = rectOf(tools?.nextElementSibling ?? null);

    let mainButton: PageMeasure["mainButton"] = null;
    if (buttonLabel) {
      const candidates = [
        ...document.querySelectorAll<HTMLButtonElement>("button"),
      ].filter((node) => {
        const label =
          node.getAttribute("aria-label") ?? node.textContent?.trim() ?? "";
        return label === buttonLabel && node.getClientRects().length > 0;
      });
      const button = candidates[0] ?? null;
      const box = rectOf(button);
      if (button && box) {
        mainButton = {
          ...box,
          inPageHeader: Boolean(button.closest(".page-header")),
          inControlLine: Boolean(
            button.closest(".register-tools .register-heading-actions"),
          ),
        };
      }
    }

    const firstTop =
      chips?.top ??
      controlLine?.top ??
      figures?.top ??
      count?.top ??
      list?.top ??
      -1;

    return {
      chips,
      controlLine,
      figures,
      count,
      list,
      mainButton,
      firstTop,
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  }, actionName);
}

async function openAndSettle(page: Page, def: RegisterPageDef) {
  await page.goto(def.path);
  await expect(page.locator(".register-tools").first()).toBeVisible();
  if (def.switchToOrders) {
    await page
      .getByRole("group", { name: "Rows or orders", exact: true })
      .getByRole("button", { name: "Orders", exact: true })
      .click();
    await expect(
      page.getByRole("group", { name: "Order sections", exact: true }),
    ).toBeVisible();
  }
  await expect(page.locator(".ui-skeleton:visible")).toHaveCount(0);
  await expect(page.locator(".register-status-line").first()).toBeVisible();
}

test("every list page follows the Master layout order and geometry", async ({
  page,
  isMobile,
}) => {
  await serveSampleApi(page, createSampleApi());
  if (isMobile) {
    await page.setViewportSize({ width: 390, height: 844 });
  } else {
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  const measured: { def: RegisterPageDef; data: PageMeasure }[] = [];
  for (const def of PAGES) {
    await openAndSettle(page, def);
    const data = await measurePage(page, def.actionName);
    measured.push({ def, data });

    const ordered = [
      ["chips", data.chips],
      ["control line", data.controlLine],
      ["figures", data.figures],
      ["count", data.count],
      ["list", data.list],
    ].filter((entry): entry is [string, Rect] => entry[1] !== null);

    for (let index = 1; index < ordered.length; index += 1) {
      const [prevName, prevBox] = ordered[index - 1];
      const [nextName, nextBox] = ordered[index];
      expect(
        prevBox.bottom,
        `${def.name}: ${prevName} sits above ${nextName}`,
      ).toBeLessThanOrEqual(nextBox.top + 1);
    }

    if (!isMobile && def.actionName) {
      expect(data.mainButton, `${def.name}: main button exists`).not.toBeNull();
      expect(
        data.mainButton?.inPageHeader,
        `${def.name}: main button leaves PageHeader on wide`,
      ).toBe(false);
      expect(
        data.mainButton?.inControlLine,
        `${def.name}: main button sits on the control line on wide`,
      ).toBe(true);
      expect(
        Math.abs(
          (data.mainButton?.centerY ?? 0) - (data.controlLine?.centerY ?? 0),
        ),
        `${def.name}: main button shares vertical center with control line`,
      ).toBeLessThanOrEqual(2);
      expect(
        Math.abs((data.mainButton?.right ?? 0) - (data.list?.right ?? 0)),
        `${def.name}: main button right edge aligns with list right edge`,
      ).toBeLessThanOrEqual(2);
    }

    expect(
      data.docScrollWidth,
      `${def.name}: no sideways scroll at ${data.innerWidth}`,
    ).toBeLessThanOrEqual(data.innerWidth);
  }

  // First part starts at the same y on every page.
  const firstTops = measured.map(({ data }) => data.firstTop);
  expect(
    Math.max(...firstTops) - Math.min(...firstTops),
    `first part y across pages: ${measured.map((m) => `${m.def.name}=${Math.round(m.data.firstTop)}`).join(", ")}`,
  ).toBeLessThanOrEqual(2);

  // Chip rows share the same height and left edge on every page that has them.
  const chipPages = measured.filter(
    (
      entry,
    ): entry is { def: RegisterPageDef; data: PageMeasure & { chips: Rect } } =>
      entry.data.chips !== null,
  );
  const chipHeights = chipPages.map(({ data }) => data.chips.height);
  const chipLefts = chipPages.map(({ data }) => data.chips.left);
  expect(
    Math.max(...chipHeights) - Math.min(...chipHeights),
    `chip heights across pages: ${chipPages.map((m) => `${m.def.name}=${Math.round(m.data.chips.height)}`).join(", ")}`,
  ).toBeLessThanOrEqual(2);
  expect(
    Math.max(...chipLefts) - Math.min(...chipLefts),
    `chip left edges across pages: ${chipPages.map((m) => `${m.def.name}=${Math.round(m.data.chips.left)}`).join(", ")}`,
  ).toBeLessThanOrEqual(2);

  // Toggling Rows and Orders keeps chips, control line and count line still.
  const ordersRows = measured.find(
    (entry) => entry.def.name === "Orders (rows)",
  );
  const ordersFull = measured.find(
    (entry) => entry.def.name === "Orders (orders)",
  );
  expect(
    Math.abs(
      (ordersRows?.data.chips?.top ?? 0) - (ordersFull?.data.chips?.top ?? 0),
    ),
    "Orders chips y stays still across view switch",
  ).toBeLessThanOrEqual(2);
  expect(
    Math.abs(
      (ordersRows?.data.count?.top ?? 0) - (ordersFull?.data.count?.top ?? 0),
    ),
    "Orders count y stays still across view switch",
  ).toBeLessThanOrEqual(2);
  if (!isMobile) {
    expect(
      Math.abs(
        (ordersRows?.data.controlLine?.top ?? 0) -
          (ordersFull?.data.controlLine?.top ?? 0),
      ),
      "Orders control line y stays still across view switch",
    ).toBeLessThanOrEqual(2);
  }
});

test("no list page scrolls sideways at 1024 wide or 390 phone", async ({
  page,
  isMobile,
}) => {
  await serveSampleApi(page, createSampleApi());
  await page.setViewportSize(
    isMobile ? { width: 390, height: 844 } : { width: 1024, height: 900 },
  );
  for (const def of PAGES) {
    await openAndSettle(page, def);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(
      overflow.scrollWidth,
      `${def.name} at ${overflow.innerWidth}`,
    ).toBeLessThanOrEqual(overflow.innerWidth);
  }
});

test("Job work chips keep positions steady and opening a worker filters lots with a tag", async ({
  page,
  isMobile,
}) => {
  await serveSampleApi(page, createSampleApi());
  await page.setViewportSize(
    isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  );
  await page.goto("/job-work");
  const chips = page.getByRole("group", {
    name: "Filter job work",
    exact: true,
  });
  await expect(chips).toBeVisible();
  await expect(page.locator(".ui-skeleton:visible")).toHaveCount(0);

  const chipNames = [
    "With job worker",
    "Returned",
    "All",
    "Rejected",
    "Job workers",
  ] as const;
  const spots: {
    name: string;
    controlTop: number | null;
    countTop: number | null;
    listTop: number | null;
  }[] = [];
  for (const name of chipNames) {
    await chips.getByRole("button", { name: new RegExp(`^${name}`) }).click();
    await expect(page.locator(".ui-skeleton:visible")).toHaveCount(0);
    const measured = await measurePage(page, "New challan");
    spots.push({
      name,
      controlTop: measured.controlLine?.top ?? null,
      countTop: measured.count?.top ?? null,
      listTop: measured.list?.top ?? null,
    });
  }

  const countTops = spots.map((spot) => spot.countTop ?? -1);
  const listTops = spots.map((spot) => spot.listTop ?? -1);
  expect(
    Math.max(...countTops) - Math.min(...countTops),
    `Job work count y: ${spots.map((s) => `${s.name}=${Math.round(s.countTop ?? -1)}`).join(", ")}`,
  ).toBeLessThanOrEqual(2);
  expect(
    Math.max(...listTops) - Math.min(...listTops),
    `Job work list y: ${spots.map((s) => `${s.name}=${Math.round(s.listTop ?? -1)}`).join(", ")}`,
  ).toBeLessThanOrEqual(2);
  if (!isMobile) {
    const controlTops = spots.map((spot) => spot.controlTop ?? -1);
    expect(
      Math.max(...controlTops) - Math.min(...controlTops),
      `Job work control line y: ${spots.map((s) => `${s.name}=${Math.round(s.controlTop ?? -1)}`).join(", ")}`,
    ).toBeLessThanOrEqual(2);
  }

  // Opening a job worker lands on With job worker filtered with a removable tag.
  const firstWorker = page
    .locator(".jw-worker-row button.jw-worker-name-btn, button.jw-worker-card")
    .first();
  await expect(firstWorker).toBeVisible();
  const workerName = isMobile
    ? ((
        await firstWorker.locator(".jw-worker-card-name").textContent()
      )?.trim() ?? "")
    : ((await firstWorker.textContent())?.trim() ?? "");
  await firstWorker.click();
  await expect(
    chips.getByRole("button", { name: /^With job worker/ }),
  ).toHaveAttribute("aria-pressed", "true");
  const tag = page
    .getByRole("group", { name: "Active filters" })
    .getByRole("button", {
      name: `Remove Job worker: ${workerName} filter`,
    });
  await expect(tag).toBeVisible();
  await tag.click();
  await expect(tag).toHaveCount(0);
});
