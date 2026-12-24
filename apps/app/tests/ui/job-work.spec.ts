import type { Locator, Page } from "@playwright/test";
import type { createDemoApi } from "../../scripts/demo/api";
import {
  closeTareBreakdown,
  expect,
  expectLockedMutedNet,
  openTareBreakdown,
  pickTareItems,
  registerRows,
  test,
} from "./fixtures/app";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";

const THEMES = ["light", "dark"] as const;

/** Picks one option from a picker, in the wide dropdown or the phone island. */
async function pickOption(
  page: Page,
  scope: Page | Locator,
  fieldLabel: string,
  searchQuery: string,
  optionMatch: RegExp,
  mobile: boolean,
) {
  const combobox = scope.getByRole("combobox", {
    name: fieldLabel,
    exact: true,
  });
  await combobox.click();
  const input = mobile
    ? page.getByRole("combobox", {
        name: new RegExp(`Search ${fieldLabel}`, "i"),
      })
    : combobox;
  if (await input.count()) await input.fill(searchQuery);
  const option = page.getByRole("option", { name: optionMatch }).first();
  await expect(option).toBeVisible();
  if (mobile) await option.tap();
  else await option.click();
}

/** Rare row or page actions: a wide menu or a phone action sheet. */
async function chooseMoreAction(page: Page, trigger: string, action: string) {
  await page.getByRole("button", { name: trigger, exact: true }).click();
  const item = page
    .getByRole("menuitem", { name: action, exact: true })
    .or(page.getByRole("button", { name: action, exact: true }));
  await item.first().click();
}

async function openSendDetail(page: Page, sendNo: string): Promise<Locator> {
  await page
    .getByRole("button", { name: `Details for ${sendNo}`, exact: true })
    .click();
  const detail = page.locator('[data-work-page="job-work-send-detail"]');
  await expect(detail).toBeVisible();
  return detail;
}

/** A local Date for an ISO `YYYY-MM-DD` day, the way the app parses it. */
function isoDate(iso: string): Date {
  return new Date(
    Number(iso.slice(0, 4)),
    Number(iso.slice(5, 7)) - 1,
    Number(iso.slice(8, 10)),
  );
}

/** The day text the date field shows for a stored ISO day, mirroring fmtDay. */
const DAY_TEXT_FORMAT = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

function dayText(iso: string): string {
  return DAY_TEXT_FORMAT.format(isoDate(iso));
}

const MONTH_NAMES: readonly string[] = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Signed month distance from a "Month YYYY" calendar heading to a date. */
function monthStep(openedLabel: string, target: Date): number {
  const match = /^([A-Za-z]+) (\d{4})$/.exec(openedLabel);
  const openedMonth = match ? MONTH_NAMES.indexOf(match[1]) : -1;
  const openedYear = match ? Number(match[2]) : Number.NaN;
  if (openedMonth < 0 || !Number.isInteger(openedYear)) {
    throw new Error(`Unreadable calendar month heading: "${openedLabel}".`);
  }
  return (
    (target.getFullYear() - openedYear) * 12 + target.getMonth() - openedMonth
  );
}

/**
 * Sets the Due date field by picking the day from its calendar, in the wide
 * popover or the phone sheet.
 */
async function setDueDate(page: Page, form: Locator, iso: string) {
  await form.getByRole("button", { name: /^Choose due date,/ }).click();
  const picker = page.getByRole("dialog", {
    name: "Choose due date",
    exact: true,
  });
  await expect(picker).toBeVisible();
  const target = isoDate(iso);
  // Walk the grid from the month it opens on to the target month.
  const heading = picker.locator(".calendar-heading .sr-only");
  const opened = ((await heading.textContent()) ?? "").trim();
  const step = monthStep(opened, target);
  for (let index = 0; index < Math.abs(step); index += 1) {
    await picker
      .getByRole("button", {
        name: step < 0 ? "Previous month" : "Next month",
        exact: true,
      })
      .click();
  }
  await expect(heading).toHaveText(
    new Intl.DateTimeFormat("en-IN", {
      month: "long",
      year: "numeric",
    }).format(target),
  );
  const dayLabel = new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(target);
  await picker.getByRole("button", { name: dayLabel, exact: true }).click();
}

/** Prints by writing an iframe's srcdoc, so a test can read every page printed. */
async function capturePrints(page: Page) {
  await page.addInitScript(() => {
    const captured: string[] = [];
    (window as unknown as { __capturedPrints?: string[] }).__capturedPrints =
      captured;
    const descriptor = Object.getOwnPropertyDescriptor(
      HTMLIFrameElement.prototype,
      "srcdoc",
    );
    if (descriptor?.set) {
      Object.defineProperty(HTMLIFrameElement.prototype, "srcdoc", {
        configurable: true,
        get() {
          return descriptor.get?.call(this) ?? "";
        },
        set(value: string) {
          captured.push(value);
          descriptor.set?.call(this, value);
        },
      });
    }
    window.print = () => undefined;
  });
}

function readCapturedPrints(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __capturedPrints?: string[] }).__capturedPrints ??
      [],
  );
}

/** Operation headers for a direct demo API write from a UI test. */
function operationHeaders() {
  return {
    "Content-Type": "application/json",
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  };
}

/** Creates a direct 150/48 job work send and returns its id. */
async function createJobWorkSend(
  demoApi: ReturnType<typeof createDemoApi>,
  grossKg: string,
  lotNo: string,
): Promise<{ id: string }> {
  const response = await demoApi.request(
    "http://localhost/api/job-work/sends",
    {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: "demo-company",
          date: "2026-12-17",
          dueDate: null,
          jobWorkerId: "demo-worker",
          jobWorkerName: "Surat Dye Works",
          orderId: null,
          orderNo: "",
          remarks: "",
          closedManually: false,
          rows: [
            {
              key: crypto.randomUUID(),
              boxNo: "",
              lotNo,
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "1",
              grossKg,
              lessKg: "0",
            },
          ],
        },
      }),
    },
  );
  if (response.status !== 201)
    throw new Error(`Could not seed job work send (${response.status})`);
  return (await response.json()) as { id: string };
}

/** Creates a direct receive linked to one send and returns its id. */
async function createLinkedReceive(
  demoApi: ReturnType<typeof createDemoApi>,
  sendId: string,
  grossKg: string,
  lotNo: string,
): Promise<{ id: string }> {
  const response = await demoApi.request(
    "http://localhost/api/job-work/receives",
    {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: "demo-company",
          date: "2026-12-17",
          jobWorkerId: "demo-worker",
          jobWorkerName: "Surat Dye Works",
          workerChallanNo: "",
          orderId: null,
          orderNo: "",
          sendLinks: [{ sendId, sendNo: "" }],
          closeLinkedSends: false,
          tareItems: [],
          remarks: "",
          rows: [
            {
              key: crypto.randomUUID(),
              boxNo: "",
              lotNo,
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "1",
              grossKg,
              baseTareKg: "",
              lessKg: "0",
              isReject: false,
              rejectNote: "",
            },
          ],
        },
      }),
    },
  );
  if (response.status !== 201)
    throw new Error(`Could not seed job work receive (${response.status})`);
  return (await response.json()) as { id: string };
}

for (const theme of THEMES) {
  test(`${theme}: job work registers list seeded sends and receives`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/job-work");
    await expect(
      page.getByRole("heading", { name: "Job work", level: 1 }),
    ).toBeVisible();
    const sections = page.getByRole("group", { name: "Job work section" });
    const sent = sections.getByRole("button", { name: "Sent", exact: true });
    const received = sections.getByRole("button", {
      name: "Received",
      exact: true,
    });
    await expect(sent).toHaveAttribute("aria-pressed", "true");
    await expect(received).toHaveAttribute("aria-pressed", "false");

    const sendSummary = page.getByLabel("Send summary", { exact: true });
    await expect(sendSummary).toContainText("Total net");
    await expect(sendSummary).toContainText("Pending");
    await expect(sendSummary).toContainText("Saved sends");
    await expect(
      page.locator(".register-result-count span").first(),
    ).toHaveText("3");

    const rows = registerRows(page);
    await expect(rows.filter({ hasText: "JW1-1" })).toContainText(
      "Surat Dye Works",
    );
    await expect(rows.filter({ hasText: "JW1-2" })).toContainText("Partial");
    await expect(rows.filter({ hasText: "JW1-3" })).toContainText("Closed");

    if (!isMobile) {
      const search = page.getByRole("searchbox", {
        name: "Search job work challans",
      });
      await search.fill("JW1-2");
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText("JW1-2");
      await search.fill("");
      await expect(rows).toHaveCount(3);
    }

    await received.click();
    await expect(page).toHaveURL(/tab=received/);
    await expect(received).toHaveAttribute("aria-pressed", "true");
    const receiveSummary = page.getByLabel("Receive summary", { exact: true });
    await expect(receiveSummary).toContainText("Good kg");
    await expect(receiveSummary).toContainText("Reject kg");
    await expect(receiveSummary).toContainText("Saved receives");
    await expect(
      page.locator(".register-result-count span").first(),
    ).toHaveText("2");
    await expect(
      page.getByRole("button", { name: "Details for JWR-1", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Details for JWR-2", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Already packed")).toHaveCount(0);
    if (!isMobile) {
      await expect(
        page.locator(".data-table thead th").filter({ hasText: "Type" }),
      ).toHaveCount(0);
    }
    await expect(
      page.getByRole("button", {
        name: "Receive from job worker",
        exact: true,
      }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });

  test(`${theme}: a Job Work Challan saves direct rows and links an order without Packaging import`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/challans?task=new");
    const challanForm = page.locator('[data-work-page="challan-form"]');
    await expect(challanForm).toBeVisible();
    await expect(
      challanForm.getByRole("button", {
        name: "Pick packed boxes",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(challanForm.getByText(/Packaging/i)).toHaveCount(0);

    await page.goto("/job-work?task=new");
    const form = page.locator('[data-work-page="job-work-send-form"]');
    await expect(form).toBeVisible();
    await expect(
      form.getByRole("button", { name: "Pick packed boxes", exact: true }),
    ).toHaveCount(0);
    await expect(form.getByText(/Packaging/i)).toHaveCount(0);
    await pickOption(
      page,
      form,
      "Job worker",
      "Surat Dye Works",
      /Surat Dye Works/,
      isMobile,
    );
    await pickOption(page, form, "Order", "ORD-2", /ORD-2/, isMobile);

    if (isMobile) {
      const sheet = await openRowSheet(
        page,
        form.getByRole("button", { name: "Add row", exact: true }),
        "Add row",
      );
      await sheet.getByLabel("Lot number", { exact: true }).fill("KS-LOOSE-1");
      await sheet.getByLabel("Box number", { exact: true }).fill("BOX-701");
      await pickOption(
        page,
        sheet,
        "Denier / quality",
        "150/48",
        /150\/48/,
        isMobile,
      );
      await sheet.getByLabel("Gross weight", { exact: true }).fill("4");
      await sheet.getByLabel("Cones", { exact: true }).fill("2");
      await saveRowSheet(sheet, "Add row");
    } else {
      // Wide starts with one ready row; fill it directly.
      const row = form.locator("tr.entry-row").first();
      await row
        .getByLabel("Lot number, Row 1", { exact: true })
        .fill("KS-LOOSE-1");
      await row
        .getByLabel("Box number, Row 1", { exact: true })
        .fill("BOX-701");
      const denierCombo = row.getByRole("combobox", {
        name: /^Denier \/ quality/,
      });
      await denierCombo.click();
      await denierCombo.fill("150/48");
      await page
        .getByRole("option", { name: /150\/48/ })
        .first()
        .click();
      await row.getByLabel("Gross weight, Row 1", { exact: true }).fill("4");
      await row.getByLabel("Cones, Row 1", { exact: true }).fill("2");
    }

    await expect(form.getByLabel("Send totals")).toContainText("Total net");
    await page
      .getByRole("button", { name: "Save Job Work Challan", exact: true })
      .click();
    await expect(form).toBeHidden();

    const saved = registerRows(page).filter({ hasText: "JW1-4" });
    await expect(saved).toContainText("Surat Dye Works");
    await expect(saved).toContainText("ORD-2");
    await expect(
      page.locator(".register-result-count span").first(),
    ).toHaveText("4");
  });

  test(`${theme}: Receive back links the send, records shades and saves a direct receive`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/job-work");
    await openSendDetail(page, "JW1-2");
    await chooseMoreAction(
      page,
      "More Job Work Challan actions",
      "Receive back",
    );

    const form = page.locator('[data-work-page="job-work-receive-form"]');
    await expect(form).toBeVisible();
    await expect(
      form.getByRole("button", { name: /Linked sends \(1\)/ }),
    ).toBeVisible();
    await expect(
      form.getByRole("list", { name: "Linked sends" }).getByText("JW1-2"),
    ).toBeVisible();

    await expect(
      form.getByLabel("Already packed for sale", { exact: true }),
    ).toHaveCount(0);
    await expect(form.getByText(/Packaging/i)).toHaveCount(0);

    if (isMobile) {
      const sheet = await openRowSheet(
        page,
        form.getByRole("button", { name: "Edit row 1", exact: true }),
        "Edit row 1",
      );
      await expect(sheet.getByLabel("Lot number", { exact: true })).toHaveValue(
        "KS-JW-150",
      );
      await sheet.getByLabel("Box number", { exact: true }).fill("BOX-601");
      await sheet.getByLabel("Gross weight", { exact: true }).fill("4");
      await sheet.getByLabel("Cones", { exact: true }).fill("3");
      await saveRowSheet(sheet, "Save changes");
    } else {
      const row1 = form.locator("tr.entry-row").first();
      await expect(
        row1.getByLabel("Lot number, Row 1", { exact: true }),
      ).toHaveValue("KS-JW-150");
      await row1
        .getByLabel("Box number, Row 1", { exact: true })
        .fill("BOX-601");
      await row1.getByLabel("Gross weight, Row 1", { exact: true }).fill("4");
      await row1.getByLabel("Cones, Row 1", { exact: true }).fill("3");
    }

    if (isMobile) {
      const sheet = await openRowSheet(
        page,
        form.getByRole("button", { name: "Add row", exact: true }),
        "Add row",
      );
      await sheet.getByLabel("Lot number", { exact: true }).fill("KS-RCV-2");
      await pickOption(
        page,
        sheet,
        "Denier / quality",
        "300/96",
        /300\/96/,
        isMobile,
      );
      await pickOption(page, sheet, "Color", "SKY", /SKY/, isMobile);
      await sheet.getByLabel("Box number", { exact: true }).fill("BOX-602");
      await sheet.getByLabel("Gross weight", { exact: true }).fill("12");
      await sheet.getByLabel("Cones", { exact: true }).fill("2");
      await sheet.getByLabel("Mark as reject", { exact: true }).click();
      await sheet
        .getByLabel("Reject note", { exact: true })
        .fill("Shade patch");
      await saveRowSheet(sheet, "Add row");
    } else {
      await form.getByRole("button", { name: "Add row", exact: true }).click();
      const row2 = form.locator("tr.entry-row").nth(1);
      await row2
        .getByLabel("Lot number, Row 2", { exact: true })
        .fill("KS-RCV-2");
      const denierCombo = row2.getByRole("combobox", {
        name: /^Denier \/ quality/,
      });
      await denierCombo.click();
      await denierCombo.fill("300/96");
      await page
        .getByRole("option", { name: /300\/96/ })
        .first()
        .click();
      const colorCombo = row2.getByRole("combobox", { name: /^Color/ });
      await colorCombo.click();
      await colorCombo.fill("SKY");
      await page.getByRole("option", { name: /SKY/ }).first().click();
      await row2
        .getByLabel("Box number, Row 2", { exact: true })
        .fill("BOX-602");
      await row2.getByLabel("Gross weight, Row 2", { exact: true }).fill("12");
      await row2.getByLabel("Cones, Row 2", { exact: true }).fill("2");
      await row2.getByLabel("Mark as reject", { exact: true }).click();
      // The reject note rides in a sub-row directly beneath its main row.
      await form.getByLabel("Reject note", { exact: true }).fill("Shade patch");
    }

    const balance = form.getByLabel("Sent versus received");
    await expect(balance).toContainText("Still pending");
    await expect(balance).toContainText("Nothing pending");
    const overReceiptWarning =
      "Received weight is above sent pending weight. Saving is allowed.";
    await expect(
      form.getByText(overReceiptWarning, { exact: true }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "Save receive", exact: true })
      .click();
    await expect(form).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Details for JWR-3", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Details for JWR-3", exact: true })
      .click();
    const detail = page.locator('[data-work-page="job-work-receive-detail"]');
    await expect(detail).toBeVisible();
    await expect(
      detail.getByText(
        /^Received .+ kg across linked receives, above .+ kg sent\. Review linked receives or edit this entry\.$/,
      ),
    ).toBeVisible();
    await expect(
      detail.getByLabel("Receive summary", { exact: true }),
    ).not.toContainText("Already packed");
    await expect(
      detail.getByRole("button", { name: "Edit receive", exact: true }),
    ).toBeVisible();
    await expect(
      detail.getByRole("button", { name: "Make challan", exact: true }),
    ).toHaveCount(0);
    await expect(
      detail.getByText("Shade patch", { exact: true }),
    ).toBeVisible();
    await expect(
      detail.getByRole("link", { name: "JW1-2", exact: true }),
    ).toBeVisible();
  });

  test(`${theme}: receive detail warns on cumulative over-receipt across linked receives`, async ({
    page,
    demoApi,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    const send = await createJobWorkSend(demoApi, "100", "KS-OVER-100");
    const first = await createLinkedReceive(
      demoApi,
      send.id,
      "60",
      "KS-OVER-60",
    );
    const detail = page.locator('[data-work-page="job-work-receive-detail"]');
    const anyOverReceipt =
      /^Received .+ kg across linked receives, above .+ kg sent\. Review linked receives or edit this entry\.$/;
    const cumulativeWarning =
      "Received 110 kg across linked receives, above 100 kg sent. Review linked receives or edit this entry.";

    await page.goto(`/job-work?tab=received&record=${first.id}`);
    await expect(detail).toBeVisible();
    await expect(detail.getByText(anyOverReceipt)).toHaveCount(0);

    const second = await createLinkedReceive(
      demoApi,
      send.id,
      "50",
      "KS-OVER-50",
    );
    await page.goto(`/job-work?tab=received&record=${second.id}`);
    await expect(detail).toBeVisible();
    await expect(
      detail.getByText(cumulativeWarning, { exact: true }),
    ).toBeVisible();

    await page.goto(`/job-work?tab=received&record=${first.id}`);
    await expect(detail).toBeVisible();
    await expect(
      detail.getByText(cumulativeWarning, { exact: true }),
    ).toBeVisible();
  });

  test(`${theme}: closing linked Job Work Challans warns about pending weight and asks to confirm`, async ({
    page,
    demoApi,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/job-work?tab=received");
    await page
      .getByRole("button", { name: "Details for JWR-1", exact: true })
      .click();
    const detail = page.locator('[data-work-page="job-work-receive-detail"]');
    await expect(detail).toBeVisible();
    await detail
      .getByRole("button", { name: "Edit receive", exact: true })
      .click();
    const form = page.locator('[data-work-page="job-work-receive-form"]');
    await expect(form).toBeVisible();
    await form
      .getByLabel("Close the linked sends after this receive", {
        exact: true,
      })
      .click();
    await expect(
      form.getByText(
        "4.5 kg will still be pending at the worker after this receive. Closing the linked Job Work Challans is allowed and asks for confirmation before saving.",
        { exact: true },
      ),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    const cancelConfirm = page.getByRole("alertdialog");
    await expect(cancelConfirm).toContainText(
      "Close linked Job Work Challans?",
    );
    await expect(cancelConfirm).toContainText(
      "4.5 kg is still pending at the worker after this receive. Closing the linked Job Work Challans is still allowed.",
    );
    await cancelConfirm
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await expect(cancelConfirm).toBeHidden();
    await expect(form).toBeVisible();

    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    const saveConfirm = page.getByRole("alertdialog");
    await expect(saveConfirm).toContainText("Close linked Job Work Challans?");
    await saveConfirm
      .getByRole("button", { name: "Close and save receive", exact: true })
      .click();
    await expect(form).toBeHidden();

    const sendResponse = await demoApi.request(
      "http://localhost/api/job-work/sends/d1000000-0000-4000-8000-000000000002?company=demo-company",
    );
    const sendBody = (await sendResponse.json()) as {
      record: { closedManually: boolean };
    };
    expect(sendBody.record.closedManually).toBe(true);
  });

  test(`${theme}: Job Work Challan details close and reopen, print and keep change history`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await capturePrints(page);
    await page.goto("/job-work");
    const detail = await openSendDetail(page, "JW1-1");
    const summary = detail.getByLabel("Send summary", { exact: true });
    await expect(summary).not.toContainText("Closed");

    await chooseMoreAction(
      page,
      "More Job Work Challan actions",
      "Close Job Work Challan",
    );
    const closeConfirm = page.getByRole("alertdialog");
    await expect(closeConfirm).toContainText("Close JW1-1?");
    await expect(closeConfirm).toContainText(
      /kg is still pending\. You can still close this Job Work Challan\./,
    );
    await closeConfirm
      .getByRole("button", { name: "Close Job Work Challan", exact: true })
      .click();
    await expect(closeConfirm).toHaveCount(0);
    await expect(summary).toContainText("Closed");

    await chooseMoreAction(
      page,
      "More Job Work Challan actions",
      "Reopen Job Work Challan",
    );
    const reopenConfirm = page.getByRole("alertdialog");
    await expect(reopenConfirm).toContainText("Reopen JW1-1?");
    await expect(reopenConfirm).toContainText(
      /kg is still pending\. You can still reopen this Job Work Challan\./,
    );
    await reopenConfirm
      .getByRole("button", { name: "Reopen Job Work Challan", exact: true })
      .click();
    await expect(reopenConfirm).toHaveCount(0);
    await expect(summary).not.toContainText("Closed");

    await chooseMoreAction(
      page,
      "More Job Work Challan actions",
      "Print Job Work Challan",
    );
    await expect
      .poll(async () => (await readCapturedPrints(page)).length)
      .toBeGreaterThan(0);
    expect((await readCapturedPrints(page)).join("\n")).toContain(
      "Job Work Challan",
    );
    expect((await readCapturedPrints(page)).join("\n")).toContain("JW1-1");

    await chooseMoreAction(
      page,
      "More Job Work Challan actions",
      "Change history",
    );
    const history = page.locator('[data-work-page="job-work-history"]');
    await expect(history).toBeVisible();
    await expect(history.getByText("Version 1", { exact: true })).toBeVisible();
    await expect(history.getByText("Created", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(history).toBeHidden();
    await expect(detail).toBeVisible();
  });

  test(`${theme}: a deleted send waits in the recycle bin and restores`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/job-work");
    const detail = await openSendDetail(page, "JW1-1");
    await detail
      .getByRole("button", { name: "Delete Job Work Challan", exact: true })
      .click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Delete this job work entry?");
    await confirm.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(detail).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Details for JW1-1", exact: true }),
    ).toHaveCount(0);

    await page.goto("/recycle-bin");
    await expect(
      page.getByText("JW1-1 · Surat Dye Works").first(),
    ).toBeVisible();
    // Every row action lives inside the row's three-dot menu now: open it
    // first, then choose Restore from the menu (wide) or the sheet (phone).
    await page
      .getByRole("button", {
        name: "More actions for JW1-1 · Surat Dye Works",
        exact: true,
      })
      .click();
    await page
      .getByRole("menuitem", {
        name: "Restore JW1-1 · Surat Dye Works",
        exact: true,
      })
      .or(
        page.getByRole("button", {
          name: "Restore JW1-1 · Surat Dye Works",
          exact: true,
        }),
      )
      .first()
      .click();
    await expect(page.getByText("JW1-1 · Surat Dye Works")).toHaveCount(0);

    await page.goto("/job-work");
    await expect(
      page.getByRole("button", { name: "Details for JW1-1", exact: true }),
    ).toBeVisible();
  });

  test(`${theme}: a send due date saves, shows overdue and stays editable with linked receives`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });

    // JW1-2 is pending at Surat Dye Works and carries a live linked receive
    // (JWR-1). Set its due date past the worker's alert days so it reads
    // overdue. A fresh page load reads the saved record back, so each readback
    // below starts from the persisted state, not a cached one.
    await page.goto("/job-work");
    const detail = await openSendDetail(page, "JW1-2");
    await detail
      .getByRole("button", { name: "Edit Job Work Challan", exact: true })
      .click();
    const form = page.locator('[data-work-page="job-work-send-form"]');
    await expect(form).toBeVisible();
    const pastDate = new Date(Date.now() - 5 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    await setDueDate(page, form, pastDate);
    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(form).toBeHidden();

    // The due date persisted: reopen the edit form and read it back.
    await page.goto("/job-work");
    const reopened = await openSendDetail(page, "JW1-2");
    await reopened
      .getByRole("button", { name: "Edit Job Work Challan", exact: true })
      .click();
    await expect(form).toBeVisible();
    await expect(
      form.getByRole("button", { name: /^Choose due date,/ }),
    ).toHaveText(dayText(pastDate));

    // The past due date raises an overdue alert on Match & Analysis.
    await page.goto("/analysis");
    const overdueAlert = page
      .locator("a.analysis-alert")
      .filter({ hasText: "Overdue send" })
      .filter({ hasText: "JW1-2" });
    await expect(overdueAlert).toBeVisible();

    // Editing only the due date is a metadata change, so the save stays
    // allowed even with the linked receive.
    await page.goto("/job-work");
    const linkedDetail = await openSendDetail(page, "JW1-2");
    await linkedDetail
      .getByRole("button", { name: "Edit Job Work Challan", exact: true })
      .click();
    await expect(form).toBeVisible();
    const futureDate = new Date(Date.now() + 5 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    await setDueDate(page, form, futureDate);
    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(form).toBeHidden();

    // The new due date persisted on the send with linked receives.
    await page.goto("/job-work");
    const verifyDetail = await openSendDetail(page, "JW1-2");
    await verifyDetail
      .getByRole("button", { name: "Edit Job Work Challan", exact: true })
      .click();
    await expect(form).toBeVisible();
    await expect(
      form.getByRole("button", { name: /^Choose due date,/ }),
    ).toHaveText(dayText(futureDate));
  });

  test(`${theme}: receive rows expose a plain optional Box number and stay editable`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/job-work?tab=received");
    await page
      .getByRole("button", { name: "Details for JWR-2", exact: true })
      .click();
    const detail = page.locator('[data-work-page="job-work-receive-detail"]');
    await expect(detail).toBeVisible();
    await expect(
      detail.getByText("Already packed", { exact: true }),
    ).toHaveCount(0);
    await expect(
      detail.getByText("Used on a challan", { exact: true }),
    ).toHaveCount(0);
    await detail
      .getByRole("button", { name: "Edit receive", exact: true })
      .click();

    const form = page.locator('[data-work-page="job-work-receive-form"]');
    await expect(form).toBeVisible();
    await expect(
      form.getByLabel("Already packed for sale", { exact: true }),
    ).toHaveCount(0);
    await expect(
      form.getByRole("button", { name: /^Tare items/ }),
    ).toBeEnabled();
    await expect(form.getByText(/Packaging/i)).toHaveCount(0);

    if (isMobile) {
      const rowCard = form.locator("section.row-summary").first();
      const sheet = await openRowSheet(
        page,
        rowCard.getByRole("button", { name: "Edit row 1", exact: true }),
        "Edit row 1",
      );
      const boxNumber = sheet.getByLabel("Box number", { exact: true });
      await expect(boxNumber).toBeVisible();
      await expect(boxNumber).not.toHaveAttribute("readonly", "");
      await boxNumber.fill("BOX-801");
      await expect(boxNumber).toHaveValue("BOX-801");
      await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
    } else {
      const row1 = form.locator("tr.entry-row").first();
      const boxNumber = row1.getByLabel("Box number, Row 1", { exact: true });
      await expect(boxNumber).toBeVisible();
      await expect(boxNumber).not.toHaveAttribute("readonly", "");
      await boxNumber.fill("BOX-801");
      await expect(boxNumber).toHaveValue("BOX-801");
    }
  });
}

test("series settings open from Job Work, preview JW1 prefix and suffix, and save them", async ({
  page,
  isMobile,
  demoApi,
}) => {
  await page.goto("/job-work");
  await chooseMoreAction(page, "More job work actions", "Challan series");
  // Both layouts open the series editor; wide keeps the register painted
  // behind the dialog.
  const seriesPage = page.locator('[data-work-page="challan-series"]');
  await expect(seriesPage).toBeVisible();
  await expect(page).toHaveURL(/task=series/);
  if (!isMobile) {
    const register = page.locator(".work-page-host").first();
    await expect(register).not.toHaveAttribute("hidden");
    await expect(register.locator(".page-title")).toHaveText("Job work");
  }
  if (isMobile) {
    await seriesPage
      .getByRole("combobox", { name: "Challan series", exact: true })
      .click();
    await page.getByRole("option", { name: /JW1 Job Work Challan/ }).click();
  } else {
    await seriesPage
      .getByRole("button", { name: /^JW1 Job Work Challan/ })
      .click();
  }
  await expect(
    seriesPage.getByRole("heading", {
      name: "Job Work Challan",
      exact: true,
    }),
  ).toBeVisible();
  const prefix = seriesPage.getByLabel("Prefix for JW1", { exact: true });
  const suffix = seriesPage.getByLabel("Suffix for JW1", { exact: true });
  await expect(prefix).toHaveValue("JW1");
  await expect(suffix).toHaveValue("");
  await expect(seriesPage.locator(".challan-series-preview-value")).toHaveText(
    "JW1-4",
  );
  await prefix.fill("KS/");
  await suffix.fill("/26");
  await expect(seriesPage.locator(".challan-series-preview-value")).toHaveText(
    "KS/4/26",
  );
  await seriesPage
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(seriesPage).toBeHidden();
  await expect(page).not.toHaveURL(/task=series/);

  await page
    .getByRole("button", { name: "New Job Work Challan", exact: true })
    .click();
  const form = page.locator('[data-work-page="job-work-send-form"]');
  await expect(form).toBeVisible();
  const companiesRes = await demoApi.request("http://localhost/api/companies");
  const { companies } = (await companiesRes.json()) as {
    companies: { id: string }[];
  };
  const nextRes = await demoApi.request(
    `http://localhost/api/job-work/sends/next-number?company=${encodeURIComponent(companies[0]!.id)}`,
  );
  const next = (await nextRes.json()) as { number?: string };
  expect(next.number).toBe("KS/4/26");
});

test("the phone send island offers Add & next on a new direct row and keeps an invalid draft open", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The row island is a phone control.");
  await page.goto("/job-work?task=new");
  const form = page.locator('[data-work-page="job-work-send-form"]');
  await expect(form).toBeVisible();
  // Zero-start: a new send on phone opens with no row cards.
  await expect(
    form.getByRole("button", { name: "Edit row 1", exact: true }),
  ).toHaveCount(0);
  await expect(form.locator("section.row-summary")).toHaveCount(0);
  await form.getByRole("button", { name: "Add row", exact: true }).tap();
  const sheet = page.getByRole("dialog", { name: "Add row", exact: true });
  await expect(sheet).toBeVisible();
  // The island offers Add & next beside the Add row submit.
  await expect(
    sheet.getByRole("button", { name: "Add & next", exact: true }),
  ).toBeVisible();
  // An invalid draft keeps the island open and shows its first problem as a
  // toast instead of shifting the sheet with inline error text.
  await sheet.getByLabel("Gross weight", { exact: true }).fill("4");
  await sheet.getByRole("button", { name: "Add & next", exact: true }).click();
  await expect(sheet).toBeVisible();
  const lot = sheet.getByLabel("Lot number", { exact: true });
  await expect(lot).toHaveAttribute("aria-invalid", "true");
  await expect(
    page.locator(".toast-slot", {
      hasText: "Enter a lot number or box number.",
    }),
  ).toBeVisible();
});

test("Job Work Challan keeps simple Gross, Tare and locked Net without tare items", async ({
  page,
  isMobile,
}) => {
  await page.goto("/job-work?task=new");
  const form = page.locator('[data-work-page="job-work-send-form"]');
  await expect(form).toBeVisible();
  await expect(form.getByRole("button", { name: /^Tare items/ })).toHaveCount(
    0,
  );
  await expect(form.getByRole("checkbox", { name: /Manual/i })).toHaveCount(0);

  let rowScope: Locator;
  if (isMobile) {
    rowScope = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add row", exact: true }),
      "Add row",
    );
  } else {
    rowScope = form.locator("tr.entry-row").first();
  }
  const suffix = isMobile ? "" : ", Row 1";
  await expect(
    rowScope.getByLabel(`Base tare${suffix}`, { exact: true }),
  ).toHaveCount(0);
  await rowScope
    .getByLabel(`Gross weight${suffix}`, { exact: true })
    .fill("10");
  await rowScope.getByLabel(`Tare weight${suffix}`, { exact: true }).fill("2");
  const net = isMobile
    ? rowScope.locator("output.draft-derived-value").last()
    : rowScope.locator("div.entry-cell-derived");
  await expectLockedMutedNet(net, "8");
  if (isMobile) {
    await rowScope.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(rowScope).toBeHidden();
  }
});

test("job work receive tare items drive formula tare, direct override and Use formula", async ({
  page,
  isMobile,
}) => {
  await page.goto("/job-work?tab=received&task=new");
  const form = page.locator('[data-work-page="job-work-receive-form"]');
  await expect(form).toBeVisible();
  await expect(form.getByRole("checkbox", { name: /Manual/i })).toHaveCount(0);
  await expect(
    form.getByRole("group", { name: "Weight unit", exact: true }),
  ).toHaveCount(0);
  await pickTareItems(
    page,
    form,
    [/^Paper tube · 0\.025 kg · Per cone$/, /^Carton · 1\.86 kg · Per row$/],
    isMobile,
  );
  const strip = form.getByRole("button", { name: /^Tare items/ });
  await expect(strip).toContainText("2 items");

  let rowScope: Locator;
  if (isMobile) {
    rowScope = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add row", exact: true }),
      "Add row",
    );
  } else {
    rowScope = form.locator("tr.entry-row").first();
  }
  const suffix = isMobile ? "" : ", Row 1";
  const gross = rowScope.getByLabel(`Gross weight${suffix}`, { exact: true });
  const cones = rowScope.getByLabel(`Cones${suffix}`, { exact: true });
  const base = rowScope.getByLabel(`Base tare${suffix}`, { exact: true });
  const tare = rowScope.getByLabel(`Tare weight${suffix}`, { exact: true });
  await gross.fill("10");
  await cones.fill("10");
  await expect(base).toHaveAttribute("placeholder", "0");
  await base.fill("0.5");
  await expect(tare).toHaveValue("2.61");
  const net = isMobile
    ? rowScope.locator("output.draft-derived-value").last()
    : rowScope.locator("output.entry-cell-derived");
  await expectLockedMutedNet(net, "7.39");

  const breakdown = rowScope.getByRole("button", {
    name: `Tare breakdown${suffix}`,
    exact: true,
  });
  let popover = await openTareBreakdown(page, breakdown, isMobile);
  await expect(popover).toContainText("Paper tube (0.025 kg) x 10 = 0.25 kg");
  await expect(popover).toContainText("Carton (1.86 kg, per row)");
  await expect(popover).toContainText("Base tare (0.5 kg)");
  await expect(popover).toContainText("Total = 2.61 kg");
  await closeTareBreakdown(page, breakdown, popover, isMobile);

  await tare.fill("1.5");
  await expect(tare).toHaveValue("1.5");
  await expect(net).toContainText("8.5");
  popover = await openTareBreakdown(page, breakdown, isMobile);
  await expect(popover).toContainText("Entered directly: 1.5 kg");
  await popover
    .getByRole("button", { name: "Use formula", exact: true })
    .click();
  await expect(popover).toBeHidden();
  await expect(tare).toHaveValue("2.61");
  await expect(net).toContainText("7.39");
  if (isMobile) {
    await rowScope.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(rowScope).toBeHidden();
  }
});
