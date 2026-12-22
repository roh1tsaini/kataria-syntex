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

/** The packed-box checklist: a phone island or a wide popover. */
function packedChecklist(page: Page, mobile: boolean): Locator {
  return mobile
    ? page.getByRole("dialog", { name: "Pick packed boxes", exact: true })
    : page.locator('[data-slot="popover-content"]:visible');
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
  month: "short",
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
 * Sets the Due date field. Wide types the ISO day; phone picks it from the
 * calendar sheet, where the input stays read-only.
 */
async function setDueDate(
  page: Page,
  form: Locator,
  iso: string,
  mobile: boolean,
) {
  if (!mobile) {
    await form.getByLabel("Due date", { exact: true }).fill(iso);
    return;
  }
  await form.getByRole("button", { name: /^Choose due date,/ }).click();
  const sheet = page.getByRole("dialog", {
    name: "Choose due date",
    exact: true,
  });
  await expect(sheet).toBeVisible();
  const target = isoDate(iso);
  // Walk the grid from the month it opens on to the target month.
  const heading = sheet.locator(".calendar-heading .sr-only");
  const opened = ((await heading.textContent()) ?? "").trim();
  const step = monthStep(opened, target);
  for (let index = 0; index < Math.abs(step); index += 1) {
    await sheet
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
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(target);
  await sheet.getByRole("button", { name: dayLabel, exact: true }).click();
}

/**
 * The seeded packing entry's id, read from the sample API, so a test opens it
 * by deep link instead of hunting for its row in a virtualized register.
 */
async function packingIdForLot(
  demoApi: { request: (url: string) => Promise<Response> | Response },
  lotNo: string,
): Promise<string> {
  const response = await demoApi.request(
    `http://localhost/api/packing?company=demo-company&q=${encodeURIComponent(lotNo)}`,
  );
  const body = (await response.json()) as {
    records: { id: string; lotNo: string }[];
  };
  const record = body.records.find((row) => row.lotNo === lotNo);
  if (!record) throw new Error(`Missing demo packing entry ${lotNo}`);
  return record.id;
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

/** Puts already-packed receive cartons on a delivery challan so their rows lock. */
async function lockBoxesOnDeliveryChallan(
  demoApi: ReturnType<typeof createDemoApi>,
  boxNos: readonly string[],
) {
  const stockResponse = await demoApi.request(
    "http://localhost/api/challans/stock?company=demo-company",
  );
  const { stock } = (await stockResponse.json()) as {
    stock: {
      id: string;
      lotNo: string | null;
      denier: string | null;
      colorId: string | null;
      box: {
        boxNo: string;
        grossKg: number;
        lessKg: number;
        cones: number;
      } | null;
    }[];
  };
  const rows = boxNos.map((boxNo) => {
    const item = stock.find((row) => row.box?.boxNo === boxNo);
    if (!item || !item.box) throw new Error(`Missing packed box ${boxNo}`);
    return {
      key: crypto.randomUUID(),
      sourceBatchId: item.id,
      boxNo: item.box.boxNo,
      lotNo: item.lotNo ?? "",
      denier: item.denier ?? "",
      colorId: item.colorId,
      colorLabel: "",
      bags: "1",
      cones: String(item.box.cones),
      grossKg: String(item.box.grossKg),
      baseTareKg: "",
      lessKg: String(item.box.lessKg),
    };
  });
  const response = await demoApi.request("http://localhost/api/challans", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      revision: null,
      reason: "",
      fields: {
        companyId: "demo-company",
        challanType: "delivery",
        seriesCode: "DC1",
        customHeading: "",
        date: "2026-12-17",
        partyId: "demo-owner",
        partyName: "Shah Textiles",
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        tareItems: [],
        remarks: "",
        rows,
      },
    }),
  });
  if (response.status !== 201)
    throw new Error(`Could not seed delivery challan (${response.status})`);
}

/** Operation headers for a direct demo API write from a UI test. */
function operationHeaders() {
  return {
    "Content-Type": "application/json",
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  };
}

/** Creates a loose 150/48 job work send and returns its id. */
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
              sourceBatchId: null,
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

/** Creates a loose receive linked to one send and returns its id. */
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
          alreadyPacked: false,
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
    await expect(rows.filter({ hasText: "JWR-2" })).toContainText(
      "Already packed",
    );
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

  test(`${theme}: a send imports a packed box, locks it and leaves the challan picker`, async ({
    page,
    isMobile,
    demoApi,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    // BOX-103 is still free on the seeded KS-JW-150 packing entry.
    await page.goto("/challans?task=new");
    const challanForm = page.locator('[data-work-page="challan-form"]');
    await expect(challanForm).toBeVisible();
    await challanForm
      .getByRole("button", { name: "Pick packed boxes", exact: true })
      .click();
    let checklist = packedChecklist(page, isMobile);
    await expect(
      checklist.locator(".draft-pick-row").filter({ hasText: "BOX-103" }),
    ).toBeVisible();
    await checklist
      .getByRole("button", { name: "Cancel", exact: true })
      .click();

    await page.goto("/job-work?task=new");
    const form = page.locator('[data-work-page="job-work-send-form"]');
    await expect(form).toBeVisible();
    await pickOption(
      page,
      form,
      "Job worker",
      "Surat Dye Works",
      /Surat Dye Works/,
      isMobile,
    );
    await pickOption(page, form, "Order", "ORD-1", /ORD-1/, isMobile);

    await form
      .getByRole("button", { name: "Pick packed boxes", exact: true })
      .click();
    checklist = packedChecklist(page, isMobile);
    await checklist
      .locator(".draft-pick-row")
      .filter({ hasText: "BOX-103" })
      .getByRole("checkbox")
      .click();
    await checklist
      .getByRole("button", { name: "Add 1 box", exact: true })
      .click();

    if (isMobile) {
      const sheet = await openRowSheet(
        page,
        form.getByRole("button", { name: "Add loose row", exact: true }),
        "Add row",
      );
      await sheet.getByLabel("Lot number", { exact: true }).fill("KS-LOOSE-1");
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
      await form
        .getByRole("button", { name: "Add loose row", exact: true })
        .click();
      // Wide entry-table controls carry the row name in their aria-label.
      const row = form.locator("tr.entry-row").nth(1);
      await row
        .getByLabel("Lot number, Row 2", { exact: true })
        .fill("KS-LOOSE-1");
      const denierCombo = row.getByRole("combobox", {
        name: /^Denier \/ quality/,
      });
      await denierCombo.click();
      await denierCombo.fill("150/48");
      await page
        .getByRole("option", { name: /150\/48/ })
        .first()
        .click();
      await row.getByLabel("Gross weight, Row 2", { exact: true }).fill("4");
      await row.getByLabel("Cones, Row 2", { exact: true }).fill("2");
    }

    await expect(form.getByLabel("Send totals")).toContainText("Total net");
    await page
      .getByRole("button", { name: "Save Job Work Challan", exact: true })
      .click();
    await expect(form).toBeHidden();

    const saved = registerRows(page).filter({ hasText: "JW1-4" });
    await expect(saved).toContainText("Surat Dye Works");
    await expect(saved).toContainText("ORD-1");
    await expect(
      page.locator(".register-result-count span").first(),
    ).toHaveText("4");

    await page.goto(
      `/packing?record=${await packingIdForLot(demoApi, "KS-JW-150")}`,
    );
    const packingDetail = page.locator('[data-work-page="packing-detail"]');
    await expect(packingDetail).toBeVisible();
    await expect(
      packingDetail.getByText("Sent to job worker · JW1-4", { exact: true }),
    ).toBeVisible();

    await page.goto("/challans?task=new");
    await expect(challanForm).toBeVisible();
    await challanForm
      .getByRole("button", { name: "Pick packed boxes", exact: true })
      .click();
    checklist = packedChecklist(page, isMobile);
    await expect(checklist.getByText("BOX-501", { exact: true })).toBeVisible();
    await expect(checklist.getByText("BOX-103", { exact: true })).toHaveCount(
      0,
    );
    await checklist
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
  });

  test(`${theme}: Receive back links the send, records shades and packs boxes for a challan`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/job-work");
    const sendDetail = await openSendDetail(page, "JW1-2");
    await sendDetail
      .getByRole("button", { name: "Receive back", exact: true })
      .click();

    const form = page.locator('[data-work-page="job-work-receive-form"]');
    await expect(form).toBeVisible();
    await expect(
      form.getByRole("button", { name: /Linked sends \(1\)/ }),
    ).toBeVisible();
    await expect(
      form.getByRole("list", { name: "Linked sends" }).getByText("JW1-2"),
    ).toBeVisible();

    await form.getByLabel("Already packed for sale", { exact: true }).click();
    await expect(form.getByText(/Packed cartons get a Box No\./)).toBeVisible();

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
    ).toContainText("Already packed");
    await expect(
      detail.getByText("Shade patch", { exact: true }),
    ).toBeVisible();
    await expect(
      detail.getByRole("link", { name: "JW1-2", exact: true }),
    ).toBeVisible();

    await detail
      .getByRole("button", { name: "Make challan", exact: true })
      .click();
    const challanForm = page.locator('[data-work-page="challan-form"]');
    await expect(challanForm).toBeVisible();

    // Make challan prefills the receive's good packed box as a challan row
    // and skips the reject box, so the form holds BOX-601 and never BOX-602.
    if (isMobile) {
      const rowCard = challanForm.locator("section.row-summary").first();
      await expect(rowCard).toContainText("Box BOX-601");
      await expect(challanForm.locator("section.row-summary")).toHaveCount(1);
    } else {
      const row1 = challanForm.locator("tr.entry-row").first();
      // A stock-linked row shows the box number as a read-only cell value.
      await expect(row1.getByText("BOX-601", { exact: true })).toBeVisible();
      await expect(challanForm.locator("tr.entry-row")).toHaveCount(1);
    }
    await expect(challanForm.getByText("BOX-602", { exact: true })).toHaveCount(
      0,
    );

    // The picker offers only boxes this challan does not already hold, so
    // neither the prefilled good box nor the reject box is listed.
    await challanForm
      .getByRole("button", { name: "Pick packed boxes", exact: true })
      .click();
    const checklist = packedChecklist(page, isMobile);
    await expect(
      checklist.locator(".draft-pick-row").filter({ hasText: "BOX-601" }),
    ).toHaveCount(0);
    await expect(
      checklist.locator(".draft-pick-row").filter({ hasText: "BOX-602" }),
    ).toHaveCount(0);
    await checklist
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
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
        "4.415 kg will still be pending at the worker after this receive. Closing the linked Job Work Challans is allowed and asks for confirmation before saving.",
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
      "4.415 kg is still pending at the worker after this receive. Closing the linked Job Work Challans is still allowed.",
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
    isMobile,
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
    await setDueDate(page, form, pastDate, isMobile);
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
    await expect(form.getByLabel("Due date", { exact: true })).toHaveValue(
      dayText(pastDate),
    );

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
    await setDueDate(page, form, futureDate, isMobile);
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
    await expect(form.getByLabel("Due date", { exact: true })).toHaveValue(
      dayText(futureDate),
    );
  });

  test(`${theme}: a receive row whose packed box is on a challan stays locked`, async ({
    page,
    isMobile,
    demoApi,
  }) => {
    await page.emulateMedia({ colorScheme: theme });

    // JWR-2 is an already-packed receive. Put both its cartons on a delivery
    // challan so both rows stay locked.
    await lockBoxesOnDeliveryChallan(demoApi, ["BOX-401", "BOX-402"]);
    await page.goto("/job-work?tab=received");
    await page
      .getByRole("button", { name: "Details for JWR-2", exact: true })
      .click();
    const detail = page.locator('[data-work-page="job-work-receive-detail"]');
    await expect(detail).toBeVisible();
    await detail
      .getByRole("button", { name: "Edit receive", exact: true })
      .click();

    const form = page.locator('[data-work-page="job-work-receive-form"]');
    await expect(form).toBeVisible();
    await expect(
      form.getByRole("button", { name: /^Tare items/ }),
    ).toBeDisabled();

    // The Already packed for sale switch is disabled while locked rows exist.
    const alreadyPacked = form.getByLabel("Already packed for sale", {
      exact: true,
    });
    await expect(alreadyPacked).toBeDisabled();
    await expect(alreadyPacked).toBeChecked();

    if (isMobile) {
      // Phone shows each row as a RowSummaryCard (section.row-summary) that
      // opens a bottom island. The locked row shows a Used on a challan badge
      // and read-only fields.
      const rowCard = form.locator("section.row-summary").first();
      await expect(rowCard.getByText("Used on a challan")).toBeVisible();
      // The remove control is hidden on the card for a locked row.
      await expect(
        rowCard.getByRole("button", { name: "Remove row 1", exact: true }),
      ).toHaveCount(0);
      const sheet = await openRowSheet(
        page,
        rowCard.getByRole("button", { name: "Edit row 1", exact: true }),
        "Edit row 1",
      );
      await expect(
        sheet.getByLabel("Gross weight", { exact: true }),
      ).toHaveAttribute("readonly", "");
      await expect(sheet.getByLabel("Cones", { exact: true })).toHaveAttribute(
        "readonly",
        "",
      );
      await expect(
        sheet.getByLabel("Box number", { exact: true }),
      ).toHaveAttribute("readonly", "");
      await expect(
        sheet.getByLabel("Lot number", { exact: true }),
      ).toHaveAttribute("readonly", "");
      await expect(
        sheet.getByRole("combobox", { name: "Denier / quality", exact: true }),
      ).toBeDisabled();
      await expect(
        sheet.getByRole("combobox", { name: "Color", exact: true }),
      ).toBeDisabled();
      await expect(
        sheet.getByLabel("Base tare", { exact: true }),
      ).toHaveAttribute("readonly", "");
      await expect(
        sheet.getByLabel("Tare weight", { exact: true }),
      ).toHaveAttribute("readonly", "");
      // A locked row's sheet commits with Done, not Save changes.
      await expect(
        sheet.getByRole("button", { name: "Done", exact: true }),
      ).toBeVisible();
      await expect(
        sheet.getByRole("button", { name: "Save changes", exact: true }),
      ).toHaveCount(0);
      await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
      // The second locked row shows the same badge and no Remove control.
      const rowCard2 = form.locator("section.row-summary").nth(1);
      await expect(rowCard2.getByText("Used on a challan")).toBeVisible();
      await expect(
        rowCard2.getByRole("button", { name: "Remove row 2", exact: true }),
      ).toHaveCount(0);
    } else {
      // Wide shows the rows inline with read-only fields and the badge.
      const row1 = form.locator("tr.entry-row").first();
      await expect(row1.getByText("Used on a challan")).toBeVisible();
      await expect(
        row1.getByLabel("Gross weight, Row 1", { exact: true }),
      ).toHaveAttribute("readonly", "");
      await expect(
        row1.getByLabel("Cones, Row 1", { exact: true }),
      ).toHaveAttribute("readonly", "");
      await expect(
        row1.getByLabel("Box number, Row 1", { exact: true }),
      ).toHaveAttribute("readonly", "");
      await expect(
        row1.getByLabel("Lot number, Row 1", { exact: true }),
      ).toHaveAttribute("readonly", "");
      await expect(
        row1.getByRole("combobox", {
          name: "Denier / quality, Row 1",
          exact: true,
        }),
      ).toBeDisabled();
      await expect(
        row1.getByRole("combobox", { name: "Color, Row 1", exact: true }),
      ).toBeDisabled();
      await expect(
        row1.getByLabel("Base tare, Row 1", { exact: true }),
      ).toHaveAttribute("readonly", "");
      await expect(
        row1.getByLabel("Tare weight, Row 1", { exact: true }),
      ).toHaveAttribute("readonly", "");
      await expect(
        row1.getByRole("button", { name: /^Remove row/ }),
      ).toHaveCount(0);

      const row2 = form.locator("tr.entry-row").nth(1);
      await expect(row2.getByText("Used on a challan")).toBeVisible();
      await expect(
        row2.getByLabel("Gross weight, Row 2", { exact: true }),
      ).toHaveAttribute("readonly", "");
    }
  });
}

test("series settings open from Job Work, preview JW1 prefix and suffix, and save them", async ({
  page,
}) => {
  await page.goto("/job-work");
  await chooseMoreAction(page, "More job work actions", "Series settings");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByText("Job Work Challan (JW1)", { exact: true }),
  ).toBeVisible();
  const prefix = dialog.getByLabel("Prefix for JW1", { exact: true });
  const suffix = dialog.getByLabel("Suffix for JW1", { exact: true });
  await expect(prefix).toHaveValue("JW1");
  await expect(suffix).toHaveValue("");
  await expect(
    dialog.getByText("Preview: JW1-4", { exact: true }),
  ).toBeVisible();
  await prefix.fill("KS/");
  await suffix.fill("/26");
  await expect(
    dialog.getByText("Preview: KS/4/26", { exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Save settings", exact: true })
    .click();
  await expect(dialog).toBeHidden();

  await page
    .getByRole("button", { name: "New Job Work Challan", exact: true })
    .click();
  const form = page.locator('[data-work-page="job-work-send-form"]');
  await expect(form).toBeVisible();
  await expect(form.getByText("Next: KS/4/26", { exact: true })).toBeVisible();
});

test("the phone send island offers Add & next on a new loose row and keeps an invalid draft open", async ({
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
  await form.getByRole("button", { name: "Add loose row", exact: true }).tap();
  const sheet = page.getByRole("dialog", { name: "Add row", exact: true });
  await expect(sheet).toBeVisible();
  // The island offers Add & next beside the Add row submit.
  await expect(
    sheet.getByRole("button", { name: "Add & next", exact: true }),
  ).toBeVisible();
  // An invalid draft keeps the island open with its field errors.
  await sheet.getByLabel("Gross weight", { exact: true }).fill("4");
  await sheet.getByRole("button", { name: "Add & next", exact: true }).click();
  await expect(sheet).toBeVisible();
  await expect(
    sheet.getByText("Enter a lot number or box number."),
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
      form.getByRole("button", { name: "Add loose row", exact: true }),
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
