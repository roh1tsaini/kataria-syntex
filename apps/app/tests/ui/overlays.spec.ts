import { expect, test } from "@playwright/test";

test.use({ reducedMotion: "no-preference" });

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
      await expect(surface).toHaveCSS("opacity", "1");
      const reversal = await surface.evaluate(async (element) => {
        const toggle = document.querySelector<HTMLButtonElement>(
          '[data-testid="toggle"]',
        );
        if (!toggle) throw new Error("Missing toggle");
        toggle.click();
        const deadline = performance.now() + 500;
        let before = 1;
        while (before >= 0.95 && performance.now() < deadline) {
          await new Promise(requestAnimationFrame);
          before = Number(getComputedStyle(element).opacity);
        }
        const reopened = new Promise<void>((resolve) => {
          const observer = new MutationObserver(() => {
            if (element.hasAttribute("data-open")) {
              observer.disconnect();
              resolve();
            }
          });
          observer.observe(element, { attributes: true });
        });
        toggle.click();
        await reopened;
        return { before, after: Number(getComputedStyle(element).opacity) };
      });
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
