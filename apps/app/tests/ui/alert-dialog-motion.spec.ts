import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/**
 * A confirmation dialog mounts already open when `useConfirm` queues it, so
 * Base UI would skip its starting-style frame without the deferred open in the
 * shared AlertDialog wrapper. These checks read the real frame and transition
 * state on phone and wide, and confirm reduced motion drops the travel.
 */

test.use({ reducedMotion: "no-preference" });

const ALERT = '[data-slot="alert-dialog-content"]';

type AlertEnterCapture = {
  starting: {
    opacity: number;
    transform: string;
    top: number;
    viewportHeight: number;
  } | null;
  animations: { property: string; duration: number }[];
  error?: string;
};

async function openDeleteMenu(page: Page, isMobile: boolean) {
  await page.goto("/masters?list=company");
  const more = page.locator("button.register-more-button").first();
  await expect(more).toBeVisible();
  await more.click();
  const item = isMobile
    ? page.getByRole("button", { name: /^Delete / }).first()
    : page.getByRole("menuitem", { name: /^Delete / }).first();
  await expect(item).toBeVisible();
  return item;
}

async function captureAlertEnter(
  page: Page,
  click: () => Promise<void>,
): Promise<AlertEnterCapture> {
  const key = `__kataAlert_${Date.now()}_${Math.random()}`;
  await page.evaluate((key) => {
    const result = new Promise<AlertEnterCapture>((resolve) => {
      let starting: AlertEnterCapture["starting"] = null;
      let settled = false;
      const finish = (value: AlertEnterCapture) => {
        if (settled) return;
        settled = true;
        observer.disconnect();
        clearTimeout(deadline);
        resolve(value);
      };
      const observer = new MutationObserver(() => {
        const alert = document.querySelector<HTMLElement>(
          '[data-slot="alert-dialog-content"]',
        );
        if (!alert) return;
        if (alert.hasAttribute("data-starting-style")) {
          if (!starting) {
            const style = getComputedStyle(alert);
            const box = alert.getBoundingClientRect();
            starting = {
              opacity: Number(style.opacity),
              transform: style.transform,
              top: Math.round(box.top * 10) / 10,
              viewportHeight: window.innerHeight,
            };
          }
          return;
        }
        const animations = alert.getAnimations();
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
        finish({ starting, animations: properties });
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-starting-style"],
      });
      const deadline = window.setTimeout(() => {
        finish({
          starting,
          animations: [],
          error: "The alert dialog never started entering.",
        });
      }, 8_000);
    });
    (window as unknown as Record<string, unknown>)[key] = result;
  }, key);
  await click();
  return page.evaluate(
    (key) =>
      (window as unknown as Record<string, unknown>)[
        key
      ] as Promise<AlertEnterCapture>,
    key,
  );
}

function expectAlertEnter(
  capture: AlertEnterCapture,
  expected: { bottomSheet?: boolean; centered?: boolean },
) {
  expect(capture.error).toBeUndefined();
  expect(
    capture.starting,
    "the alert painted its starting style",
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
  if (expected.bottomSheet) {
    expect(capture.starting.top).toBeGreaterThanOrEqual(
      capture.starting.viewportHeight - 1,
    );
  }
  if (expected.centered) {
    expect(capture.starting.transform).toContain("0.96");
  }
}

test("phone: a confirm dialog mounts open and animates in as a bottom sheet", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet presentation");
  const item = await openDeleteMenu(page, true);
  const capture = await captureAlertEnter(page, () => item.click());
  expectAlertEnter(capture, { bottomSheet: true });
  await expect(page.locator(ALERT)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(ALERT)).toHaveCount(0);
});

test("wide: a confirm dialog mounts open and animates in as a centered dialog", async ({
  page,
  isMobile,
}) => {
  test.skip(Boolean(isMobile), "Wide dialog presentation");
  const item = await openDeleteMenu(page, false);
  const capture = await captureAlertEnter(page, () => item.click());
  expectAlertEnter(capture, { centered: true });
  await expect(page.locator(ALERT)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(ALERT)).toHaveCount(0);
});

test("reduced motion: a confirm dialog opens without a transition", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const item = await openDeleteMenu(page, isMobile);
  const key = `__kataAlertReduced_${Date.now()}_${Math.random()}`;
  await page.evaluate((key) => {
    const result = new Promise<boolean>((resolve) => {
      let seen = false;
      const observer = new MutationObserver(() => {
        const alert = document.querySelector<HTMLElement>(
          '[data-slot="alert-dialog-content"]',
        );
        if (alert?.hasAttribute("data-starting-style")) seen = true;
        if (alert && !alert.hasAttribute("data-starting-style")) {
          observer.disconnect();
          clearTimeout(deadline);
          resolve(seen);
        }
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-starting-style"],
      });
      const deadline = window.setTimeout(() => {
        observer.disconnect();
        resolve(seen);
      }, 5_000);
    });
    (window as unknown as Record<string, unknown>)[key] = result;
  }, key);
  await item.click();
  expect(
    await page.evaluate(
      (key) =>
        (window as unknown as Record<string, unknown>)[key] as Promise<boolean>,
      key,
    ),
    "the starting style still paints",
  ).toBe(true);
  const alert = page.locator(ALERT);
  await expect(alert).toBeVisible();
  await expect
    .poll(() =>
      alert.evaluate((element) => ({
        animations: element.getAnimations().length,
        opacity: Number(getComputedStyle(element).opacity),
      })),
    )
    .toEqual({ animations: 0, opacity: 1 });
  await page.keyboard.press("Escape");
  await expect(alert).toHaveCount(0);
});
