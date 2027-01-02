import type { Page } from "@playwright/test";
import {
  expect,
  phoneLayout,
  registerRows,
  showDetails,
  test,
} from "./fixtures/app";

const sheet = (page: Page) => page.locator(".pdf-sheet").first();
const picture = (page: Page) => page.locator(".pdf-picture canvas").first();
const percent = (page: Page) => page.locator(".pdf-percent > span").first();
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const detail = (page: Page) =>
  page.locator('[data-work-page="challan-detail"]:visible');

async function openChallan(page: Page) {
  await page.goto("/challans");
  await page.getByRole("button", { name: /^Details for DC1-1/ }).click();
  await expect(sheet(page)).toBeVisible();
}

async function openPaper(page: Page) {
  await openChallan(page);
  await expect(picture(page)).toBeVisible();
}

test("the paper stands in one place from the loading frame to the print", async ({
  page,
}) => {
  // Each step waits in turn: the page's code, then the code that draws.
  const gates = [/\/challan-details-[^/]+\.js$/, /\/challan-pdf-[^/]+\.js$/];
  const release: (() => void)[] = [];
  for (const gate of gates) {
    const open = new Promise<void>((resolve) => release.push(resolve));
    await page.route(gate, async (route) => {
      await open;
      await route.continue();
    });
  }
  await openChallan(page);
  // The sheet arrives with its page; its place counts once that stands still.
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const places = new Set<string>();
    Object.assign(window, { __places: places });
    const look = () => {
      const place = (selector: string) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return box
          ? [box.x, box.y, box.width].map((edge) => Math.round(edge)).join(" ")
          : `no ${selector}`;
      };
      places.add(
        `${place(".pdf-sheet")} ${place('[role="group"][aria-label="Show"]')}`,
      );
      requestAnimationFrame(look);
    };
    look();
  });
  for (const open of release) {
    open();
    await page.waitForTimeout(400);
  }
  await expect(picture(page)).toBeVisible();
  expect(
    await page.evaluate(() => [
      ...(window as unknown as { __places: Set<string> }).__places,
    ]),
  ).toHaveLength(1);
});

test("zoom steps, Fit page and the way back to the opening view", async ({
  page,
}) => {
  await openPaper(page);
  const opening = (await percent(page).textContent()) ?? "";
  const before = await sheet(page).boundingBox();
  await button(page, "Zoom in").click();
  await expect(percent(page)).not.toHaveText(opening);
  const after = await sheet(page).boundingBox();
  expect(after?.width ?? 0).toBeGreaterThan(before?.width ?? 0);
  await page.locator(".pdf-percent").click();
  await expect(percent(page)).toHaveText(opening);

  await button(page, "Fit page").click();
  const whole = await sheet(page).boundingBox();
  const area = await page.locator(".pdf-scroller").boundingBox();
  const controls = await page.locator(".pdf-zoom").boundingBox();
  expect(whole?.width ?? 999).toBeLessThanOrEqual(area?.width ?? 0);
  expect((whole?.y ?? 0) + (whole?.height ?? 999)).toBeLessThanOrEqual(
    controls?.y ?? 0,
  );
});

test("the size someone sets is remembered on the device, for each paper", async ({
  page,
}) => {
  await openPaper(page);
  const opening = (await percent(page).textContent()) ?? "";
  await button(page, "Zoom in").click();
  await button(page, "Zoom in").click();
  const liked = (await percent(page).textContent()) ?? "";
  expect(liked).not.toBe(opening);

  await page.reload();
  await expect(picture(page)).toBeVisible();
  await expect(percent(page)).toHaveText(liked);

  // A double click looks closer and back, and changes nothing that is kept.
  const box = await page.locator(".pdf-scroller").boundingBox();
  if (!box) throw new Error("Missing paper");
  if (!phoneLayout(page)) {
    await page.mouse.dblclick(box.x + 40, box.y + box.height / 2);
    await expect(percent(page)).not.toHaveText(liked);
    await page.reload();
    await expect(picture(page)).toBeVisible();
    await expect(percent(page)).toHaveText(liked);
  }

  await button(page, "Fit page").click();
  const whole = (await percent(page).textContent()) ?? "";
  await page.reload();
  await expect(picture(page)).toBeVisible();
  await expect(percent(page)).toHaveText(whole);

  // The percent goes back to the width, for the next time too.
  await page.locator(".pdf-percent").click();
  await page.reload();
  await expect(picture(page)).toBeVisible();
  await expect(percent(page)).toHaveText(opening);
});

test("a phone opens on one copy, and only the paper scrolls", async ({
  page,
}) => {
  test.skip(!phoneLayout(page), "A PC shows the whole sheet");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await openPaper(page);
    const box = await sheet(page).boundingBox();
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect(box?.width ?? 0).toBeGreaterThan(width * 1.8);
    const extra = await page
      .locator(".shell-scroll")
      .first()
      .evaluate((node) => [
        node.scrollHeight - node.clientHeight,
        document.documentElement.scrollWidth - window.innerWidth,
      ]);
    expect(extra, `${width}px`).toEqual([0, 0]);
    for (const name of ["Zoom out", "Zoom in", "Fit page"]) {
      const target = await button(page, name).boundingBox();
      expect(target?.width ?? 0, name).toBeGreaterThanOrEqual(44);
      expect(target?.height ?? 0, name).toBeGreaterThanOrEqual(44);
    }
  }
});

test("two fingers zoom the paper, never the app or the menu", async ({
  page,
}) => {
  test.skip(!phoneLayout(page), "A PC has the wheel");
  await openPaper(page);
  const opening = Number.parseInt((await percent(page).textContent()) ?? "0");
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, points: { x: number; y: number }[]) =>
    cdp.send("Input.dispatchTouchEvent", {
      type: type as "touchStart",
      touchPoints: points.map((point, id) => ({ ...point, id })),
    });
  await touch("touchStart", [
    { x: 170, y: 350 },
    { x: 220, y: 350 },
  ]);
  for (let step = 1; step <= 10; step += 1)
    await touch("touchMove", [
      { x: 170 - step * 5, y: 350 },
      { x: 220 + step * 5, y: 350 },
    ]);
  await touch("touchEnd", []);
  const zoomed = Number.parseInt((await percent(page).textContent()) ?? "0");
  expect(zoomed).toBeGreaterThan(opening * 2);
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);

  // A right swipe at the left edge of the paper stays on the paper.
  await page.locator(".pdf-percent").click();
  await touch("touchStart", [{ x: 80, y: 350 }]);
  for (let step = 1; step <= 10; step += 1)
    await touch("touchMove", [{ x: 80 + step * 20, y: 350 }]);
  await touch("touchEnd", []);
  await expect(page.locator(".shell-nav-drawer:visible")).toHaveCount(0);
});

test("Ctrl and the wheel zoom the paper, not the app", async ({ page }) => {
  test.skip(phoneLayout(page), "A phone pinches");
  await openPaper(page);
  const opening = (await percent(page).textContent()) ?? "";
  await sheet(page).hover();
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await expect(percent(page)).not.toHaveText(opening);
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
});

/** The paper reaches every edge of the work area, and only the paper scrolls. */
async function fillsWorkArea(page: Page, from: string) {
  await expect(picture(page), from).toBeVisible();
  await expect(page.getByRole("dialog"), from).toHaveCount(0);
  await expect(page.locator(".work-tabs"), from).toBeVisible();
  const room = await page.locator(".pdf-scroller:visible").evaluate((paper) => {
    const pane = paper.closest(".shell-scroll");
    if (!pane) throw new Error("No work area");
    const box = paper.getBoundingClientRect();
    const area = pane.getBoundingClientRect();
    return {
      left: Math.round(box.left - area.left),
      right: Math.round(area.right - box.right),
      below: Math.round(innerHeight - box.bottom),
      scrolls: pane.scrollHeight - pane.clientHeight,
    };
  });
  expect(room, from).toEqual({ left: 0, right: 0, below: 0, scrolls: 0 });
}

test("the paper fills the work area, and the heading keeps one line", async ({
  page,
}) => {
  test.skip(phoneLayout(page), "A phone always uses the whole screen");
  for (const [width, height] of [
    [800, 700],
    [1100, 800],
    [1440, 900],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openPaper(page);
    await fillsWorkArea(page, `${width}px`);
    const row = await detail(page)
      .locator(".work-page-actions")
      .evaluate((bar) => {
        const edge = bar.getBoundingClientRect();
        const tops = [...bar.children]
          .filter((item) => !item.hasAttribute("hidden"))
          .map((item) => item.getBoundingClientRect());
        const name = document.querySelector(
          "[data-work-page] .page-title .heading-title",
        );
        return {
          lines: new Set(
            tops.map((box) => Math.round(box.top + box.height / 2)),
          ).size,
          cut: tops.some(
            (box) => box.left < edge.left || box.right > edge.right,
          ),
          numberCut: !name || name.scrollWidth > name.clientWidth,
        };
      });
    expect(row, `${width}px`).toEqual({
      lines: 1,
      cut: false,
      numberCut: false,
    });
    // What has no room is in the menu, and nothing is offered twice.
    const shown = await button(page, "Print").count();
    await button(page, "More challan actions").click();
    const inMenu = page.getByRole("menuitem", { name: "Print", exact: true });
    await expect(inMenu).toHaveCount(1 - shown);
    await expect(
      page.getByRole("menuitem", { name: "Delete challan" }),
    ).toBeVisible();
    // Escape closes the menu first, and the page only after it.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(picture(page)).toBeVisible();
  }
});

test("Back, Escape and the browser return to the list where it was", async ({
  page,
}) => {
  test.skip(phoneLayout(page), "A phone has its own Back");
  await page.setViewportSize({ width: 1440, height: 330 });
  await page.goto("/challans");
  const open = page.getByRole("button", { name: /^Details for DC1-1/ });
  await expect(open).toBeVisible();
  const pane = page.locator(".shell-scroll:visible");
  await pane.evaluate((node) => node.scrollTo(0, 60));
  const place = await pane.evaluate((node) => node.scrollTop);
  expect(place).toBeGreaterThan(0);
  const leave = [
    () => page.keyboard.press("Escape"),
    () => button(page, "Back").click(),
    () => page.goBack(),
  ];
  for (const go of leave) {
    await open.click();
    await fillsWorkArea(page, "list");
    await go();
    await expect(open).toBeVisible();
    await expect(page.locator(".pdf-sheet")).toHaveCount(0);
    await expect
      .poll(() => pane.evaluate((node) => node.scrollTop))
      .toBe(place);
  }
});

test("a direct link opens the page, and Back leads to Challans", async ({
  page,
}) => {
  test.skip(phoneLayout(page), "A phone has its own Back");
  await openPaper(page);
  const link = page.url();
  await page.goto("about:blank");
  await page.goto(link);
  await fillsWorkArea(page, "direct link");
  await expect(page.getByRole("tab", { name: /DC1-1/ })).toBeVisible();
  await button(page, "Back").click();
  await expect(
    page.getByRole("button", { name: /^Details for DC1-1/ }),
  ).toBeVisible();
});

test("a challan from search goes back to the page it was opened on", async ({
  page,
}) => {
  test.skip(phoneLayout(page), "Uses the PC search");
  await page.goto("/orders");
  await button(page, "Search").click();
  await page.getByRole("combobox", { name: "Search" }).fill("DC1-1");
  await page.getByRole("option", { name: /DC1-1/ }).first().click();
  await fillsWorkArea(page, "search");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL((url) => url.pathname === "/orders");
  await expect(page.locator(".pdf-sheet")).toHaveCount(0);
});

test("a challan from an order goes back to that order", async ({ page }) => {
  test.skip(phoneLayout(page), "The same code on a phone");
  await page.goto("/orders");
  await page.getByRole("button", { name: /^Details for ORD-2/ }).click();
  const order = page.getByRole("dialog");
  await order.getByRole("link", { name: "DC1-1", exact: true }).click();
  await fillsWorkArea(page, "order");
  await button(page, "Back").click();
  await expect(page).toHaveURL((url) => url.pathname === "/orders");
  await expect(order).toContainText("ORD-2");
});

test("closing the sidebar refits the paper, unless it was zoomed", async ({
  page,
}) => {
  test.skip(phoneLayout(page), "A PC has the sidebar");
  await openPaper(page);
  const before = await sheet(page).boundingBox();
  await button(page, "Close sidebar").click();
  await expect
    .poll(async () => (await sheet(page).boundingBox())?.width ?? 0)
    .toBeGreaterThan((before?.width ?? 0) + 100);
  await fillsWorkArea(page, "sidebar closed");
  await button(page, "Zoom in").click();
  const zoomed = (await percent(page).textContent()) ?? "";
  await button(page, "Open sidebar").click();
  await fillsWorkArea(page, "sidebar open");
  await expect(percent(page)).toHaveText(zoomed);
});

test("the paper keeps its zoom between the phone and the PC layout", async ({
  page,
}) => {
  test.skip(phoneLayout(page), "Starts on a PC");
  await openPaper(page);
  await button(page, "Zoom in").click();
  const zoomed = (await percent(page).textContent()) ?? "";
  for (const width of [600, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(picture(page)).toBeVisible();
    await expect(percent(page)).toHaveText(zoomed);
  }
});

test("a phone keeps its buttons on one line", async ({ page }) => {
  test.skip(!phoneLayout(page), "A PC has the heading row");
  for (const [width, words] of [
    [390, true],
    [360, false],
    [320, false],
  ] as const) {
    await page.setViewportSize({ width, height: 740 });
    await openPaper(page);
    const buttons = detail(page).locator(
      '.work-page-actions > [data-slot="button"]',
    );
    await expect(buttons).toHaveCount(4);
    const boxes = await Promise.all(
      (await buttons.all()).map((item) => item.boundingBox()),
    );
    expect(new Set(boxes.map((box) => Math.round(box?.y ?? 0))).size).toBe(1);
    for (const box of boxes)
      expect(box?.width ?? 0, `${width}px`).toBeGreaterThanOrEqual(44);
    const label = await button(page, "Print")
      .locator(".pdf-action-label")
      .boundingBox();
    expect((label?.width ?? 0) > 1, `${width}px`).toBe(words);
  }
});

/** A place on the sheet with nothing printed on it. */
async function blankPlace(page: Page) {
  const box = await sheet(page).boundingBox();
  if (!box) throw new Error("No sheet");
  return { x: box.x + box.width * 0.3, y: box.y + box.height * 0.45 };
}
const zoomNow = async (page: Page) =>
  Number.parseInt((await percent(page).textContent()) ?? "0");
const scrolledTo = (page: Page) =>
  page
    .locator(".pdf-scroller")
    .evaluate((node) => [node.scrollLeft, node.scrollTop] as const);
const selected = (page: Page) =>
  page.evaluate(() => String(window.getSelection()));

test("a double click looks twice as close, and back", async ({ page }) => {
  test.skip(phoneLayout(page), "A phone taps twice");
  await openPaper(page);
  const opening = await zoomNow(page);
  const place = await blankPlace(page);
  await page.mouse.dblclick(place.x, place.y);
  await expect
    .poll(async () => Math.abs((await zoomNow(page)) - opening * 2))
    .toBeLessThanOrEqual(1);
  // On a word too: it zooms, and selects nothing.
  await page.locator(".pdf-text span", { hasText: "75/36" }).first().dblclick();
  await expect.poll(() => zoomNow(page)).toBe(opening);
  expect(await selected(page)).toBe("");

  // The paper has the keyboard after a click.
  await page.keyboard.press("Control+=");
  await expect.poll(() => zoomNow(page)).toBeGreaterThan(opening);
  await page.keyboard.press("Control+0");
  await expect.poll(() => zoomNow(page)).toBe(opening);
});

test("after a closer look and back the paper still fits a new width", async ({
  page,
}) => {
  await openPaper(page);
  const opening = await zoomNow(page);
  const place = await blankPlace(page);
  const lookCloser = async () => {
    if (phoneLayout(page)) {
      await page.touchscreen.tap(place.x, place.y);
      await page.touchscreen.tap(place.x, place.y);
    } else await page.mouse.dblclick(place.x, place.y);
  };
  await lookCloser();
  await expect.poll(() => zoomNow(page)).toBeGreaterThan(opening * 1.9);
  // A third tap too soon would count with the two before it.
  await page.waitForTimeout(700);
  await lookCloser();
  await expect.poll(() => zoomNow(page)).toBe(opening);
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  await page.setViewportSize({ width: width - 60, height });
  await expect.poll(() => zoomNow(page)).toBeLessThan(opening - 5);
});

test("a mouse drags the paper, and words are still selected", async ({
  page,
}) => {
  test.skip(phoneLayout(page), "A finger scrolls");
  await openPaper(page);
  const place = await blankPlace(page);
  await page.mouse.dblclick(place.x, place.y);
  await expect(page.locator(".pdf-text span").first()).toBeAttached();
  const [left, top] = await scrolledTo(page);
  await page.mouse.move(place.x, place.y);
  await page.mouse.down();
  await page.mouse.move(place.x - 120, place.y - 60, { steps: 4 });
  await page.mouse.up();
  const moved = await scrolledTo(page);
  expect(Math.abs(moved[0] - left - 120)).toBeLessThanOrEqual(1);
  expect(Math.abs(moved[1] - top - 60)).toBeLessThanOrEqual(1);
  expect(await selected(page)).toBe("");

  await page.locator(".pdf-percent").click();
  const word = page.locator(".pdf-text span", { hasText: "75/36" }).first();
  const box = await word.boundingBox();
  if (!box) throw new Error("No words on the paper");
  const before = await scrolledTo(page);
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, {
    steps: 4,
  });
  await page.mouse.up();
  expect(await selected(page)).toContain("75/3");
  expect(await scrolledTo(page)).toEqual(before);
});

test("Details and back keeps the zoom, and the paper comes first again", async ({
  page,
}) => {
  await openPaper(page);
  await button(page, "Zoom in").click();
  const zoomed = (await percent(page).textContent()) ?? "";
  await showDetails(detail(page));
  await expect(detail(page).locator(".record-figures")).toBeVisible();
  await expect(sheet(page)).toBeHidden();
  await button(page, "Challan").click();
  // In the same frame: nothing is read or drawn again.
  expect(await picture(page).isVisible()).toBe(true);
  await expect(percent(page)).toHaveText(zoomed);

  await showDetails(detail(page));
  await page.goBack();
  await page.getByRole("button", { name: /^Details for DC1-1/ }).click();
  await expect(picture(page)).toBeVisible();
});

/** Keeps what the page hands to the device. */
async function stubDevice(page: Page, share: "done" | "cancel" | "none") {
  await page.addInitScript((mode) => {
    const handed = { shared: [] as string[], opened: [] as string[] };
    const papers: Blob[] = [];
    Object.assign(window, { __handed: handed, __papers: papers });
    const address = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (source) => {
      if (source instanceof Blob && source.type === "application/pdf")
        papers.push(source);
      return address(source);
    };
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: false });
    window.open = (url) => {
      handed.opened.push(String(url));
      return window;
    };
    Object.defineProperty(navigator, "canShare", {
      value: mode === "none" ? undefined : () => true,
    });
    Object.defineProperty(navigator, "share", {
      value: (data: ShareData) => {
        handed.shared.push(data.files?.[0]?.name ?? "");
        return mode === "cancel"
          ? Promise.reject(new DOMException("closed", "AbortError"))
          : Promise.resolve();
      },
    });
  }, share);
}
const handed = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as {
          __handed: { shared: string[]; opened: string[] };
        }
      ).__handed,
  );
const choose = (page: Page, name: string) =>
  page
    .getByRole("menuitem", { name, exact: true })
    .or(page.getByRole("dialog").getByRole("button", { name, exact: true }))
    .last()
    .click();

test("Share offers the device's own sheet and Save PDF", async ({ page }) => {
  await stubDevice(page, "done");
  await openPaper(page);
  await button(page, "Share").click();
  await choose(page, "Other apps");
  await expect
    .poll(async () => (await handed(page)).shared)
    .toEqual(["Delivery Challan DC1-1.pdf"]);

  await button(page, "Share").click();
  const download = page.waitForEvent("download");
  await choose(page, "Save PDF");
  expect((await download).suggestedFilename()).toBe(
    "Delivery Challan DC1-1.pdf",
  );
  await expect(page.locator(".toast-slot")).toHaveCount(0);
});

test("closing the share sheet says nothing", async ({ page }) => {
  await stubDevice(page, "cancel");
  await openPaper(page);
  await button(page, "Share").click();
  await choose(page, "Other apps");
  await expect.poll(async () => (await handed(page)).shared.length).toBe(1);
  await expect(button(page, "Share")).toBeEnabled();
  await expect(page.locator(".toast-slot")).toHaveCount(0);
});

test("Print sends the paper on screen, and three copies from the menu", async ({
  page,
}) => {
  await stubDevice(page, "none");
  await openPaper(page);
  await button(page, "Print").click();
  await expect.poll(async () => (await handed(page)).opened.length).toBe(1);
  await button(page, "More challan actions").click();
  await choose(page, "Print 3 copies");
  await expect.poll(async () => (await handed(page)).opened.length).toBe(2);
  const [two, three] = await page.evaluate(() =>
    Promise.all(
      (window as unknown as { __papers: Blob[] }).__papers.map(
        async (paper) => ({
          head: await paper.slice(0, 5).text(),
          size: paper.size,
        }),
      ),
    ),
  );
  expect([two?.head, three?.head]).toEqual(["%PDF-", "%PDF-"]);
  expect(three?.size ?? 0).toBeGreaterThan(two?.size ?? 0);
});

test("a reader that does not load says so, and Try again opens the paper", async ({
  page,
}) => {
  const worker = /\/pdf-worker-[^/]+\.js$/;
  await page.route(worker, (route) => route.abort());
  // The notice can take the blank sheet's place before the sheet is seen.
  await page.goto("/challans");
  await page.getByRole("button", { name: /^Details for DC1-1/ }).click();
  await expect(page.getByText("Could not open this PDF.")).toBeVisible();
  await page.unroute(worker);
  await button(page, "Try again").click();
  await expect(picture(page)).toBeVisible();
  await expect(page.getByText("Could not open this PDF.")).toHaveCount(0);
});

test("a changed challan with many boxes gets its new pages", async ({
  page,
  sampleApi,
}) => {
  let long = false;
  await page.route(/\/api\/challans\/[0-9a-f-]{36}\?/, async (route) => {
    const url = new URL(route.request().url());
    const answer = (await (
      await sampleApi.request(`${url.pathname}${url.search}`)
    ).json()) as { record: { revision: number; rows: { key: string }[] } };
    if (long) {
      const [row] = answer.record.rows;
      answer.record.revision += 1;
      answer.record.rows = Array.from({ length: 70 }, (_, index) => ({
        ...row,
        key: `row-${index}`,
        boxNo: String(index + 1),
      }));
    }
    await route.fulfill({ json: answer });
  });
  await openPaper(page);
  await expect(page.locator(".pdf-count")).toHaveCount(0);
  long = true;
  await page.reload();
  await expect(page.locator(".pdf-count")).toHaveText(/^Page 1 of [2-9]$/);
  // Only what is near the view is on the page.
  expect(await page.locator(".pdf-sheet").count()).toBeLessThanOrEqual(3);
  await page
    .locator(".pdf-scroller")
    .evaluate((node) => node.scrollTo(0, node.scrollHeight));
  await expect(page.locator(".pdf-count")).not.toHaveText(/^Page 1 of/);
  await expect(page.locator(".pdf-picture canvas").last()).toBeVisible();
});

test("terms changed in Settings over the paper are on it, and print", async ({
  page,
}) => {
  test.skip(phoneLayout(page), "Settings is a page of its own on a phone");
  await stubDevice(page, "none");
  await openPaper(page);
  const words = page.locator(".pdf-text").first();
  await expect(words).toContainText("Challan totals");
  await page.keyboard.press("Control+,");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.getByRole("link", { name: /^Challans/ }).click();
  await settings.getByRole("button", { name: /^Delivery Challan/ }).click();
  await settings
    .getByRole("textbox", { name: /terms/i })
    .fill("Check every box on arrival.");
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  await expect(words).toContainText("Check every box on arrival.");
});

test("a job work challan shows its paper in both places", async ({ page }) => {
  await page.goto("/challans");
  await page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Job Work Delivery Challan\b/ })
    .click();
  await page.getByRole("button", { name: /^Details for JW1-1\b/ }).click();
  const record = page.locator('[data-work-page="job-work-detail"]');
  await expect(record.locator(".pdf-picture canvas").first()).toBeVisible();
  await showDetails(record);
  await expect(record.getByLabel("Lot summary").first()).toBeVisible();

  // Job work keeps its own view, and the paper is one step on.
  const task = new URL(page.url()).searchParams.get("task") ?? "";
  await page.goto(`/job-work?task=${task.replace("job:", "view:")}`);
  await expect(record.getByLabel("Lot summary").first()).toBeVisible();
  await expect(page.locator(".pdf-sheet")).toHaveCount(0);
  await button(page, "More job work actions").click();
  await choose(page, "View challan");
  await expect(picture(page)).toBeVisible();
  if (!phoneLayout(page)) {
    await fillsWorkArea(page, "job work");
    await page.keyboard.press("Escape");
    await expect(page.locator(".pdf-sheet")).toHaveCount(0);
    await expect(record).toBeVisible();
    await button(page, "More job work actions").click();
    await choose(page, "View challan");
    await expect(picture(page)).toBeVisible();
  }
  await page.goBack();
  await expect(page.locator(".pdf-sheet")).toHaveCount(0);
  await expect(record).toBeVisible();
});

test("a row sends its paper without opening it", async ({ page }) => {
  await stubDevice(page, "done");
  await page.goto("/challans");
  const row = registerRows(page).filter({ hasText: "DC1-1" }).first();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "More actions for DC1-1" }).click();
  await page
    .getByRole("menuitem", { name: /^Share\b/ })
    .or(page.getByRole("dialog").getByRole("button", { name: /^Share\b/ }))
    .first()
    .click();
  await expect
    .poll(async () => (await handed(page)).shared)
    .toEqual(["Delivery Challan DC1-1.pdf"]);
  await expect(page.locator(".pdf-sheet")).toHaveCount(0);
});

const PANES = ["Challan", "Branded label", "Non-branded label", "Details"];
const switchRow = (page: Page) => page.getByRole("group", { name: "Show" });
const switchSelect = (page: Page) =>
  page.getByRole("combobox", { name: "Show" });

/** Uses the switch in whichever shape the width gives it. */
async function showPane(page: Page, name: string) {
  await expect(switchRow(page).or(switchSelect(page))).toBeVisible();
  if (await switchSelect(page).isVisible()) {
    await switchSelect(page).click();
    await page.getByRole("option", { name, exact: true }).click();
  } else
    await switchRow(page).getByRole("button", { name, exact: true }).click();
}
/** The paper in front, once its picture is drawn. */
const front = (page: Page) => page.locator(".pdf-page-paper:not([inert])");
async function expectSheet(page: Page, title: string, ratio: number) {
  await expect(front(page).getByRole("region", { name: title })).toBeVisible();
  await expect(front(page).locator("canvas").first()).toBeVisible();
  const box = await front(page).locator(".pdf-sheet").first().boundingBox();
  expect((box?.width ?? 0) / (box?.height ?? 1)).toBeCloseTo(ratio, 2);
}
const A4 = 210 / 297;
const A5 = 210 / 148;

for (const kind of ["delivery", "custom", "job work"] as const)
  test(`a ${kind} challan prints and shares its labels`, async ({
    page,
    sampleApi,
  }) => {
    await stubDevice(page, "done");
    if (kind === "custom")
      await page.route(/\/api\/challans(\/[0-9a-f-]{36})?\?/, async (route) => {
        const url = new URL(route.request().url());
        const answer = (await (
          await sampleApi.request(`${url.pathname}${url.search}`)
        ).json()) as { record?: object; records?: object[] };
        for (const record of [answer.record, ...(answer.records ?? [])])
          if (record)
            Object.assign(record, {
              challanType: "custom",
              typeName: "Sample dispatch",
            });
        await route.fulfill({ json: answer });
      });
    let number = "DC1-1";
    if (kind === "job work") {
      number = "JW1-1";
      await page.goto("/challans");
      await page
        .getByRole("group", { name: "Challan lists" })
        .getByRole("button", { name: /^Job Work Delivery Challan\b/ })
        .click();
      await page.getByRole("button", { name: /^Details for JW1-1\b/ }).click();
      await expect(picture(page)).toBeVisible();
    } else await openPaper(page);

    await expect(switchRow(page).getByRole("button")).toHaveText(PANES);
    await expect(
      switchRow(page).getByRole("button", { pressed: true }),
    ).toHaveText("Challan");
    for (const [pane, title] of [
      ["Branded label", `Branded labels ${number}`],
      ["Non-branded label", `Labels ${number}`],
    ] as const) {
      await showPane(page, pane);
      await expectSheet(page, title, A4);
      const { shared, opened } = await handed(page);
      await button(page, "Share").click();
      await choose(page, "Other apps");
      await expect
        .poll(async () => (await handed(page)).shared)
        .toEqual([...shared, `${title}.pdf`]);
      await button(page, "Print").click();
      await expect
        .poll(async () => (await handed(page)).opened.length)
        .toBe(opened.length + 1);
      const saved = page.waitForEvent("download");
      await button(page, "Share").click();
      await choose(page, "Save PDF");
      expect((await saved).suggestedFilename()).toBe(`${title}.pdf`);
    }
    await showPane(page, "Details");
    await expect(front(page)).toHaveCount(0);
    await showPane(page, "Challan");
    await expectSheet(
      page,
      `${{ delivery: "Delivery Challan", custom: "Sample dispatch", "job work": "Job Work Delivery Challan" }[kind]} ${number}`,
      A5,
    );
  });

test("labels are made when someone reaches for the switch, not before", async ({
  page,
}) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (/\/label-[^/]+\.(js|ttf)$/.test(request.url()))
      asked.push(request.url());
  });
  await openPaper(page);
  await page.waitForTimeout(1500);
  expect(asked).toEqual([]);
  await switchRow(page).getByRole("button", { name: "Details" }).focus();
  await expect.poll(() => asked.length).toBeGreaterThan(5);
});

test("each paper keeps its own zoom and place, and never leaves a gap", async ({
  page,
}) => {
  await openPaper(page);
  const shown = front(page).locator(".pdf-percent > span").first();
  const opening = (await shown.textContent()) ?? "";
  await page.evaluate(() => {
    const gaps: string[] = [];
    Object.assign(window, { __gaps: gaps });
    const look = () => {
      const sheet = document.querySelector(
        ".pdf-page-paper:not([inert]) .pdf-sheet",
      );
      const box = sheet?.getBoundingClientRect();
      if (!box?.width) gaps.push("no sheet");
      requestAnimationFrame(look);
    };
    look();
  });
  await showPane(page, "Branded label");
  await expectSheet(page, "Branded labels DC1-1", A4);
  for (let step = 0; step < 3; step += 1) await button(page, "Zoom in").click();
  await front(page)
    .locator(".pdf-scroller")
    .evaluate((node) => node.scrollTo(0, 150));
  const zoomed = (await shown.textContent()) ?? "";
  // Both labels are the same paper, so a size set on one is the other's too.
  await showPane(page, "Non-branded label");
  await expect(shown).toHaveText(zoomed);
  await showPane(page, "Challan");
  await expect(shown).toHaveText(opening);
  await showPane(page, "Branded label");
  await expect(shown).toHaveText(zoomed);
  expect(
    await front(page)
      .locator(".pdf-scroller")
      .evaluate((node) => node.scrollTop),
  ).toBe(150);
  expect(
    await page.evaluate(
      () => (window as unknown as { __gaps: string[] }).__gaps,
    ),
  ).toEqual([]);
});

test("three copies are of the challan, also from the labels", async ({
  page,
}) => {
  await stubDevice(page, "none");
  await openPaper(page);
  await showPane(page, "Branded label");
  await expectSheet(page, "Branded labels DC1-1", A4);
  await button(page, "Print").click();
  await expect.poll(async () => (await handed(page)).opened.length).toBe(1);
  await button(page, "More challan actions").click();
  await choose(page, "Print 3 copies");
  await expect.poll(async () => (await handed(page)).opened.length).toBe(2);
  const [labels = 0, copies = 0] = await page.evaluate(() =>
    (window as unknown as { __papers: Blob[] }).__papers.map(
      (paper) => paper.size,
    ),
  );
  // The labels carry their letters, the challan does not.
  expect(labels).toBeGreaterThan(100_000);
  expect(copies).toBeLessThan(20_000);
});

test("a narrow heading folds the switch before it drops a button", async ({
  page,
}) => {
  test.skip(phoneLayout(page), "A phone has chips over the paper");
  for (const [width, folded, share] of [
    [1440, false, true],
    [1240, true, true],
    [1100, true, false],
    [800, true, false],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await openPaper(page);
    await expect(switchSelect(page)).toHaveCount(folded ? 1 : 0);
    await expect(switchRow(page)).toHaveCount(folded ? 0 : 1);
    const bar = detail(page).locator(".work-page-actions");
    expect(
      await bar.evaluate((node) => node.scrollWidth - node.clientWidth),
      `${width}px`,
    ).toBe(0);
    if (share)
      await expect(
        page.getByRole("button", { name: /^(Share|Save PDF)$/ }),
      ).toBeVisible();
    await showPane(page, "Non-branded label");
    await expectSheet(page, "Labels DC1-1", A4);
    await showPane(page, "Details");
    await expect(detail(page).locator(".record-figures")).toBeVisible();
  }
});

test("the phone's choices scroll on one line and bring the chosen one in", async ({
  page,
}) => {
  test.skip(!phoneLayout(page), "A PC has the heading row");
  await openPaper(page);
  for (const name of PANES) {
    const chip = switchRow(page).getByRole("button", { name, exact: true });
    await chip.click();
    await expect(chip).toBeInViewport({ ratio: 0.95 });
    const box = await chip.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const tops = await switchRow(page)
    .getByRole("button")
    .evaluateAll((chips) =>
      chips.map((chip) => chip.getBoundingClientRect().y),
    );
  expect(new Set(tops).size).toBe(1);
});

test("a paper is still there after another tab was open", async ({ page }) => {
  test.skip(phoneLayout(page), "Tabs are on a PC");
  await openPaper(page);
  await showPane(page, "Branded label");
  await expectSheet(page, "Branded labels DC1-1", A4);
  await page.locator(".work-tab-add:not(:disabled)").click();
  await page.getByRole("menuitem", { name: "Orders", exact: true }).click();
  await expect(page).toHaveURL(/\/orders/);
  await page.waitForTimeout(1500);
  await page.getByRole("tab", { name: /DC1-1/ }).click();
  await expectSheet(page, "Branded labels DC1-1", A4);
  await button(page, "Zoom in").click();
  await expect
    .poll(() =>
      front(page)
        .locator("canvas")
        .first()
        .evaluate((node) => (node as HTMLCanvasElement).width),
    )
    .toBeGreaterThan(0);
});
