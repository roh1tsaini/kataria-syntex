import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, registerRows, test } from "./fixtures/app";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";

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
        name: new RegExp(`Search ${fieldLabel}`, "i"),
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
    baseTareKg?: string;
    tareItem?: boolean;
    denier?: string;
  },
) {
  if (input.party) {
    await pickOption(page, form, "Party", "Shah", /Shah Textiles/, isMobile);
  }
  if (input.tareItem) {
    await form.getByRole("button", { name: /^Tare items/ }).click();
    await page.getByRole("checkbox", { name: /Paper tube/ }).click();
    if (isMobile) {
      await page
        .getByRole("dialog", { name: "Tare items", exact: true })
        .getByRole("button", { name: "Done", exact: true })
        .click();
    } else {
      await page.keyboard.press("Escape");
    }
  }
  if (isMobile) {
    const sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add item", exact: true }),
      "Add item",
    );
    await sheet.getByLabel("Lot number", { exact: true }).fill(input.lotNo);
    await pickOption(
      page,
      sheet,
      "Denier / quality",
      input.denier ?? "150/48",
      new RegExp(`^${input.denier ?? "150/48"}$`),
      true,
    );
    await sheet.getByLabel("Gross weight", { exact: true }).fill(input.grossKg);
    if (input.baseTareKg)
      await sheet
        .getByLabel("Base tare", { exact: true })
        .fill(input.baseTareKg);
    await sheet.getByLabel("Cones", { exact: true }).fill(input.cones);
    await saveRowSheet(sheet, "Add item");
  } else {
    const row = form.locator("tr.entry-row").first();
    await row.getByLabel(/^Lot number/).fill(input.lotNo);
    await row.getByRole("combobox", { name: /^Denier \/ quality/ }).click();
    await page
      .getByRole("option", {
        name: new RegExp(`^${input.denier ?? "150/48"}$`),
      })
      .first()
      .click();
    await row.getByLabel(/^Gross weight/).fill(input.grossKg);
    if (input.baseTareKg)
      await row.getByLabel(/^Base tare/).fill(input.baseTareKg);
    await row.getByLabel(/^Cones/).fill(input.cones);
  }
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: draft saves on the server, reopens, converts once and deletes`, async ({
    page,
    demoApi,
    isMobile,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    const form = await openNewChallan(page);
    await fillDraft(page, form, isMobile, {
      party: true,
      lotNo: "DRAFT-UI-1",
      grossKg: "12.5",
      cones: "10",
      baseTareKg: "0.2",
      tareItem: true,
      denier: "150/48",
    });
    // Paper tube 10 x 0.025 + base 0.2 = 0.45; net 12.05.
    if (isMobile) {
      await expect(
        form.getByRole("region", { name: "Item 1", exact: true }),
      ).toContainText(/12\.05/);
    } else {
      await expect(
        form
          .locator("tr.entry-row")
          .first()
          .getByLabel(/^Tare weight/),
      ).toHaveValue("0.45");
    }
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(form).toBeHidden();

    const drafts = page.getByRole("region", { name: "Drafts", exact: true });
    await expect(drafts).toBeVisible();
    await expect(drafts).toContainText("Shah Textiles");
    await expect(drafts).toContainText("Delivery challan");
    const draftCard = drafts
      .locator(".draft-row")
      .filter({ hasText: "Shah Textiles" });
    await expect(draftCard).toHaveCount(1);
    mkdirSync("tmp/drafts", { recursive: true });
    await page.screenshot({
      path: `tmp/drafts/${testInfo.project.name}-${theme}-list.png`,
      fullPage: true,
    });

    // Reopen from the server, edit and save the draft again.
    await draftCard.getByRole("button", { name: "Open", exact: true }).click();
    const reopened = page.locator('[data-work-page="challan-form"]');
    await expect(reopened).toBeVisible();
    await expect(
      reopened.getByRole("heading", { name: "Edit challan draft" }),
    ).toBeVisible();
    if (isMobile) {
      await expect(
        reopened.getByRole("region", { name: "Item 1", exact: true }),
      ).toContainText("DRAFT-UI-1");
    } else {
      await expect(
        reopened
          .locator("tr.entry-row")
          .first()
          .getByLabel(/^Lot number/),
      ).toHaveValue("DRAFT-UI-1");
    }
    await page.screenshot({
      path: `tmp/drafts/${testInfo.project.name}-${theme}-form.png`,
      fullPage: true,
    });
    if (isMobile) {
      const sheet = await openRowSheet(
        page,
        reopened.getByRole("button", { name: "Edit item 1", exact: true }),
        "Edit item 1",
      );
      await sheet.getByLabel("Lot number", { exact: true }).fill("DRAFT-UI-2");
      await saveRowSheet(sheet, "Save changes");
    } else {
      await reopened
        .locator("tr.entry-row")
        .first()
        .getByLabel(/^Lot number/)
        .fill("DRAFT-UI-2");
    }
    await reopened
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    await expect(reopened).toBeHidden();
    await expect(
      page
        .getByRole("region", { name: "Drafts", exact: true })
        .locator(".draft-row")
        .filter({ hasText: "Shah Textiles" }),
    ).toHaveCount(1);

    // Convert: normal validation, number assigned, draft removed.
    const beforeRows = await registerRows(page).count();
    await page
      .getByRole("region", { name: "Drafts", exact: true })
      .getByRole("button", { name: "Open", exact: true })
      .click();
    const convertForm = page.locator('[data-work-page="challan-form"]');
    await expect(convertForm).toBeVisible();
    await convertForm
      .getByRole("button", { name: "Save challan", exact: true })
      .click();
    await expect(convertForm).toBeHidden();
    await expect(
      page.getByRole("region", { name: "Drafts", exact: true }),
    ).toHaveCount(0);
    await expect(registerRows(page)).toHaveCount(beforeRows + 1);
    const savedList = (await (
      await demoApi.request(
        "http://localhost/api/challans?company=demo-company&q=DRAFT-UI-2",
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
    await expect(details).toContainText("DRAFT-UI-2");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(details).toBeHidden();

    // Delete a second draft from the list.
    const second = await openNewChallan(page);
    await fillDraft(page, second, isMobile, {
      party: false,
      lotNo: "DRAFT-DELETE",
      grossKg: "4",
      cones: "4",
    });
    await second
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    await expect(second).toBeHidden();
    const deleteDrafts = page.getByRole("region", {
      name: "Drafts",
      exact: true,
    });
    const deleteCard = deleteDrafts
      .locator(".draft-row")
      .filter({ hasText: "Delivery challan draft" })
      .first();
    await expect(deleteCard).toBeVisible();
    await deleteCard.getByRole("button", { name: /^Delete draft/ }).click();
    await page
      .getByRole("alertdialog", { name: "Delete this draft?" })
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(deleteDrafts).toHaveCount(0);
  });
}

test("Packing is gone from navigation and Job Work Challan drafts convert from Challans", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  const links = page.getByRole("link", { name: "Packing", exact: true });
  await expect(links).toHaveCount(0);
  await expect(page.getByText(/Packaging/i)).toHaveCount(0);

  await page.goto("/job-work?tab=sent");
  await expect(registerRows(page).first()).toBeVisible();
  await page
    .getByRole("button", {
      name: isMobile ? "New send" : "New Job Work Challan",
      exact: true,
    })
    .click();
  const sendForm = page.locator('[data-work-page="job-work-send-form"]');
  await expect(sendForm).toBeVisible();
  await expect(
    sendForm.getByRole("button", { name: "Pick packed boxes", exact: true }),
  ).toHaveCount(0);
  await expect(sendForm.getByText(/Packaging/i)).toHaveCount(0);
  await pickOption(
    page,
    sendForm,
    "Job worker",
    "Surat",
    /Surat Dye Works/,
    isMobile,
  );
  if (isMobile) {
    const sheet = await openRowSheet(
      page,
      sendForm.getByRole("button", { name: "Add row", exact: true }),
      "Add row",
    );
    await sheet.getByLabel("Lot number", { exact: true }).fill("JW-DRAFT-UI");
    await pickOption(
      page,
      sheet,
      "Denier / quality",
      "150/48",
      /^150\/48$/,
      true,
    );
    await sheet.getByLabel("Gross weight", { exact: true }).fill("5");
    await sheet.getByLabel("Tare weight", { exact: true }).fill("0.2");
    await saveRowSheet(sheet, "Add row");
  } else {
    const row = sendForm.locator("tr.entry-row").first();
    await row.getByLabel(/^Lot number/).fill("JW-DRAFT-UI");
    await row.getByRole("combobox", { name: /^Denier \/ quality/ }).click();
    await page
      .getByRole("option", { name: /^150\/48$/ })
      .first()
      .click();
    await row.getByLabel(/^Gross weight/).fill("5");
    await row.getByLabel(/^Tare weight/).fill("0.2");
  }
  await sendForm
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  await expect(sendForm).toBeHidden();

  // The draft lives only in the Challans section.
  await page.goto("/challans");
  const drafts = page.getByRole("region", { name: "Drafts", exact: true });
  await expect(drafts).toBeVisible();
  await expect(drafts).toContainText("Surat Dye Works");
  await expect(drafts).toContainText("Job Work Challan");
  await drafts.getByRole("button", { name: "Open", exact: true }).click();
  const jobDraft = page.locator('[data-work-page="job-work-send-form"]');
  await expect(jobDraft).toBeVisible();
  await expect(
    jobDraft.getByRole("heading", { name: "Edit Job Work Challan draft" }),
  ).toBeVisible();
  await jobDraft
    .getByRole("button", { name: "Save Job Work Challan", exact: true })
    .click();
  await expect(jobDraft).toBeHidden();
  await expect(
    page.getByRole("region", { name: "Drafts", exact: true }),
  ).toHaveCount(0);
});
