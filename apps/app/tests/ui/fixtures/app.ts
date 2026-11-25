import { test as base, expect, type Page } from "@playwright/test";
import { createDemoApi } from "../../../scripts/demo/api";

export const test = base.extend<{
  demoApi: ReturnType<typeof createDemoApi>;
  appGuard: void;
}>({
  demoApi: async ({}, use) => use(createDemoApi()),
  appGuard: [
    async ({ page, context, demoApi, baseURL }, use) => {
      const errors: string[] = [];
      if (!baseURL) throw new Error("The demo fixture needs a base URL.");
      const testOrigin = new URL(baseURL).origin;
      page.on("pageerror", (error) => errors.push(error.message));
      // A missed mock must never send stock writes, OTPs or telemetry off-machine.
      await context.route(
        (url) => url.origin !== testOrigin,
        async (route) => {
          const url = new URL(route.request().url());
          errors.push(
            `Unexpected external request: ${url.origin}${url.pathname}`,
          );
          await route.abort();
        },
      );
      await page.route(
        (url) => url.origin === testOrigin && url.pathname.startsWith("/api/"),
        async (route) => {
          const request = route.request();
          const requestHeaders = request.headers();
          const headers: Record<string, string> = {
            "Content-Type": "application/json",
          };
          const operationId = requestHeaders["x-operation-id"];
          const operationCreatedAt = requestHeaders["x-operation-created-at"];
          if (operationId !== undefined)
            headers["X-Operation-Id"] = operationId;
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
        },
      );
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
      ? ".receipt-card:visible"
      : ".data-table tbody tr:visible",
  );
}

export async function openReceiptHistory(
  page: Page,
  row: ReturnType<typeof receiptRows>,
) {
  const history = { name: /^History for / };
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    await row.getByRole("button", { name: /^More actions for / }).click();
    await page.getByRole("button", history).click();
  } else {
    await row.getByRole("button", history).click();
  }
}

/** The dedicated receipt work page (not a dialog). */
export function receiptPage(page: Page) {
  return page.locator('[data-work-page="receipt"]');
}

/** The dedicated receipt-stock work page. */
export function stockPage(page: Page) {
  return page.locator('[data-work-page="receipt-stock"]');
}

/** The dedicated entry-history work page. */
export function historyPage(page: Page) {
  return page.locator('[data-work-page="receipt-history"]');
}

export async function newReceipt(page: Page, lot = "E2E-LOT") {
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  const form = receiptPage(page);
  await form
    .getByRole("combobox", { name: "Sender", exact: true })
    .fill("Shreeji");
  await page.getByRole("option", { name: /Shreeji Yarns/ }).click();
  await form.getByLabel("Net weight", { exact: false }).fill("12.345");
  await form.getByLabel("Lot no", { exact: false }).fill(lot);
  return form;
}
