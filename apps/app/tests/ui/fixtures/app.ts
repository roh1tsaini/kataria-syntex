import {
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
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

/** Visible list rows across registers (cards on phone, table rows on wide). */
export function registerRows(page: Page) {
  return page.locator(
    (page.viewportSize()?.width ?? 0) < 768
      ? ".receipt-card:not(.register-loading-card):visible"
      : ".data-table tbody tr:not(.register-virtual-spacer):visible",
  );
}

/** Visible kanban board cards within the page or a specific column. */
export function boardCards(scope: Page | Locator) {
  return scope.locator(".register-board-card:visible");
}

export function receiptRows(page: Page) {
  return registerRows(page);
}

/** True at the phone width that opens search as its own full-screen page. */
export function phoneLayout(page: Page) {
  return (page.viewportSize()?.width ?? 1440) < 768;
}

/**
 * The register rows that carry one record, ready for a tap. Wide narrows the
 * register with its own inline search field and waits for the list to settle,
 * so a click never lands on a moving row. Phone has no register field any more:
 * it keeps every row and picks the record out by its own text, which is the
 * row the person would tap without searching first.
 */
export async function searchAndSettle(
  page: Page,
  search: Locator,
  rows: Locator,
  text: string,
): Promise<Locator> {
  if (phoneLayout(page)) {
    const found = rows.filter({ hasText: text });
    await expect(found.first()).toBeVisible();
    return found;
  }
  await search.fill(text);
  await expect(rows.filter({ hasNotText: text })).toHaveCount(0);
  await expect(rows.filter({ hasText: text }).first()).toBeVisible();
  return rows;
}

/**
 * A job-work send opens from the worker name, which is the first button in its
 * row or phone card, so the send number finds that record first.
 */
export async function openJobSend(page: Page, number: string) {
  await registerRows(page)
    // Row text runs together ("Surat Dye WorksJW1-14 days pending"), so match
    // the element that shows the send number on its own.
    .filter({ has: page.getByText(number, { exact: true }) })
    .first()
    .getByRole("button")
    .first()
    .click();
  await expect(
    page.locator('[data-work-page="job-send-details"]'),
  ).toBeVisible();
}

export async function openReceiptHistory(
  page: Page,
  row: ReturnType<typeof receiptRows>,
) {
  const history = { name: /^Change history for / };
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

/** The read-first receipt page a register name opens. */
export function receiptDetailPage(page: Page) {
  return page.locator('[data-work-page="receipt-detail"]');
}

/** Picks one action from the receipt detail page's More menu or phone sheet. */
export async function openReceiptAction(page: Page, name: string) {
  await page
    .getByRole("button", { name: "More receipt actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name, exact: true })
    .or(
      page
        .getByRole("dialog", {
          name: "More receipt actions",
          exact: true,
        })
        .getByRole("button", { name, exact: true }),
    )
    .click();
}

/** The receipt name is the only link into the record, and it reads first. */
export async function openReceiptDetail(
  page: Page,
  row: ReturnType<typeof receiptRows>,
) {
  await row.getByRole("button", { name: /^Details for / }).click();
  await expect(receiptDetailPage(page)).toBeVisible();
}

/** The detail page's menu carries the receipt form. */
export async function openReceiptEdit(
  page: Page,
  row: ReturnType<typeof receiptRows>,
) {
  await openReceiptDetail(page, row);
  await openReceiptAction(page, "Edit receipt");
  await expect(receiptPage(page)).toBeVisible();
}

export async function newReceipt(page: Page, lot = "E2E-LOT") {
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  return fillNewReceipt(page, receiptPage(page), lot);
}

/**
 * Fills an open receipt form down to its lot number and returns it. The
 * sender, weight and details steps are the same wherever the form was opened.
 */
export async function fillNewReceipt(page: Page, form: Locator, lot: string) {
  await form
    .getByRole("combobox", { name: "Sender", exact: true })
    .fill("Shreeji");
  await page.getByRole("option", { name: /Shreeji Yarns/ }).click();
  const net = form.getByLabel("Net weight", { exact: false });
  await net.fill("12.345");
  await net.blur();
  await form.getByRole("button", { name: "More details", exact: true }).click();
  await form.getByLabel("Lot number", { exact: false }).fill(lot);
  return form;
}
