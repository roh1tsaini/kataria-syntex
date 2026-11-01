import { test as base, expect, type Page } from "@playwright/test";
import { createDemoApi } from "../../../scripts/demo/api";

export const test = base.extend<{
  demoApi: ReturnType<typeof createDemoApi>;
  appGuard: void;
}>({
  demoApi: async ({}, use) => use(createDemoApi()),
  appGuard: [
    async ({ page, context, demoApi }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      // A missed mock must never send stock writes, OTPs or telemetry off-machine.
      await context.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin === "http://127.0.0.1:1422") return route.fallback();
        errors.push(
          `Unexpected external request: ${url.origin}${url.pathname}`,
        );
        await route.abort();
      });
      await page.route("**/api/**", async (route) => {
        const request = route.request();
        const requestHeaders = request.headers();
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        const operationId = requestHeaders["x-operation-id"];
        const operationCreatedAt = requestHeaders["x-operation-created-at"];
        if (operationId !== undefined) headers["X-Operation-Id"] = operationId;
        if (operationCreatedAt !== undefined)
          headers["X-Operation-Created-At"] = operationCreatedAt;
        const response = await demoApi.request(request.url(), {
          method: request.method(),
          headers,
          body: request.postData() ?? undefined,
        });
        await route.fulfill({
          status: response.status,
          contentType: "application/json",
          body: await response.text(),
        });
      });
      await use();
      expect(errors, "No uncaught browser errors or external requests").toEqual(
        [],
      );
    },
    { auto: true },
  ],
});

export { expect };

export function receiptRows(page: Page) {
  return page.locator(
    (page.viewportSize()?.width ?? 0) < 768
      ? ".receipt-card"
      : ".data-table tbody tr",
  );
}

export async function newReceipt(page: Page, lot = "E2E-LOT") {
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  const form = page.getByRole("dialog", { name: "New receipt", exact: true });
  await form
    .getByRole("combobox", { name: "Supplier", exact: true })
    .fill("Shreeji");
  await page.getByRole("option", { name: /Shreeji Yarns/ }).click();
  await form.getByLabel("Net weight", { exact: true }).fill("12.345");
  await form.getByLabel("Lot no", { exact: false }).fill(lot);
  return form;
}
