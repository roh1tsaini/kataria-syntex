import type { Page } from "@playwright/test";

export type SheetTapStage = "pointerdown" | "pointerup" | "click";

export type SheetTapFrame = {
  stage: SheetTapStage;
  /** The phone island's top edge at that moment, in CSS pixels. */
  top: number;
  /** The island's keyboard lift at that moment, "" while it rests. */
  lift: string;
};

/** The keyboard adjustments the sheet controller writes on the island. */
export type SheetKeyboardState = {
  lift: string;
  pad: string;
  covered: string;
};

declare global {
  interface Window {
    __kcSheetTap?: SheetTapFrame[];
  }
}

/**
 * Records the open phone island's top edge through one tap. A tap that lands
 * while the island is moving shows a different `top` at pointerdown and click,
 * which is how a missed press reads as a broken button. Each frame also carries
 * the island's keyboard lift, so a tap during the keyboard must hold it still.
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
            lift:
              sheet instanceof HTMLElement
                ? sheet.style.getPropertyValue("--sheet-keyboard-lift").trim()
                : "",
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

/**
 * Simulates the soft keyboard covering `inset` CSS px of the layout viewport
 * bottom. The app's web keyboard source samples window.visualViewport, so the
 * stub shrinks it and fires the same resize event a real keyboard produces.
 * Focus a keyboard field first: no sheet adjustment happens without the caret.
 */
export async function openSoftKeyboard(page: Page, inset: number) {
  await page.evaluate((covered) => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error("This browser has no visual viewport.");
    const height = window.innerHeight - covered;
    Object.defineProperty(viewport, "height", {
      get: () => height,
      configurable: true,
    });
    Object.defineProperty(viewport, "offsetTop", {
      get: () => 0,
      configurable: true,
    });
    viewport.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("resize"));
  }, inset);
}

/** Restores the full visual viewport, exactly as the keyboard closing does. */
export async function closeSoftKeyboard(page: Page) {
  await page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    for (const name of ["height", "offsetTop"]) {
      Reflect.deleteProperty(viewport, name);
    }
    viewport.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("resize"));
  });
}

/** The root keyboard inset the app last applied, "" before boot, "0px" closed. */
export async function keyboardInset(page: Page): Promise<string> {
  return page.evaluate(() =>
    document.documentElement.style.getPropertyValue("--keyboard-inset").trim(),
  );
}

/** The keyboard adjustments on the open phone island, "" where cleared. */
export async function sheetKeyboardState(
  page: Page,
): Promise<SheetKeyboardState> {
  return page.evaluate(() => {
    const sheet = document.querySelector('[data-slot="dialog-content"]');
    const read = (name: string) =>
      sheet instanceof HTMLElement
        ? sheet.style.getPropertyValue(name).trim()
        : "";
    return {
      lift: read("--sheet-keyboard-lift"),
      pad: read("--sheet-keyboard-pad"),
      covered: read("--sheet-keyboard-covered"),
    };
  });
}
