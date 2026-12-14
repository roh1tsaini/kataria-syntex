import { expect, test, type Page } from "@playwright/test";

/**
 * A resize across 768px while a save is pending.
 *
 * `useFormFactor` holds its presentation swap until an unresolved save
 * settles, so the shell keeps its save controller. The CSS never waits:
 * `@media (width < 768px)` re-anchors `.ui-form-dialog` and `.ui-alert-dialog`
 * at the bottom edge on the first frame. These checks capture the real exit
 * and enter transitions in the commit that starts them, so the travel below is
 * read at an exact point of real motion whatever frame the runner samples: a
 * held marker would slide a centered wide dialog up from below, or drop the
 * travel from an island the CSS has already re-anchored.
 * The field action sheet stays at the bottom at every width, so it must keep
 * its travel on a wide layout too.
 */

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1200, height: 900 };

const SURFACE = {
  sheet: '[data-slot="field-action-sheet-content"]',
  form: '[data-slot="dialog-content"]',
  alert: '[data-slot="alert-dialog-content"]',
} as const;
const SCRIM = {
  sheet: '[data-slot="field-action-sheet-overlay"]',
  form: '[data-slot="dialog-overlay"]',
  alert: '[data-slot="alert-dialog-overlay"]',
} as const;

type Kind = keyof typeof SURFACE;

/**
 * The wide exit each popup family takes, as `design.md` Section 3.2 states it.
 * A wide form dialog and a wide alert dialog are both centered cards, so both
 * settle on one 6px lift from a 0.96 scale over 200ms and leave in 130ms. A
 * phone island is neither: it states its own sheet motion below.
 */
const WIDE_EXIT = {
  form: { translateY: 6, scale: 0.96, surfaceDurations: [130, 130] },
  alert: { translateY: 6, scale: 0.96, surfaceDurations: [130, 130] },
} as const;

type Frame = {
  top: number;
  bottom: number;
  centerY: number;
  opacity: number;
  /** Matrix scale (m11). */
  scale: number;
  /** Matrix vertical offset (m42). */
  translateY: number;
  viewportHeight: number;
  surfaceDurations: number[];
  scrimDurations: number[];
};

const round = (value: number) => Math.round(value * 10) / 10;

async function open(page: Page, kind: Kind) {
  await page.goto(`/tests/ui/fixtures/overlays.html?kind=${kind}`);
  await page.getByTestId("toggle").click();
  await expect(page.locator(SURFACE[kind])).toBeVisible();
  await page.waitForTimeout(400);
}

/** The shared markers the sheet stylesheet reads. */
function markers(page: Page) {
  return page.evaluate(() => ({
    surfaces: document.querySelectorAll("[data-sheet-surface]").length,
    scrims: document.querySelectorAll("[data-sheet-scrim]").length,
  }));
}

/**
 * Waits for the popup's painted box to hold still.
 *
 * A resize across the breakpoint eases the popup's `translate` from one
 * layout's resting place to the other's, so the frames right after it still
 * paint the old side's box. Reading the box is what resolves that style
 * change, so the transition it starts is already running when the animations
 * are read below. A box that repeats across a frame with nothing running is
 * the resting one.
 */
async function waitForRest(page: Page, kind: Kind) {
  await page.evaluate(
    async ({ surfaceSelector, scrimSelector }) => {
      const frame = () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const boxOf = (element: Element) => {
        const box = element.getBoundingClientRect();
        return [box.top, box.bottom, box.left, box.right].join(",");
      };
      const deadline = performance.now() + 5_000;
      let previous = "";
      while (performance.now() < deadline) {
        await frame();
        // A held presentation swap replaces the popup, so re-query each frame.
        const element = document.querySelector<HTMLElement>(surfaceSelector);
        if (!element) throw new Error("The popup left before it rested.");
        const box = boxOf(element);
        const scrim = document.querySelector<HTMLElement>(scrimSelector);
        const running = [
          ...element.getAnimations(),
          ...(scrim?.getAnimations() ?? []),
        ].filter((animation) => animation.playState === "running");
        if (box === previous && running.length === 0) return;
        previous = box;
      }
      throw new Error("The popup never came to rest.");
    },
    { surfaceSelector: SURFACE[kind], scrimSelector: SCRIM[kind] },
  );
}

/** Where the open popup rests, once every transition has finished. */
async function resting(page: Page, kind: Kind): Promise<Frame> {
  await waitForRest(page, kind);
  return page.locator(SURFACE[kind]).evaluate((element) => {
    const box = element.getBoundingClientRect();
    const styles = getComputedStyle(element);
    const matrix =
      styles.transform === "none"
        ? new DOMMatrixReadOnly()
        : new DOMMatrixReadOnly(styles.transform);
    return {
      top: Math.round(box.top * 10) / 10,
      bottom: Math.round(box.bottom * 10) / 10,
      centerY: Math.round((box.top + box.height / 2) * 10) / 10,
      opacity: Number(styles.opacity),
      scale: matrix.a,
      translateY: matrix.f,
      viewportHeight: window.innerHeight,
      surfaceDurations: [],
      scrimDurations: [],
    };
  });
}

/**
 * Arms the pending save the real forms arm. The fixture's button sits behind
 * the scrim, so the click goes through the element directly.
 */
async function holdPendingSave(page: Page) {
  await page.evaluate(() =>
    document
      .querySelector<HTMLButtonElement>('[data-testid="hold-pending-save"]')
      ?.click(),
  );
  await expect(page.getByTestId("hold-pending-save")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
}

/**
 * Which side the form island's close button uses. It only moves with the held
 * presentation, so it says whether `useFormFactor` is still holding phone.
 */
function closeSide(page: Page) {
  return page
    .locator('[data-slot="dialog-content"] [data-slot="dialog-close"]')
    .first()
    .evaluate((element) => {
      const popup = element.closest('[data-slot="dialog-content"]');
      if (!popup) throw new Error("The close button is outside the popup.");
      const box = element.getBoundingClientRect();
      const frame = popup.getBoundingClientRect();
      return box.left - frame.left < frame.width / 2 ? "start" : "end";
    });
}

/**
 * Reads the popup at the end of the exit its close starts.
 *
 * The close commit and the transitions it starts land in one microtask, so the
 * exit is taken there, ahead of any frame. Polling frames instead races the
 * exit: one slow frame outlasts the whole short exit and leaves the same
 * transitions finished before the next read, and `getAnimations()` then answers
 * nothing beside a popup that is already gone. That reads like a missing exit
 * but is only a lost sample, so the transitions are paused and stepped to their
 * own end in that task and the end reads from them, whatever the frame pacing.
 */
async function exitEnd(page: Page, kind: Kind): Promise<Frame> {
  return page.evaluate(
    async ({ surfaceSelector, scrimSelector }) => {
      const roundTo = (value: number) => Math.round(value * 10) / 10;
      const toggle = document.querySelector<HTMLButtonElement>(
        '[data-testid="toggle"]',
      );
      if (!toggle) throw new Error("The fixture has no toggle.");

      type Exit = {
        element: HTMLElement;
        surfaceAnimations: Animation[];
        scrimAnimations: Animation[];
      };
      const taken = new Promise<Exit | null>((resolve) => {
        let deadline = 0;
        const observer = new MutationObserver(() => {
          const element = document.querySelector<HTMLElement>(surfaceSelector);
          if (!element?.hasAttribute("data-ending-style")) return;
          const scrim = document.querySelector<HTMLElement>(scrimSelector);
          const surfaceAnimations = element.getAnimations();
          const scrimAnimations = scrim?.getAnimations() ?? [];
          observer.disconnect();
          clearTimeout(deadline);
          // Pause before a frame can run the exit, so its end stays readable.
          for (const animation of [...surfaceAnimations, ...scrimAnimations]) {
            animation.pause();
          }
          resolve({ element, surfaceAnimations, scrimAnimations });
        });
        observer.observe(document.documentElement, {
          attributes: true,
          subtree: true,
          attributeFilter: ["data-ending-style"],
        });
        deadline = window.setTimeout(() => {
          observer.disconnect();
          resolve(null);
        }, 5_000);
      });

      toggle.click();
      const exit = await taken;
      if (!exit) throw new Error("The popup never started leaving.");

      const { element, surfaceAnimations, scrimAnimations } = exit;
      const allAnimations = [...surfaceAnimations, ...scrimAnimations];
      // Step the paused exit to its own end: this is the frame the checks read.
      for (const animation of allAnimations) {
        const end = animation.effect?.getComputedTiming().endTime;
        if (typeof end === "number") animation.currentTime = end;
      }

      const styles = getComputedStyle(element);
      const matrix =
        styles.transform === "none"
          ? new DOMMatrixReadOnly()
          : new DOMMatrixReadOnly(styles.transform);
      const box = element.getBoundingClientRect();
      const duration = (animation: Animation) => {
        const active = animation.effect?.getComputedTiming().activeDuration;
        return typeof active === "number" ? Math.round(active) : 0;
      };
      const frame = {
        top: roundTo(box.top),
        bottom: roundTo(box.bottom),
        centerY: roundTo(box.top + box.height / 2),
        opacity: Number(styles.opacity),
        scale: matrix.a,
        translateY: matrix.f,
        viewportHeight: window.innerHeight,
        surfaceDurations: surfaceAnimations.map(duration).sort((a, b) => a - b),
        scrimDurations: scrimAnimations.map(duration).sort((a, b) => a - b),
      };
      // Let the exit finish so the portal unmounts for the next open.
      for (const animation of allAnimations) animation.play();
      return frame;
    },
    { surfaceSelector: SURFACE[kind], scrimSelector: SCRIM[kind] },
  );
}

/**
 * Reads the popup at the start of the enter it is starting now.
 *
 * Base UI mounts the popup with `data-starting-style` and drops it a frame
 * later, which is the style change the enter transitions start from. Taking
 * them in that microtask holds the first frame of the enter, so the sample does
 * not depend on a frame landing inside the 220ms travel.
 */
async function enterStart(page: Page, kind: Kind): Promise<Frame> {
  return page.evaluate(
    async ({ surfaceSelector, scrimSelector }) => {
      const roundTo = (value: number) => Math.round(value * 10) / 10;
      const toggle = document.querySelector<HTMLButtonElement>(
        '[data-testid="toggle"]',
      );
      if (!toggle) throw new Error("The fixture has no toggle.");

      type Enter = {
        element: HTMLElement;
        surfaceAnimations: Animation[];
        scrimAnimations: Animation[];
      };
      const taken = new Promise<Enter | null>((resolve) => {
        let deadline = 0;
        const observer = new MutationObserver(() => {
          const element = document.querySelector<HTMLElement>(surfaceSelector);
          // The mount itself sets the attribute; the removal starts the enter.
          if (!element || element.hasAttribute("data-starting-style")) return;
          const scrim = document.querySelector<HTMLElement>(scrimSelector);
          const surfaceAnimations = element.getAnimations();
          const scrimAnimations = scrim?.getAnimations() ?? [];
          observer.disconnect();
          clearTimeout(deadline);
          for (const animation of [...surfaceAnimations, ...scrimAnimations]) {
            animation.pause();
          }
          resolve({ element, surfaceAnimations, scrimAnimations });
        });
        observer.observe(document.documentElement, {
          attributes: true,
          subtree: true,
          attributeFilter: ["data-starting-style"],
        });
        deadline = window.setTimeout(() => {
          observer.disconnect();
          resolve(null);
        }, 5_000);
      });

      toggle.click();
      const enter = await taken;
      if (!enter) throw new Error("The popup never started entering.");

      const { element, surfaceAnimations, scrimAnimations } = enter;
      const allAnimations = [...surfaceAnimations, ...scrimAnimations];
      // Hold the enter at its own start: this is the frame the checks read.
      for (const animation of allAnimations) animation.currentTime = 0;

      const styles = getComputedStyle(element);
      const matrix =
        styles.transform === "none"
          ? new DOMMatrixReadOnly()
          : new DOMMatrixReadOnly(styles.transform);
      const box = element.getBoundingClientRect();
      const duration = (animation: Animation) => {
        const active = animation.effect?.getComputedTiming().activeDuration;
        return typeof active === "number" ? Math.round(active) : 0;
      };
      const frame = {
        top: roundTo(box.top),
        bottom: roundTo(box.bottom),
        centerY: roundTo(box.top + box.height / 2),
        opacity: Number(styles.opacity),
        scale: matrix.a,
        translateY: matrix.f,
        viewportHeight: window.innerHeight,
        surfaceDurations: surfaceAnimations.map(duration).sort((a, b) => a - b),
        scrimDurations: scrimAnimations.map(duration).sort((a, b) => a - b),
      };
      for (const animation of allAnimations) animation.play();
      return frame;
    },
    { surfaceSelector: SURFACE[kind], scrimSelector: SCRIM[kind] },
  );
}

test.use({ reducedMotion: "no-preference" });

test.describe("sheet motion across a resize during a pending save", () => {
  test.skip(
    ({ isMobile }) => Boolean(isMobile),
    "One window resizes across the breakpoint in both directions",
  );

  for (const kind of ["form", "alert"] as const) {
    test(`${kind}: a pending save drops the island travel when the CSS centers it`, async ({
      page,
    }) => {
      await page.setViewportSize(PHONE);
      await open(page, kind);
      expect(await markers(page)).toEqual({ surfaces: 1, scrims: 1 });
      const phoneRest = await resting(page, kind);
      expect(phoneRest.bottom).toBeGreaterThan(phoneRest.viewportHeight - 24);
      expect(phoneRest.top).toBeGreaterThan(phoneRest.viewportHeight / 2);

      await holdPendingSave(page);
      if (kind === "form") {
        // The held presentation keeps the island chrome (the close button
        // stays at the island's start edge), while the wide layout paints.
        expect(await closeSide(page)).toBe("start");
      }

      await page.setViewportSize(WIDE);
      await expect
        .poll(() => markers(page))
        .toEqual({ surfaces: 0, scrims: 0 });
      const wideRest = await resting(page, kind);
      expect(wideRest.bottom).toBeLessThan(wideRest.viewportHeight);
      expect(
        Math.abs(wideRest.centerY - wideRest.viewportHeight / 2),
      ).toBeLessThan(60);
      if (kind === "form") expect(await closeSide(page)).toBe("start");

      // The wide popup keeps its own short rise and slight scale, never a
      // full-height slide from below, and both families take the one wide
      // dialog step design.md Section 3.2 states.
      const wideExit = WIDE_EXIT[kind];
      const exit = await exitEnd(page, kind);
      expect(exit.translateY).toBeCloseTo(wideExit.translateY, 1);
      expect(exit.scale).toBeCloseTo(wideExit.scale, 2);
      expect(exit.top).toBeLessThan(exit.viewportHeight);
      expect(exit.surfaceDurations).toEqual([...wideExit.surfaceDurations]);
      expect(exit.scrimDurations).toEqual([120]);
    });

    test(`${kind}: a pending save keeps the island travel when the CSS anchors it`, async ({
      page,
    }) => {
      await page.setViewportSize(WIDE);
      await open(page, kind);
      expect(await markers(page)).toEqual({ surfaces: 0, scrims: 0 });

      await holdPendingSave(page);
      await page.setViewportSize(PHONE);
      await expect
        .poll(() => markers(page))
        .toEqual({ surfaces: 1, scrims: 1 });
      const phoneRest = await resting(page, kind);
      expect(phoneRest.bottom).toBeGreaterThan(phoneRest.viewportHeight - 24);
      expect(phoneRest.top).toBeGreaterThan(phoneRest.viewportHeight / 2);

      // Close, then reopen on the phone layout while the held presentation
      // still says wide: the island must enter on the navigation timing from
      // fully below the viewport, not on the wide popup's short rise.
      const exit = await exitEnd(page, kind);
      expect(exit.opacity).toBeLessThan(0.01);
      expect(exit.top).toBeGreaterThanOrEqual(exit.viewportHeight - 0.5);
      expect(exit.scale).toBeCloseTo(1, 2);
      // The island leaves on the sheet's own longer exit, taller than the wide
      // popup's short rise, so it clears the screen before the portal unmounts.
      expect(exit.surfaceDurations).toEqual([170, 170]);
      expect(exit.scrimDurations).toEqual([170]);
      await expect.poll(() => page.locator(SURFACE[kind]).count()).toBe(0);

      const enter = await enterStart(page, kind);
      expect(enter.surfaceDurations).toEqual([220, 220]);
      expect(enter.scrimDurations).toEqual([220]);
      expect(enter.top).toBeGreaterThanOrEqual(enter.viewportHeight - 0.5);
      expect(enter.scale).toBeCloseTo(1, 3);
    });
  }

  test("the field action sheet keeps its travel on a wide layout", async ({
    page,
  }) => {
    await page.setViewportSize(WIDE);
    await open(page, "sheet");
    expect(await markers(page)).toEqual({ surfaces: 1, scrims: 1 });

    // A pending save must not change where an always-bottom surface sits or
    // how it leaves, in either direction of a resize.
    await holdPendingSave(page);
    await page.setViewportSize(PHONE);
    await page.setViewportSize(WIDE);
    await expect.poll(() => markers(page)).toEqual({ surfaces: 1, scrims: 1 });
    const rest = await resting(page, "sheet");
    expect(rest.bottom).toBeGreaterThan(rest.viewportHeight - 24);

    const exit = await exitEnd(page, "sheet");
    expect(exit.top).toBeGreaterThanOrEqual(exit.viewportHeight - 0.5);
    expect(exit.scale).toBeCloseTo(1, 2);
  });
});

test.describe("a register keeps its place across the 768 pixel boundary", () => {
  test.skip(
    ({ isMobile }) => Boolean(isMobile),
    "One window resizes across the breakpoint in both directions",
  );

  test("the scroll offset survives the presentation swap and clamps to the new room", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 767, height: 844 });
    await page.goto("/raw-material");
    await expect(
      page.getByRole("heading", { name: "Raw material", exact: true }),
    ).toBeVisible();
    // The phone column and a wide work tab pane are two different scroll boxes,
    // so this walks the offset across all three states of one window.
    const phone = page.locator(".shell-scroll").first();
    await expect
      .poll(() => phone.evaluate((el) => el.scrollHeight - el.clientHeight))
      .toBeGreaterThan(600);
    const phoneMax = await phone.evaluate(
      (element) => element.scrollHeight - element.clientHeight,
    );
    await phone.evaluate((element) => {
      element.scrollTop = 400;
    });
    await expect.poll(() => phone.evaluate((el) => el.scrollTop)).toBe(400);

    await page.setViewportSize({ width: 768, height: 844 });
    const wide = page.locator(".shell-tab-pane.shell-scroll");
    await expect(wide).toBeVisible();
    await expect
      .poll(() => wide.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    const wideState = await wide.evaluate((element) => ({
      top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
    }));
    // The same page keeps its place, clamped to the room the wide pane has.
    expect(wideState.top).toBe(Math.min(400, wideState.max));
    expect(wideState.max).toBeLessThan(phoneMax);

    await page.setViewportSize({ width: 767, height: 844 });
    await expect(phone).toBeVisible();
    await expect
      .poll(() => phone.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    // Coming back keeps the clamped offset instead of jumping to the top.
    expect(await phone.evaluate((element) => element.scrollTop)).toBe(
      Math.min(wideState.top, phoneMax),
    );
  });
});
