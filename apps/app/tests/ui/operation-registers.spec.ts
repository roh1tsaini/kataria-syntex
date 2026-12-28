import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { createSampleApi } from "../fixtures/sample-api";
import {
  closeTareBreakdown,
  colorRecipeTiles,
  expectLockedMutedNet,
  openTareBreakdown,
  pickTareItems,
  registerRows,
} from "./fixtures/app";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";

let sampleApi: ReturnType<typeof createSampleApi>;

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
  sampleApi = createSampleApi();
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(request.headers())) {
      headers[key] = value;
    }
    const result = await sampleApi.request(request.url(), {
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
        name: new RegExp(`Search ${fieldLabel.split(",")[0]}`, "i"),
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

async function testParties() {
  const companiesRes = await sampleApi.request(
    "http://localhost/api/companies",
  );
  const { companies } = (await companiesRes.json()) as {
    companies: { id: string; name: string }[];
  };
  const companyId = companies[0]!.id;
  const partyRes = await sampleApi.request(
    "http://localhost/api/masters/party",
  );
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

/** Fills the first yarn line of a delivery challan, without an order. */
async function fillYarn(
  page: Page,
  challanForm: Locator,
  isMobile: boolean,
  input: { lotNo: string; gross: string; cones: string },
) {
  const yarn = challanForm.locator(".dc-group-card").first();
  await pickOption(
    page,
    yarn,
    "Denier, New yarn 1",
    "150/48",
    /^150\/48$/,
    isMobile,
  );
  await yarn.getByRole("textbox", { name: /^Lot, / }).fill(input.lotNo);
  await yarn.locator('input[data-dc-field="cones"]').fill(input.cones);
  await yarn.locator('input[data-dc-field="grossKg"]').fill(input.gross);
  return yarn;
}

/** Reads the challan number the form is about to assign from the server. The
 *  seeded test workspace already holds challans, so no test may pin the next
 *  number by hand. */
async function nextChallanNumber() {
  const { companyId } = await testParties();
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const response = await sampleApi.request(
    `http://localhost/api/challans/series-settings?company=${encodeURIComponent(companyId)}&date=${date}`,
  );
  const body = (await response.json()) as {
    settings?: Array<{ series: string; nextNumber: string }>;
  };
  const number = body.settings?.find(
    (item) => item.series === "DC1",
  )?.nextNumber;
  if (!number) throw new Error("Missing next challan number");
  return number;
}

test("delivery challan saves, reloads, edits and persists across reload", async ({
  page,
  isMobile,
}) => {
  const { partyName } = await testParties();

  await page.goto("/challans");
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const challanForm = page.locator('[data-work-page="challan-form"]');
  // Seeded challans already fill DC1, so this entry is told its own number.
  const challanNo = await nextChallanNumber();
  await pickOption(
    page,
    challanForm,
    "Party",
    partyName,
    new RegExp(partyName),
    isMobile,
  );
  await pickTareItems(
    page,
    challanForm,
    [/^Paper tube · 0\.025 kg · Per cone$/],
    isMobile,
  );
  const yarn = await fillYarn(page, challanForm, isMobile, {
    lotNo: "KS-LOCK-1",
    gross: "10",
    cones: "10",
  });
  // Paper tube 10 x 0.025 = 0.25 tare, 9.75 net.
  await expect(yarn.locator('input[data-dc-field="tareKg"]')).toHaveValue(
    "0.25",
  );
  await expect(yarn.locator(".br-net")).toContainText("9.75");
  await expect(challanForm.locator(".dc-totals-line")).toHaveText(
    "1 box, 10 cones, 9.75 kg",
  );

  await page.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(challanForm).toBeHidden();
  const challanRow = page.getByRole("button", {
    name: new RegExp(`^Details for ${challanNo}\\b`),
  });
  await expect(challanRow).toBeVisible();

  await page.reload();
  await expect(challanRow).toBeVisible();

  // Reopen the challan and verify the saved figures and edit reason.
  await challanRow.click();
  // A saved record opens its read-first page; editing is one step on.
  const savedChallanDetail = page.locator('[data-work-page="challan-detail"]');
  await expect(savedChallanDetail).toBeVisible();
  const summary = savedChallanDetail.getByLabel("Challan summary", {
    exact: true,
  });
  await expect(summary).toContainText("9.75 kg");
  await expect(summary).toContainText("Tare 0.25");
  await expect(savedChallanDetail).toContainText("KS-LOCK-1");
  await page.getByRole("button", { name: "Edit challan", exact: true }).click();
  await expect(challanForm).toBeVisible();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText: "Enter a reason for these changes.",
    }),
  ).toBeVisible();
  await expect(
    challanForm.getByLabel("Reason for changes", { exact: true }),
  ).toHaveAttribute("aria-invalid", "true");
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
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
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

  // The saved recipe survives a reload, and a color added in Masters never
  // adds a recipe.
  await page.reload();
  await expect(updatedRow).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Edit 150/48 · RED", exact: true }),
  ).toBeVisible();
  await page.goto("/masters?list=color");
  await page.getByRole("button", { name: "Add color", exact: true }).click();
  const colorForm = page.locator('[data-work-page="master-form"]');
  await colorForm.getByLabel("Name", { exact: true }).fill("Book Only Color");
  await colorForm
    .getByRole("button", { name: "Add color", exact: true })
    .click();
  await expect(colorForm).toBeHidden();
  await page.goto("/color-recipes");
  await expect(updatedRow).toHaveCount(1);
  await expect(page.getByText("Book Only Color", { exact: true })).toHaveCount(
    0,
  );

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
    "The recipe moves to the Recycle bin. It stays there until deleted.",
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

test("the yearly reset setting for a series saves and is still set on reopen", async ({
  page,
}) => {
  await page.goto("/challans");
  await openChallanAction(page, "Challan series");
  const seriesPage = page.locator('[data-work-page="challan-series"]');
  await expect(seriesPage).toBeVisible();
  const dcReset = seriesPage.getByLabel("Reset DC1 every 1 April", {
    exact: true,
  });
  await expect(dcReset).not.toBeChecked();
  await dcReset.click();
  await expect(dcReset).toBeChecked();
  await seriesPage
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(seriesPage).toBeHidden();

  await openChallanAction(page, "Challan series");
  await expect(dcReset).toBeChecked();
});

test("series settings holds per-series terms and adds a custom numbering series", async ({
  page,
  isMobile,
}) => {
  await page.goto("/challans");
  await openChallanAction(page, "Challan series");
  const seriesPage = page.locator('[data-work-page="challan-series"]');
  await expect(seriesPage).toBeVisible();

  // Every series row carries Prefix and Suffix inputs with a live preview.
  const dcPrefix = seriesPage.getByLabel("Prefix for DC1", { exact: true });
  const dcSuffix = seriesPage.getByLabel("Suffix for DC1", { exact: true });
  await expect(dcPrefix).toHaveValue("DC1");
  await expect(dcSuffix).toHaveValue("");
  await expect(seriesPage.locator(".challan-series-preview-value")).toHaveText(
    "DC1-3",
  );
  if (isMobile) {
    await seriesPage
      .getByRole("combobox", { name: "Challan series", exact: true })
      .click();
    await page.getByRole("option", { name: /CH1 Custom challan/ }).click();
  } else {
    await seriesPage
      .getByRole("button", { name: /CH1 Custom challan/ })
      .click();
  }
  await expect(
    seriesPage.getByLabel("Prefix for CH1", { exact: true }),
  ).toHaveValue("CH1");
  await expect(
    seriesPage.getByLabel("Suffix for CH1", { exact: true }),
  ).toHaveValue("");
  await expect(seriesPage.locator(".challan-series-preview-value")).toHaveText(
    "CH1-2",
  );
  if (isMobile) {
    await seriesPage
      .getByRole("combobox", { name: "Challan series", exact: true })
      .click();
    await page.getByRole("option", { name: /JW1 Job Work Challan/ }).click();
  } else {
    await seriesPage
      .getByRole("button", { name: /JW1 Job Work Challan/ })
      .click();
  }
  await expect(
    seriesPage.getByRole("heading", {
      name: "Job Work Challan",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    seriesPage.getByLabel("Prefix for JW1", { exact: true }),
  ).toHaveValue("JW1");
  await expect(
    seriesPage.getByLabel("Suffix for JW1", { exact: true }),
  ).toHaveValue("");
  await expect(seriesPage.locator(".challan-series-preview-value")).toHaveText(
    "JW1-4",
  );
  if (isMobile) {
    await seriesPage
      .getByRole("combobox", { name: "Challan series", exact: true })
      .click();
    await page.getByRole("option", { name: /DC1 Delivery challan/ }).click();
  } else {
    await seriesPage
      .getByRole("button", { name: /DC1 Delivery challan/ })
      .click();
  }
  await dcPrefix.fill("KS/");
  await dcSuffix.fill("/26");
  await expect(seriesPage.locator(".challan-series-preview-value")).toHaveText(
    "KS/3/26",
  );

  // The selected series keeps its terms field beside the numbering controls.
  await expect(seriesPage.getByText(/Surat/)).toHaveCount(0);
  const dcTerms = seriesPage.getByLabel("Terms for DC1", { exact: true });
  await expect(dcTerms).toBeVisible();
  await dcTerms.fill("1. Check material on receipt.\n2. Surat jurisdiction.");

  // Add a custom numbering series with its own prefix, suffix and terms.
  await seriesPage
    .getByRole("button", { name: "Add custom series", exact: true })
    .click();
  await seriesPage.getByLabel("Series code", { exact: true }).fill("EXP");
  await seriesPage
    .getByLabel("Name / heading", { exact: true })
    .fill("Export challan");
  await seriesPage.getByLabel("Prefix", { exact: true }).last().fill("EXP/");
  await seriesPage.getByLabel("Suffix", { exact: true }).last().fill("/26");
  await expect(
    seriesPage.locator(".challan-series-preview-value").last(),
  ).toHaveText("EXP/1/26");
  await seriesPage
    .getByLabel("Terms", { exact: true })
    .last()
    .fill("Export terms line.");
  await seriesPage
    .getByRole("button", { name: "Add series", exact: true })
    .click();

  // The new series is selected in the phone picker or the wide list.
  if (isMobile) {
    await expect(
      seriesPage.getByRole("combobox", {
        name: "Challan series",
        exact: true,
      }),
    ).toContainText("EXP Export challan");
  } else {
    await expect(
      seriesPage.getByRole("button", { name: /^EXP Export challan/ }),
    ).toBeVisible();
  }
  await expect(
    seriesPage.getByText("Export challan", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    seriesPage.locator(".challan-series-preview-value").first(),
  ).toHaveText("EXP/1/26");
  await expect(
    seriesPage.getByText("New", { exact: true }).first(),
  ).toBeVisible();

  await seriesPage
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(seriesPage).toBeHidden();

  // Reopening shows the saved numbering and the custom series persisted.
  await openChallanAction(page, "Challan series");
  const reopened = page.locator('[data-work-page="challan-series"]');
  await expect(reopened).toBeVisible();
  await expect(
    reopened.getByLabel("Prefix for DC1", { exact: true }),
  ).toHaveValue("KS/");
  await expect(
    reopened.getByLabel("Suffix for DC1", { exact: true }),
  ).toHaveValue("/26");
  if (isMobile) {
    await expect(
      reopened.getByRole("combobox", {
        name: "Challan series",
        exact: true,
      }),
    ).toContainText("DC1 Delivery challan");
    await reopened
      .getByRole("combobox", { name: "Challan series", exact: true })
      .click();
  }
  if (isMobile) {
    await page.getByRole("option", { name: /EXP Export challan/ }).click();
  } else {
    await reopened.getByRole("button", { name: /EXP Export challan/ }).click();
  }
  await expect(
    reopened.getByText("Export challan", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    reopened.getByLabel("Prefix for EXP", { exact: true }),
  ).toHaveValue("EXP/");
  await expect(
    reopened.getByLabel("Suffix for EXP", { exact: true }),
  ).toHaveValue("/26");
  await expect(
    reopened.locator(".challan-series-preview-value").first(),
  ).toHaveText("EXP/1/26");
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
    .getByRole("combobox", { name: "Challan type", exact: true })
    .click();
  await page
    .getByRole("option", { name: "Custom challan", exact: true })
    .click();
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

test("a custom challan saves with its own heading and series code", async ({
  page,
  isMobile,
}) => {
  const { partyName } = await testParties();
  await page.goto("/challans?task=new");
  const challanForm = page.locator('[data-work-page="challan-form"]');
  await challanForm
    .getByRole("combobox", { name: "Challan type", exact: true })
    .click();
  await page
    .getByRole("option", { name: "Custom challan", exact: true })
    .click();
  await challanForm
    .getByLabel("Custom heading", { exact: true })
    .fill("Sample dispatch");
  await challanForm.getByLabel("Series code", { exact: true }).fill("SMP");
  await pickOption(
    page,
    challanForm,
    "Party",
    partyName,
    new RegExp(partyName),
    isMobile,
  );
  const row = isMobile
    ? await openRowSheet(
        page,
        challanForm.getByRole("button", { name: "Add item", exact: true }),
        "Add item",
      )
    : challanForm.locator("tr.entry-row").first();
  const suffix = isMobile ? "" : ", Item 1";
  await pickOption(
    page,
    row,
    `Denier / quality${suffix}`,
    "150/48",
    /^150\/48$/,
    isMobile,
  );
  await row
    .getByLabel(`Lot number${suffix}`, { exact: true })
    .fill("KS-CUSTOM-1");
  await row.getByLabel(`Gross weight${suffix}`, { exact: true }).fill("8");
  if (isMobile) await saveRowSheet(row, "Add item");
  await page.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(challanForm).toBeHidden();

  const { companyId } = await testParties();
  const saved = (await (
    await sampleApi.request(
      `http://localhost/api/challans?company=${companyId}&q=KS-CUSTOM-1`,
    )
  ).json()) as { records: { challanNo: string; customHeading: string }[] };
  expect(saved.records).toHaveLength(1);
  expect(saved.records[0]?.customHeading).toBe("Sample dispatch");
  expect(saved.records[0]?.challanNo).toMatch(/^SMP-1$/);
  await expect(
    page.getByRole("button", {
      name: `Details for ${saved.records[0]?.challanNo}`,
      exact: true,
    }),
  ).toBeVisible();
});

test("challan tare items drive custom rows with formula and direct overrides", async ({
  page,
  isMobile,
}) => {
  await page.goto("/challans?task=new");
  const challanForm = page.locator('[data-work-page="challan-form"]');
  await expect(challanForm).toBeVisible();
  await challanForm
    .getByRole("combobox", { name: "Challan type", exact: true })
    .click();
  await page
    .getByRole("option", { name: "Custom challan", exact: true })
    .click();
  await pickTareItems(
    page,
    challanForm,
    [/^PVC tube · 0\.042 kg · Per cone$/, /^Carton · 1\.86 kg · Per row$/],
    isMobile,
  );
  await expect(
    challanForm.getByRole("button", { name: /^Tare items/ }),
  ).toContainText("2 items");

  // Direct row: 10 x 0.042 + 1.86 + 0.5 base = 2.78 kg tare, 7.22 kg net.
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
});

test("the phone challan island offers Add & next on a new item and keeps an invalid draft open", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The row island is a phone control.");
  await page.goto("/challans?task=new");
  const challanForm = page.locator('[data-work-page="challan-form"]');
  await expect(challanForm).toBeVisible();
  await challanForm
    .getByRole("combobox", { name: "Challan type", exact: true })
    .click();
  await page
    .getByRole("option", { name: "Custom challan", exact: true })
    .click();
  // Zero-start: a new custom challan on phone opens with no item cards.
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
  // An invalid draft keeps the island open and reports the first problem as a toast.
  await sheet.getByLabel("Gross weight", { exact: true }).fill("10");
  await sheet.getByRole("button", { name: "Add & next", exact: true }).click();
  await expect(sheet).toBeVisible();
  await expect(
    page.locator(".toast-slot", {
      hasText: "Choose a denier or quality.",
    }),
  ).toBeVisible();
  await expect(
    sheet.getByRole("combobox", { name: "Denier / quality", exact: true }),
  ).toHaveAttribute("aria-invalid", "true");
});
