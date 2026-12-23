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
  colorRecipeTiles,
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

/** Picks one packed box by box number through the bulk "Pick packed boxes" checklist. */
async function pickPackedBoxByBoxNo(
  page: Page,
  challanForm: ReturnType<Page["locator"]>,
  boxNo: string,
  isMobile: boolean,
) {
  await challanForm
    .getByRole("button", { name: "Pick packed boxes", exact: true })
    .click();
  const checklist = packedChecklist(page, isMobile);
  await checklist
    .getByRole("searchbox", { name: "Search packed boxes", exact: true })
    .fill(boxNo);
  await checklist.getByRole("checkbox", { name: new RegExp(boxNo) }).click();
  await checklist
    .getByRole("button", { name: "Add 1 box", exact: true })
    .click();
}

async function demoParties() {
  const companiesRes = await demoApi.request("http://localhost/api/companies");
  const { companies } = (await companiesRes.json()) as {
    companies: { id: string; name: string }[];
  };
  const companyId = companies[0]!.id;
  const partyRes = await demoApi.request("http://localhost/api/masters/party");
  const parties = (
    (await partyRes.json()) as {
      records: { id: string; name: string }[];
    }
  ).records;
  return {
    companyId,
    partyId: parties[0]!.id,
    partyName: parties[0]!.name,
  };
}

/** Fills the starting wide row or adds one loose row through the phone sheet. */
async function fillLooseChallanRow(
  page: Page,
  challanForm: ReturnType<Page["locator"]>,
  isMobile: boolean,
  input: {
    lotNo: string;
    gross: string;
    cones: string;
    base?: string;
    denier?: string;
  },
) {
  const denier = input.denier ?? "150/48";
  const scope = isMobile
    ? await openRowSheet(
        page,
        challanForm.getByRole("button", { name: "Add item", exact: true }),
        "Add item",
      )
    : challanForm.locator("tr.entry-row").first();
  await scope.getByLabel(/^Lot number/).fill(input.lotNo);
  const denierBox = scope.getByRole("combobox", {
    name: /^Denier \/ quality/,
  });
  await denierBox.click();
  const search = isMobile
    ? page.getByRole("combobox", { name: /Search Denier \/ quality/i })
    : denierBox;
  if (await search.count()) await search.fill(denier);
  await page
    .getByRole("option", { name: new RegExp(`^${denier}$`) })
    .first()
    .click();
  await scope.getByLabel(/^Gross weight/).fill(input.gross);
  await scope.getByLabel(/^Cones/).fill(input.cones);
  if (input.base) await scope.getByLabel(/^Base tare/).fill(input.base);
  if (isMobile) await saveRowSheet(scope, "Add item");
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

test("delivery challan saves, reloads, edits with history and persists across reload", async ({
  page,
  isMobile,
}) => {
  const { partyName } = await demoParties();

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
  await pickTareItems(
    page,
    challanForm,
    [/^Paper tube · 0\.025 kg · Per cone$/],
    isMobile,
  );
  await fillLooseChallanRow(page, challanForm, isMobile, {
    lotNo: "KS-LOCK-1",
    gross: "10",
    cones: "10",
    base: "0.2",
  });
  // Paper tube 10 x 0.025 + base 0.2 = 0.45 tare, 9.55 net.
  const challanTotals = challanForm.getByLabel("Challan totals", {
    exact: true,
  });
  await expect(challanTotals).toBeVisible();
  await expect(challanTotals).toContainText("9.55");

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
  const createdRow = colorRecipeTiles(page).filter({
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
    const rows = colorRecipeTiles(page);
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
  const updatedRow = colorRecipeTiles(page).filter({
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
    colorRecipeTiles(page).filter({ hasText: "Peacock blue revised cycle" }),
  ).toHaveCount(1);
});

test("challan saves without reference fields and series FY reset toggles cleanly", async ({
  page,
  isMobile,
}) => {
  const { partyName } = await demoParties();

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
    partyName,
    new RegExp(partyName),
    isMobile,
  );
  await fillLooseChallanRow(page, challanForm, isMobile, {
    lotNo: "KS-FIELDS-1",
    gross: "10",
    cones: "10",
  });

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
  await page.goto("/challans?task=new");
  const challanForm = page.locator('[data-work-page="challan-form"]');
  await challanForm
    .getByRole("button", { name: "Add item", exact: true })
    .tap();
  const sheet = page.getByRole("dialog", { name: "Add item", exact: true });
  await sheet.getByLabel("Lot number", { exact: true }).fill("KS-STEADY-1");
  await pickOption(
    page,
    sheet,
    "Denier / quality",
    "150/48",
    /^150\/48$/,
    true,
  );
  await sheet.getByLabel("Cones", { exact: true }).fill("10");
  const gross = sheet.getByLabel("Gross weight", { exact: true });
  await gross.tap();
  await gross.fill("12.5");

  const tick = sheet.getByRole("button", { name: "Add item", exact: true });
  await tick.evaluate((button) => {
    const sheetEl = button.closest('[data-slot="dialog-content"]');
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
      const rect = sheetEl?.getBoundingClientRect();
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
  await expect(sheet).toBeHidden();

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
  const item1 = challanForm.getByRole("region", {
    name: "Item 1",
    exact: true,
  });
  await expect(item1).toContainText("10 cones");
  await expect(item1).toContainText("12.5 kg net");
});

test("a delivery challan takes several packed boxes in one pick", async ({
  page,
  isMobile,
}) => {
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

  // The seeded workspace holds two free cartons from a Job Work Receive.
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
  expect(pickable.length).toBeGreaterThanOrEqual(2);
  const picked = pickable.slice(0, 2);
  const pickedBoxNos = picked.map((item) => item.box?.boxNo ?? "");
  await challanForm
    .getByRole("button", { name: "Pick packed boxes", exact: true })
    .click();
  const checklist = packedChecklist(page, isMobile);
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

test("challan tare items drive loose rows while picked packed boxes keep their own tare", async ({
  page,
  isMobile,
}) => {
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

  // A picked packed box keeps its saved 0.4 kg tare and ignores the header
  // tare items and its own base tare (which stays hidden).
  await pickPackedBoxByBoxNo(page, challanForm, "BOX-401", isMobile);
  let packedScope: Locator;
  if (isMobile) {
    const packedCard = challanForm.getByRole("region", {
      name: "Item 2",
      exact: true,
    });
    await expect(packedCard).toContainText("BOX-401");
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
  await expect(packedTare).toHaveValue("0.4");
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
  await expectLockedMutedNet(packedNet, "12.6");
  const packedBreakdown = packedScope.getByRole("button", {
    name: `Tare breakdown${packedSuffix}`,
    exact: true,
  });
  popover = await openTareBreakdown(page, packedBreakdown, isMobile);
  await expect(popover).toContainText("From packed box: 0.4 kg");
  await expect(popover).not.toContainText("PVC tube");
  await expect(popover).not.toContainText("Base tare");
  await closeTareBreakdown(page, packedBreakdown, popover, isMobile);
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
