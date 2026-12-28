import type { Page } from "@playwright/test";

/**
 * A deferred a route handler can await, so a test keeps one request pending
 * until it calls `release` and then checks what the page showed meanwhile.
 */
export function hold() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

/**
 * Opts a page out of background workspace warming (`useWarmWorkspace` in
 * `ui/App.tsx`) before navigation, so tests that hold or count requests can
 * observe the exact loading state they trigger.
 */
export async function skipWarmWorkspace(page: Page) {
  await page.addInitScript(() => {
    const nav = navigator as Navigator & {
      connection?: { saveData?: boolean };
    };
    if (nav.connection) {
      Object.defineProperty(nav.connection, "saveData", {
        configurable: true,
        get: () => true,
      });
      return;
    }
    Object.defineProperty(nav, "connection", {
      configurable: true,
      value: { saveData: true },
    });
  });
}
