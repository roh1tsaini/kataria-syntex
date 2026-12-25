import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/**
 * The masters form and the lazy action sheets open as Base UI dialogs.
 *
 * A dialog that mounts already open skips Base UI's `data-starting-style`
 * frame and appears at rest, and the masters form task (`form` or
 * `form:<id>`) is a sheet over the register, never a page layer. These checks
 * read the real frame and transition state so a regression in either the
 * page-transition planner or the lazy sheet mount fails here.
 */

test.use({ reducedMotion: "no-preference" });

const FORM_SHEET = '[data-slot="dialog-content"][data-work-page="master-form"]';
const ACTION_SHEET = '[data-slot="field-action-sheet-content"]';

type EnterCapture = {
  starting: {
    opacity: number;
    transform: string;
    top: number;
    viewportHeight: number;
  } | null;
  animations: { property: string; duration: number }[];
  frame: {
    push: number;
    ghosts: number;
    animations: number;
    className: string;
    transform: string;
  };
  error?: string;
};

/**
 * Watches the page frame and the target sheet while a trigger opens it.
 * The sheet's starting style is read while `data-starting-style` is present;
 * the enter transitions are paused at their first frame when Base UI removes
 * that attribute, so the sample never depends on a frame landing inside the
 * travel.
 */
async function captureEnter(
  page: Page,
  triggerSelector: string,
  sheetSelector: string,
): Promise<EnterCapture> {
  return page.evaluate(
    async ({ triggerSelector, sheetSelector }) => {
      const frame = document.querySelector<HTMLElement>(".shell-page-frame");
      const counts = { push: 0, ghosts: 0, animations: 0 };
      if (frame) {
        new MutationObserver(() => {
          if (frame.classList.contains("shell-page-push-in")) counts.push += 1;
        }).observe(frame, { attributes: true, attributeFilter: ["class"] });
        const animate = frame.animate.bind(frame);
        frame.animate = (...args: Parameters<Element["animate"]>) => {
          counts.animations += 1;
          return animate(...args);
        };
      }
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (
              node instanceof Element &&
              (node.matches(".shell-transition-ghost") ||
                node.querySelector(".shell-transition-ghost"))
            ) {
              counts.ghosts += 1;
              return;
            }
          }
        }
      }).observe(document.body, { childList: true, subtree: true });

      const result = await new Promise<EnterCapture>((resolve) => {
        let starting: EnterCapture["starting"] = null;
        let settled = false;
        let deadline = 0;
        const finish = (value: EnterCapture) => {
          if (settled) return;
          settled = true;
          observer.disconnect();
          clearTimeout(deadline);
          resolve(value);
        };
        const frameState = () => ({
          push: counts.push,
          ghosts: counts.ghosts,
          animations: counts.animations,
          className: frame?.className ?? "",
          transform: frame ? getComputedStyle(frame).transform : "none",
        });
        const observer = new MutationObserver(() => {
          const sheet = document.querySelector<HTMLElement>(sheetSelector);
          if (!sheet) return;
          if (sheet.hasAttribute("data-starting-style")) {
            if (!starting) {
              const box = sheet.getBoundingClientRect();
              const style = getComputedStyle(sheet);
              starting = {
                opacity: Number(style.opacity),
                transform: style.transform,
                top: Math.round(box.top * 10) / 10,
                viewportHeight: window.innerHeight,
              };
            }
            return;
          }
          const animations = sheet.getAnimations();
          if (!animations.length) return;
          for (const animation of animations) animation.pause();
          for (const animation of animations) animation.currentTime = 0;
          const properties = animations.map((animation) => ({
            property:
              animation instanceof CSSTransition
                ? animation.transitionProperty
                : animation.id || "other",
            duration: Math.round(
              Number(animation.effect?.getComputedTiming().activeDuration ?? 0),
            ),
          }));
          for (const animation of animations) animation.play();
          finish({
            starting,
            animations: properties,
            frame: frameState(),
          });
        });
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["data-starting-style"],
        });
        deadline = window.setTimeout(() => {
          finish({
            starting,
            animations: [],
            frame: frameState(),
            error: "The sheet never started entering.",
          });
        }, 8_000);
        document.querySelector<HTMLElement>(triggerSelector)?.click();
      });
      return result;
    },
    { triggerSelector, sheetSelector },
  );
}

/** Watches the target sheet leave after a close is triggered. */
async function captureExit(
  page: Page,
  sheetSelector: string,
  close: () => Promise<void>,
): Promise<{ property: string; duration: number }[] | null> {
  const key = `__kataExit_${Date.now()}_${Math.random()}`;
  const attached = await page.evaluate(
    ({ sheetSelector, key }) => {
      const sheet = document.querySelector<HTMLElement>(sheetSelector);
      if (!sheet) return false;
      const capture = () => {
        const animations = sheet.getAnimations();
        for (const animation of animations) animation.pause();
        const properties = animations.map((animation) => ({
          property:
            animation instanceof CSSTransition
              ? animation.transitionProperty
              : animation.id || "other",
          duration: Math.round(
            Number(animation.effect?.getComputedTiming().activeDuration ?? 0),
          ),
        }));
        for (const animation of animations) animation.play();
        return properties;
      };
      const result = new Promise<
        { property: string; duration: number }[] | null
      >((resolve) => {
        if (sheet.hasAttribute("data-ending-style")) {
          resolve(capture());
          return;
        }
        let deadline = 0;
        const observer = new MutationObserver(() => {
          if (!sheet.hasAttribute("data-ending-style")) return;
          observer.disconnect();
          clearTimeout(deadline);
          resolve(capture());
        });
        observer.observe(sheet, {
          attributes: true,
          attributeFilter: ["data-ending-style"],
        });
        deadline = window.setTimeout(() => {
          observer.disconnect();
          resolve(null);
        }, 8_000);
      });
      (window as unknown as Record<string, unknown>)[key] = result;
      return true;
    },
    { sheetSelector, key },
  );
  if (!attached) return null;
  await close();
  return page.evaluate(
    (key) =>
      (window as unknown as Record<string, unknown>)[key] as Promise<
        { property: string; duration: number }[] | null
      >,
    key,
  );
}

async function waitForRest(page: Page, selector: string) {
  await expect
    .poll(() =>
      page.locator(selector).evaluate((element) => ({
        animations: element.getAnimations().length,
        opacity: Number(getComputedStyle(element).opacity),
      })),
    )
    .toEqual({ animations: 0, opacity: 1 });
}

function expectEnter(
  capture: EnterCapture,
  expected: { minTranslateY?: number; centered?: boolean },
) {
  expect(capture.error).toBeUndefined();
  expect(capture.frame.push, "no page push class").toBe(0);
  expect(capture.frame.ghosts, "no transition ghost").toBe(0);
  expect(capture.frame.animations, "no page frame animation").toBe(0);
  expect(capture.frame.className).not.toContain("shell-page-push-in");
  expect(capture.frame.transform).toBe("none");
  expect(
    capture.starting,
    "the sheet painted its starting style",
  ).not.toBeNull();
  if (!capture.starting) return;
  expect(capture.starting.opacity).toBe(0);
  expect(capture.starting.transform).not.toBe("none");
  const properties = capture.animations.map((entry) => entry.property);
  expect(properties).toContain("opacity");
  expect(properties).toContain("transform");
  for (const entry of capture.animations) {
    expect(entry.duration).toBeGreaterThan(0);
  }
  if (expected.minTranslateY !== undefined) {
    expect(capture.starting.top).toBeGreaterThanOrEqual(
      capture.starting.viewportHeight - expected.minTranslateY,
    );
  }
  if (expected.centered) {
    expect(capture.starting.transform).toContain("0.96");
  }
}

test("phone: a master row opens the form sheet without a page push and animates it in", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet presentation");
  await page.goto("/masters?list=company");
  const row = page.locator("button.receipt-title").first();
  await expect(row).toBeVisible();
  const capture = await captureEnter(page, "button.receipt-title", FORM_SHEET);
  expectEnter(capture, { minTranslateY: 1 });
  await expect(page).toHaveURL(/task=form(%3A|:)/);
  await expect(page.locator(FORM_SHEET)).toBeVisible();
});

test("phone: the row More and page More action sheets animate in and out", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet presentation");
  await page.goto("/masters?list=company");
  const rowMore = page
    .locator('button.register-more-button[aria-label^="More actions for "]')
    .first();
  await expect(rowMore).toBeVisible();
  const rowEnter = await captureEnter(
    page,
    'button.register-more-button[aria-label^="More actions for "]',
    ACTION_SHEET,
  );
  expectEnter(rowEnter, { minTranslateY: 1 });
  await expect(page.locator(ACTION_SHEET)).toBeVisible();
  await waitForRest(page, ACTION_SHEET);
  const rowExit = await captureExit(page, ACTION_SHEET, async () => {
    await page.keyboard.press("Escape");
  });
  expect(rowExit, "the row More sheet ran its exit").not.toBeNull();
  expect(rowExit?.map((entry) => entry.property)).toContain("opacity");
  expect(rowExit?.map((entry) => entry.property)).toContain("transform");
  for (const entry of rowExit ?? []) expect(entry.duration).toBeGreaterThan(0);
  await expect(page.locator(ACTION_SHEET)).toHaveCount(0);

  await page.goto("/orders");
  const order = page.locator("button.record-link").first();
  await expect(order).toBeVisible();
  await order.click();
  const pageMore = page.getByRole("button", {
    name: "More order actions",
    exact: true,
  });
  await expect(pageMore).toBeVisible();
  const pageEnter = await captureEnter(
    page,
    'button[aria-label="More order actions"]',
    ACTION_SHEET,
  );
  expectEnter(pageEnter, { minTranslateY: 1 });
  await expect(page.locator(ACTION_SHEET)).toBeVisible();
  await waitForRest(page, ACTION_SHEET);
  const pageExit = await captureExit(page, ACTION_SHEET, async () => {
    await page.keyboard.press("Escape");
  });
  expect(pageExit, "the page More sheet ran its exit").not.toBeNull();
  expect(pageExit?.map((entry) => entry.property)).toContain("opacity");
  expect(pageExit?.map((entry) => entry.property)).toContain("transform");
  for (const entry of pageExit ?? []) expect(entry.duration).toBeGreaterThan(0);
  await expect(page.locator(ACTION_SHEET)).toHaveCount(0);
});

test("wide: a master row opens the centered form dialog without a page push and animates it in", async ({
  page,
  isMobile,
}) => {
  test.skip(Boolean(isMobile), "Wide dialog presentation");
  await page.goto("/masters?list=company");
  const row = page.locator("button.record-link").first();
  await expect(row).toBeVisible();
  const capture = await captureEnter(page, "button.record-link", FORM_SHEET);
  expectEnter(capture, { centered: true });
  await expect(page).toHaveURL(/task=form(%3A|:)/);
  await expect(page.locator(FORM_SHEET)).toBeVisible();
});

test("phone: closing the master form sheet plays its exit before the layer closes", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet presentation");
  await page.goto("/masters?list=company");
  const row = page.locator("button.receipt-title").first();
  await expect(row).toBeVisible();
  await row.click();
  const form = page.locator(FORM_SHEET);
  await expect(form).toBeVisible();
  await waitForRest(page, FORM_SHEET);
  const exit = await captureExit(page, FORM_SHEET, async () => {
    await form.getByRole("button", { name: "Close", exact: true }).click();
  });
  expect(exit, "the master form sheet ran its exit").not.toBeNull();
  expect(exit?.map((entry) => entry.property)).toContain("opacity");
  expect(exit?.map((entry) => entry.property)).toContain("transform");
  for (const entry of exit ?? []) expect(entry.duration).toBeGreaterThan(0);
  await expect(form).toHaveCount(0);
  await expect(page).not.toHaveURL(/task=form/);
  await expect(row).toBeFocused();
});

test("wide: closing the master form dialog plays its exit before the layer closes", async ({
  page,
  isMobile,
}) => {
  test.skip(Boolean(isMobile), "Wide dialog presentation");
  await page.goto("/masters?list=company");
  const row = page.locator("button.record-link").first();
  await expect(row).toBeVisible();
  await row.click();
  const form = page.locator(FORM_SHEET);
  await expect(form).toBeVisible();
  await waitForRest(page, FORM_SHEET);
  const exit = await captureExit(page, FORM_SHEET, async () => {
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
  });
  expect(exit, "the master form dialog ran its exit").not.toBeNull();
  expect(exit?.map((entry) => entry.property)).toContain("opacity");
  expect(exit?.map((entry) => entry.property)).toContain("transform");
  for (const entry of exit ?? []) expect(entry.duration).toBeGreaterThan(0);
  await expect(form).toHaveCount(0);
  await expect(page).not.toHaveURL(/task=form/);
  await expect(row).toBeFocused();
});

test("wide: saving the master form plays its exit before the layer closes", async ({
  page,
  isMobile,
}) => {
  test.skip(Boolean(isMobile), "Wide dialog presentation");
  await page.goto("/masters?list=company");
  const row = page.locator("button.record-link").first();
  await expect(row).toBeVisible();
  await row.click();
  const form = page.locator(FORM_SHEET);
  await expect(form).toBeVisible();
  await waitForRest(page, FORM_SHEET);
  const exit = await captureExit(page, FORM_SHEET, async () => {
    await form
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
  });
  expect(exit, "the saved master form ran its exit").not.toBeNull();
  expect(exit?.map((entry) => entry.property)).toContain("opacity");
  expect(exit?.map((entry) => entry.property)).toContain("transform");
  for (const entry of exit ?? []) expect(entry.duration).toBeGreaterThan(0);
  await expect(form).toHaveCount(0);
  await expect(page).not.toHaveURL(/task=form/);
  await expect(row).toBeVisible();
});
