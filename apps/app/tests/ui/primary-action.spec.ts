import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

const PHONE_WIDTH = 768;
const SCROLL_CONTAINER =
  ".shell-tab-pane.shell-scroll:visible, .shell-scroll:visible";

type FloatingState = {
  present: boolean;
  visible: boolean;
  blocked: boolean;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

type Placement = {
  /** The shell slot beside the page column, never inside it. */
  insideShellBody: boolean;
  /** The sliding column is the action's containing block if it holds it. */
  insideShellColumn: boolean;
  insideScroll: boolean;
  insidePageFrame: boolean;
  insideEmpty: boolean;
  inPageHeader: boolean;
  /** The action is the slot's own child, which the fold CSS requires. */
  portaledIntoSlot: boolean;
  position: string;
} | null;

type FrameSample = {
  mounted: boolean;
  right: number;
  bottom: number;
  width: number;
  height: number;
  insideScroll: boolean;
  insidePageFrame: boolean;
  insideEmpty: boolean;
};

function phoneLayout(page: Page) {
  return (page.viewportSize()?.width ?? 1440) < PHONE_WIDTH;
}

/** Mounted primary actions only: a leaving page keeps a hidden ghost clone. */
function visiblePrimaryAction(page: Page) {
  return page.locator(".page-primary-action").filter({ visible: true });
}

/** Geometry and availability of the one mounted floating action. */
async function floatingState(page: Page): Promise<FloatingState> {
  return page.evaluate(() => {
    const buttons = Array.from(
      document.querySelectorAll<HTMLElement>(".page-primary-action"),
    );
    const button = buttons.find((node) => node.getClientRects().length > 0);
    if (!button)
      return {
        present: false,
        visible: false,
        blocked: true,
        right: 0,
        bottom: 0,
        width: 0,
        height: 0,
      };
    const rect = button.getBoundingClientRect();
    const style = window.getComputedStyle(button);
    let blocked =
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.opacity === "0";
    for (
      let node: HTMLElement | null = button;
      node;
      node = node.parentElement
    ) {
      if (
        node.hasAttribute("inert") ||
        node.getAttribute("aria-hidden") === "true"
      ) {
        blocked = true;
        break;
      }
    }
    return {
      present: true,
      visible: !blocked && rect.width > 0 && rect.height > 0,
      blocked,
      right: window.innerWidth - rect.right,
      bottom: window.innerHeight - rect.bottom,
      width: rect.width,
      height: rect.height,
    };
  });
}

/** Waits until the floating action has mounted and finished its enter motion. */
async function settledFloatingState(page: Page): Promise<FloatingState> {
  await expect(visiblePrimaryAction(page)).toHaveCount(1);
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const button = Array.from(
          document.querySelectorAll<HTMLElement>(".page-primary-action"),
        ).find((node) => node.getClientRects().length > 0);
        if (!button) return false;
        const style = window.getComputedStyle(button);
        return (
          parseFloat(style.opacity) >= 0.99 &&
          style.transform === "none" &&
          (style.scale === "none" || style.scale === "1") &&
          !button
            .getAnimations()
            .some((animation) => animation.playState === "running") &&
          button.getBoundingClientRect().height > 0
        );
      }),
    )
    .toBe(true);
  return floatingState(page);
}

/**
 * The action's resting shape on a page that cannot scroll: the labelled
 * capsule when the complete label fits beside the bottom circles, or the
 * 44px icon circle at 320px where three circles leave 126px and the full
 * "New challan" capsule is 152px.
 */
async function expectRestingAction(
  page: Page,
  state: FloatingState,
  label: string,
) {
  const action = visiblePrimaryAction(page).first();
  await expect(action).toHaveAttribute("data-fab-measured", "true");
  const width = page.viewportSize()?.width ?? 1440;
  if (width <= 320) {
    await expect(action).toHaveAttribute("data-fab-fold", "true");
    expect(Math.abs(state.width - state.height)).toBeLessThanOrEqual(1.5);
    expect(state.height).toBeCloseTo(44, 0);
    await expect(action).toHaveAttribute("aria-label", label);
  } else {
    await expect(action).not.toHaveAttribute("data-fab-fold", "true");
    expect(state.width).toBeGreaterThan(state.height + 20);
  }
}

/** Where the action lives: the shell's floating layer, never the page frame. */
async function placement(page: Page): Promise<Placement> {
  return page.evaluate(() => {
    const buttons = Array.from(
      document.querySelectorAll<HTMLElement>(".page-primary-action"),
    );
    const button = buttons.find((node) => node.getClientRects().length > 0);
    if (!button) return null;
    return {
      insideShellBody: Boolean(button.closest(".shell-body")),
      insideShellColumn: Boolean(button.closest(".app-shell-col")),
      insideScroll: Boolean(button.closest(".shell-scroll, .shell-workspace")),
      insidePageFrame: Boolean(
        button.closest(
          ".shell-page-frame, .shell-page-stage, .work-page-host, .work-page-layer",
        ),
      ),
      insideEmpty: Boolean(button.closest('[data-slot="empty"]')),
      inPageHeader: Boolean(button.closest(".page-header")),
      // The action is portaled into its own slot, so the fold CSS reaches it
      // through that slot as a direct parent, not as a distant ancestor.
      portaledIntoSlot:
        button.parentElement?.classList.contains(
          "mobile-primary-action-host",
        ) ?? false,
      position: window.getComputedStyle(button).position,
    };
  });
}

type Box = { x: number; y: number; width: number; height: number };

/**
 * The mounted action, its own `.page-header` and the header's `h1` in one pass.
 * A wide tabbed page paints `.page-title` as a 1px screen-reader label anchored
 * to the header's start corner, so the header's box is what the action lines up
 * with, not the clipped heading's.
 */
async function headerBoxes(
  page: Page,
): Promise<{ action: Box; header: Box; title: Box } | null> {
  return page.evaluate(() => {
    const button = Array.from(
      document.querySelectorAll<HTMLElement>(".page-primary-action"),
    ).find((node) => node.getClientRects().length > 0);
    const header = button?.closest<HTMLElement>(".page-header") ?? null;
    const title = header?.querySelector<HTMLElement>(".page-title") ?? null;
    if (!button || !header || !title) return null;
    const box = (node: Element) => {
      const rect = node.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      };
    };
    return { action: box(button), header: box(header), title: box(title) };
  });
}

/**
 * Samples the action on every animation frame. The handle stays usable across
 * client-side route changes, and stops itself after the cap.
 */
async function startFrameSampler(page: Page) {
  return page.evaluateHandle((cap: number) => {
    const samples: FrameSample[] = [];
    const start = performance.now();
    let frame = 0;
    let stopped = false;
    // A slow CI machine can skip every frame of a short transition, so also
    // count the width transitions the browser starts on the action.
    let widthRuns = 0;
    const onRun = (event: TransitionEvent) => {
      if (
        event.propertyName === "width" &&
        event.target instanceof HTMLElement &&
        event.target.matches(".page-primary-action")
      )
        widthRuns += 1;
    };
    document.addEventListener("transitionrun", onRun, true);
    const read = () => {
      const buttons = Array.from(
        document.querySelectorAll<HTMLElement>(".page-primary-action"),
      );
      const button = buttons.find((node) => node.getClientRects().length > 0);
      if (!button) {
        samples.push({
          mounted: false,
          right: 0,
          bottom: 0,
          width: 0,
          height: 0,
          insideScroll: false,
          insidePageFrame: false,
          insideEmpty: false,
        });
        return;
      }
      const rect = button.getBoundingClientRect();
      samples.push({
        mounted: true,
        right: window.innerWidth - rect.right,
        bottom: window.innerHeight - rect.bottom,
        width: rect.width,
        height: rect.height,
        insideScroll: Boolean(
          button.closest(".shell-scroll, .shell-workspace"),
        ),
        insidePageFrame: Boolean(
          button.closest(
            ".shell-page-frame, .shell-page-stage, .work-page-host, .work-page-layer",
          ),
        ),
        insideEmpty: Boolean(button.closest('[data-slot="empty"]')),
      });
    };
    const tick = (now: number) => {
      if (stopped) return;
      read();
      if (now - start < cap) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return {
      read: () => samples,
      widthRuns: () => widthRuns,
      stop: () => {
        stopped = true;
        cancelAnimationFrame(frame);
        document.removeEventListener("transitionrun", onRun, true);
      },
    };
  }, 5_000);
}

async function stopFrameSampler(
  sampler: Awaited<ReturnType<typeof startFrameSampler>>,
) {
  const samples = (await sampler.evaluate((watch) =>
    watch.read(),
  )) as FrameSample[];
  const widthRuns = await sampler.evaluate((watch) => watch.widthRuns());
  await sampler.evaluate((watch) => watch.stop());
  await sampler.dispose();
  return Object.assign(samples, { widthRuns });
}

/** Samples frames from the first click through the end of the transition. */
async function sampleThrough(page: Page, action: () => Promise<void>) {
  const sampler = await startFrameSampler(page);
  let failure: unknown = null;
  try {
    await action();
  } catch (error) {
    failure = error;
  }
  await page.waitForTimeout(500);
  const samples = await stopFrameSampler(sampler);
  if (failure) throw failure;
  return samples;
}

function assertAnchored(samples: FrameSample[], restingBottom: number) {
  const mounted = samples.filter((sample) => sample.mounted);
  expect(mounted.length, "The action stays mounted").toBeGreaterThan(0);
  // Every frame keeps the same distance from the bottom edge, so the button
  // never rides up inside an empty table and then drops back down.
  expect(
    mounted.filter((sample) => Math.abs(sample.bottom - restingBottom) > 4),
  ).toEqual([]);
  // A route transition may briefly nest the slot in the page frame, but it
  // must never become a child of the empty register's own card.
  expect(mounted.filter((sample) => sample.insideEmpty)).toEqual([]);
}

async function openDrawerLink(page: Page, name: string) {
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  await page
    .getByRole("link", { name, exact: true })
    .filter({ visible: true })
    .click();
}

/** Grows the scroller past the fold threshold, shrinking the window if needed. */
async function ensureScrollable(page: Page) {
  const scroll = page.locator(SCROLL_CONTAINER).first();
  const overflow = () =>
    scroll.evaluate((element) => element.scrollHeight - element.clientHeight);
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("The primary action test needs a viewport.");
  let measured = await overflow();
  for (const height of [640, 560, 480, 420]) {
    if (measured > 200) break;
    await page.setViewportSize({ width: viewport.width, height });
    await page.waitForTimeout(80);
    measured = await overflow();
  }
  expect(
    measured,
    "The register scrolls far enough to fold the action",
  ).toBeGreaterThan(200);
}

/** Scrolls in small steps so each one dispatches its own scroll event. */
async function scrollSteps(page: Page, from: number, to: number, step: number) {
  const scroll = page.locator(SCROLL_CONTAINER).first();
  const direction = to > from ? 1 : -1;
  let top = from;
  for (;;) {
    top = direction > 0 ? Math.min(top + step, to) : Math.max(top - step, to);
    await scroll.evaluate((element, value) => {
      element.scrollTop = value;
    }, top);
    await page.waitForTimeout(24);
    if (top === to) break;
  }
}

/** Empty first page of a register list, in the shape the client reads. */
const emptyChallanPage = {
  records: [],
  next: null,
  summary: { total: 0, count: 0, totalRows: 0, totalNetKg: 0 },
};

/**
 * Stages the challan register as empty. The demo seeds challan records, so
 * the list read is answered with no records; sub-resources such as stock and
 * series settings still reach the demo API.
 */
async function mockEmptyRegister(page: Page, pathname: "/api/challans") {
  await page.route(
    (url) => url.pathname === pathname,
    (route) => route.fulfill({ json: emptyChallanPage }),
  );
}

test("empty registers keep their create actions accessible", async ({
  page,
}) => {
  const emptyOrdersRows = {
    rows: [],
    next: null,
    summary: {
      total: 0,
      count: 0,
      toSendCount: 0,
      activeCount: 0,
      openTotal: 0,
      atWorkerCount: 0,
      readyCount: 0,
      finishedCount: 0,
      cancelledCount: 0,
    },
  };
  await page.route(
    (url) => url.pathname === "/api/orders/rows",
    (route) => route.fulfill({ json: emptyOrdersRows }),
  );
  await mockEmptyRegister(page, "/api/challans");
  const registers = [
    { path: "/challans", title: "Challans", empty: "No challans yet" },
    { path: "/orders", title: "Orders", empty: "No orders yet" },
  ];
  for (const register of registers) {
    await page.goto(register.path);
    const empty = page.locator('[data-slot="empty"]').filter({ visible: true });
    await expect(empty).toHaveCount(1);
    await expect(
      empty.getByText(register.empty, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: register.title,
        exact: true,
        level: 1,
      }),
    ).toBeVisible();
    if (register.path === "/challans") {
      await expect(empty.getByRole("button")).toHaveCount(0);
    } else {
      await expect(
        empty.getByRole("button", { name: "New order", exact: true }),
      ).toBeVisible();
    }
    await expect(visiblePrimaryAction(page)).toHaveCount(1);
  }
});

test.describe("phone floating primary action", () => {
  test.use({ reducedMotion: "no-preference" });

  test("a route change never parks the floating action inside an empty register", async ({
    page,
  }) => {
    test.skip(!phoneLayout(page), "Phone layout only");
    // Orders keeps its demo rows; Challans is staged empty because the demo
    // seeds challan records.
    await mockEmptyRegister(page, "/api/challans");
    await page.goto("/orders");
    await expect(
      page
        .locator(".order-row-card, .receipt-card:not(.register-loading-card)")
        .first(),
    ).toBeVisible();
    const resting = await settledFloatingState(page);
    expect(resting.visible).toBe(true);
    const before = await placement(page);
    // The closing slide of the page column must never become the action's
    // containing block: the slot lives beside the column, not inside it.
    expect(before?.insideShellColumn).toBe(false);
    expect(before?.insideShellBody).toBe(true);
    expect(before?.portaledIntoSlot).toBe(true);
    expect(before?.insideScroll).toBe(false);
    expect(before?.insidePageFrame).toBe(false);
    expect(before?.insideEmpty).toBe(false);

    // The destination register is an empty table.
    const challans = await sampleThrough(page, async () => {
      await openDrawerLink(page, "Challans");
      await expect(
        page.getByText("No challans yet", { exact: true }),
      ).toBeVisible();
    });
    assertAnchored(challans, resting.bottom);

    const empty = page.locator('[data-slot="empty"]').filter({ visible: true });
    await expect(empty).toHaveCount(1);
    await expect(empty.getByRole("button")).toHaveCount(0);
    await expect(visiblePrimaryAction(page)).toHaveCount(1);
    expect(await placement(page)).toMatchObject({
      insideShellBody: true,
      insideShellColumn: false,
      insideScroll: false,
      insidePageFrame: false,
    });
  });

  test("a downward scroll folds the action without a wrap jump or an idle bounce", async ({
    page,
  }) => {
    test.skip(!phoneLayout(page), "Phone layout only");
    await page.goto("/orders");
    await expect(
      page
        .locator(".order-row-card, .receipt-card:not(.register-loading-card)")
        .first(),
    ).toBeVisible();
    await ensureScrollable(page);

    const expanded = await settledFloatingState(page);
    expect(expanded.visible).toBe(true);
    expect(expanded.width).toBeGreaterThan(expanded.height);
    // One floating-control family: the action is the same 44px box as the
    // bottom-left search circle, on the same bottom edge.
    expect(expanded.height).toBeCloseTo(44, 0);
    expect(expanded.height).toBeGreaterThanOrEqual(44);
    const searchCircle = page.locator(".mobile-search-circle");
    const circleBox = await searchCircle.boundingBox();
    if (!circleBox) throw new Error("Missing the bottom search circle");
    expect(circleBox.height).toBeCloseTo(expanded.height, 0);
    // `bottom` is a distance from the viewport's lower edge, so the circle is
    // measured the same way: one line, to the half pixel.
    const circleInset = await searchCircle.evaluate(
      (element) => window.innerHeight - element.getBoundingClientRect().bottom,
    );
    expect(Math.abs(circleInset - expanded.bottom)).toBeLessThanOrEqual(0.5);
    await expect(visiblePrimaryAction(page).first()).toHaveAttribute(
      "data-fab-measured",
      "true",
    );

    // The fold CSS reaches the action through its own slot, so the action has
    // to be portaled into that slot as a direct child.
    expect((await placement(page))?.portaledIntoSlot).toBe(true);

    const sampler = await startFrameSampler(page);
    await scrollSteps(page, 0, 160, 40);
    // The fold is the action's own state and lives on its own slot, so a
    // direction change mid-scroll restyles the action and nothing else.
    const foldHost = page.locator(".mobile-primary-action-host").first();
    await expect(foldHost).toHaveAttribute("data-scroll-direction", "down");
    await expect
      .poll(async () => {
        const state = await floatingState(page);
        return Math.abs(state.width - state.height);
      })
      .toBeLessThanOrEqual(1.5);
    const samples = await stopFrameSampler(sampler);

    // The fold is horizontal only: a wrapping label would change the height.
    const heights = samples
      .filter((sample) => sample.mounted)
      .map((sample) => sample.height);
    expect(heights.length).toBeGreaterThan(1);
    expect(
      heights.filter((height) => Math.abs(height - expanded.height) > 2),
    ).toEqual([]);

    // Folded means an exact circle that is still anchored to the same corner.
    const folded = await floatingState(page);
    expect(Math.abs(folded.width - folded.height)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(folded.bottom - expanded.bottom)).toBeLessThanOrEqual(2);
    expect(Math.abs(folded.right - expanded.right)).toBeLessThanOrEqual(2);

    // Folding must interpolate smoothly rather than snapping in one frame.
    const collapseIntermediate = samples.filter(
      (sample) =>
        sample.mounted &&
        sample.width > folded.width + 6 &&
        sample.width < expanded.width - 6,
    );
    expect(collapseIntermediate.length + samples.widthRuns).toBeGreaterThan(0);

    // A pause mid-page keeps the folded shape: no idle timer reopens it.
    await page.waitForTimeout(450);
    await expect(foldHost).toHaveAttribute("data-scroll-direction", "down");
    const paused = await floatingState(page);
    expect(Math.abs(paused.width - paused.height)).toBeLessThanOrEqual(1.5);

    // A deliberate upward scroll smoothly unfolds the labelled capsule again.
    const expandSampler = await startFrameSampler(page);
    await scrollSteps(page, 160, 40, 40);
    await expect(foldHost).not.toHaveAttribute("data-scroll-direction", "down");
    await expect
      .poll(async () => {
        const state = await floatingState(page);
        return Math.abs(state.width - expanded.width);
      })
      .toBeLessThanOrEqual(2);
    const expandSamples = await stopFrameSampler(expandSampler);
    const expandMounted = expandSamples.filter((sample) => sample.mounted);
    expect(
      expandMounted.filter(
        (sample) => Math.abs(sample.height - expanded.height) > 2,
      ),
    ).toEqual([]);
    const expandIntermediate = expandMounted.filter(
      (sample) =>
        sample.width > folded.width + 6 && sample.width < expanded.width - 6,
    );
    expect(expandIntermediate.length + expandSamples.widthRuns).toBeGreaterThan(
      0,
    );
    const labelDelay = await visiblePrimaryAction(page)
      .locator("span")
      .evaluate((element) =>
        parseFloat(window.getComputedStyle(element).transitionDelay),
      );
    expect(labelDelay).toBeGreaterThan(0);

    // Keyboard focus unfolds it even while the page stays scrolled down.
    await scrollSteps(page, 40, 160, 40);
    await expect(foldHost).toHaveAttribute("data-scroll-direction", "down");
    await page.keyboard.press("Tab");
    await page
      .locator(".page-primary-action")
      .first()
      .evaluate((element) => (element as HTMLElement).focus());
    await expect
      .poll(async () => {
        const state = await floatingState(page);
        return state.width - state.height;
      })
      .toBeGreaterThan(20);
  });

  test("a route change clears the fold the last page left on the action slot", async ({
    page,
  }) => {
    test.skip(!phoneLayout(page), "Phone layout only");
    // Orders keeps its demo rows; Challans is staged empty because the demo
    // seeds challan records and this test needs a register with no rows.
    await mockEmptyRegister(page, "/api/challans");
    await page.goto("/orders");
    await expect(
      page
        .locator(".order-row-card, .receipt-card:not(.register-loading-card)")
        .first(),
    ).toBeVisible();
    await ensureScrollable(page);
    await settledFloatingState(page);
    const foldHost = page.locator(".mobile-primary-action-host").first();
    await scrollSteps(page, 0, 160, 40);
    await expect(foldHost).toHaveAttribute("data-scroll-direction", "down");

    // Challans has no rows, so the new page cannot scroll: the circle the
    // last page folded must not survive the swap.
    await openDrawerLink(page, "Challans");
    await expect(
      page.getByText("No challans yet", { exact: true }),
    ).toBeVisible();
    await expect(foldHost).not.toHaveAttribute("data-scroll-direction", "down");
    const reset = await settledFloatingState(page);
    await expectRestingAction(page, reset, "New challan");

    // A route change re-runs the fold effect, so the next page's own action
    // must still fold.
    await openDrawerLink(page, "Orders");
    await expect(
      page
        .locator(".order-row-card, .receipt-card:not(.register-loading-card)")
        .first(),
    ).toBeVisible();
    await ensureScrollable(page);
    await settledFloatingState(page);
    await scrollSteps(page, 0, 0, 40);
    await scrollSteps(page, 0, 160, 40);
    await expect(foldHost).toHaveAttribute("data-scroll-direction", "down");
  });

  // Reduced motion removes the transition, never the fold (design.md Section
  // 3.2). This block states the preference the rest of the suite disables, so
  // the folded state is pinned where it used to be skipped.
  test.describe("under reduced motion", () => {
    test.use({ reducedMotion: "reduce" });

    test("a downward scroll folds the action at once and an upward move brings the capsule back", async ({
      page,
    }) => {
      test.skip(!phoneLayout(page), "Phone layout only");
      await page.goto("/orders");
      await expect(
        page
          .locator(".order-row-card, .receipt-card:not(.register-loading-card)")
          .first(),
      ).toBeVisible();
      await ensureScrollable(page);
      const capsule = await settledFloatingState(page);
      expect(capsule.visible).toBe(true);
      expect(capsule.width).toBeGreaterThan(capsule.height + 20);
      // The folded box is one `--control-h` square, resolved from the token so
      // the check follows the text size setting instead of a literal.
      const controlH = await page.evaluate(() => {
        const probe = document.createElement("div");
        probe.style.height = "var(--control-h)";
        probe.style.position = "absolute";
        probe.style.visibility = "hidden";
        document.body.append(probe);
        const height = probe.getBoundingClientRect().height;
        probe.remove();
        return height;
      });
      expect(controlH).toBeCloseTo(44, 0);
      const foldHost = page.locator(".mobile-primary-action-host").first();
      await expect(foldHost).not.toHaveAttribute(
        "data-scroll-direction",
        "down",
      );

      // Down: the state lands on the scroll move and the width is the control
      // height with no transition left to run.
      await scrollSteps(page, 0, 400, 40);
      await expect(foldHost).toHaveAttribute("data-scroll-direction", "down");
      const folded = await floatingState(page);
      expect(Math.abs(folded.width - controlH)).toBeLessThanOrEqual(1);
      expect(Math.abs(folded.height - controlH)).toBeLessThanOrEqual(1);
      expect(
        await visiblePrimaryAction(page)
          .first()
          .evaluate((element) => element.getAnimations().length),
      ).toBe(0);
      // The label leaves on the same frame, so the circle never shows a cut
      // word.
      await expect(
        visiblePrimaryAction(page).first().locator("span"),
      ).toHaveCSS("opacity", "0");

      // Up: the same move unfolds it and the labelled capsule is back.
      await scrollSteps(page, 400, 40, 40);
      await expect(foldHost).not.toHaveAttribute(
        "data-scroll-direction",
        "down",
      );
      await expect
        .poll(async () => {
          const state = await floatingState(page);
          return state.width - state.height;
        })
        .toBeGreaterThan(20);
      const restored = await floatingState(page);
      expect(Math.abs(restored.width - capsule.width)).toBeLessThanOrEqual(2);
      expect(Math.abs(restored.height - capsule.height)).toBeLessThanOrEqual(1);
    });
  });

  test("the bottom-left circle pair and the action share one line at 390px and 320px", async ({
    page,
  }) => {
    test.skip(!phoneLayout(page), "Phone layout only");
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/orders");
      await settledFloatingState(page);
      const filterCircle = page.locator(
        ".mobile-filter-action-host .mobile-filter-circle",
      );
      await expect(filterCircle).toBeVisible();
      const circle = await page.locator(".mobile-search-circle").boundingBox();
      const filter = await filterCircle.boundingBox();
      const action = await visiblePrimaryAction(page).boundingBox();
      if (!circle || !filter || !action)
        throw new Error("Missing bottom-line controls");
      expect(circle.width).toBeCloseTo(44, 0);
      expect(circle.height).toBeCloseTo(44, 0);
      expect(filter.width).toBeCloseTo(circle.width, 0);
      expect(filter.height).toBeCloseTo(circle.height, 0);
      // One centre line for the whole bottom cluster, and no overlap: the two
      // left circles own the start corner side by side and the action keeps
      // the end one.
      expect(
        Math.abs(circle.y + circle.height / 2 - (action.y + action.height / 2)),
      ).toBeLessThanOrEqual(2);
      expect(
        Math.abs(filter.y + filter.height / 2 - (circle.y + circle.height / 2)),
      ).toBeLessThanOrEqual(2);
      expect(circle.x + circle.width).toBeLessThanOrEqual(filter.x);
      expect(filter.x + filter.width).toBeLessThanOrEqual(action.x);
      expect(action.x + action.width).toBeLessThanOrEqual(width);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
  });

  test("short pages stay calm and work pages plus Search step the action aside", async ({
    page,
  }) => {
    test.skip(!phoneLayout(page), "Phone layout only");
    // Challans is staged empty because the demo seeds challan records.
    await mockEmptyRegister(page, "/api/challans");
    await page.goto("/challans");
    await expect(
      page.getByText("No challans yet", { exact: true }),
    ).toBeVisible();
    const resting = await settledFloatingState(page);
    expect(resting.visible).toBe(true);
    // A page that cannot scroll keeps the labelled capsule, or the 44px icon
    // circle at 320px where the three bottom circles leave 126px.
    await expectRestingAction(page, resting, "New challan");
    await expect(
      page.locator(".mobile-primary-action-host").first(),
    ).not.toHaveAttribute("data-scroll-direction", "down");

    await page
      .getByRole("button", { name: "New challan", exact: true })
      .click();
    const form = page.locator('[data-work-page="challan-form"]');
    await expect(form).toBeVisible();
    // The form owns the screen, so the floating action steps aside at once,
    // and the register behind it gives up its Filter / Sort circle.
    await expect
      .poll(async () => (await floatingState(page)).blocked)
      .toBe(true);
    await expect(page.locator(".mobile-filter-circle")).toHaveCount(0);

    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(form).toBeHidden();
    await expect
      .poll(async () => (await floatingState(page)).visible)
      .toBe(true);
    const restored = await floatingState(page);
    expect(Math.abs(restored.bottom - resting.bottom)).toBeLessThanOrEqual(4);
    expect(Math.abs(restored.right - resting.right)).toBeLessThanOrEqual(4);

    // Search takes over the phone's bottom edge and the floating action steps
    // back: whole-app search owns the bottom-left circle's own slot, and the
    // register's Filter / Sort circle hands over its slot the same way. The
    // empty register's circle rests disabled, so only the occlusion is read
    // here, never its resting opacity.
    const circle = page.locator(".mobile-search-circle");
    const filterCircle = page.locator(
      ".mobile-filter-action-host .mobile-filter-circle",
    );
    await expect(circle).toHaveAttribute("aria-label", "Search");
    await expect(filterCircle).toBeVisible();
    await circle.click();
    await expect(page.getByRole("combobox", { name: "Search" })).toBeVisible();
    await expect
      .poll(async () => (await floatingState(page)).blocked)
      .toBe(true);
    await expect(circle).toHaveCSS("opacity", "0");
    await expect(filterCircle).toHaveCSS("opacity", "0");
    await page.getByRole("button", { name: "Close search" }).click();
    await expect(page.getByRole("combobox", { name: "Search" })).toBeHidden();
    await expect
      .poll(async () => (await floatingState(page)).visible)
      .toBe(true);
    await expect(circle).toHaveCSS("opacity", "1");
    await expect(filterCircle).not.toHaveCSS("opacity", "0");
    expect(await placement(page)).toMatchObject({
      insideScroll: false,
      insidePageFrame: false,
    });
  });

  test("wide layouts keep the action in the page header and support N", async ({
    page,
  }) => {
    test.skip(phoneLayout(page), "Wide layout only");
    await page.goto("/challans");
    const create = page.getByRole("button", {
      name: "New challan",
      exact: true,
    });
    await expect(create).toBeVisible();
    // One tooltip system in the shell: the shortcut rides the styled label,
    // never the browser's own bubble.
    await expect(create).not.toHaveAttribute("title");
    await create.hover();
    await expect(page.locator(".ui-tooltip")).toHaveText("New challan (N)");
    await page.mouse.move(0, 0);
    await expect(page.locator(".ui-tooltip")).toHaveCount(0);
    const placed = await placement(page);
    expect(placed?.inPageHeader).toBe(true);
    expect(placed?.insideEmpty).toBe(false);
    expect(["fixed", "absolute", "sticky"]).not.toContain(placed?.position);
    await expect(visiblePrimaryAction(page)).toHaveCount(1);

    // The active work tab already names the page, so the wide top-level title
    // is a 1px screen-reader label on the header's start corner. The action
    // keeps the header's inline end and centre line instead of the heading's.
    const boxes = await headerBoxes(page);
    if (!boxes) throw new Error("The header, its action and its title mount");
    const { action, header, title } = boxes;
    expect(title.width).toBeLessThanOrEqual(1);
    expect(title.height).toBeLessThanOrEqual(1);
    expect(
      Math.abs(action.x + action.width - (header.x + header.width)),
      "the action keeps the header's inline end",
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(action.y + action.height / 2 - (header.y + header.height / 2)),
      "the action keeps the header's centre line",
    ).toBeLessThanOrEqual(2);
    expect(action.x).toBeGreaterThan(title.x + title.width);

    // N is ignored while an input has focus or modifiers are held. An empty
    // register hides its search, so the keyboard checks use Orders.
    await page.goto("/orders");
    await expect(
      page.getByRole("button", { name: "New order", exact: true }),
    ).toBeVisible();
    const form = page.locator('[data-work-page="order-form"]');
    const search = page.getByRole("searchbox", { name: "Search order rows" });
    await search.focus();
    await page.keyboard.press("n");
    await expect(form).toHaveCount(0);
    await search.blur();
    await page.keyboard.press("Shift+N");
    await expect(form).toHaveCount(0);

    // Unmodified N triggers the primary action and does not re-trigger on a work page.
    await page.keyboard.press("n");
    await expect(form).toBeVisible();
    await page.keyboard.press("n");
    await expect(form).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(form).toBeHidden();
  });
});
