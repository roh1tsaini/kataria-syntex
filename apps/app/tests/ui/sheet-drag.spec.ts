import {
  expect,
  test,
  type CDPSession,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  keyboardInset,
  openSoftKeyboard,
  sheetKeyboardState,
} from "./fixtures/sheet-tap";

/** Dispatches one touch drag through the browser's own input pipeline, so
 *  the page sees the same touch and pointer events a finger produces. */
async function touchDrag(
  page: Page,
  cdp: CDPSession,
  from: { x: number; y: number },
  dy: number,
  { steps = 6, wait = 0 }: { steps?: number; wait?: number } = {},
) {
  const point = (type: "touchStart" | "touchMove", y: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: [{ x: from.x, y }],
    });
  await point("touchStart", from.y);
  for (let step = 1; step <= steps; step += 1) {
    await point("touchMove", from.y + (dy * step) / steps);
    if (wait) await page.waitForTimeout(wait);
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
}

/** A drag that stays inside the viewport while still clearing the fixed
 *  dismiss distance. */
function dragDistance(page: Page, from: { y: number }) {
  const height = page.viewportSize()?.height ?? 844;
  return Math.min(160, height - from.y - 24);
}

/** A box the sheet has really settled into. `toBeVisible()` reports the
 *  island while `[data-starting-style]` still parks it below the viewport,
 *  so a bounding box sampled right away measures the entry slide and reads
 *  a negative drag. The box counts as settled once two rounded readings of
 *  its top agree and it rests inside the viewport. */
async function settledBox(
  sheet: Locator,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const viewportHeight = sheet.page().viewportSize()?.height ?? 844;
  let previous: number | null = null;
  let settled: { x: number; y: number; width: number; height: number } | null =
    null;
  await expect
    .poll(
      async () => {
        const box = await sheet.boundingBox();
        if (!box) return false;
        const y = Math.round(box.y);
        if (y !== previous) {
          previous = y;
          return false;
        }
        if (y <= 0 || y >= viewportHeight - 60) return false;
        settled = box;
        return true;
      },
      { intervals: [50] },
    )
    .toBe(true);
  if (!settled) throw new Error("The sheet never settled into place");
  return settled;
}

const surfaceFor = (kind: "form" | "alert" | "sheet") =>
  kind === "sheet"
    ? '[data-slot="field-action-sheet-content"]'
    : kind === "alert"
      ? '[data-slot="alert-dialog-content"]'
      : '[data-slot="dialog-content"]';

test("drag-dismissable phone sheets show a grabber pill; wide surfaces keep none", async ({
  page,
  isMobile,
}) => {
  for (const kind of ["form", "alert", "sheet"] as const) {
    await page.goto(`/tests/ui/fixtures/overlays.html?kind=${kind}`);
    await page.getByTestId("toggle").click();
    const surface = page.locator(surfaceFor(kind));
    await expect(surface).toBeVisible();
    const grabber = surface.locator(".ui-sheet-grabber");
    if (isMobile) {
      await expect(grabber).toBeVisible();
      await expect(grabber.locator(".ui-sheet-grabber-pill")).toHaveCSS(
        "width",
        "40px",
      );
    } else {
      await expect(grabber).toHaveCount(0);
    }
  }
});

test("dragging a phone action sheet down dismisses it", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet drag");
  await page.goto("/tests/ui/fixtures/overlays.html?kind=sheet");
  await page.getByTestId("toggle").click();
  const sheet = page.locator('[data-slot="field-action-sheet-content"]');
  await expect(sheet).toBeVisible();
  const overlay = page.locator('[data-slot="field-action-sheet-overlay"]');
  const box = await settledBox(sheet);
  const cdp = await page.context().newCDPSession(page);
  const from = { x: box.x + box.width / 2, y: box.y + 8 };
  const distance = dragDistance(page, from);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", y: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x: from.x, y }],
    });

  // Hold the pull mid-sheet: the island follows the finger and the scrim
  // begins its fade while both surfaces stop transitioning.
  await touch("touchStart", from.y);
  await touch("touchMove", from.y + 24);
  await touch("touchMove", from.y + 48);
  await expect(sheet).toHaveAttribute("data-sheet-dragging", "true");
  await expect(overlay).toHaveAttribute("data-sheet-dragging", "true");
  // The island is pinned 48px down; a frame of the entry slide still easing
  // can shift the sampled pin a few pixels either way.
  const dragY = Number.parseFloat(
    await sheet.evaluate((element) =>
      element.style.getPropertyValue("--sheet-drag-y"),
    ),
  );
  expect(dragY).toBeGreaterThanOrEqual(40);
  expect(dragY).toBeLessThanOrEqual(56);
  expect(
    Number.parseFloat(
      await overlay.evaluate((element) =>
        element.style.getPropertyValue("--sheet-drag-progress"),
      ),
    ),
  ).toBeGreaterThan(0);

  // Continue the same touch to the dismiss distance and let go.
  await touch("touchMove", from.y + distance);
  await touch("touchEnd", from.y + distance);
  await expect(sheet).toBeHidden();
  // No drag state lingers on the kept-mounted island or its backdrop.
  await expect(sheet).not.toHaveAttribute("data-sheet-dragging", "true");
  await expect(overlay).not.toHaveAttribute("data-sheet-dragging", "true");
  expect(
    await sheet.evaluate((element) =>
      element.style.getPropertyValue("--sheet-drag-y"),
    ),
  ).toBe("");
});

test("dragging a phone form island down dismisses it", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet drag");
  await page.goto("/tests/ui/fixtures/overlays.html?kind=form");
  await page.getByTestId("toggle").click();
  const sheet = page.locator('[data-slot="dialog-content"]');
  await expect(sheet).toBeVisible();
  const box = await settledBox(sheet);
  const cdp = await page.context().newCDPSession(page);
  const from = { x: box.x + box.width / 2, y: box.y + 8 };
  await touchDrag(page, cdp, from, dragDistance(page, from), { steps: 4 });
  await expect(sheet).toBeHidden();
});

test("a short slow drag springs back and keeps the sheet", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet drag");
  await page.goto("/tests/ui/fixtures/overlays.html?kind=sheet");
  await page.getByTestId("toggle").click();
  const sheet = page.locator('[data-slot="field-action-sheet-content"]');
  await expect(sheet).toBeVisible();
  const resting = await settledBox(sheet);
  const cdp = await page.context().newCDPSession(page);
  // Short and slow: below every dismiss threshold.
  await touchDrag(
    page,
    cdp,
    { x: resting.x + resting.width / 2, y: resting.y + 8 },
    32,
    { steps: 3, wait: 120 },
  );
  await expect(sheet).toBeVisible();
  await expect(sheet).not.toHaveAttribute("data-sheet-dragging", "true");
  await expect
    .poll(async () => (await sheet.boundingBox())?.y)
    .toBeCloseTo(resting.y, 0);
});

test("the sheet's Close button still dismisses after a refused drag", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet drag");
  await page.goto("/tests/ui/fixtures/overlays.html?kind=sheet");
  await page.getByTestId("toggle").click();
  const sheet = page.locator('[data-slot="field-action-sheet-content"]');
  await expect(sheet).toBeVisible();
  const box = await settledBox(sheet);
  const cdp = await page.context().newCDPSession(page);
  await touchDrag(page, cdp, { x: box.x + box.width / 2, y: box.y + 8 }, 32, {
    steps: 3,
    wait: 120,
  });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Close", exact: true }).tap();
  await expect(sheet).toBeHidden();
});

test("dragging a choice inside a phone form island steps back to the form", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet drag");
  await page.goto("/tests/ui/fixtures/overlays.html?kind=morph");
  await page.getByTestId("toggle").click();
  const sheet = page.locator('[data-slot="dialog-content"]');
  await expect(sheet).toBeVisible();
  await sheet.getByRole("combobox", { name: "Weight unit" }).click();
  await expect(sheet).toHaveAttribute("data-choosing", "true");
  await expect(page.getByRole("dialog", { name: "Weight unit" })).toBeVisible();
  const box = await settledBox(sheet);
  const cdp = await page.context().newCDPSession(page);
  const from = { x: box.x + box.width / 2, y: box.y + 8 };
  await touchDrag(page, cdp, from, dragDistance(page, from), { steps: 4 });
  await expect(sheet).not.toHaveAttribute("data-choosing", "true");
  await expect(
    page.getByRole("dialog", { name: "Sheet motion" }),
  ).toBeVisible();
  await expect(sheet).toBeVisible();
});

test("dragging a choice in the filter sheet steps back one level", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet drag");
  await page.goto("/raw-material");
  await page
    .getByRole("button", { name: "Filter and sort", exact: true })
    .click();
  const sheet = page.locator(
    '[data-slot="field-action-sheet-content"]:visible',
  );
  await expect(sheet).toBeVisible();
  await sheet.getByRole("combobox", { name: "Sender", exact: true }).click();
  await expect(
    sheet.getByRole("heading", { name: "Sender", exact: true }),
  ).toBeVisible();
  const box = await settledBox(sheet);
  const cdp = await page.context().newCDPSession(page);
  const from = { x: box.x + box.width / 2, y: box.y + 8 };
  await touchDrag(page, cdp, from, dragDistance(page, from), { steps: 4 });
  await expect(
    sheet.getByRole("heading", { name: "Filter and sort", exact: true }),
  ).toBeVisible();
  await expect(sheet).toBeVisible();
});

test.describe("sheet drag motion handoff", () => {
  // The runner defaults to reduced motion, which switches every transition
  // off; only with motion enabled can the release hand the island from the
  // pinned drag state back to its own CSS transition.
  test.use({ reducedMotion: "no-preference" });

  test("a refused release springs back on the island's own transition and settles clean", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Phone sheet drag");
    await page.goto("/tests/ui/fixtures/overlays.html?kind=sheet");
    await page.getByTestId("toggle").click();
    const sheet = page.locator('[data-slot="field-action-sheet-content"]');
    const overlay = page.locator('[data-slot="field-action-sheet-overlay"]');
    await expect(sheet).toBeVisible();
    const resting = await settledBox(sheet);
    // Watch the release from inside the page: a busy runner can miss the
    // frames a 220 ms spring animates, but never the transitionrun events.
    const watchRelease = (surface: Locator) =>
      surface.evaluate((element) => {
        element.setAttribute("data-release-runs", "");
        element.ontransitionrun = (event) => {
          if (event.target !== element) return;
          element.setAttribute(
            "data-release-runs",
            `${element.getAttribute("data-release-runs") ?? ""} ${event.propertyName}`,
          );
        };
      });
    await watchRelease(sheet);
    await watchRelease(overlay);
    const cdp = await page.context().newCDPSession(page);
    // Short and slow: the release is refused and the island must spring
    // back on its own transition.
    await touchDrag(
      page,
      cdp,
      { x: resting.x + resting.width / 2, y: resting.y + 8 },
      32,
      { steps: 3, wait: 120 },
    );
    // The handoff is clean: the pinned state leaves both surfaces at once.
    await expect(sheet).not.toHaveAttribute("data-sheet-dragging", "true");
    await expect(overlay).not.toHaveAttribute("data-sheet-dragging", "true");
    await expect(
      sheet.evaluate((element) =>
        element.style.getPropertyValue("--sheet-drag-y"),
      ),
    ).toBe("");
    await expect(
      overlay.evaluate((element) =>
        element.style.getPropertyValue("--sheet-drag-progress"),
      ),
    ).toBe("");
    // The island and its scrim really run their own transitions across the
    // release instead of jumping or staying stuck mid-drag.
    await expect
      .poll(() =>
        sheet.evaluate(
          (element) => element.getAttribute("data-release-runs") ?? "",
        ),
      )
      .toContain("transform");
    await expect
      .poll(() =>
        overlay.evaluate(
          (element) => element.getAttribute("data-release-runs") ?? "",
        ),
      )
      .toContain("opacity");
    // The spring finishes: no animation lingers on either surface and the
    // island is back at rest.
    await expect
      .poll(() => sheet.evaluate((element) => element.getAnimations().length))
      .toBe(0);
    await expect
      .poll(() => overlay.evaluate((element) => element.getAnimations().length))
      .toBe(0);
    await expect
      .poll(async () => (await sheet.boundingBox())?.y)
      .toBeCloseTo(resting.y, 0);
  });
});

test("a keyboard-lifted sheet still drags: a refused drag keeps its lift, a full drag dismisses", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet drag");
  await page.addInitScript(() => {
    const devices = navigator.mediaDevices;
    if (!devices) return;
    devices.enumerateDevices = async () => [
      {
        deviceId: "test-camera",
        groupId: "test",
        kind: "videoinput",
        label: "",
        toJSON: () => ({}),
      } as MediaDeviceInfo,
    ];
  });
  await page.goto("/tests/ui/fixtures/overlays.html?kind=scan");
  await page.getByTestId("toggle").click();
  const sheet = page.locator('[data-slot="dialog-content"]');
  await expect(sheet).toBeVisible();
  await sheet.getByRole("textbox", { name: "Second weight" }).tap();

  // The keyboard holds the island up: the drag must not fight that state.
  await openSoftKeyboard(page, 320);
  await expect.poll(() => keyboardInset(page)).toBe("320px");
  const lift = async () => (await sheetKeyboardState(page)).lift;
  await expect.poll(() => lift()).toMatch(/^[1-9]\d*px$/);
  const heldLift = await lift();

  const lifted = await settledBox(sheet);
  const cdp = await page.context().newCDPSession(page);
  // A short slow drag is refused: the island springs back onto its lift.
  // The pull starts on the top bar — never inside the body scroller, whose
  // scroll position could refuse the gesture — and it really engages: the
  // island reports the drag while the finger still holds it.
  const bar = await sheet.locator(".sheet-top-bar").boundingBox();
  if (!bar) throw new Error("Missing the island's top bar");
  const from = { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 };
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", y: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x: from.x, y }],
    });
  await touch("touchStart", from.y);
  await touch("touchMove", from.y + 16);
  await expect(sheet).toHaveAttribute("data-sheet-dragging", "true");
  await page.waitForTimeout(120);
  await touch("touchMove", from.y + 32);
  await page.waitForTimeout(120);
  await touch("touchEnd", from.y + 32);
  await expect(sheet).toBeVisible();
  await expect(sheet).not.toHaveAttribute("data-sheet-dragging", "true");
  await expect
    .poll(() => lift(), "The refused release restores the keyboard lift")
    .toBe(heldLift);
  await expect
    .poll(async () => (await sheet.boundingBox())?.y)
    .toBeCloseTo(lifted.y, 0);

  // From the same lifted rest, the full drag distance still dismisses.
  const rest = await settledBox(sheet);
  await touchDrag(
    page,
    cdp,
    { x: rest.x + rest.width / 2, y: rest.y + 8 },
    dragDistance(page, { y: rest.y }),
    { steps: 4 },
  );
  // The dismissed island left the DOM with all its keyboard state, so the
  // state reads back as "" from a detached node: the island itself is the
  // thing to assert on.
  await expect(sheet).toBeHidden();
  await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0);
});
