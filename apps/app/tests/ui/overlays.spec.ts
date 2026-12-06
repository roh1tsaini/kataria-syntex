import { expect, test } from "@playwright/test";

test.use({ reducedMotion: "no-preference" });

test("a dialog softens the page and an anchored popover blurs only beneath itself", async ({
  page,
}) => {
  // Phone drops the full-viewport backdrop filter behind sheets and dialogs: it
  // re-samples the whole screen on every frame of the open and close animation.
  // Anchored popovers keep a live blur on both form factors because they never
  // cover the viewport.
  const phone = (page.viewportSize()?.width ?? 0) < 768;
  await page.goto("/tests/ui/fixtures/overlays.html?kind=dialog");
  await page.getByTestId("toggle").click();
  const backdrop = page.locator('[data-slot="dialog-overlay"]');
  await expect(backdrop).toHaveCSS(
    "backdrop-filter",
    phone ? "none" : /^blur\(/,
  );
  await expect(page.getByRole("dialog")).toHaveCSS("backdrop-filter", "none");

  await page.goto("/tests/ui/fixtures/overlays.html?kind=popover");
  await page.getByTestId("toggle").click();
  const popover = page.locator('[data-slot="popover-content"]');
  await expect(popover).toHaveCSS("backdrop-filter", /^blur\(/);
  await expect(backdrop).toHaveCount(0);
  await page.emulateMedia({ forcedColors: "active" });
  await expect(popover).toHaveCSS("backdrop-filter", "none");
});

for (const mode of ["light", "dark"]) {
  for (const kind of [
    "dialog",
    "form",
    "alert",
    "fullscreen",
    "sheet",
    "popover",
    "select",
  ]) {
    test(`${mode} ${kind} closes without flashing and reverses interrupted motion`, async ({
      page,
    }) => {
      await page.goto(`/tests/ui/fixtures/overlays.html?kind=${kind}`);
      await page.evaluate(
        (mode) =>
          document.documentElement.classList.toggle("dark", mode === "dark"),
        mode,
      );
      const surface = page.locator(
        kind === "sheet"
          ? '[data-slot="field-action-sheet-content"]'
          : kind === "alert"
            ? '[data-slot="alert-dialog-content"]'
            : kind === "popover"
              ? '[data-slot="popover-content"]'
              : kind === "select"
                ? '[data-slot="select-content"]'
                : '[data-slot="dialog-content"]',
      );
      const toggle = page.getByTestId("toggle");
      await toggle.click();
      await expect(surface).toHaveCSS("opacity", "1");
      // Sample the real CSS transition at fixed positions. A busy runner may
      // only render one or two frames during the normal 120 ms exit.
      const checkExit = (reverse: boolean) =>
        surface.evaluate(async (element, reverse) => {
          const toggle = document.querySelector<HTMLButtonElement>(
            '[data-testid="toggle"]',
          );
          if (!toggle) throw new Error("Missing toggle");
          const opacity = () => Number(getComputedStyle(element).opacity);
          const exit = await new Promise<CSSTransition>((resolve, reject) => {
            const observer = new MutationObserver(() => {
              if (!element.hasAttribute("data-ending-style")) return;
              observer.disconnect();
              const transition = element
                .getAnimations()
                .find(
                  (animation): animation is CSSTransition =>
                    animation instanceof CSSTransition &&
                    animation.transitionProperty === "opacity",
                );
              if (!transition) {
                reject(new Error("Missing opacity transition on close"));
                return;
              }
              transition.pause();
              resolve(transition);
            });
            observer.observe(element, {
              attributes: true,
              attributeFilter: ["data-ending-style"],
            });
            toggle.click();
          });
          const duration = exit.effect?.getComputedTiming().activeDuration;
          if (typeof duration !== "number" || duration <= 0) {
            throw new Error("Missing exit duration");
          }
          const samples = [0, 0.25, 0.5, 0.75, 0.9].map((fraction) => {
            exit.currentTime = fraction * duration;
            return opacity();
          });
          if (!reverse) {
            exit.play();
            return { samples, reversal: null };
          }

          exit.currentTime = duration * 0.25;
          const before = opacity();
          const after = await new Promise<number>((resolve) => {
            const observer = new MutationObserver(() => {
              if (!element.hasAttribute("data-open")) return;
              observer.disconnect();
              resolve(opacity());
            });
            observer.observe(element, {
              attributes: true,
              attributeFilter: ["data-open"],
            });
            toggle.click();
          });
          return { samples, reversal: { before, after } };
        }, reverse);

      const { samples } = await checkExit(false);
      expect(samples[0]).toBeCloseTo(1, 2);
      expect(samples[1]).toBeLessThan(1);
      expect(samples.at(-1)).toBeLessThan(samples[1]);
      for (let index = 1; index < samples.length; index++)
        expect(samples[index]).toBeLessThanOrEqual(samples[index - 1] + 0.02);
      await expect(surface).toBeHidden();

      await toggle.click();
      await expect(surface).toHaveCSS("opacity", "1");
      const { reversal } = await checkExit(true);
      if (!reversal) throw new Error("Could not interrupt closing transition");
      expect(reversal.before).toBeGreaterThan(0);
      expect(reversal.before).toBeLessThan(1);
      expect(Math.abs(reversal.after - reversal.before)).toBeLessThan(0.25);
      await expect(surface).toHaveCSS("opacity", "1");
      await page.keyboard.press("Escape");
      await expect(surface).toBeHidden();
      await expect(toggle).toBeFocused();

      await page.emulateMedia({ reducedMotion: "reduce" });
      await toggle.click();
      await expect(surface).toHaveCSS("opacity", "1");
      expect(
        await surface.evaluate((element) => element.getAnimations().length),
      ).toBe(0);
      await page.keyboard.press("Escape");
      await expect(surface).toBeHidden();
    });
  }
}

test("discard confirmation opens as a bottom action sheet on phone and stays centered on wide", async ({
  page,
  isMobile,
}) => {
  await page.goto("/color-recipes");
  await page.getByRole("button", { name: "New recipe" }).click();
  await page.getByLabel("Shade name").fill("Navy 42");
  await page.getByRole("button", { name: "Back", exact: true }).click();

  const sheet = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await expect(sheet).toBeVisible();
  await expect
    .poll(() => sheet.evaluate((element) => element.getAnimations().length))
    .toBe(0);

  const layout = await sheet.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const cancel = Array.from(element.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Cancel",
    );
    const discard = Array.from(element.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Discard",
    );
    return {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      top: box.top,
      bottom: box.bottom,
      left: box.left,
      right: box.right,
      radius: parseFloat(getComputedStyle(element).borderBottomLeftRadius),
      cancelRect: cancel?.getBoundingClientRect().toJSON() ?? null,
      discardRect: discard?.getBoundingClientRect().toJSON() ?? null,
    };
  });

  if (isMobile) {
    // Bottom floating island: 12px margin from left, right and bottom edges.
    expect(layout.left).toBeGreaterThanOrEqual(10);
    expect(layout.left).toBeLessThanOrEqual(16);
    expect(layout.viewportWidth - layout.right).toBeGreaterThanOrEqual(10);
    expect(layout.viewportWidth - layout.right).toBeLessThanOrEqual(16);
    expect(layout.viewportHeight - layout.bottom).toBeGreaterThanOrEqual(10);
    expect(layout.viewportHeight - layout.bottom).toBeLessThanOrEqual(16);
    expect(layout.radius).toBeGreaterThanOrEqual(24);
    expect(layout.cancelRect).not.toBeNull();
    expect(layout.discardRect).not.toBeNull();
    if (layout.viewportWidth <= 360) {
      // Narrow phone stacks confirming action above Cancel.
      expect(layout.discardRect!.bottom).toBeLessThanOrEqual(
        layout.cancelRect!.top + 1,
      );
    } else {
      // Standard phone splits Cancel and Discard into one equal-width row.
      expect(
        Math.abs(layout.cancelRect!.top - layout.discardRect!.top),
      ).toBeLessThanOrEqual(2);
      expect(
        Math.abs(layout.cancelRect!.width - layout.discardRect!.width),
      ).toBeLessThanOrEqual(2);
    }
  } else {
    // Wide layout keeps the confirmation centered vertically.
    const center = (layout.top + layout.bottom) / 2;
    expect(Math.abs(center - layout.viewportHeight / 2)).toBeLessThan(20);
  }

  await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(sheet).toHaveCount(0);
});
