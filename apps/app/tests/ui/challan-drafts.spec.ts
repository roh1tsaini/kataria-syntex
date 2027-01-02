import type { Locator, Page } from "@playwright/test";
import { addChallanType } from "../fixtures/sample-api";
import {
  closeWork,
  expect,
  pickTareItems,
  registerRows,
  test,
  showDetails,
} from "./fixtures/app";

async function pickOption(
  page: Page,
  scope: Page | Locator,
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
  if (await input.count()) await input.fill(searchQuery);
  const option = page.getByRole("option", { name: optionMatch }).first();
  await expect(option).toBeVisible();
  if (isMobile) await option.tap();
  else await option.click();
}

async function openNewChallan(page: Page) {
  await page.goto("/challans");
  await expect(registerRows(page).first()).toBeVisible();
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const form = page.locator('[data-work-page="challan-form"]');
  await expect(form).toBeVisible();
  return form;
}

async function fillDraft(
  page: Page,
  form: Locator,
  isMobile: boolean,
  input: {
    party: boolean;
    lotNo: string;
    grossKg: string;
    cones: string;
    tareItem?: boolean;
    denier?: string;
  },
) {
  if (input.party) {
    await pickOption(page, form, "Party", "Shah", /Shah Textiles/, isMobile);
  }
  await form
    .getByRole("button", { name: "Add yarn without an order", exact: true })
    .click();
  const group = form.locator(".dc-group-card").first();
  await expect(group).toBeVisible();
  await pickOption(
    page,
    group,
    "Denier, New yarn 1",
    input.denier ?? "150/48",
    new RegExp(`^${input.denier ?? "150/48"}$`),
    isMobile,
  );
  await group.getByRole("textbox", { name: /^Lot number, / }).fill(input.lotNo);
  await group.locator('input[data-dc-field="cones"]').first().fill(input.cones);
  await group
    .locator('input[data-dc-field="grossKg"]')
    .first()
    .fill(input.grossKg);
  if (input.tareItem) await pickTareItems(page, form, [/Paper tube/], isMobile);
}

async function openDraftsChip(page: Page) {
  const chip = page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Drafts/ });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  return chip;
}

async function openRowMenu(row: Locator, record: string) {
  await row.getByRole("button", { name: `More actions for ${record}` }).click();
}

async function chooseMenuAction(page: Page, name: string) {
  // The item is spoken with its record, such as "Open Shah Textiles".
  const starts = new RegExp(`^${name}\\b`);
  await page
    .getByRole("menuitem", { name: starts })
    .or(page.getByRole("dialog").getByRole("button", { name: starts }))
    .first()
    .click();
}

test("draft saves on the server, reopens, converts once and deletes", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  const form = await openNewChallan(page);
  await fillDraft(page, form, isMobile, {
    party: true,
    lotNo: "DRAFT-UI-1",
    grossKg: "12.5",
    cones: "10",
    tareItem: true,
    denier: "150/48",
  });
  // Paper tube 10 x 0.025 = 0.25; net 12.25.
  const firstGroup = form.locator(".dc-group-card").first();
  await expect(
    firstGroup.getByRole("button", { name: /^Total tare, .*, 0\.25 kg$/ }),
  ).toBeVisible();
  await expect(firstGroup.locator(".br-net:not(.br-derived)")).toContainText(
    "12.25",
  );
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(form).toBeHidden();

  // Drafts live under their chip inside the Challans list, never as a separate block.
  await expect(
    page.getByRole("region", { name: "Drafts", exact: true }),
  ).toHaveCount(0);
  const draftsChip = await openDraftsChip(page);
  await expect(draftsChip.locator(".section-chip-count")).toHaveText("1");
  const draftCard = registerRows(page).filter({ hasText: "Shah Textiles" });
  await expect(draftCard).toHaveCount(1);
  await expect(draftCard).toContainText("Delivery Challan");
  await expect(draftCard).toContainText("12.25");

  // Reopen from the server, edit and save the draft again.
  await draftCard
    .getByRole("button", { name: "Open draft Shah Textiles", exact: true })
    .click();
  const reopened = page.locator('[data-work-page="challan-form"]');
  await expect(reopened).toBeVisible();
  await expect(
    reopened.getByRole("heading", { name: "Edit challan draft" }),
  ).toBeVisible();
  const reopenedLot = reopened
    .locator(".dc-group-card")
    .first()
    .getByRole("textbox", { name: /^Lot number, / });
  await reopened
    .getByRole("button", { name: /^Edit lot details, / })
    .first()
    .click();
  await expect(reopenedLot).toHaveValue("DRAFT-UI-1");
  await reopenedLot.fill("DRAFT-UI-2");
  await reopened
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  await expect(reopened).toBeHidden();
  await expect(draftCard).toHaveCount(1);

  // Convert: normal validation, number assigned, draft removed.
  await page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Delivery Challan\b/ })
    .click();
  const beforeRows = await registerRows(page).count();
  await openDraftsChip(page);
  await openRowMenu(draftCard, "Shah Textiles");
  await chooseMenuAction(page, "Open");
  const convertForm = page.locator('[data-work-page="challan-form"]');
  await expect(convertForm).toBeVisible();
  await convertForm
    .getByRole("button", { name: "Save challan", exact: true })
    .click();
  await expect(convertForm).toBeHidden();
  const deliveryChip = page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Delivery Challan\b/ });
  await expect(deliveryChip).toHaveAttribute("aria-pressed", "true");
  await expect(draftsChip.locator(".section-chip-count")).toHaveText("0");
  await expect(registerRows(page)).toHaveCount(beforeRows + 1);
  const savedList = (await (
    await sampleApi.request(
      "http://localhost/api/challans?company=test-company&q=DRAFT-UI-2",
    )
  ).json()) as {
    records: Array<{
      id: string;
      challanNo: string;
      rows: Array<{ lotNo: string }>;
    }>;
  };
  const converted = savedList.records.find((row) =>
    row.rows.some((item) => item.lotNo === "DRAFT-UI-2"),
  );
  expect(converted?.challanNo).toMatch(/^DC1-\d+$/);
  if (!converted) throw new Error("Converted challan missing");
  await page
    .getByRole("button", { name: `Details for ${converted.challanNo}` })
    .click();
  const details = page.locator('[data-work-page="challan-detail"]');
  await showDetails(details);
  await expect(details).toContainText("DRAFT-UI-2");
  await closeWork(page);
  await expect(details).toBeHidden();

  // Delete a second draft from its three-dot menu.
  const second = await openNewChallan(page);
  await fillDraft(page, second, isMobile, {
    party: false,
    lotNo: "DRAFT-DELETE",
    grossKg: "4",
    cones: "4",
  });
  await second.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(second).toBeHidden();
  await openDraftsChip(page);
  const deleteCard = registerRows(page)
    .filter({ hasText: "Unnamed draft" })
    .first();
  await expect(deleteCard).toBeVisible();
  await openRowMenu(deleteCard, "Unnamed draft");
  await chooseMenuAction(page, "Delete");
  await page
    .getByRole("alertdialog", { name: "Delete this draft?" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(draftsChip.locator(".section-chip-count")).toHaveText("0");
  await expect(page.getByText("No drafts", { exact: true })).toBeVisible();
});

test("Job Work Delivery Challan drafts convert from Challans", async ({
  page,
  isMobile,
}) => {
  await page.goto("/job-work");
  await expect(page.locator(".jw-page")).toBeVisible();
  await page
    .getByRole("button", {
      name: "New challan",
      exact: true,
    })
    .click();
  const sendForm = page.locator('[data-work-page="job-work-form"]');
  await expect(sendForm).toBeVisible();
  await pickOption(
    page,
    sendForm,
    "Job worker",
    "Surat",
    /Surat Dye Works/,
    isMobile,
  );
  await pickOption(
    page,
    sendForm,
    "Denier, lot 1",
    "150/48",
    /^150\/48$/,
    isMobile,
  );
  if (isMobile) {
    const decimals = sendForm.locator('.br-card input[inputmode="decimal"]');
    await decimals.nth(0).fill("5");
    await decimals.nth(1).fill("0.2");
  } else {
    await sendForm.getByLabel("Gross weight, lot 1, box 1").fill("5");
    await sendForm.getByLabel("Packing tare, lot 1, box 1").fill("0.2");
  }
  await sendForm
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  await expect(sendForm).toBeHidden();

  // The draft lives only under the Drafts chip in Challans.
  await page.goto("/challans");
  const draftsChip = await openDraftsChip(page);
  await expect(draftsChip.locator(".section-chip-count")).toHaveText("1");
  const draftRow = registerRows(page).filter({ hasText: "Surat Dye Works" });
  await expect(draftRow).toContainText("Job Work Delivery Challan");
  await draftRow
    .getByRole("button", { name: "Open draft Surat Dye Works", exact: true })
    .click();
  const jobDraft = page.locator('[data-work-page="job-work-form"]');
  await expect(jobDraft).toBeVisible();
  await expect(
    jobDraft.getByRole("heading", { name: "Edit job work draft" }),
  ).toBeVisible();
  await jobDraft
    .getByRole("button", { name: "Save challan", exact: true })
    .click();
  await expect(jobDraft).toBeHidden();
  await expect(draftsChip.locator(".section-chip-count")).toHaveText("0");
  await expect(
    page
      .getByRole("group", { name: "Challan lists" })
      .getByRole("button", { name: /^Job Work Delivery Challan\b/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    registerRows(page).filter({ hasText: "Surat Dye Works" }).first(),
  ).toBeVisible();
});

test.describe("an empty challan is never a draft", () => {
  type Api = Parameters<typeof addChallanType>[0];
  const draftCount = async (sampleApi: Api): Promise<number> => {
    const response = await sampleApi.request(
      "/api/challans/drafts?company=test-company",
    );
    return ((await response.json()) as { drafts: unknown[] }).drafts.length;
  };
  const nothing = (page: Page) =>
    page.locator(".toast-slot", { hasText: "Nothing to save yet" });

  for (const kind of ["delivery", "job_work", "custom"] as const)
    test(`${kind}: refused, one field is enough, and leaving asks nothing`, async ({
      page,
      sampleApi,
    }) => {
      await addChallanType(sampleApi, { name: "Gate pass", prefix: "GP" });
      const before = await draftCount(sampleApi);
      await page.goto("/challans");
      await page
        .getByRole("button", { name: "New challan", exact: true })
        .click();
      const form = page.locator("[data-work-page]:visible").last();
      const type = {
        delivery: "Delivery Challan",
        job_work: "Job Work Delivery Challan",
        custom: "Gate pass",
      }[kind];
      await form.getByRole("combobox", { name: "Challan type" }).click();
      await page.getByRole("option", { name: type, exact: true }).click();
      const save = form.getByRole("button", { name: "Save draft" });
      // A type and a Box / Bag switch are not an entry.
      const bag = form.getByRole("button", { name: "Bag", exact: true });
      if (await bag.count()) await bag.first().click();
      await expect(save).toBeEnabled();
      await save.click();
      await expect(nothing(page)).toBeVisible();
      expect(await draftCount(sampleApi)).toBe(before);

      await form.getByLabel("Remarks", { exact: true }).fill("Half filled");
      await form.getByLabel("Remarks", { exact: true }).fill("");
      await page
        .getByRole("button", { name: /^Back/ })
        .filter({ visible: true })
        .first()
        .click();
      await expect(form.getByLabel("Remarks", { exact: true })).toBeHidden();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      expect(await draftCount(sampleApi)).toBe(before);

      await page
        .getByRole("button", { name: "New challan", exact: true })
        .click();
      await form.getByLabel("Remarks", { exact: true }).fill("Half filled");
      await form.getByRole("button", { name: "Save draft" }).click();
      await expect.poll(() => draftCount(sampleApi)).toBe(before + 1);
    });

  test("an opened draft is not saved over as an empty one", async ({
    page,
    sampleApi,
  }) => {
    const made = await sampleApi.request(
      "/api/challans/drafts?company=test-company",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Operation-Id": crypto.randomUUID(),
          "X-Operation-Created-At": new Date().toISOString(),
        },
        body: JSON.stringify({
          fields: {
            companyId: "test-company",
            challanType: "delivery",
            typeId: "delivery",
            typeName: "Delivery Challan",
            date: "2026-12-26",
            remarks: "Keep me",
          },
        }),
      },
    );
    const { id } = (await made.json()) as { id: string };
    await page.goto(`/challans?task=draft:${id}`);
    const form = page.locator('[data-work-page="challan-form"]');
    await form.getByLabel("Remarks", { exact: true }).fill("");
    await form.getByRole("button", { name: "Save draft" }).click();
    await expect(nothing(page)).toBeVisible();
    const kept = await sampleApi.request(
      `/api/challans/drafts/${id}?company=test-company`,
    );
    expect(await kept.json()).toMatchObject({
      draft: { remarks: "Keep me", revision: 1 },
    });
  });
});

test("changing the kind of challan asks before typed boxes are lost", async ({
  page,
  sampleApi,
}) => {
  await addChallanType(sampleApi, { name: "Gate pass", prefix: "GP" });
  await page.goto("/challans?task=new");
  const form = page.locator("[data-work-page]:visible").last();
  const type = form.getByRole("combobox", { name: "Challan type" });
  const choose = async (name: string) => {
    await type.click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  const question = page.getByRole("alertdialog", {
    name: "Change the challan type?",
  });
  await choose("Delivery Challan");
  const cones = form.getByRole("textbox", { name: /cones/i }).first();
  await cones.fill("12");
  await choose("Gate pass");
  await question.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(type).toContainText("Delivery Challan");
  await expect(cones).toHaveValue("12");
  await choose("Gate pass");
  await question.getByRole("button", { name: "Change", exact: true }).click();
  await expect(type).toContainText("Gate pass");
  await choose("Delivery Challan");
  await expect(question).toHaveCount(0);
  await expect(cones).toHaveValue("");
});
