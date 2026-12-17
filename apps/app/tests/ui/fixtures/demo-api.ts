import type { Page } from "@playwright/test";
import type { createDemoApi } from "../../../scripts/demo/api";

type DemoApi = ReturnType<typeof createDemoApi>;

/**
 * Serves every /api call on `page` from `api`. Specs that drive the page
 * without the app fixture still need real demo replies, and their own route
 * handlers come first, so this proxy only sees what they leave alone.
 */
export async function serveDemoApi(page: Page, api: DemoApi) {
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...request.headers(),
    };
    const result = await api.request(request.url(), {
      method: request.method(),
      headers,
      body: request.postData() ?? undefined,
    });
    await route.fulfill({
      status: result.status,
      contentType: "application/json",
      body: await result.text(),
    });
  });
}
