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
      const box = document.querySelector(".pdf-sheet")?.getBoundingClientRect();
      places.add(
        box
          ? [box.x, box.y, box.width].map((edge) => Math.round(edge)).join(" ")
          : "no sheet",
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

test("expanding the window never blanks the paper", async ({ page }) => {
  test.skip(phoneLayout(page), "A phone always uses the whole screen");
  await openPaper(page);
  await page.evaluate(() => {
    const seen = { blank: 0 };
    Object.assign(window, { __seen: seen });
    const look = () => {
      if (
        document.querySelector(".pdf-sheet") &&
        !document.querySelector(".pdf-picture canvas")
      )
        seen.blank += 1;
      requestAnimationFrame(look);
    };
    look();
  });
  await button(page, "Expand to full page").click();
  await expect(button(page, "Collapse to window")).toBeVisible();
  await expect(picture(page)).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { __seen: { blank: number } }).__seen.blank,
    ),
  ).toBe(0);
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
  await openChallan(page);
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

test("a job work challan shows its paper in both places", async ({ page }) => {
  await page.goto("/challans");
  await page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Job Work Challan\b/ })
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
