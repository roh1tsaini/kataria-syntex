import type { Page } from "@playwright/test";

/** The keyboard adjustments the sheet controller writes on the island. */
export type SheetKeyboardState = {
  lift: string;
  pad: string;
  covered: string;
};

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
