import {
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  createSampleInstance,
  type SampleStaff,
} from "../../fixtures/sample-api";

/**
 * A popup takes the keyboard a moment after it is painted, and a test is faster
 * than a person. Escape and the arrows therefore wait until an open popup holds
 * the focus; a popup that leaves it to the page costs one second at most.
 */
function settleFocusBeforeKeys(page: Page) {
  const press = page.keyboard.press.bind(page.keyboard);
  page.keyboard.press = async (key, options) => {
    if (/^(Escape|Arrow(Up|Down))$/.test(key))
      await page
        .waitForFunction(
          () => {
            const open = [
              ...document.querySelectorAll<HTMLElement>(
                '[role="dialog"], [role="alertdialog"], [role="menu"]',
              ),
            ].filter((popup) => popup.checkVisibility() && !popup.inert);
            const active = document.activeElement;
            return (
              open.length === 0 ||
              open.some((popup) => popup.contains(active)) ||
              active?.getAttribute("role") === "combobox"
            );
          },
          undefined,
          { timeout: 1_000 },
        )
        .catch(() => undefined);
    await press(key, options);
  };
}

export const test = base.extend<{
  /** Signs the test in as staff with this access; null keeps the developer. */
  staff: SampleStaff | null;
  sample: ReturnType<typeof createSampleInstance>;
  sampleApi: ReturnType<typeof createSampleInstance>["app"];
  appGuard: void;
}>({
  staff: [null, { option: true }],
  sample: async ({ staff }, use) =>
    use(createSampleInstance(staff ?? undefined)),
  sampleApi: async ({ sample }, use) => use(sample.app),
  appGuard: [
    async ({ page, context, sampleApi, baseURL }, use) => {
      settleFocusBeforeKeys(page);
      const errors: string[] = [];
      if (!baseURL) throw new Error("The Dev mode fixture needs a base URL.");
      const testOrigin = new URL(baseURL).origin;
      page.on("pageerror", (error) => errors.push(error.message));
      // An error boundary hides a broken component from the page, not from here.
      page.on("console", (message) => {
        if (message.type() === "error" && /^\w*Error: /.test(message.text()))
          errors.push(message.text());
      });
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
          // Device info travels in the standard device headers on the unified
          // login calls, so the proxy forwards them untouched.
          const deviceLabel = requestHeaders["x-device-label"];
          const deviceFingerprint = requestHeaders["x-device-fingerprint"];
          const platform = requestHeaders["x-platform"];
          const userAgent = requestHeaders["user-agent"];
          if (deviceLabel !== undefined)
            headers["X-Device-Label"] = deviceLabel;
          if (deviceFingerprint !== undefined)
            headers["X-Device-Fingerprint"] = deviceFingerprint;
          if (platform !== undefined) headers["X-Platform"] = platform;
          if (userAgent !== undefined) headers["User-Agent"] = userAgent;
          const response = await sampleApi.request(request.url(), {
            method: request.method(),
            headers,
            body: request.postData() ?? undefined,
          });
          const authVersion = response.headers.get("X-Auth-Version");
          await route.fulfill({
            status: response.status,
            contentType: "application/json",
            headers: authVersion ? { "X-Auth-Version": authVersion } : {},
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

/** Visible shade-card tiles in the Color recipes register on either layout. */
export function colorRecipeTiles(page: Page) {
  return page.locator(".color-recipe-tile:visible");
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

/** The open row menu's choices: an anchored menu on wide, an island of
 *  buttons on phone. Each is named for its record, such as `Edit Ravi`. */
export function menuChoices(page: Page) {
  return phoneLayout(page)
    ? page.getByRole("dialog").getByRole("group").getByRole("button")
    : page.getByRole("menuitem");
}

/** One choice of the open row menu, by the start of its name. */
export function menuChoice(page: Page, name: RegExp) {
  return phoneLayout(page)
    ? page.getByRole("dialog").getByRole("button", { name })
    : page.getByRole("menuitem", { name });
}

/** The dedicated order form work page. */
export function orderFormPage(page: Page) {
  return page.locator('[data-work-page="order-form"]');
}

/** Chooses one option of a field in the order form, on any width. */
export async function pickOrderField(
  page: Page,
  form: Locator,
  field: string,
  option: string | RegExp,
) {
  await form.getByRole("combobox", { name: field, exact: true }).click();
  await page
    .getByRole("option", { name: option, exact: typeof option === "string" })
    .first()
    .click();
}

/**
 * Opens a fresh order form, picks the party and the yarn (150/48) every save
 * needs, and returns the form. Passing `cones` fills Cones so a caller can
 * watch a draft value survive.
 */
export async function newOrder(page: Page, cones?: string) {
  await page.goto("/orders");
  await expect(
    page
      .locator(
        ".data-table tbody tr[data-index], .receipt-card:not(.register-loading-card)",
      )
      .first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = orderFormPage(page);
  await pickOrderField(page, form, "Party", /Shah Textiles/);
  await pickOrderField(page, form, "Denier", "150/48");
  if (cones) await form.getByLabel("Cones", { exact: true }).fill(cones);
  return form;
}

/** A half-filled challan: a whole page on a PC, so tabs and sidebar stay in
 *  reach beside it. */
export async function startChallan(page: Page, remarks: string) {
  await page.goto("/challans?task=new");
  const form = page.locator('[data-work-page="challan-form"]');
  await form.getByLabel("Remarks", { exact: true }).fill(remarks);
  return form;
}

/** Ticks tare items under Add tare, then closes its popup or sheet. */
export async function pickTareItems(
  page: Page,
  form: Locator,
  names: readonly RegExp[],
  isMobile: boolean,
) {
  await form.getByRole("button", { name: "Add tare", exact: true }).click();
  for (const name of names) {
    await page.getByRole("checkbox", { name }).click();
  }
  if (isMobile) {
    await page
      .getByRole("dialog", { name: "Add tare", exact: true })
      .getByRole("button", { name: "Done", exact: true })
      .click();
  } else {
    await page.keyboard.press("Escape");
  }
}

/** Opens the working behind a row's total tare by hover on PC or tap on phone. */
export async function openTareWorking(
  page: Page,
  trigger: Locator,
  isMobile: boolean,
) {
  if (isMobile) await trigger.click();
  else await trigger.hover();
  const popover = page.locator('[data-slot="popover-content"]:visible');
  await expect(popover).toBeVisible();
  return popover;
}

/** Closes an open tare working without dismissing a surrounding row sheet. */
export async function closeTareWorking(
  page: Page,
  trigger: Locator,
  popover: Locator,
  isMobile: boolean,
) {
  if (isMobile) {
    await trigger.click();
  } else {
    await page.keyboard.press("Escape");
    await page.mouse.move(0, 0);
  }
  await expect(popover).toBeHidden();
}

/** The worked-out Net is only read, never an editable input. */
export async function expectLockedNet(net: Locator, text: string) {
  await expect(net).toContainText(text);
  const style = await net.evaluate((element) => {
    const computed = getComputedStyle(element);
    return {
      editable:
        element.tagName === "INPUT" ||
        element.tagName === "TEXTAREA" ||
        element.tagName === "SELECT" ||
        (element instanceof HTMLElement && element.isContentEditable),
      border: computed.borderTopWidth,
      cursor: computed.cursor,
    };
  });
  expect(style.editable).toBe(false);
  expect(style.border).not.toBe("0px");
  expect(style.cursor).toBe("default");
}

/** Leaves the open task: a PC window has Close, a phone page has Back. */
export async function closeWork(page: Page): Promise<void> {
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Close", exact: true })
    .or(page.getByRole("button", { name: "Back", exact: true }))
    .click();
}

/** A challan opens on its paper; its figures, facts and tables are one tap on. */
export async function showDetails(view: Locator): Promise<void> {
  await view.getByRole("button", { name: "Details", exact: true }).click();
}

/** One figure in the Summary at the foot of a challan form. */
export function challanTotal(
  form: Locator,
  name: "boxes" | "cones" | "gross" | "tare" | "net",
) {
  const label =
    name === "boxes" || name === "cones"
      ? `Total ${name}`
      : `Total ${name} weight`;
  return form
    .getByRole("region", { name: "Summary", exact: true })
    .locator("dl > div")
    .filter({ hasText: label })
    .locator("dd");
}

/** Extra open orders, for a list long enough to scroll. */
export async function addOpenOrders(
  sampleApi: ReturnType<typeof createSampleInstance>["app"],
  count: number,
) {
  for (let index = 0; index < count; index += 1) {
    const response = await sampleApi.request("/api/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": crypto.randomUUID(),
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify({
        companyId: "test-company",
        date: `2026-08-${String(index + 1).padStart(2, "0")}`,
        orders: [
          {
            partyId: "test-supplier-1",
            deliveryLocationId: null,
            denier: "150/48",
            colorId: null,
            jobWorkerId: null,
            targetKg: 10,
            targetCones: null,
            notes: null,
          },
        ],
      }),
    });
    expect(response.status).toBe(201);
  }
}

/** Opens a card's or row's three dots and takes one of their actions. */
export async function pickRowAction(row: Locator, action: string | RegExp) {
  await row.getByRole("button", { name: /^More actions for / }).click();
  await row
    .page()
    .locator('[role="menuitem"], .ui-field-sheet button')
    .filter({ hasText: action })
    .first()
    .click();
}
