import type { Page } from "@playwright/test";
import { expect, phoneLayout, test } from "./fixtures/app";
import { lengthenLists } from "./fixtures/long-lists";

/** The room above and below the control row, in px. */
const GAP = 12;

const LISTS: readonly {
  name: string;
  path: string;
  open?: (page: Page) => Promise<void>;
  /** Draws no heading row. */
  headless?: boolean;
}[] = [
  { name: "Orders", path: "/orders" },
  { name: "Job workers", path: "/job-work" },
  {
    name: "a job worker's lots",
    path: "/job-work",
    open: async (page) => {
      await page
        .locator(".data-table tbody .record-link, button.receipt-title")
        .first()
        .click();
      await expect(page.getByText(/^Job worker: /).first()).toBeVisible();
    },
  },
  { name: "Challans", path: "/challans" },
  { name: "Masters", path: "/masters?list=party" },
  { name: "Color recipes", path: "/color-recipes", headless: true },
  {
    name: "Color recipes in Grid",
    path: "/color-recipes",
    headless: true,
    open: (page) =>
      page.getByRole("button", { name: "Grid", exact: true }).click(),
  },
  { name: "Recycle bin", path: "/recycle-bin" },
  { name: "Logs", path: "/logs" },
  { name: "Users", path: "/users" },
];

const ROW =
  ".data-table tbody tr:not(.register-virtual-spacer), .receipt-card:not(.register-loading-card), .history-list > [data-index], .color-recipe-tile, .home-lane-virtual-item";

async function scrollPage(page: Page, top: number) {
  await page.evaluate(async (to) => {
    const scroller = document.querySelector<HTMLElement>(
      ".shell-tab-pane.shell-scroll:not([hidden]), .app-shell-col > .shell-scroll",
    );
    if (!scroller) throw new Error("No page scroller.");
    scroller.scrollTop = to;
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
  }, top);
}

/** The picture of a part once nothing in it fades any more. */
async function settledPicture(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
) {
  let last = await page.screenshot({ clip });
  for (let turn = 0; turn < 20; turn += 1) {
    await page.waitForTimeout(50);
    const next = await page.screenshot({ clip });
    if (next.equals(last)) break;
    last = next;
  }
  return last;
}

/** Where the pinned parts and the page stand, and what lies in the gaps. */
function measure(page: Page) {
  return page.evaluate(() => {
    const visible = (selector: string) =>
      [...document.querySelectorAll<HTMLElement>(selector)].find(
        (element) => element.getClientRects().length > 0,
      );
    const box = (selector: string) => {
      const rect = visible(selector)?.getBoundingClientRect();
      return rect
        ? {
            top: rect.top,
            bottom: rect.bottom,
            left: rect.left,
            right: rect.right,
            width: rect.width,
            height: rect.height,
          }
        : null;
    };
    const page = box(
      ".shell-tab-pane.shell-scroll:not([hidden]), .app-shell-col > .shell-scroll",
    );
    const scroller = visible(
      ".shell-tab-pane.shell-scroll:not([hidden]), .app-shell-col > .shell-scroll",
    );
    if (!page || !scroller) throw new Error("No page scroller.");
    return {
      page: { ...page, top: page.top + scroller.clientTop },
      controls: box(".register-toolbar"),
      cap: box(".register-cap"),
      head: box(".data-table thead, .history-head"),
      card: box(".ui-register"),
      header: box(".mobile-shell-header"),
      chips: box(".register-section-chips"),
      count: box(".register-status-line"),
      tools: box(".register-tools"),
      greeting: box(".home-greeting"),
    };
  });
}

/** True when a row of the list answers a point anywhere along `y`. */
function rowsAlong(page: Page, y: number, left: number, right: number) {
  return page.evaluate(
    ({ y, left, right }) => {
      for (let x = left + 1; x < right; x += 7)
        if (document.elementFromPoint(x, y)?.closest(".ui-register"))
          return true;
      return false;
    },
    { y, left, right },
  );
}

/** The distinct colors in one strip of the screen. */
async function colors(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
) {
  const image = (await page.screenshot({ clip })).toString("base64");
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas.");
    context.drawImage(bitmap, 0, 0);
    const pixels = new Uint32Array(
      context.getImageData(0, 0, bitmap.width, bitmap.height).data.buffer,
    );
    return new Set(pixels).size;
  }, image);
}

async function openList(page: Page, list: (typeof LISTS)[number]) {
  await page.goto(list.path);
  await expect(page.locator(ROW).first()).toBeVisible();
  await list.open?.(page);
  await expect(page.locator(".ui-skeleton:visible")).toHaveCount(0);
  await expect(page.locator(ROW).first()).toBeVisible();
  await page.mouse.move(0, 0);
}

for (const list of LISTS)
  test(`${list.name}: only the list moves under its pinned rows`, async ({
    page,
    sampleApi,
  }, testInfo) => {
    await lengthenLists(page, sampleApi, 80);
    await openList(page, list);
    const rest = await measure(page);

    if (phoneLayout(page)) {
      const first = page.locator(ROW).first();
      const row = await first.boundingBox();
      await scrollPage(page, 1);
      const nudged = await measure(page);
      await scrollPage(page, 60);
      const moved = await measure(page);
      for (const part of ["header", "chips", "count", "tools"] as const) {
        expect(nudged[part], `${part} after 1px`).toEqual(rest[part]);
        expect(moved[part], `${part} after 60px`).toEqual(rest[part]);
      }
      expect((await first.boundingBox())?.y).toBeCloseTo((row?.y ?? 0) - 60, 0);
      const tools = moved.tools;
      if (!tools) throw new Error("No pinned part.");
      // Rows pass below, and nothing of them shows above.
      const fixed = {
        x: 0,
        y: 0,
        width: moved.page.width,
        height: Math.floor(tools.bottom),
      };
      const before = await settledPicture(page, fixed);
      await scrollPage(page, 333);
      expect((await settledPicture(page, fixed)).equals(before)).toBe(true);
      return;
    }

    await scrollPage(page, 600);
    const pinned = await measure(page);
    if (!rest.controls || !pinned.controls) throw new Error("No control row.");
    expect(pinned.controls.width).toBe(rest.controls.width);
    expect(pinned.controls.height).toBe(rest.controls.height);
    expect(pinned.controls.top - pinned.page.top).toBeCloseTo(GAP, 0);

    const { left, right } = pinned.card ?? rest.controls;
    const gaps = [pinned.page.top, pinned.controls.bottom];
    for (const top of gaps) {
      expect(await rowsAlong(page, top + GAP / 2, left, right)).toBe(false);
      expect(await rowsAlong(page, top + GAP - 1, left, right)).toBe(false);
      expect(
        await colors(page, {
          x: left,
          y: Math.round(top),
          width: right - left,
          height: GAP,
        }),
        "a gap shows the page's own surface and nothing else",
      ).toBe(1);
    }

    let end = pinned.controls.bottom + GAP;
    if (!list.headless) {
      expect(pinned.cap?.top).toBeCloseTo(end, 0);
      // The card's own hairline lies over the heading row.
      expect(pinned.head?.top).toBeCloseTo(end + 1, 0);
      expect(pinned.head?.height).toBe(rest.head?.height);
      end = pinned.head?.bottom ?? end;
    }
    // Everything pinned is one still picture, whatever passes under it: no row
    // shows beside the card, in a gap or through a round corner.
    const still = {
      x: Math.floor(left - GAP),
      y: Math.ceil(pinned.page.top),
      width: Math.ceil(right - left + 2 * GAP),
      height: Math.floor(end - pinned.page.top),
    };
    const before = await settledPicture(page, still);
    await scrollPage(page, 617);
    const after = await settledPicture(page, still);
    if (!after.equals(before)) {
      await testInfo.attach("before", {
        body: before,
        contentType: "image/png",
      });
      await testInfo.attach("after", { body: after, contentType: "image/png" });
    }
    expect(after.equals(before)).toBe(true);
  });

test("a table wider than its window keeps its heading row in place", async ({
  page,
  sampleApi,
}) => {
  test.skip(phoneLayout(page), "A phone draws cards");
  await page.setViewportSize({ width: 800, height: 800 });
  await lengthenLists(page, sampleApi, 80);
  await openList(page, { name: "Orders", path: "/orders" });
  const table = page.locator(".register-table-scroll");
  await expect(table).toHaveAttribute("data-overflow", "scroll");
  await table.evaluate((element) => (element.scrollLeft = 60));
  await scrollPage(page, 600);
  const { page: pane, controls, head, card } = await measure(page);
  if (!controls || !head || !card) throw new Error("No pinned rows.");
  // The actions and both lines of controls stay, then the gap and the heading.
  expect(head.top).toBeCloseTo(controls.bottom + GAP + 1, 0);
  const still = {
    x: Math.floor(card.left - GAP),
    y: Math.ceil(pane.top),
    width: Math.ceil(card.width + 2 * GAP),
    height: Math.floor(head.bottom - pane.top),
  };
  const before = await settledPicture(page, still);
  await scrollPage(page, 617);
  expect((await settledPicture(page, still)).equals(before)).toBe(true);
});

test("Home in one column keeps its chips and its controls in place", async ({
  page,
  sampleApi,
}) => {
  const phone = phoneLayout(page);
  if (!phone) await page.setViewportSize({ width: 1000, height: 800 });
  await lengthenLists(page, sampleApi, 60);
  await page.goto("/");
  await expect(page.locator(ROW).first()).toBeVisible();
  const rest = await measure(page);
  await scrollPage(page, 400);
  const pinned = await measure(page);
  if (phone) {
    for (const part of ["header", "greeting", "chips", "count"] as const)
      expect(pinned[part], part).toEqual(rest[part]);
    return;
  }
  expect((pinned.chips?.top ?? 0) - pinned.page.top).toBeCloseTo(GAP, 0);
  expect((pinned.controls?.top ?? 0) - (pinned.chips?.bottom ?? 0)).toBe(
    (rest.controls?.top ?? 0) - (rest.chips?.bottom ?? 0),
  );
});

test("the list keeps most of a small phone", async ({ page, sampleApi }) => {
  test.skip(!phoneLayout(page), "A phone's own limit");
  await page.setViewportSize({ width: 360, height: 640 });
  await lengthenLists(page, sampleApi, 20);
  for (const list of [{ name: "Home", path: "/" }, ...LISTS]) {
    await openList(page, list);
    const { tools } = await measure(page);
    expect
      .soft(640 - (tools?.bottom ?? 640), list.name)
      .toBeGreaterThanOrEqual(640 * 0.6);
  }
});

test("new criteria start at the first row, under the pinned rows", async ({
  page,
  sampleApi,
}) => {
  await lengthenLists(page, sampleApi, 80);
  await openList(page, { name: "Masters", path: "/masters?list=party" });
  await scrollPage(page, 1500);
  // On a PC the chips are out of sight by now, so the sort stands in for them.
  if (phoneLayout(page))
    await page.getByRole("link", { name: "Deniers", exact: true }).click();
  else {
    await page.getByRole("combobox", { name: "Sort records" }).click();
    await page.getByRole("option", { name: "Name: Z to A" }).click();
  }
  const first = page.locator('[data-index="0"]').first();
  await expect(first).toBeVisible();
  await expect
    .poll(async () => {
      const { head, tools } = await measure(page);
      const edge = (phoneLayout(page) ? tools : head)?.bottom ?? 0;
      return ((await first.boundingBox())?.y ?? -Infinity) - edge;
    })
    .toBeGreaterThanOrEqual(-1);
});

test("keyboard focus never lands under the pinned rows", async ({
  page,
  sampleApi,
}) => {
  test.skip(phoneLayout(page), "A phone's list is read by touch");
  await lengthenLists(page, sampleApi, 80);
  await openList(page, { name: "Orders", path: "/orders" });
  await scrollPage(page, 900);
  const { head } = await measure(page);
  // The row that stands half under the heading row.
  const name = page.locator("tbody tr[data-index] .record-link");
  const hidden = await name.evaluateAll(
    (links, edge) =>
      links.findLastIndex((link) => link.getBoundingClientRect().top < edge),
    head?.bottom ?? 0,
  );
  await name.nth(hidden).focus();
  await expect
    .poll(async () => (await name.nth(hidden).boundingBox())?.y)
    .toBeGreaterThanOrEqual(head?.bottom ?? 0);

  // A pinned control is in view already, so taking focus moves nothing.
  const before = await measure(page);
  await page.getByRole("button", { name: "Filters", exact: true }).focus();
  expect((await measure(page)).card).toEqual(before.card);
});
