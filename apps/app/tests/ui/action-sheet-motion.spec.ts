import { expect, test, type Page } from "@playwright/test";

/**
 * The shared phone action sheet motion.
 *
 * Every check reads the real CSS transitions the browser created, pauses them
 * and steps them to fixed points, so the geometry, scrim opacity and scrim
 * surface below are measured on painted intermediate frames instead of on the
 * resting styles alone. `[data-sheet-surface]` and `[data-sheet-scrim]` are the
 * shared markers (`sheet-motion.ts`); the rules they read live in
 * `sheet-motion.css`.
 */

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
type Mode = "enter" | "exit";

type TransitionTiming = {
  property: string;
  duration: number;
  easing: string;
};
type Timings = { surface: TransitionTiming[]; scrim: TransitionTiming[] };

type Frame = {
  top: number;
  bottom: number;
  opacity: number;
  /** Matrix scale (m11): the sheet must never scale on its way up. */
  scale: number;
  /** Matrix vertical offset (m42): the distance still below the rest place. */
  translateY: number;
  scrimOpacity: number;
  scrimBlur: string;
  viewportHeight: number;
};

/** The first painted frame of a live reversal. */
type Reversal = Pick<Frame, "top" | "opacity" | "scale">;

const KINDS: readonly Kind[] = ["sheet", "form", "alert"];

/**
 * Opens (or closes) the sheet and pauses its live transitions in the same
 * frame, so no transition can finish before the test reads it. The exit path
 * settles the open sheet first, then starts the real close.
 */
async function beginTransition(
  page: Page,
  kind: Kind,
  mode: Mode,
): Promise<Timings> {
  return page.evaluate(
    async ({ mode, surfaceSelector, scrimSelector }) => {
      const tick = () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      const toggle = document.querySelector<HTMLButtonElement>(
        '[data-testid="toggle"]',
      );
      if (!toggle) throw new Error("The fixture has no toggle.");
      const pause = () => {
        const surface = document.querySelector<HTMLElement>(surfaceSelector);
        if (!surface) return null;
        const scrim = document.querySelector<HTMLElement>(scrimSelector);
        const surfaceAnimations = surface.getAnimations();
        const scrimAnimations = scrim?.getAnimations() ?? [];
        if (!surfaceAnimations.length) return null;
        const timing = (animation: Animation): TransitionTiming => {
          const active = animation.effect?.getComputedTiming().activeDuration;
          return {
            property:
              animation instanceof CSSTransition
                ? animation.transitionProperty
                : animation.id || "other",
            duration: typeof active === "number" ? active : 0,
            easing: String(animation.effect?.getTiming().easing ?? ""),
          };
        };
        for (const animation of [...surfaceAnimations, ...scrimAnimations]) {
          animation.pause();
        }
        return {
          surface: surfaceAnimations.map(timing),
          scrim: scrimAnimations.map(timing),
        };
      };

      if (mode === "enter") {
        toggle.click();
        for (let attempt = 0; attempt < 240; attempt += 1) {
          const timings = pause();
          if (timings) return timings;
          await tick();
        }
        throw new Error("The sheet never started entering.");
      }

      toggle.click();
      let surface: Element | null = null;
      for (let attempt = 0; attempt < 240; attempt += 1) {
        surface = document.querySelector(surfaceSelector);
        if (surface) break;
        await tick();
      }
      if (!surface) throw new Error("The sheet never opened.");
      for (let attempt = 0; attempt < 240; attempt += 1) {
        if (Number(getComputedStyle(surface).opacity) === 1) break;
        await tick();
      }
      await tick();
      toggle.click();
      for (let attempt = 0; attempt < 240; attempt += 1) {
        const closing = document.querySelector(surfaceSelector);
        if (closing?.hasAttribute("data-ending-style")) {
          const timings = pause();
          if (timings) return timings;
        }
        await tick();
      }
      throw new Error("The sheet never started leaving.");
    },
    { mode, surfaceSelector: SURFACE[kind], scrimSelector: SCRIM[kind] },
  );
}

/** Reads one painted frame at a fixed point of each real transition. */
async function measure(
  page: Page,
  kind: Kind,
  fraction: number,
  timings: Timings,
): Promise<Frame> {
  return page.evaluate(
    async ({ fraction, timings, surfaceSelector, scrimSelector }) => {
      const surface = document.querySelector<HTMLElement>(surfaceSelector);
      if (!surface) throw new Error("The sheet is not mounted.");
      const scrim = document.querySelector<HTMLElement>(scrimSelector);
      const step = (animations: Animation[], times: TransitionTiming[]) => {
        animations.forEach((animation, index) => {
          const duration = times[index]?.duration ?? 0;
          animation.currentTime = fraction * duration;
        });
      };
      step(surface.getAnimations(), timings.surface);
      if (scrim) step(scrim.getAnimations(), timings.scrim);
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const box = surface.getBoundingClientRect();
      const styles = getComputedStyle(surface);
      const scrimStyles = scrim ? getComputedStyle(scrim) : null;
      const matrix =
        styles.transform === "none"
          ? new DOMMatrixReadOnly()
          : new DOMMatrixReadOnly(styles.transform);
      return {
        top: Math.round(box.top * 10) / 10,
        bottom: Math.round(box.bottom * 10) / 10,
        opacity: Number(styles.opacity),
        scale: matrix.a,
        translateY: matrix.f,
        scrimOpacity: scrimStyles ? Number(scrimStyles.opacity) : 0,
        scrimBlur: scrimStyles
          ? scrimStyles.backdropFilter ||
            scrimStyles.getPropertyValue("-webkit-backdrop-filter")
          : "missing",
        viewportHeight: window.innerHeight,
      };
    },
    {
      fraction,
      timings,
      surfaceSelector: SURFACE[kind],
      scrimSelector: SCRIM[kind],
    },
  );
}

/**
 * Reverses the paused exit through the fixture's own toggle and holds the
 * reversal on its first frame.
 *
 * The paused exit frame is the one a person sees when the second tap lands, so
 * the transitions the browser creates for the reopen must start from it.
 * Rewinding those new transitions to zero and holding them there reads that
 * first frame exactly, however many frames the runner needed to hand over.
 */
async function reverseExit(page: Page, kind: Kind): Promise<Reversal> {
  return page.evaluate(
    async ({ surfaceSelector, scrimSelector }) => {
      const tick = () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      const toggle = document.querySelector<HTMLButtonElement>(
        '[data-testid="toggle"]',
      );
      if (!toggle) throw new Error("The fixture has no toggle.");
      toggle.click();
      for (let attempt = 0; attempt < 240; attempt += 1) {
        const surface = document.querySelector<HTMLElement>(surfaceSelector);
        const animations = surface?.getAnimations() ?? [];
        // Base UI clears the ending style in the frame the reopen commits and
        // the browser starts the reversed transitions there, so the first
        // frame that is no longer ending holds the live reversal.
        if (
          surface &&
          !surface.hasAttribute("data-ending-style") &&
          animations.length > 0 &&
          animations.every((animation) => animation.playState === "running")
        ) {
          for (const animation of animations) {
            animation.pause();
            animation.currentTime = 0;
          }
          const scrim = document.querySelector<HTMLElement>(scrimSelector);
          for (const animation of scrim?.getAnimations() ?? []) {
            animation.pause();
            animation.currentTime = 0;
          }
          await tick();
          const box = surface.getBoundingClientRect();
          const styles = getComputedStyle(surface);
          const matrix =
            styles.transform === "none"
              ? new DOMMatrixReadOnly()
              : new DOMMatrixReadOnly(styles.transform);
          return {
            top: Math.round(box.top * 10) / 10,
            opacity: Number(styles.opacity),
            scale: matrix.a,
          };
        }
        await tick();
      }
      throw new Error("The sheet never reversed its exit.");
    },
    { surfaceSelector: SURFACE[kind], scrimSelector: SCRIM[kind] },
  );
}

/** Lets the held reversal run to its resting place. */
async function resumeExit(page: Page, kind: Kind) {
  await page.evaluate(
    ({ surfaceSelector, scrimSelector }) => {
      for (const selector of [surfaceSelector, scrimSelector]) {
        const element = document.querySelector<HTMLElement>(selector);
        for (const animation of element?.getAnimations() ?? []) {
          animation.play();
        }
      }
    },
    { surfaceSelector: SURFACE[kind], scrimSelector: SCRIM[kind] },
  );
}

/** Gives the sheet a phone bottom inset that the layout must clear. */
async function setSafeArea(page: Page, bottom: number) {
  await page.evaluate((value) => {
    document.documentElement.style.setProperty(
      "--safe-area-inset-bottom",
      `${value}px`,
    );
  }, bottom);
}

async function openSheet(page: Page, fixture: string, surface: Kind) {
  await page.goto(`/tests/ui/fixtures/overlays.html?kind=${fixture}`);
  await page.getByTestId("toggle").click();
  await expect(page.locator(SURFACE[surface])).toBeVisible();
  await page.waitForTimeout(400);
}

/** Closes through the fixture's own toggle, which sits behind the scrim. */
async function closeSheet(page: Page, kind: Kind) {
  await page.evaluate(() =>
    document
      .querySelector<HTMLButtonElement>('[data-testid="toggle"]')
      ?.click(),
  );
  await expect.poll(() => page.locator(SURFACE[kind]).count()).toBe(0);
}

test.use({ reducedMotion: "no-preference" });

test.describe("phone action sheets", () => {
  test.skip(({ isMobile }) => !isMobile, "Phone bottom sheets");

  for (const kind of KINDS) {
    test(`${kind} sheet waits fully below the viewport and rises without scale`, async ({
      page,
    }) => {
      // A 34px bottom safe area is the widest inset a notched phone reports;
      // the island's own gap is smaller, so the sheet must clear the inset.
      await page.goto(`/tests/ui/fixtures/overlays.html?kind=${kind}`);
      await setSafeArea(page, 34);
      const timings = await beginTransition(page, kind, "enter");

      const first = await measure(page, kind, 0, timings);
      expect(first.opacity).toBe(0);
      expect(first.top).toBeGreaterThanOrEqual(first.viewportHeight - 0.5);
      expect(Math.abs(first.top - first.viewportHeight)).toBeLessThan(0.5);

      const quarter = await measure(page, kind, 0.25, timings);
      const half = await measure(page, kind, 0.5, timings);
      const rest = await measure(page, kind, 1, timings);

      // A steady rise: every step is higher than the one before and nothing
      // ever passes the resting place, which would read as a bounce.
      expect(quarter.top).toBeLessThan(first.top);
      expect(half.top).toBeLessThan(quarter.top);
      expect(rest.top).toBeLessThan(half.top);
      expect(rest.top).toBeGreaterThanOrEqual(0);
      expect(quarter.translateY).toBeGreaterThan(0);
      expect(rest.translateY).toBeCloseTo(0, 2);

      // The island slides, it never squeezes: both matrix scales stay 1.
      for (const frame of [first, quarter, half, rest]) {
        expect(frame.scale).toBeCloseTo(1, 3);
      }

      expect(half.opacity).toBeGreaterThan(0);
      expect(half.opacity).toBeLessThan(1);
      expect(Math.abs(half.scrimOpacity - half.opacity)).toBeLessThan(0.02);

      // The scrim and the surface share one timeline, in and out.
      expect(timings.surface.map((entry) => entry.duration)).toEqual([
        220, 220,
      ]);
      expect(timings.scrim.map((entry) => entry.duration)).toEqual([220]);
    });

    test(`${kind} sheet reverses fully below the viewport and keeps a flat scrim`, async ({
      page,
    }) => {
      await page.goto(`/tests/ui/fixtures/overlays.html?kind=${kind}`);
      await setSafeArea(page, 34);
      const timings = await beginTransition(page, kind, "exit");

      const first = await measure(page, kind, 0, timings);
      expect(first.opacity).toBe(1);
      expect(first.scrimBlur).toBe("none");
      expect(first.scrimOpacity).toBeCloseTo(1, 1);

      const half = await measure(page, kind, 0.5, timings);
      expect(half.scrimBlur).toBe("none");
      expect(half.top).toBeGreaterThan(first.top);
      expect(half.opacity).toBeLessThan(first.opacity);

      const last = await measure(page, kind, 1, timings);
      // The portal unmounts after this frame, so the sheet must already be out
      // of sight instead of vanishing its last visible strip.
      expect(last.top).toBeGreaterThanOrEqual(last.viewportHeight - 0.5);
      expect(last.opacity).toBeLessThan(0.01);
      expect(last.scrimBlur).toBe("none");

      // A tall island leaves on the sheet's own longer exit, on both the
      // surface and the scrim, so it clears the screen before the portal
      // unmounts.
      expect(timings.surface.map((entry) => entry.duration)).toEqual([
        170, 170,
      ]);
      expect(timings.scrim.map((entry) => entry.duration)).toEqual([170]);
    });

    test(`${kind} sheet takes taps while it travels`, async ({ page }) => {
      await page.goto(`/tests/ui/fixtures/overlays.html?kind=${kind}`);
      const timings = await beginTransition(page, kind, "enter");
      const half = await measure(page, kind, 0.5, timings);
      expect(half.opacity).toBeGreaterThan(0);
      expect(
        await page
          .locator(SURFACE[kind])
          .evaluate((element) => getComputedStyle(element).pointerEvents),
      ).not.toBe("none");
      if (kind === "sheet") {
        const option = page.getByTestId("sheet-option");
        const box = await option.boundingBox();
        if (!box) throw new Error("The option has no box while travelling.");
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await expect(option).toHaveAttribute("data-chosen", "true");
      }
    });

    test(`${kind} sheet leaves no portal and restores page scrolling`, async ({
      page,
    }) => {
      await openSheet(page, kind, kind);
      expect(
        await page.evaluate(() => getComputedStyle(document.body).overflow),
      ).toContain("hidden");
      await closeSheet(page, kind);
      expect(await page.locator(SCRIM[kind]).count()).toBe(0);
      expect(
        await page.evaluate(() => getComputedStyle(document.body).overflow),
      ).not.toContain("hidden");
    });
  }

  test("focus enters the island without moving the page and returns", async ({
    page,
  }) => {
    await page.goto("/tests/ui/fixtures/overlays.html?kind=sheet");
    await page.getByTestId("toggle").click();
    await expect
      .poll(() =>
        page.evaluate(() =>
          Boolean(document.activeElement?.closest("[data-sheet-surface]")),
        ),
      )
      .toBe(true);
    // The island arrives by transform, so focusing inside it never scrolls
    // the locked page behind.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.keyboard.press("Escape");
    await expect.poll(() => page.locator(SURFACE.sheet).count()).toBe(0);
    expect(
      await page.evaluate(() =>
        document.activeElement?.getAttribute("data-testid"),
      ),
    ).toBe("toggle");
  });

  test("a kept mounted sheet waits hidden at opacity zero", async ({
    page,
  }) => {
    await page.goto("/tests/ui/fixtures/overlays.html?kind=sheet-kept");
    await page.getByTestId("toggle").click();
    await expect(page.locator(SURFACE.sheet)).toBeVisible();
    await page.waitForTimeout(400);
    await page.evaluate(() =>
      document
        .querySelector<HTMLButtonElement>('[data-testid="toggle"]')
        ?.click(),
    );
    await expect
      .poll(() =>
        page
          .locator(SURFACE.sheet)
          .evaluate(
            (element) =>
              element.hasAttribute("data-ending-style") ||
              element.hasAttribute("data-closed"),
          ),
      )
      .toBe(true);
    await page.waitForTimeout(300);
    const closed = await page.locator(SURFACE.sheet).evaluate((element) => ({
      opacity: Number(getComputedStyle(element).opacity),
      display: getComputedStyle(element).display,
      hidden: element.hasAttribute("hidden"),
      closed: element.hasAttribute("data-closed"),
    }));
    expect(closed.closed).toBe(true);
    expect(closed.opacity).toBe(0);
    // A kept-mounted island waits hidden, so no strip can show above the
    // viewport's bottom edge between closes and the next open.
    expect(closed.hidden).toBe(true);
    expect(closed.display).toBe("none");
  });

  test("a rapid close and reopen resumes from the current frame", async ({
    page,
  }) => {
    await page.goto("/tests/ui/fixtures/overlays.html?kind=sheet");
    const timings = await beginTransition(page, "sheet", "exit");
    const rest = await measure(page, "sheet", 0, timings);
    // A quarter into the real 170ms exit: the island is still on the page and
    // already travelling, which is the frame a second tap lands on.
    const mid = await measure(page, "sheet", 0.25, timings);
    expect(mid.opacity).toBeGreaterThan(0);
    expect(mid.opacity).toBeLessThan(rest.opacity);
    expect(mid.top).toBeGreaterThan(rest.top + 1);

    const during = await reverseExit(page, "sheet");
    // The reverse starts from the exact frame the exit was on: no snap to the
    // resting place, no fresh sheet from the bottom, and no unmount.
    expect(during.top).toBeCloseTo(mid.top, 0);
    expect(during.opacity).toBeCloseTo(mid.opacity, 2);
    expect(during.scale).toBeCloseTo(1, 3);

    await resumeExit(page, "sheet");
    await expect
      .poll(() =>
        page
          .locator(SURFACE.sheet)
          .evaluate((element) => Number(getComputedStyle(element).opacity)),
      )
      .toBe(1);
    const settledTop = await page
      .locator(SURFACE.sheet)
      .evaluate((element) => element.getBoundingClientRect().top);
    expect(Math.abs(settledTop - rest.top)).toBeLessThan(1);
  });

  test("a picker morphs the form island in place", async ({ page }) => {
    await openSheet(page, "scan", "form");
    const island = page.locator(SURFACE.form);
    const rest = await island.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return { bottom: Math.round(box.bottom), height: Math.round(box.height) };
    });
    await page.getByRole("combobox", { name: "Weight unit" }).click();
    await expect(
      page.locator(SURFACE.sheet),
      "no second action sheet opens over the form",
    ).toHaveCount(0);
    await expect(island).toHaveAttribute("data-choosing", "true");
    await expect(
      island.getByRole("heading", { name: "Weight unit", exact: true }),
    ).toBeVisible();
    await expect(
      island.getByRole("button", { name: "Back to form", exact: true }),
    ).toBeVisible();
    // The same island stays anchored at the bottom edge while its height
    // settles to the shorter choice view.
    await expect
      .poll(() =>
        island.evaluate((element, resting) => {
          const box = element.getBoundingClientRect();
          return {
            bottom: Math.round(box.bottom),
            shorter: Math.round(box.height) < resting.height,
          };
        }, rest),
      )
      .toEqual({ bottom: rest.bottom, shorter: true });
    await island.getByRole("button", { name: "Back to form" }).click();
    await expect(island).not.toHaveAttribute("data-choosing", "true");
    await expect(
      island.getByRole("combobox", { name: "Weight unit" }),
    ).toBeFocused();
    await expect
      .poll(() =>
        island.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return {
            bottom: Math.round(box.bottom),
            height: Math.round(box.height),
          };
        }),
      )
      .toEqual(rest);
  });

  test("reduced motion opens and closes without travel", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/tests/ui/fixtures/overlays.html?kind=sheet");
    await page.getByTestId("toggle").click();
    await expect(page.locator(SURFACE.sheet)).toBeVisible();
    const state = await page.locator(SURFACE.sheet).evaluate((element) => ({
      opacity: Number(getComputedStyle(element).opacity),
      transform: getComputedStyle(element).transform,
      animations: element.getAnimations().length,
    }));
    expect(state.opacity).toBe(1);
    expect(state.transform).toBe("none");
    expect(state.animations).toBe(0);
  });

  test("the top bar no longer drags the island and keeps its normal dismissals", async ({
    page,
  }) => {
    await openSheet(page, "sheet", "sheet");
    const island = page.locator(SURFACE.sheet);
    const bar = island.locator('[data-slot="sheet-top-bar"]');
    // The grabber and its drag band are gone: the bar is a plain header.
    await expect(bar.locator(".sheet-top-bar-grabber")).toHaveCount(0);
    expect(
      await bar.evaluate((element) => getComputedStyle(element).touchAction),
    ).not.toBe("none");

    const restingTransform = await island.evaluate(
      (element) => getComputedStyle(element).transform,
    );
    const box = await bar.boundingBox();
    if (!box) throw new Error("The top bar has no box.");
    // A real downward touch drag on the bar's middle: pointer events with a
    // touch pointer, 140px down, the travel that used to dismiss the island.
    await page.evaluate(
      ({ x, y }) => {
        const target = document.querySelector<HTMLElement>(
          '[data-slot="field-action-sheet-content"] [data-slot="sheet-top-bar"]',
        );
        if (!target) throw new Error("Missing the top bar.");
        const fire = (type: string, clientY: number) => {
          target.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              composed: true,
              pointerId: 1,
              pointerType: "touch",
              isPrimary: true,
              clientX: x,
              clientY,
            }),
          );
        };
        fire("pointerdown", y);
        fire("pointermove", y + 140);
        fire("pointerup", y + 140);
      },
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    );
    await page.waitForTimeout(400);
    // Neither follows the finger nor dismisses.
    await expect(island).toBeVisible();
    expect(
      await island.evaluate((element) => getComputedStyle(element).transform),
    ).toBe(restingTransform);
    expect(await island.evaluate((element) => element.style.transform)).toBe(
      "",
    );

    // The X still closes it.
    await bar.getByRole("button", { name: "Close" }).click();
    await expect.poll(() => page.locator(SURFACE.sheet).count()).toBe(0);

    // Escape still closes it.
    await page.getByTestId("toggle").click();
    await expect(island).toBeVisible();
    await page.waitForTimeout(400);
    await page.keyboard.press("Escape");
    await expect.poll(() => page.locator(SURFACE.sheet).count()).toBe(0);

    // The backdrop tap still closes it.
    await page.getByTestId("toggle").click();
    await expect(island).toBeVisible();
    await page.waitForTimeout(400);
    await page.mouse.click(10, 100);
    await expect.poll(() => page.locator(SURFACE.sheet).count()).toBe(0);
  });

  test("a scrim tap closes the field sheet", async ({ page }) => {
    await openSheet(page, "sheet", "sheet");
    await page.mouse.click(10, 100);
    await expect.poll(() => page.locator(SURFACE.sheet).count()).toBe(0);
  });
});

test.describe("wide dialogs and anchored menus", () => {
  test.skip(({ isMobile }) => Boolean(isMobile), "Wide presentation");

  for (const kind of ["form", "alert"] as const) {
    test(`wide ${kind} dialog settles on the one dialog step`, async ({
      page,
    }) => {
      await page.goto(`/tests/ui/fixtures/overlays.html?kind=${kind}`);
      const timings = await beginTransition(page, kind, "enter");
      const first = await measure(page, kind, 0, timings);
      // A wide alert dialog is a centered card like a wide form dialog, so both
      // take the dialog step design.md Section 3.2 states: 6px up from a 0.96
      // scale over 200ms on the surface curve, never the overlay step.
      expect(first.scale).toBeCloseTo(0.96, 2);
      expect(first.translateY).toBeCloseTo(6, 1);
      expect(await page.locator("[data-sheet-surface]").count()).toBe(0);
      expect(
        timings.surface
          .map(({ property, duration }) => `${property}:${duration}`)
          .sort(),
      ).toEqual(["opacity:200", "transform:200"]);
      for (const { easing } of timings.surface)
        expect(easing).toBe("cubic-bezier(0.32, 0.72, 0, 1)");
      // The scrim keeps the shared overlay entrance behind the card.
      expect(timings.scrim.map((entry) => entry.duration)).toEqual([180]);
    });
  }

  test("the field sheet is a bottom island at every width", async ({
    page,
  }) => {
    await page.goto("/tests/ui/fixtures/overlays.html?kind=sheet");
    const timings = await beginTransition(page, "sheet", "enter");
    const first = await measure(page, "sheet", 0, timings);
    expect(first.top).toBeGreaterThanOrEqual(first.viewportHeight - 0.5);
  });

  test("anchored menus and popovers carry no sheet markers", async ({
    page,
  }) => {
    await page.goto("/tests/ui/fixtures/overlays.html?kind=select");
    await page.getByTestId("toggle").click();
    await expect(page.locator('[data-slot="select-content"]')).toBeVisible();
    expect(await page.locator("[data-sheet-surface]").count()).toBe(0);
    expect(await page.locator("[data-sheet-scrim]").count()).toBe(0);
  });
});
