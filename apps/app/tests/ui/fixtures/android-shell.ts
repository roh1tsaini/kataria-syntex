import type { Page } from "@playwright/test";

/**
 * Runs the page as the Android app runs it: the same native bridge, answering
 * for the keyboard plugin alone. The keyboard height is told once, before the
 * keys move, exactly as `KeyboardInsetsPlugin.kt` tells it.
 */
export async function installAndroidShell(page: Page) {
  // The test bundle bakes no API address, which only a real APK build has.
  await page.route("**/assets/*.js", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /throw (new )?Error\(`VITE_API_URL is not baked/g,
      "void Error(`VITE_API_URL is not baked",
    );
    await route.fulfill({ response, body });
  });
  await page.addInitScript(() => {
    const rest = {
      inset: 0,
      animated: true,
      safeTop: 30,
      safeRight: 0,
      safeBottom: 24,
      safeLeft: 0,
    };
    let publish: ((state: typeof rest) => void) | null = null;
    Object.assign(window, {
      androidBridge: { postMessage() {} },
      Capacitor: {
        PluginHeaders: [
          {
            name: "KeyboardInsets",
            methods: [
              { name: "get", rtype: "promise" },
              { name: "addListener", rtype: "callback" },
              { name: "removeListener", rtype: "none" },
            ],
          },
        ],
        isNativePlatform: () => true,
        getPlatform: () => "android",
        nativePromise: (plugin: string) =>
          plugin === "KeyboardInsets"
            ? Promise.resolve(rest)
            : Promise.reject(new Error(`${plugin} is not in this test.`)),
        nativeCallback: (
          _plugin: string,
          _method: string,
          _options: unknown,
          callback: (state: typeof rest) => void,
        ) => {
          publish = callback;
          return Promise.resolve("1");
        },
      },
      __keyboard: (inset: number) =>
        publish?.({ ...rest, inset, safeBottom: inset > 0 ? 0 : 24 }),
    });
  });
}

export const androidKeyboard = (page: Page, inset: number) =>
  page.evaluate(
    (height) =>
      (window as unknown as { __keyboard: (inset: number) => void }).__keyboard(
        height,
      ),
    inset,
  );
