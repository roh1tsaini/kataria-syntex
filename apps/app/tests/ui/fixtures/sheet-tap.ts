import type { Page } from "@playwright/test";

export type SheetTapStage = "pointerdown" | "pointerup" | "click";

export type SheetTapFrame = {
  stage: SheetTapStage;
  /** The phone island's top edge at that moment, in CSS pixels. */
  top: number;
  /** The gap under the island for the weight pill, or `none`. */
  space: string;
};

declare global {
  interface Window {
    __kcSheetTap?: SheetTapFrame[];
  }
}

/**
 * Records the open phone island's top edge through one tap. A tap that lands
 * while the island is moving shows a different `top` at pointerdown and click,
 * which is how a missed press reads as a broken button.
 */
export async function trackSheetTap(page: Page): Promise<void> {
  await page.evaluate(() => {
    const sheet = document.querySelector('[data-slot="dialog-content"]');
    const frames: SheetTapFrame[] = [];
    window.__kcSheetTap = frames;
    const stages: SheetTapStage[] = ["pointerdown", "pointerup", "click"];
    for (const stage of stages) {
      window.addEventListener(
        stage,
        () => {
          const rect = sheet?.getBoundingClientRect();
          frames.push({
            stage,
            top: rect ? Math.round(rect.top) : Number.NaN,
            space:
              document.documentElement.style.getPropertyValue(
                "--weight-scan-pill-space",
              ) || "none",
          });
        },
        true,
      );
    }
  });
}

export async function sheetTapFrames(page: Page): Promise<SheetTapFrame[]> {
  return page.evaluate(() => window.__kcSheetTap ?? []);
}
