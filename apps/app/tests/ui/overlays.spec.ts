import { expect, test } from "@playwright/test";

test.use({ reducedMotion: "no-preference" });

test("a dialog softens the page and an anchored popover blurs only beneath itself", async ({
  page,
}) => {
  await page.goto("/tests/ui/fixtures/overlays.html?kind=dialog");
  await page.getByTestId("toggle").click();
  const backdrop = page.locator('[data-slot="dialog-overlay"]');
  await expect(backdrop).toHaveCSS("backdrop-filter", /^blur\(/);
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
