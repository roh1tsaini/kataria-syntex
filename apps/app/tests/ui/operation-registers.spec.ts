import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";
import {
  closeTareBreakdown,
  expectLockedMutedNet,
  openTareBreakdown,
  pickTareItems,
  registerRows,
} from "./fixtures/app";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";

let demoApi: ReturnType<typeof createDemoApi>;

/** Challans keeps its secondary page actions in one "More" menu. */
async function openChallanAction(page: Page, name: string) {
  await page
    .getByRole("button", { name: "More challan actions", exact: true })
    .click();
  // Wide layouts open a menu; phone opens a sheet of buttons.
  await page
    .getByRole("menuitem", { name, exact: true })
    .or(
      page
        .getByRole("dialog", { name: "More challan actions", exact: true })
        .getByRole("button", { name, exact: true }),
    )
    .click();
}

test.beforeEach(async ({ page }) => {
  demoApi = createDemoApi();
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(request.headers())) {
      headers[key] = value;
    }
    const result = await demoApi.request(request.url(), {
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
});

async function pickOption(
  page: Page,
  scope: Page | ReturnType<Page["locator"]>,
  fieldLabel: string,
  searchQuery: string,
  optionMatch: RegExp,
  isMobile: boolean,
) {
  const combobox = scope.getByRole("combobox", {
    name: fieldLabel,
    exact: true,
  });
  await combobox.click();
  const input = isMobile
    ? page.getByRole("combobox", {
        name: new RegExp(`Search ${fieldLabel}`, "i"),
      })
    : combobox;
  if (await input.count()) {
    await input.fill(searchQuery);
  }
  const option = page.getByRole("option", { name: optionMatch }).first();
  await expect(option).toBeVisible();
  if (isMobile) {
    await option.tap();
  } else {
    await option.click();
  }
}

/** The packed-box checklist: a phone island or a wide popover. */
function packedChecklist(page: Page, isMobile: boolean) {
  return isMobile
    ? page.getByRole("dialog", { name: "Pick packed boxes", exact: true })
    : page.locator('[data-slot="popover-content"]:visible');
}

/** Picks one packed box by lot number through the bulk "Pick packed boxes" checklist. */
async function pickPackedBoxByLot(
  page: Page,
  challanForm: ReturnType<Page["locator"]>,
  lotNo: string,
  isMobile: boolean,
) {
  await challanForm
    .getByRole("button", { name: "Pick packed boxes", exact: true })
    .click();
  const checklist = packedChecklist(page, isMobile);
  await checklist
    .getByRole("searchbox", { name: "Search packed boxes", exact: true })
    .fill(lotNo);
  await checklist.getByRole("checkbox", { name: new RegExp(lotNo) }).click();
  await checklist
    .getByRole("button", { name: "Add 1 box", exact: true })
    .click();
}

async function seedDemoParties(lotNo = "KS-PACK-90") {
  const companiesRes = await demoApi.request("http://localhost/api/companies");
  const { companies } = (await companiesRes.json()) as {
    companies: {
      id: string;
      name: string;
    }[];
  };
  const companyId = companies[0]!.id;
  const partyRes = await demoApi.request("http://localhost/api/masters/party");
  const parties = (
    (await partyRes.json()) as {
      records: { id: string; name: string }[];
    }
  ).records;
  const partyId = parties[0]!.id;
  const customerName = "Shah Textiles";
  return {
    companyId,
    partyId,
    lotNo,
    partyName: parties[0]!.name,
    customerName,
  };
}

/** Opens the Lot, shade and denier row and fills the lot the boxes carry. */
async function fillPackingLot(
  form: ReturnType<Page["locator"]>,
  lotNo: string,
) {
  const summary = form.getByRole("button", {
    name: "Lot, shade and denier",
    exact: true,
  });
  if ((await summary.getAttribute("aria-expanded")) !== "true")
    await summary.click();
  await form.getByLabel("Lot number", { exact: true }).fill(lotNo);
}

/** Reads the challan number the form is about to assign. The seeded test workspace
 *  already holds challans, so no test may pin the next number by hand. */
async function nextChallanNumber(form: ReturnType<Page["locator"]>) {
  const line = form.getByText(/Next: DC1-\d+ · FY /);
  await expect(line).toBeVisible();
  const number = /Next: (DC1-\d+)/.exec((await line.textContent()) ?? "")?.[1];
  if (!number) throw new Error("Missing next challan number");
  return number;
}

test("packing, delivery challan packed-box lock, history, and recycle bin persist across reload", async ({
  page,
  isMobile,
}) => {
  const { lotNo, partyName } = await seedDemoParties("KS-LOCK-1");

  await page.goto("/packing");
  // The seeded test workspace ships saved packing entries, so the register opens on
  // records instead of the empty state.
  await expect(
    page.getByRole("button", { name: /^Details for / }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "New packing", exact: true }).click();

  const packingForm = page.locator('[data-work-page="packing-form"]');
  await expect(packingForm).toBeVisible();
  await expect(
    packingForm.getByLabel("Packing totals", { exact: true }),
  ).toHaveCount(0);
  await expect(packingForm.getByText("Assigned when saved")).toHaveCount(0);
  await expect(packingForm.getByLabel("Box number")).toHaveCount(0);
  // Lot, shade and denier name the stock the boxes carry, so they start open.
  const lotSummary = packingForm.getByRole("button", {
    name: "Lot, shade and denier",
    exact: true,
  });
  await expect(lotSummary).toBeVisible();
  await expect(lotSummary).toHaveAttribute("aria-expanded", "true");
  await expect(
    packingForm.getByLabel("Lot number", { exact: true }),
  ).toBeVisible();
  await expect(
    packingForm.getByRole("button", { name: /^Tare items/ }),
  ).toBeVisible();
  await expect(
    packingForm.getByRole("combobox", { name: "Tube tare", exact: true }),
  ).toHaveCount(0);
  await expect(
    packingForm.getByRole("combobox", { name: "Box tare", exact: true }),
  ).toHaveCount(0);
  await fillPackingLot(packingForm, lotNo);
  await expect(lotSummary).toHaveAttribute("aria-expanded", "true");

  if (isMobile) {
    // A new packing on phone starts with no box cards: the list is empty and
    // the first box comes from the Add button's row sheet.
    await expect(
      packingForm.getByRole("button", { name: "Edit box 1", exact: true }),
    ).toHaveCount(0);
    await expect(packingForm.locator("section.row-summary")).toHaveCount(0);
    const box1 = await openRowSheet(
      page,
      packingForm.getByRole("button", { name: "Add box", exact: true }),
      "Add box",
    );
    await expect(box1.getByText("Assigned when saved")).toHaveCount(0);
    await box1.getByLabel("Gross weight", { exact: true }).fill("10");
    await box1.getByLabel("Cones", { exact: true }).fill("10");
    await saveRowSheet(box1, "Add box");

    const totalsBar = packingForm.getByLabel("Packing totals", { exact: true });
    await expect(totalsBar).toBeVisible();
    await expect(totalsBar).toContainText(
      "0 rejects. In-app only, not in packed totals.",
    );
    expect(
      await totalsBar.evaluate(
        (element) => getComputedStyle(element).borderTopWidth,
      ),
    ).toBe("0px");

    const box2 = await openRowSheet(
      page,
      packingForm.getByRole("button", { name: "Add box", exact: true }),
      "Add box",
    );
    await box2.getByLabel("Gross weight", { exact: true }).fill("12");
    await box2.getByLabel("Cones", { exact: true }).fill("12");
    // The phone island tucks reject details into their own disclosure.
    await box2
      .getByRole("button", { name: "Packing reject", exact: true })
      .click();
    await box2
      .getByRole("checkbox", { name: "Mark as packing reject" })
      .click();
    await box2.getByLabel("Reject note", { exact: true }).fill("Oil stain");
    await saveRowSheet(box2, "Add box");
  } else {
    const rows = packingForm.locator("tr.entry-row");
    await rows.nth(0).getByLabel("Gross weight", { exact: true }).fill("10");
    await rows.nth(0).getByLabel("Cones", { exact: true }).fill("10");
    const totalsBar = packingForm.getByLabel("Packing totals", {
      exact: true,
    });
    await expect(totalsBar).toBeVisible();
    await expect(totalsBar).toContainText(
      "0 rejects. In-app only, not in packed totals.",
    );
    await packingForm
      .getByRole("button", { name: "Add box", exact: true })
      .click();
    await rows.nth(1).getByLabel("Gross weight", { exact: true }).fill("12");
    await rows.nth(1).getByLabel("Cones", { exact: true }).fill("12");
    await rows
      .nth(1)
      .getByRole("checkbox", { name: "Mark as packing reject" })
      .click();
    // The reject note rides in a sub-row directly beneath its main row.
    await packingForm
      .getByLabel("Reject note", { exact: true })
      .fill("Oil stain");
  }

  // Packed totals count only the good box; the reject box stays a separate
  // in-app note.
  const packingTotalsBar = packingForm.getByLabel("Packing totals", {
    exact: true,
  });
  await expect(packingTotalsBar.locator('[data-total="net"]')).toContainText(
    "10 kg",
  );
  await expect(packingTotalsBar).toContainText(
    /Reject: 1\s+box \(12 kg\)\. In-app only, not in packed totals\./,
  );

  await page.getByRole("button", { name: "Save packing", exact: true }).click();
  await expect(packingForm).toBeHidden();
  await expect(
    page.getByRole("button", { name: `Details for ${lotNo}`, exact: true }),
  ).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("button", { name: `Details for ${lotNo}`, exact: true }),
  ).toBeVisible();

  await page.goto("/challans");
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const challanForm = page.locator('[data-work-page="challan-form"]');
  await expect(challanForm.getByLabel("Challan number")).toHaveCount(0);
  // Seeded challans already fill DC1, so this entry is told its own number.
  const challanNo = await nextChallanNumber(challanForm);
  await expect(
    challanForm.getByLabel("Challan totals", { exact: true }),
  ).toHaveCount(0);
  await pickOption(
    page,
    challanForm,
    "Party",
    partyName,
    new RegExp(partyName),
    isMobile,
  );

  // A new challan on phone starts with no item cards.
  if (isMobile) {
    await expect(
      challanForm.getByRole("button", { name: "Edit item 1", exact: true }),
    ).toHaveCount(0);
  }
  // Pick the packed box through the bulk checklist, not a per-row picker.
  await pickPackedBoxByLot(page, challanForm, lotNo, isMobile);
  // The packed box fills lot, denier and weights from its stock source and
  // locks the weights against editing.
  if (isMobile) {
    const item1 = challanForm.getByRole("region", {
      name: "Item 1",
      exact: true,
    });
    await expect(item1).toContainText(lotNo);
    const editSheet = await openRowSheet(
      page,
      item1.getByRole("button", { name: "Edit item 1", exact: true }),
      "Edit item 1",
    );
    await expect(
      editSheet.getByLabel("Gross weight", { exact: true }),
    ).toHaveAttribute("readonly", "");
    await editSheet
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await expect(editSheet).toBeHidden();
  } else {
    const row1 = challanForm.locator("tr.entry-row").first();
    await expect(row1.getByText(lotNo, { exact: true })).toBeVisible();
    await expect(
      row1.getByLabel("Gross weight, Item 1", { exact: true }),
    ).toHaveAttribute("readonly", "");
  }
  await expect(
    challanForm.getByLabel("Challan totals", { exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(challanForm).toBeHidden();
  const challanRow = page.getByRole("button", {
    name: new RegExp(`^Details for ${challanNo}\\b`),
  });
  await expect(challanRow).toBeVisible();

  await page.reload();
  await expect(challanRow).toBeVisible();

  // Reopen the challan and verify edit reason validation & history.
  await challanRow.click();
  // A saved record opens its read-first page; editing is one step on.
  const savedChallanDetail = page.locator('[data-work-page="challan-detail"]');
  await expect(savedChallanDetail).toBeVisible();
  // The detail header shows only the combined Tare total.
  await expect(
    savedChallanDetail.getByLabel("Challan summary", { exact: true }),
  ).toContainText("Tare");
  await expect(
    savedChallanDetail.getByText("Tare items", { exact: true }),
  ).toHaveCount(0);
  await expect(
    savedChallanDetail.getByText("Base tare", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Edit challan", exact: true }).click();
  await expect(challanForm).toBeVisible();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.getByText("Enter a reason for these changes."),
  ).toBeVisible();
  await challanForm
    .getByLabel("Reason for changes", { exact: true })
    .fill("Updated gate pass note");
  await challanForm.getByLabel("Remarks", { exact: true }).fill("Gate 2");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(challanForm).toBeHidden();
  // A save returns to the page it came from: the challan's read-first page.
  await expect(page.locator('[data-work-page="challan-detail"]')).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(challanRow).toBeVisible();

  // Every row action lives inside the row's three-dot menu now: open it
  // first, then choose the action from the menu (wide) or the sheet (phone).
  await page
    .getByRole("button", {
      name: `More actions for ${challanNo}`,
      exact: true,
    })
    .click();
  await page
    .getByRole("menuitem", {
      name: `Change history for ${challanNo}`,
      exact: true,
    })
    .or(
      page.getByRole("button", {
        name: `Change history for ${challanNo}`,
        exact: true,
      }),
    )
    .first()
    .click();
  await expect(page.getByText("Updated gate pass note")).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();

  // Verify packed-box lock on packing: box 1 locked, box 2 still editable!
  await page.goto("/packing");
  await page
    .getByRole("button", { name: `Details for ${lotNo}`, exact: true })
    .click();
  // The read-first page names the boxes a challan already uses, and editing
  // is one step on from it.
  await expect(page.locator('[data-work-page="packing-detail"]')).toBeVisible();
  const boxCards = page.locator(
    '[data-work-page="packing-detail"] section.job-batch',
  );
  // Each box names its own pool status: the box on this challan, and the
  // reject beside it. The old single "Used in challan" line is gone.
  await expect(
    boxCards.nth(0).getByText(`On challan · ${challanNo}`),
  ).toBeVisible();
  await expect(
    boxCards.nth(1).getByText("Reject", { exact: true }),
  ).toBeVisible();
  await expect(
    boxCards.nth(1).getByText("Oil stain", { exact: true }),
  ).toBeVisible();
  const packingSummary = page.getByLabel("Packing summary", { exact: true });
  await expect(packingSummary.locator(".job-summary-value")).toContainText(
    "10 kg",
  );
  await expect(packingSummary.locator(".job-summary-tail")).toContainText(
    /1\s+box/,
  );
  await expect(
    page.locator('[data-work-page="packing-detail"] .screen-notice'),
  ).toContainText(
    /Reject: 1\s+box \(12 kg\)\. In-app only, not in packed totals or print\./,
  );
  await expect(page.getByText("Used in challan")).toHaveCount(0);
  await page.getByRole("button", { name: "Edit packing", exact: true }).click();
  await expect(page.locator('[data-work-page="packing-form"]')).toBeVisible();
  await expect(
    page
      .locator('[data-work-page="packing-form"]')
      .getByRole("button", { name: /^Tare items/ }),
  ).toBeDisabled();
  // Lot, shade and denier fold into one summary row; open it when folded.
  const stockRow = page.getByRole("button", {
    name: "Lot, shade and denier",
    exact: true,
  });
  if ((await stockRow.getAttribute("aria-expanded")) === "false") {
    await stockRow.click();
  }
  await expect(page.getByLabel("Lot number", { exact: true })).toHaveAttribute(
    "readonly",
    "",
  );
  if (isMobile) {
    await expect(
      page.getByRole("button", { name: "Remove box 1", exact: true }),
    ).toHaveCount(0);
    const box2 = await openRowSheet(
      page,
      page.getByRole("button", { name: "Edit box 2", exact: true }),
      "Edit box 2",
    );
    const box2Gross = box2.getByLabel("Gross weight", { exact: true });
    await box2Gross.fill("13");
    await saveRowSheet(box2, "Save changes");
  } else {
    const cards = page.locator('[data-work-page="packing-form"] tr.entry-row');
    await expect(
      cards.nth(0).getByLabel("Gross weight", { exact: true }),
    ).toHaveAttribute("readonly", "");
    await expect(
      cards.nth(0).getByLabel("Base tare", { exact: true }),
    ).toHaveAttribute("readonly", "");
    await expect(
      cards.nth(0).getByLabel("Tare weight", { exact: true }),
    ).toHaveAttribute("readonly", "");
    await expect(
      cards.nth(1).getByLabel("Gross weight", { exact: true }),
    ).not.toHaveAttribute("readonly", "");
    await cards.nth(1).getByLabel("Gross weight", { exact: true }).fill("13");
  }
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.locator('[data-work-page="packing-form"]')).toBeHidden();
  // A save returns to the page it came from: the packing entry's read-first page.
  await expect(page.locator('[data-work-page="packing-detail"]')).toBeVisible();
});

test("packing details names each box's stock status instead of a bare used lock", async ({
  page,
  isMobile,
}) => {
  await page.goto("/packing");
  const search = page.getByRole("searchbox", {
    name: "Search packing entries",
  });
  const boxCards = page.locator(
    '[data-work-page="packing-detail"] section.job-batch',
  );
  // Phone keeps register search in the shell search page, so it opens the
  // entry by deep link instead of narrowing the register list.
  const packingIdForLot = async (lotNo: string): Promise<string> => {
    const response = await demoApi.request(
      `http://localhost/api/packing?company=demo-company&q=${encodeURIComponent(lotNo)}`,
    );
    const body = (await response.json()) as {
      records: { id: string; lotNo: string }[];
    };
    const record = body.records.find((row) => row.lotNo === lotNo);
    if (!record) throw new Error(`Missing demo packing entry ${lotNo}`);
    return record.id;
  };
  const open = async (lotNo: string) => {
    if (isMobile) {
      await page.goto(`/packing?record=${await packingIdForLot(lotNo)}`);
    } else {
      await search.fill(lotNo);
      await page
        .getByRole("button", { name: `Details for ${lotNo}`, exact: true })
        .click();
    }
    await expect(
      page.locator('[data-work-page="packing-detail"]'),
    ).toBeVisible();
  };

  // Seeded boxes already sit with job workers, on challans or free.
  await open("KS-JW-150");
  await expect(
    boxCards.nth(0).getByText("Sent to job worker · JW1-1"),
  ).toBeVisible();
  await expect(
    boxCards.nth(1).getByText("Sent to job worker · JW1-2"),
  ).toBeVisible();
  await expect(
    boxCards.nth(2).getByText("Available", { exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('[data-work-page="packing-detail"] .screen-notice'),
  ).toContainText("0 rejects. In-app only, not in packed totals or print.");
  await page.getByRole("button", { name: "Back", exact: true }).click();

  await open("KS-SALE-75");
  await expect(boxCards.nth(0).getByText("On challan · DC1-1")).toBeVisible();
  await expect(boxCards.nth(1).getByText("On challan · DC1-2")).toBeVisible();
});

test("color recipes add, search, sort and edit denier, color and note records on the detached page", async ({
  page,
  isMobile,
}) => {
  await page.goto("/color-recipes");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Color recipes",
      exact: true,
    }),
  ).toBeVisible();
  // The page keeps one denier and color pair with an optional note: no dye
  // suggestions.
  await expect(
    page.getByRole("button", { name: "New recipe", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Add recipe", exact: true }).click();
  const form = page.locator('[data-work-page="color-recipe-form"]');
  await expect(form).toBeVisible();
  await expect(page).toHaveURL(/\/color-recipes$/);
  await expect(
    form.getByRole("heading", { name: "Add recipe", exact: true }),
  ).toBeVisible();
  const denier = form.getByRole("combobox", { name: "Denier", exact: true });
  const color = form.getByRole("combobox", { name: "Color", exact: true });
  const note = form.getByLabel("Note", { exact: true });
  await expect(denier).toBeVisible();
  await expect(color).toBeVisible();
  await expect(note).toBeVisible();
  await expect(note).toHaveAttribute("maxlength", "1000");
  // The old one-field color name popup and its recipe fields are gone.
  await expect(form.getByLabel("Color name", { exact: true })).toHaveCount(0);
  await expect(form.getByLabel("Shade name", { exact: true })).toHaveCount(0);
  await expect(form.getByLabel("Shade code", { exact: true })).toHaveCount(0);
  await expect(
    form.getByRole("combobox", { name: "Denier / quality", exact: true }),
  ).toHaveCount(0);
  await expect(
    form.getByRole("button", { name: "Add ingredient", exact: true }),
  ).toHaveCount(0);
  await expect(form.getByRole("button", { name: /Delete/ })).toHaveCount(0);
  await pickOption(page, form, "Denier", "150/48", /^150\/48$/, isMobile);
  await pickOption(page, form, "Color", "RED", /^RED$/, isMobile);
  await note.fill("Peacock blue dye cycle");

  // A failed save keeps the draft in the dialog and shows one error notice.
  const failSave = async (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal_server_error" }),
    });
  };
  await page.route("**/api/color-recipes", failSave);
  await form.getByRole("button", { name: "Add recipe", exact: true }).click();
  await expect(
    form.getByText("Something went wrong on our side. Try again in a moment."),
  ).toBeVisible();
  // The phone picker is a button that reads its pick; the wide one is an
  // input that holds the pick as its value.
  if (isMobile) {
    await expect(denier).toHaveText("150/48");
    await expect(color).toHaveText("RED");
  } else {
    await expect(denier).toHaveValue("150/48");
    await expect(color).toHaveValue("RED");
  }
  await expect(note).toHaveValue("Peacock blue dye cycle");
  await page.unroute("**/api/color-recipes", failSave);
  await form.getByRole("button", { name: "Add recipe", exact: true }).click();
  await expect(form).toBeHidden();
  const createdRow = registerRows(page).filter({
    hasText: "Peacock blue dye cycle",
  });
  await expect(createdRow).toHaveCount(1);
  await expect(createdRow).toContainText("150/48");
  await expect(createdRow).toContainText("RED");
  await expect(
    page.getByRole("button", { name: "Edit 150/48 · RED", exact: true }),
  ).toBeVisible();

  // A second recipe for the same denier and color is refused in the dialog.
  await page.getByRole("button", { name: "Add recipe", exact: true }).click();
  await expect(form).toBeVisible();
  await pickOption(page, form, "Denier", "150/48", /^150\/48$/, isMobile);
  await pickOption(page, form, "Color", "RED", /^RED$/, isMobile);
  await form.getByRole("button", { name: "Add recipe", exact: true }).click();
  await expect(form.getByRole("alert")).toContainText(
    "A recipe already uses this denier and color. Open it or choose another color.",
  );
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Close", exact: true }).click();
  const discard = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(form).toBeHidden();

  // Search and the sort control live in the wide toolbar; a phone register
  // keeps every row and sorts from its floating Sort sheet instead.
  if (!isMobile) {
    const search = page.getByRole("searchbox");
    await search.fill("peacock");
    await expect(createdRow).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Edit 150/48 · Maroon", exact: true }),
    ).toHaveCount(0);
    await search.fill("");
    const rows = page.locator(
      ".data-table tbody tr:not(.register-virtual-spacer):visible",
    );
    const firstRowName = async () =>
      (await rows.first().textContent())?.trim() ?? "";
    const denierRows = () => rows.filter({ hasText: "150/48" });
    await expect(
      page.getByRole("combobox", { name: "Sort records" }),
    ).toContainText("Denier: A to Z");
    await expect.poll(firstRowName).toContain("75/36");
    await expect(denierRows().nth(0)).toContainText("Maroon");
    await expect(denierRows().nth(1)).toContainText("RED");
    await page.getByRole("combobox", { name: "Sort records" }).click();
    await page.getByRole("option", { name: "Denier: Z to A" }).click();
    await expect.poll(firstRowName).toContain("300/96");
    await page.getByRole("combobox", { name: "Sort records" }).click();
    await page.getByRole("option", { name: "Denier: A to Z" }).click();
    await expect.poll(firstRowName).toContain("75/36");
  }

  // Edit keeps the denier and color picks and updates the note.
  await page
    .getByRole("button", { name: "Edit 150/48 · RED", exact: true })
    .click();
  await expect(
    form.getByRole("heading", { name: "Edit recipe", exact: true }),
  ).toBeVisible();
  if (isMobile) {
    await expect(denier).toHaveText("150/48");
    await expect(color).toHaveText("RED");
  } else {
    await expect(denier).toHaveValue("150/48");
    await expect(color).toHaveValue("RED");
  }
  await expect(note).toHaveValue("Peacock blue dye cycle");
  await note.fill("Peacock blue revised cycle");
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(form).toBeHidden();
  const updatedRow = registerRows(page).filter({
    hasText: "Peacock blue revised cycle",
  });
  await expect(updatedRow).toHaveCount(1);
  await expect(updatedRow).toContainText("150/48");
  await expect(updatedRow).toContainText("RED");

  // The saved recipe survives a reload and never reaches the color book.
  await page.reload();
  await expect(updatedRow).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Edit 150/48 · RED", exact: true }),
  ).toBeVisible();
  await page.goto("/masters?list=color");
  await expect(
    page.getByText("Peacock blue revised cycle", { exact: true }),
  ).toHaveCount(0);

  // Delete moves the recipe to the recycle bin, where it restores to the page.
  await page.goto("/color-recipes");
  await page
    .getByRole("button", { name: "More actions for 150/48 · RED", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Delete 150/48 · RED", exact: true })
    .or(page.getByRole("button", { name: "Delete 150/48 · RED", exact: true }))
    .first()
    .click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Delete this recipe?");
  await expect(confirm).toContainText(
    "The recipe moves to the Recycle bin for 30 days.",
  );
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(updatedRow).toHaveCount(0);

  await page.goto("/recycle-bin");
  const binRow = registerRows(page).filter({ hasText: "150/48 · RED" });
  await expect(binRow).toHaveCount(1);
  await expect(binRow).toContainText("Color recipe");
  await expect(binRow).toContainText("Peacock blue revised cycle");
  // Color recipes are shared across firms, so the row carries no firm label.
  await expect(binRow).not.toContainText("Kataria Syntex");
  await page
    .getByRole("button", { name: "More actions for 150/48 · RED", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Restore 150/48 · RED", exact: true })
    .or(page.getByRole("button", { name: "Restore 150/48 · RED", exact: true }))
    .first()
    .click();
  await expect(binRow).toHaveCount(0);

  await page.goto("/color-recipes");
  await expect(
    page.getByRole("button", { name: "Edit 150/48 · RED", exact: true }),
  ).toBeVisible();
  await expect(
    registerRows(page).filter({ hasText: "Peacock blue revised cycle" }),
  ).toHaveCount(1);
});

test("packing customer defaults stickers, challan saves without reference fields, and series FY reset toggles cleanly", async ({
  page,
  isMobile,
}) => {
  const { lotNo, customerName } = await seedDemoParties("KS-FIELDS-1");

  // Configure DC1 financial-year reset in Series settings.
  await page.goto("/challans");
  await openChallanAction(page, "Series settings");
  const seriesDialog = page.getByRole("dialog");
  await expect(seriesDialog).toBeVisible();
  const dcReset = seriesDialog.getByLabel("Reset DC1 every 1 April", {
    exact: true,
  });
  await expect(dcReset).not.toBeChecked();
  await dcReset.click();
  await expect(dcReset).toBeChecked();
  await seriesDialog
    .getByRole("button", {
      name: "Save settings",
      exact: true,
    })
    .click();
  await expect(seriesDialog).toBeHidden();

  // Save a packing entry with a customer, then confirm Stickers defaults to that customer.
  await page.goto("/packing");
  await page.getByRole("button", { name: "New packing", exact: true }).click();
  const packingForm = page.locator('[data-work-page="packing-form"]');
  await fillPackingLot(packingForm, lotNo);
  await pickOption(
    page,
    packingForm,
    "Customer",
    customerName,
    new RegExp(customerName),
    isMobile,
  );
  if (isMobile) {
    const box1 = await openRowSheet(
      page,
      packingForm.getByRole("button", { name: "Add box", exact: true }),
      "Add box",
    );
    await box1.getByLabel("Gross weight", { exact: true }).fill("10");
    await box1.getByLabel("Cones", { exact: true }).fill("10");
    await saveRowSheet(box1, "Add box");
  } else {
    const card = packingForm.locator("tr.entry-row").first();
    await card.getByLabel("Gross weight", { exact: true }).fill("10");
    await card.getByLabel("Cones", { exact: true }).fill("10");
  }
  await page.getByRole("button", { name: "Save packing", exact: true }).click();
  await expect(packingForm).toBeHidden();

  // Every row action lives inside the row's three-dot menu now. The saved
  // row may still be arriving: wait for its trigger before opening it.
  const packMore = page.getByRole("button", {
    name: `More actions for ${lotNo}`,
    exact: true,
  });
  await expect(packMore).toBeVisible();
  await packMore.click();
  const printStickersBtn = page
    .getByRole("menuitem", {
      name: `Print stickers for ${lotNo}`,
      exact: true,
    })
    .or(
      page.getByRole("button", {
        name: `Print stickers for ${lotNo}`,
        exact: true,
      }),
    );
  await printStickersBtn.first().click();
  const stickerDialog = page.getByRole("dialog");
  const stickerParty = stickerDialog.getByRole("combobox", {
    name: "Party on stickers",
    exact: true,
  });
  if (isMobile) {
    await expect(stickerParty).toContainText(customerName);
  } else {
    await expect(stickerParty).toHaveValue(customerName);
  }
  await stickerDialog
    .getByRole("button", { name: isMobile ? "Close" : "Cancel", exact: true })
    .click();

  // Create a challan without reference fields, then save and reopen it.
  await page.goto("/challans");
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const challanForm = page.locator('[data-work-page="challan-form"]');
  const expectNoReferences = async () => {
    await expect(
      challanForm.getByRole("button", { name: /^References/ }),
    ).toHaveCount(0);
    for (const label of [
      "Broker",
      "Buyer's order number",
      "Invoice number",
      "HSN code",
    ]) {
      await expect(challanForm.getByLabel(label, { exact: true })).toHaveCount(
        0,
      );
    }
  };
  const challanNo = await nextChallanNumber(challanForm);
  await pickOption(
    page,
    challanForm,
    "Party",
    customerName,
    new RegExp(customerName),
    isMobile,
  );
  // Pick the packed box through the bulk checklist, not a per-row picker.
  await pickPackedBoxByLot(page, challanForm, lotNo, isMobile);

  await expectNoReferences();
  await challanForm
    .getByLabel("Remarks", { exact: true })
    .fill("Leave with security");

  await page.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(challanForm).toBeHidden();
  const challanRow = page.getByRole("button", {
    name: new RegExp(`^Details for ${challanNo}\\b`),
  });
  await expect(challanRow).toBeVisible();

  // An ordinary edit reopens with its saved data and still has no references.
  await challanRow.click();
  await page.getByRole("button", { name: "Edit challan", exact: true }).click();
  await expect(challanForm.getByLabel("Remarks", { exact: true })).toHaveValue(
    "Leave with security",
  );
  await expectNoReferences();
});

test("series settings holds per-series terms and adds a custom numbering series", async ({
  page,
}) => {
  await page.goto("/challans");
  await openChallanAction(page, "Series settings");
  const seriesDialog = page.getByRole("dialog");
  await expect(seriesDialog).toBeVisible();

  // Every series row carries Prefix and Suffix inputs with a live preview.
  const dcPrefix = seriesDialog.getByLabel("Prefix for DC1", { exact: true });
  const dcSuffix = seriesDialog.getByLabel("Suffix for DC1", { exact: true });
  await expect(dcPrefix).toHaveValue("DC1");
  await expect(dcSuffix).toHaveValue("");
  await expect(
    seriesDialog.getByText("Preview: DC1-3", { exact: true }),
  ).toBeVisible();
  await expect(
    seriesDialog.getByLabel("Prefix for CH1", { exact: true }),
  ).toHaveValue("CH1");
  await expect(
    seriesDialog.getByLabel("Suffix for CH1", { exact: true }),
  ).toHaveValue("");
  await expect(
    seriesDialog.getByText("Preview: CH1-2", { exact: true }),
  ).toBeVisible();
  await expect(
    seriesDialog.getByText("Job Work Challan (JW1)", { exact: true }),
  ).toBeVisible();
  await expect(
    seriesDialog.getByLabel("Prefix for JW1", { exact: true }),
  ).toHaveValue("JW1");
  await expect(
    seriesDialog.getByLabel("Suffix for JW1", { exact: true }),
  ).toHaveValue("");
  await expect(
    seriesDialog.getByText("Preview: JW1-4", { exact: true }),
  ).toBeVisible();
  await dcPrefix.fill("KS/");
  await dcSuffix.fill("/26");
  await expect(
    seriesDialog.getByText("Preview: KS/3/26", { exact: true }),
  ).toBeVisible();

  // Every series row offers a Terms toggle that expands a textarea.
  const dcTermsToggle = seriesDialog
    .getByRole("button", {
      name: "Terms",
      exact: true,
    })
    .first();
  await dcTermsToggle.click();
  const termsHint = seriesDialog.getByText(
    "Printed on challans using this numbering. Leave blank to print no terms on this series.",
    { exact: true },
  );
  await expect(termsHint).toBeVisible();
  await expect(termsHint).not.toContainText("Surat");
  await expect(seriesDialog.getByText(/Surat/)).toHaveCount(0);
  const dcTerms = seriesDialog.getByLabel("Terms for DC1", { exact: true });
  await expect(dcTerms).toBeVisible();
  await dcTerms.fill("1. Check material on receipt.\n2. Surat jurisdiction.");

  // Add a custom numbering series with its own prefix, suffix and terms.
  await seriesDialog
    .getByRole("button", { name: "Add custom series", exact: true })
    .click();
  await seriesDialog.getByLabel("Series code", { exact: true }).fill("EXP");
  await seriesDialog
    .getByLabel("Name / heading", { exact: true })
    .fill("Export challan");
  await seriesDialog.getByLabel("Prefix", { exact: true }).last().fill("EXP/");
  await seriesDialog.getByLabel("Suffix", { exact: true }).last().fill("/26");
  await expect(
    seriesDialog.getByText("Preview: EXP/1/26", { exact: true }),
  ).toBeVisible();
  await seriesDialog
    .getByLabel("Terms", { exact: true })
    .last()
    .fill("Export terms line.");
  await seriesDialog
    .getByRole("button", { name: "Add series", exact: true })
    .click();

  // The new series appears as a pending row badged New with its preview.
  await expect(seriesDialog.getByText("EXP", { exact: true })).toBeVisible();
  await expect(
    seriesDialog.getByText("Export challan", { exact: true }),
  ).toBeVisible();
  await expect(
    seriesDialog.getByText("Preview: EXP/1/26", { exact: true }),
  ).toBeVisible();
  await expect(seriesDialog.getByText("New", { exact: true })).toBeVisible();

  await seriesDialog
    .getByRole("button", { name: "Save settings", exact: true })
    .click();
  await expect(seriesDialog).toBeHidden();

  // Reopening shows the saved numbering and the custom series persisted.
  await openChallanAction(page, "Series settings");
  const reopened = page.getByRole("dialog");
  await expect(reopened).toBeVisible();
  await expect(
    reopened.getByLabel("Prefix for DC1", { exact: true }),
  ).toHaveValue("KS/");
  await expect(
    reopened.getByLabel("Suffix for DC1", { exact: true }),
  ).toHaveValue("/26");
  await expect(reopened.getByText("EXP", { exact: true })).toBeVisible();
  await expect(
    reopened.getByText("Export challan", { exact: true }),
  ).toBeVisible();
  await expect(
    reopened.getByLabel("Prefix for EXP", { exact: true }),
  ).toHaveValue("EXP/");
  await expect(
    reopened.getByLabel("Suffix for EXP", { exact: true }),
  ).toHaveValue("/26");
  await expect(
    reopened.getByText("Preview: EXP/1/26", { exact: true }),
  ).toBeVisible();
});

test("phone row sheet holds steady between pointerdown and click when tapping Tick straight after typing a weight", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone row sheet only");
  await page.setViewportSize({ width: 412, height: 915 });
  const { lotNo } = await seedDemoParties("KS-STEADY-1");
  await page.goto("/packing");
  await page.getByRole("button", { name: "New packing", exact: true }).click();
  const packingForm = page.locator('[data-work-page="packing-form"]');
  await fillPackingLot(packingForm, lotNo);

  // A new packing on phone starts empty: the first box comes from Add box.
  const box1 = await openRowSheet(
    page,
    packingForm.getByRole("button", { name: "Add box", exact: true }),
    "Add box",
  );
  await box1.getByLabel("Cones", { exact: true }).fill("10");
  const gross = box1.getByLabel("Gross weight", { exact: true });
  await gross.tap();
  await gross.fill("12.5");

  const tick = box1.getByRole("button", { name: "Add box", exact: true });
  await tick.evaluate((button) => {
    const sheet = button.closest('[data-slot="dialog-content"]');
    const record: Record<
      string,
      { top: number; bottom: number; height: number }
    > = {};
    (
      window as unknown as {
        __sheetBoxes?: typeof record;
      }
    ).__sheetBoxes = record;
    const capture = (phase: string) => {
      const rect = sheet?.getBoundingClientRect();
      if (rect) {
        record[phase] = {
          top: rect.top,
          bottom: rect.bottom,
          height: rect.height,
        };
      }
    };
    button.addEventListener("pointerdown", () => capture("pointerdown"), true);
    button.addEventListener("pointerup", () => capture("pointerup"), true);
    button.addEventListener("click", () => capture("click"), true);
  });

  await tick.tap();
  await expect(box1).toBeHidden();

  const boxes = await page.evaluate(
    () =>
      (
        window as unknown as {
          __sheetBoxes?: Record<
            string,
            { top: number; bottom: number; height: number }
          >;
        }
      ).__sheetBoxes,
  );
  expect(boxes?.pointerdown).toBeDefined();
  expect(boxes?.pointerup).toBeDefined();
  expect(boxes?.click).toEqual(boxes?.pointerdown);
  await expect(packingForm.getByText(/10 cones/).first()).toBeVisible();
  await expect(packingForm.getByText(/Gross 12\.5/).first()).toBeVisible();
});

test("packing folds lot details into a summary disclosure and opens it on manual change or invalid save", async ({
  page,
  isMobile,
}) => {
  await page.goto("/packing?task=new");
  const packingForm = page.locator('[data-work-page="packing-form"]');
  await expect(packingForm).toBeVisible();
  const summary = packingForm.getByRole("button", {
    name: "Lot, shade and denier",
    exact: true,
  });
  await expect(summary).toHaveAttribute("aria-expanded", "true");
  const lotInput = packingForm.getByLabel("Lot number", { exact: true });
  await expect(lotInput).toBeVisible();
  // Order and Job work receive are optional links: they are offered, but a
  // packing entry saves without either.
  const orderLink = packingForm.getByRole("combobox", {
    name: "Order",
    exact: true,
  });
  const receiveLink = packingForm.getByRole("combobox", {
    name: "Job work receive",
    exact: true,
  });
  await expect(orderLink).toBeVisible();
  await expect(orderLink).not.toHaveAttribute("aria-required", "true");
  await expect(receiveLink).toBeVisible();
  await expect(receiveLink).not.toHaveAttribute("aria-required", "true");

  if (isMobile) {
    const box1 = await openRowSheet(
      page,
      packingForm.getByRole("button", { name: "Add box", exact: true }),
      "Add box",
    );
    await box1.getByLabel("Gross weight", { exact: true }).fill("10");
    await box1.getByLabel("Cones", { exact: true }).fill("10");
    await saveRowSheet(box1, "Add box");
  } else {
    const card = packingForm.locator("tr.entry-row").first();
    await card.getByLabel("Gross weight", { exact: true }).fill("10");
    await card.getByLabel("Cones", { exact: true }).fill("10");
  }

  await lotInput.evaluate((element) => element.removeAttribute("maxlength"));
  await lotInput.fill("K".repeat(41));

  // Collapse manually, then submit and confirm failed save opens the row and focuses Lot number.
  await summary.click();
  await expect(summary).toHaveAttribute("aria-expanded", "false");
  await expect(
    packingForm.getByLabel("Lot number", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Save packing", exact: true }).click();
  await expect(summary).toHaveAttribute("aria-expanded", "true");
  await expect(
    packingForm.getByText("Lot number must be 40 characters or fewer."),
  ).toBeVisible();
  await expect(
    packingForm.getByLabel("Lot number", { exact: true }),
  ).toBeFocused();
});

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

/** Packs one box of `cones` cones, on the wide card or in the phone island. */
async function packFirstBox(
  page: Page,
  form: ReturnType<Page["locator"]>,
  isMobile: boolean,
  gross: string,
  cones: string,
) {
  if (isMobile) {
    // A new packing on phone starts empty: the first box comes from Add box.
    const box = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add box", exact: true }),
      "Add box",
    );
    await box.getByLabel("Gross weight", { exact: true }).fill(gross);
    await box.getByLabel("Cones", { exact: true }).fill(cones);
    await saveRowSheet(box, "Add box");
    return;
  }
  const card = form.locator("tr.entry-row").first();
  await card.getByLabel("Gross weight", { exact: true }).fill(gross);
  await card.getByLabel("Cones", { exact: true }).fill(cones);
}

test("a delivery challan takes several packed boxes in one pick", async ({
  page,
  isMobile,
}) => {
  const { lotNo } = await seedDemoParties("KS-PICK-1");

  // Two packed boxes in one entry, both still free for a challan.
  await page.goto("/packing?task=new");
  const packingForm = page.locator('[data-work-page="packing-form"]');
  await expect(packingForm).toBeVisible();
  await fillPackingLot(packingForm, lotNo);
  if (isMobile) {
    const box1 = await openRowSheet(
      page,
      packingForm.getByRole("button", { name: "Add box", exact: true }),
      "Add box",
    );
    await box1.getByLabel("Gross weight", { exact: true }).fill("10");
    await box1.getByLabel("Cones", { exact: true }).fill("10");
    await saveRowSheet(box1, "Add box");
    const box2 = await openRowSheet(
      page,
      packingForm.getByRole("button", { name: "Add box", exact: true }),
      "Add box",
    );
    // A new box repeats the cones of the box before it.
    await expect(box2.getByLabel("Cones", { exact: true })).toHaveValue("10");
    await box2.getByLabel("Gross weight", { exact: true }).fill("12");
    await saveRowSheet(box2, "Add box");
  } else {
    const cards = packingForm.locator("tr.entry-row");
    await cards.nth(0).getByLabel("Gross weight", { exact: true }).fill("10");
    await cards.nth(0).getByLabel("Cones", { exact: true }).fill("10");
    await packingForm
      .getByRole("button", { name: "Add box", exact: true })
      .click();
    // A new box repeats the cones of the box before it.
    await expect(cards.nth(1).getByLabel("Cones", { exact: true })).toHaveValue(
      "10",
    );
    await cards.nth(1).getByLabel("Gross weight", { exact: true }).fill("12");
  }
  await page.getByRole("button", { name: "Save packing", exact: true }).click();
  await expect(packingForm).toBeHidden();

  await page.goto("/challans?task=new");
  const challanForm = page.locator('[data-work-page="challan-form"]');
  await expect(challanForm).toBeVisible();
  // Loose stock keeps its own action beside the packed-box pick.
  await expect(
    challanForm.getByRole("button", { name: "Add item", exact: true }),
  ).toBeVisible();
  // Delivery challans offer the packed-box pick and Order link; Custom
  // challans are standalone and hide both.
  const typeField = challanForm.getByRole("combobox", {
    name: "Challan type",
    exact: true,
  });
  const chooseType = async (type: string) => {
    await typeField.click();
    await page.getByRole("option", { name: type, exact: true }).click();
  };
  await expect(
    challanForm.getByRole("combobox", { name: "Order", exact: true }),
  ).toBeVisible();
  await expect(
    challanForm.getByRole("button", {
      name: "Pick packed boxes",
      exact: true,
    }),
  ).toBeVisible();
  await chooseType("Custom challan");
  await expect(
    challanForm.getByRole("combobox", { name: "Order", exact: true }),
  ).toHaveCount(0);
  await expect(
    challanForm.getByRole("button", {
      name: "Pick packed boxes",
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    challanForm.getByLabel("Custom heading", { exact: true }),
  ).toBeVisible();
  await expect(
    challanForm.getByLabel("Series code", { exact: true }),
  ).toBeVisible();
  await expect(
    challanForm.getByRole("button", { name: "Add item", exact: true }),
  ).toBeVisible();
  await chooseType("Delivery challan (DC1)");
  await expect(
    challanForm.getByRole("combobox", { name: "Order", exact: true }),
  ).toBeVisible();
  await expect(
    challanForm.getByRole("button", {
      name: "Pick packed boxes",
      exact: true,
    }),
  ).toBeVisible();

  // The seeded test workspace already holds free packed boxes, so the checklist is
  // read from the same stock the form sees, and only this entry's boxes are
  // picked from it.
  const stockResponse = await demoApi.request(
    "http://localhost/api/challans/stock?company=demo-company",
  );
  const { stock } = (await stockResponse.json()) as {
    stock: {
      id: string;
      lotNo: string | null;
      box: { boxNo: string } | null;
    }[];
  };
  const pickable = stock.filter((item) => item.box);
  const picked = pickable.filter((item) => item.lotNo === lotNo);
  expect(picked).toHaveLength(2);
  const pickedBoxNos = picked.map((item) => item.box?.boxNo ?? "");
  await challanForm
    .getByRole("button", { name: "Pick packed boxes", exact: true })
    .click();
  const checklist = isMobile
    ? page.getByRole("dialog", { name: "Pick packed boxes", exact: true })
    : page.locator('[data-slot="popover-content"]:visible');
  const boxes = checklist.getByRole("checkbox");
  await expect(boxes).toHaveCount(pickable.length);
  for (const boxNo of pickedBoxNos) {
    await checklist.getByRole("checkbox", { name: new RegExp(boxNo) }).click();
  }
  await checklist
    .getByRole("button", { name: "Add 2 boxes", exact: true })
    .click();

  // One whole-box row each, and the untouched starting row made way.
  // Phone shows summary-card regions; wide shows entry-table rows.
  const itemRow = (name: string) =>
    isMobile
      ? challanForm.getByRole("region", { name, exact: true })
      : challanForm.getByRole("row", { name, exact: true });
  await expect(itemRow("Item 1")).toContainText(pickedBoxNos[0] ?? "");
  await expect(itemRow("Item 2")).toContainText(pickedBoxNos[1] ?? "");
  await expect(itemRow("Item 3")).toHaveCount(0);
});

test("Save & print stickers opens the sticker popup and never prints by itself", async ({
  page,
  isMobile,
}) => {
  await capturePrints(page);
  const { lotNo } = await seedDemoParties("KS-STICK-1");

  await page.goto("/packing?task=new");
  const packingForm = page.locator('[data-work-page="packing-form"]');
  await expect(packingForm).toBeVisible();
  // A blank starting box has nothing to print, so the action waits for it.
  await expect(
    page.getByRole("button", { name: "Save & print stickers", exact: true }),
  ).toHaveCount(0);
  await fillPackingLot(packingForm, lotNo);
  await packFirstBox(page, packingForm, isMobile, "10", "10");

  await page
    .getByRole("button", { name: "Save & print stickers", exact: true })
    .click();
  await expect(packingForm).toBeHidden();

  // The owner's rule: the popup always opens and never prints on its own.
  const stickerDialog = page.getByRole("dialog", {
    name: "Print stickers",
    exact: true,
  });
  await expect(stickerDialog).toBeVisible();
  await expect(
    stickerDialog.getByRole("combobox", {
      name: "Party on stickers",
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __capturedPrints?: string[] }).__capturedPrints
          ?.length ?? 0,
    ),
  ).toBe(0);
  await stickerDialog
    .getByRole("button", { name: isMobile ? "Close" : "Cancel", exact: true })
    .click();
  await expect(stickerDialog).toBeHidden();
});

test("a failed Save & print never arms the next plain Save to print", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide box cards keep the invalid box on screen.");
  await capturePrints(page);
  const { lotNo } = await seedDemoParties("KS-STICK-2");

  await page.goto("/packing?task=new");
  const packingForm = page.locator('[data-work-page="packing-form"]');
  await expect(packingForm).toBeVisible();
  await fillPackingLot(packingForm, lotNo);
  // Cones without a gross weight: printable, but not yet valid to save.
  await packFirstBox(page, packingForm, isMobile, "", "10");
  await page
    .getByRole("button", { name: "Save & print stickers", exact: true })
    .click();
  // Validation stops the save on the form; nothing is saved or printed.
  await expect(packingForm).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Print stickers", exact: true }),
  ).toHaveCount(0);

  await packFirstBox(page, packingForm, isMobile, "10", "10");
  await page.getByRole("button", { name: "Save packing", exact: true }).click();
  await expect(packingForm).toBeHidden();

  // The plain save must not spend the failed print request.
  await expect(
    page.getByRole("dialog", { name: "Print stickers", exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __capturedPrints?: string[] }).__capturedPrints
          ?.length ?? 0,
    ),
  ).toBe(0);
});

test("packing tare items drive formula tare, direct override and Use formula", async ({
  page,
  isMobile,
}) => {
  const { lotNo } = await seedDemoParties("KS-TARE-1");
  await page.goto("/packing?task=new");
  const packingForm = page.locator('[data-work-page="packing-form"]');
  await expect(packingForm).toBeVisible();
  await fillPackingLot(packingForm, lotNo);
  await expect(
    packingForm.getByRole("checkbox", { name: /Manual/i }),
  ).toHaveCount(0);
  await expect(
    packingForm.getByRole("group", { name: "Weight unit", exact: true }),
  ).toHaveCount(0);

  await pickTareItems(
    page,
    packingForm,
    [/^Paper tube · 0\.025 kg · Per cone$/, /^Carton · 1\.86 kg · Per row$/],
    isMobile,
  );
  const strip = packingForm.getByRole("button", { name: /^Tare items/ });
  await expect(strip).toContainText("2 items");

  let boxScope: Locator;
  if (isMobile) {
    boxScope = await openRowSheet(
      page,
      packingForm.getByRole("button", { name: "Add box", exact: true }),
      "Add box",
    );
  } else {
    boxScope = packingForm.locator("tr.entry-row").first();
  }
  const gross = boxScope.getByLabel("Gross weight", { exact: true });
  const cones = boxScope.getByLabel("Cones", { exact: true });
  const base = boxScope.getByLabel("Base tare", { exact: true });
  const tare = boxScope.getByLabel("Tare weight", { exact: true });
  await expect(base).toHaveAttribute("placeholder", "0");
  await gross.fill("10");
  await cones.fill("10");
  await base.fill("0.5");
  await expect(tare).toHaveValue("2.61");
  const net = isMobile
    ? boxScope.locator("output.draft-derived-value").last()
    : boxScope.locator("output.entry-cell-derived");
  await expectLockedMutedNet(net, "7.39");

  const breakdown = boxScope.getByRole("button", {
    name: "Tare breakdown",
    exact: true,
  });
  let popover = await openTareBreakdown(page, breakdown, isMobile);
  await expect(popover).toContainText("Paper tube (0.025 kg) x 10 = 0.25 kg");
  await expect(popover).toContainText("Carton (1.86 kg, per row)");
  await expect(popover).toContainText("Base tare (0.5 kg)");
  await expect(popover).toContainText("Total = 2.61 kg");
  await closeTareBreakdown(page, breakdown, popover, isMobile);

  // Typing Tare directly fixes it, and blank reads as zero.
  await tare.fill("1.5");
  await expect(tare).toHaveValue("1.5");
  await expect(net).toContainText("8.5");
  popover = await openTareBreakdown(page, breakdown, isMobile);
  await expect(popover).toContainText("Entered directly: 1.5 kg");
  await closeTareBreakdown(page, breakdown, popover, isMobile);
  await tare.fill("");
  await expect(tare).toHaveValue("");
  await expect(net).toContainText("10");
  popover = await openTareBreakdown(page, breakdown, isMobile);
  await expect(popover).toContainText("Entered directly: 0 kg");
  await popover
    .getByRole("button", { name: "Use formula", exact: true })
    .click();
  await expect(popover).toBeHidden();
  await expect(tare).toHaveValue("2.61");
  await expect(net).toContainText("7.39");

  if (isMobile) await saveRowSheet(boxScope, "Add box");
});

test("challan tare items drive loose rows while picked packed boxes keep their own tare", async ({
  page,
  isMobile,
}) => {
  const { lotNo } = await seedDemoParties("KS-CH-TARE");

  // Save a packing box whose tare is Paper tube x 10 + Carton = 2.11 kg.
  await page.goto("/packing?task=new");
  const packingForm = page.locator('[data-work-page="packing-form"]');
  await expect(packingForm).toBeVisible();
  await fillPackingLot(packingForm, lotNo);
  await pickTareItems(
    page,
    packingForm,
    [/^Paper tube · 0\.025 kg · Per cone$/, /^Carton · 1\.86 kg · Per row$/],
    isMobile,
  );
  await packFirstBox(page, packingForm, isMobile, "10", "10");
  await page.getByRole("button", { name: "Save packing", exact: true }).click();
  await expect(packingForm).toBeHidden();

  await page.goto("/challans?task=new");
  const challanForm = page.locator('[data-work-page="challan-form"]');
  await expect(challanForm).toBeVisible();
  await expect(
    challanForm.getByRole("checkbox", { name: /Manual/i }),
  ).toHaveCount(0);
  await expect(
    challanForm.getByRole("group", { name: "Weight unit", exact: true }),
  ).toHaveCount(0);
  await pickTareItems(
    page,
    challanForm,
    [/^PVC tube · 0\.042 kg · Per cone$/, /^Carton · 1\.86 kg · Per row$/],
    isMobile,
  );
  await expect(
    challanForm.getByRole("button", { name: /^Tare items/ }),
  ).toContainText("2 items");

  // Loose row: 10 x 0.042 + 1.86 + 0.5 base = 2.78 kg tare, 7.22 kg net.
  let rowScope: Locator;
  if (isMobile) {
    rowScope = await openRowSheet(
      page,
      challanForm.getByRole("button", { name: "Add item", exact: true }),
      "Add item",
    );
  } else {
    rowScope = challanForm.locator("tr.entry-row").first();
  }
  const suffix = isMobile ? "" : ", Item 1";
  const gross = rowScope.getByLabel(`Gross weight${suffix}`, { exact: true });
  const cones = rowScope.getByLabel(`Cones${suffix}`, { exact: true });
  const base = rowScope.getByLabel(`Base tare${suffix}`, { exact: true });
  const tare = rowScope.getByLabel(`Tare weight${suffix}`, { exact: true });
  await rowScope
    .getByLabel(`Lot number${suffix}`, { exact: true })
    .fill("KS-CH-LOOSE");
  await pickOption(
    page,
    rowScope,
    `Denier / quality${suffix}`,
    "150/48",
    /150\/48/,
    isMobile,
  );
  await gross.fill("10");
  await cones.fill("10");
  await expect(base).toHaveAttribute("placeholder", "0");
  await base.fill("0.5");
  await expect(tare).toHaveValue("2.78");
  const net = isMobile
    ? rowScope.locator("output.draft-derived-value").last()
    : rowScope.locator("div.entry-cell-derived");
  await expectLockedMutedNet(net, "7.22");

  const breakdown = rowScope.getByRole("button", {
    name: `Tare breakdown${suffix}`,
    exact: true,
  });
  let popover = await openTareBreakdown(page, breakdown, isMobile);
  await expect(popover).toContainText("PVC tube (0.042 kg) x 10 = 0.42 kg");
  await expect(popover).toContainText("Carton (1.86 kg, per row)");
  await expect(popover).toContainText("Base tare (0.5 kg)");
  await expect(popover).toContainText("Total = 2.78 kg");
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
  await expect(tare).toHaveValue("2.78");
  await expect(net).toContainText("7.22");

  if (isMobile) await saveRowSheet(rowScope, "Add item");

  // A picked packed box keeps its saved 2.11 kg tare and ignores the header
  // tare items and its own base tare (which stays hidden).
  await pickPackedBoxByLot(page, challanForm, lotNo, isMobile);
  let packedScope: Locator;
  if (isMobile) {
    const packedCard = challanForm.getByRole("region", {
      name: "Item 2",
      exact: true,
    });
    await expect(packedCard).toContainText(lotNo);
    packedScope = await openRowSheet(
      page,
      packedCard.getByRole("button", { name: "Edit item 2", exact: true }),
      "Edit item 2",
    );
  } else {
    packedScope = challanForm.locator("tr.entry-row").nth(1);
  }
  const packedSuffix = isMobile ? "" : ", Item 2";
  const packedTare = packedScope.getByLabel(`Tare weight${packedSuffix}`, {
    exact: true,
  });
  await expect(packedTare).toHaveValue("2.11");
  await expect(packedTare).toHaveAttribute("readonly", "");
  await expect(
    packedScope.getByLabel(`Base tare${packedSuffix}`, { exact: true }),
  ).toHaveCount(0);
  await expect(
    packedScope.getByLabel(`Gross weight${packedSuffix}`, { exact: true }),
  ).toHaveAttribute("readonly", "");
  const packedNet = isMobile
    ? packedScope.locator("output.draft-derived-value").last()
    : packedScope.locator("div.entry-cell-derived");
  await expectLockedMutedNet(packedNet, "7.89");
  const packedBreakdown = packedScope.getByRole("button", {
    name: `Tare breakdown${packedSuffix}`,
    exact: true,
  });
  popover = await openTareBreakdown(page, packedBreakdown, isMobile);
  await expect(popover).toContainText("From packed box: 2.11 kg");
  await expect(popover).not.toContainText("PVC tube");
  await expect(popover).not.toContainText("Base tare");
  await closeTareBreakdown(page, packedBreakdown, popover, isMobile);
});

test("the phone box island walks Enter through the weighing sequence and Add & next repeats the box", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The row island is a phone control.");
  await page.goto("/packing?task=new");
  await page.getByRole("button", { name: "Add box", exact: true }).tap();
  const sheet = page.getByRole("dialog", { name: "Add box", exact: true });
  const gross = sheet.getByLabel("Gross weight", { exact: true });
  const base = sheet.getByLabel("Base tare", { exact: true });
  const tare = sheet.getByLabel("Tare weight", { exact: true });
  const cones = sheet.getByLabel("Cones", { exact: true });
  await expect(
    sheet.getByLabel("Enter tare manually", { exact: true }),
  ).toHaveCount(0);
  await expect(sheet.getByRole("checkbox", { name: /Manual/i })).toHaveCount(0);
  await gross.fill("10");
  // Gross -> Base tare -> Tare; the read-only Net is an output, so Enter then
  // reaches Cones.
  await gross.press("Enter");
  await expect(base).toBeFocused();
  await base.fill("0.2");
  await base.press("Enter");
  await expect(tare).toBeFocused();
  await tare.fill("0.5");
  await tare.press("Enter");
  await expect(cones).toBeFocused();
  await cones.fill("8");

  await sheet.getByRole("button", { name: "Add & next", exact: true }).click();
  // The island stays open on the next box, with its cones carried.
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel("Cones", { exact: true })).toHaveValue("8");
  await expect(sheet.getByLabel("Gross weight", { exact: true })).toBeFocused();
});

test("wide Add box puts the cursor on the new box's gross weight", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide layouts keep box rows inline.");
  await page.goto("/packing?task=new");
  const packingForm = page.locator('[data-work-page="packing-form"]');
  const cards = packingForm.locator("tr.entry-row");
  await cards.nth(0).getByLabel("Cones", { exact: true }).fill("10");
  await packingForm
    .getByRole("button", { name: "Add box", exact: true })
    .click();
  await expect(cards.nth(1).getByLabel("Cones", { exact: true })).toHaveValue(
    "10",
  );
  await expect(
    cards.nth(1).getByLabel("Gross weight", { exact: true }),
  ).toBeFocused();
});

test("the phone challan island offers Add & next on a new item and keeps an invalid draft open", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The row island is a phone control.");
  await page.goto("/challans?task=new");
  const challanForm = page.locator('[data-work-page="challan-form"]');
  await expect(challanForm).toBeVisible();
  // Zero-start: a new challan on phone opens with no item cards.
  await expect(
    challanForm.getByRole("button", { name: "Edit item 1", exact: true }),
  ).toHaveCount(0);
  await expect(challanForm.locator("section.row-summary")).toHaveCount(0);
  await challanForm
    .getByRole("button", { name: "Add item", exact: true })
    .tap();
  const sheet = page.getByRole("dialog", { name: "Add item", exact: true });
  await expect(sheet).toBeVisible();
  // The island offers Add & next beside the Add item submit.
  await expect(
    sheet.getByRole("button", { name: "Add & next", exact: true }),
  ).toBeVisible();
  // An invalid draft keeps the island open with its field errors.
  await sheet.getByLabel("Gross weight", { exact: true }).fill("10");
  await sheet.getByRole("button", { name: "Add & next", exact: true }).click();
  await expect(sheet).toBeVisible();
  await expect(
    sheet.getByText("Enter a lot number or box number."),
  ).toBeVisible();
});
