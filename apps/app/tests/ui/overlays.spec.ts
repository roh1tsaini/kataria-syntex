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
      const samples = await surface.evaluate(async (element) => {
        const toggle = document.querySelector<HTMLButtonElement>(
          '[data-testid="toggle"]',
        );
        if (!toggle) throw new Error("Missing toggle");
        toggle.click();
        const values: number[] = [];
        const end = performance.now() + 500;
        while (
          element.isConnected &&
          !element.hasAttribute("hidden") &&
          performance.now() < end
        ) {
          values.push(Number(getComputedStyle(element).opacity));
          await new Promise(requestAnimationFrame);
        }
        return values;
      });
      expect(samples.length).toBeGreaterThan(2);
      for (let index = 1; index < samples.length; index++)
        expect(samples[index]).toBeLessThanOrEqual(samples[index - 1] + 0.02);
      await expect(surface).toBeHidden();

      await toggle.click();
      let reversal: { before: number; after: number } | null = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        await expect(surface).toHaveCSS("opacity", "1");
        const result = await surface.evaluate(async (element) => {
          const toggle = document.querySelector<HTMLButtonElement>(
            '[data-testid="toggle"]',
          );
          if (!toggle) throw new Error("Missing toggle");
          await new Promise(requestAnimationFrame);
          toggle.click();
          const deadline = performance.now() + 500;
          let before = 1;
          while (
            element.isConnected &&
            before >= 0.95 &&
            performance.now() < deadline
          ) {
            await new Promise(requestAnimationFrame);
            before = Number(getComputedStyle(element).opacity);
          }
          if (!element.isConnected || before <= 0) {
            return null;
          }
          const reopened = await new Promise<boolean>((resolve) => {
            if (element.hasAttribute("data-open")) {
              resolve(true);
              return;
            }
            const finish = (ok: boolean) => {
              clearTimeout(timer);
              observer.disconnect();
              resolve(ok);
            };
            const timer = setTimeout(() => finish(false), 2000);
            const observer = new MutationObserver(() => {
              if (!element.isConnected) finish(false);
              else if (element.hasAttribute("data-open")) finish(true);
            });
            observer.observe(element, { attributes: true });
            toggle.click();
          });
          if (!reopened) return null;
          return { before, after: Number(getComputedStyle(element).opacity) };
        });
        if (result) {
          reversal = result;
          break;
        }
        if (await surface.isVisible()) {
          await page.keyboard.press("Escape");
        }
        await expect(surface).toBeHidden();
        await toggle.click();
      }
      if (!reversal) {
        throw new Error("Could not interrupt closing transition");
      }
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
