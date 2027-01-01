import type { Page } from "@playwright/test";
import type { DevInstance } from "../../scripts/dev-mode/api";
import { setUpChallan } from "../fixtures/sample-api";
import { expect, test } from "./fixtures/app";

const COMPANY = "test-company";
const typesPage = (page: Page) =>
  page.locator('[data-work-page="challan-types"]');
const typeDetails = (page: Page) =>
  page.locator('[data-work-page="challan-type-details"]');
const typeForm = (page: Page) =>
  page.locator('[data-work-page="challan-type"]');

async function openTypes(page: Page) {
  await page.goto("/challans");
  await page
    .getByRole("button", { name: "Challan settings", exact: true })
    .click();
  await expect(typesPage(page)).toBeVisible();
}

/** A firm where nobody has set up a challan yet. */
function forgetChallans(sample: DevInstance) {
  sample.importState({ ...sample.exportState(), challanTypes: [] });
}

const setup = (page: Page, name: string) =>
  page.getByRole("dialog", { name, exact: true });
const listRow = (page: Page, name: string) =>
  typesPage(page)
    .getByRole("row")
    .or(typesPage(page).getByRole("listitem"))
    .filter({ has: page.getByRole("button", { name, exact: true }) });
const pick = async (page: Page, name: string) => {
  await page.getByRole("combobox", { name: "Challan type" }).click();
  await page.getByRole("option", { name, exact: true }).click();
};

test("the two fixed challans are always there, and can be set up early", async ({
  page,
  sample,
}) => {
  forgetChallans(sample);
  await openTypes(page);
  const settings = typesPage(page);
  await expect(settings.locator("h2.section-title")).toHaveText([
    "Delivery Challan",
    "Custom challans",
  ]);
  const row = listRow(page, "Job Work Delivery Challan");
  await expect(row).toContainText("Not set up yet");
  await expect(settings).toContainText("None yet");

  await row.getByRole("button", { name: /^More actions/ }).click();
  await expect(page.getByText("Delete", { exact: true })).toHaveCount(0);
  await page.getByText("Set up", { exact: true }).click();
  const form = typeForm(page);
  // Its name and what it does are not questions.
  await expect(form.getByLabel("Name", { exact: true })).toHaveCount(0);
  await expect(form.getByRole("radio")).toHaveCount(0);
  await form.getByLabel("Prefix", { exact: true }).fill("JW/");
  await form.getByLabel("Start from", { exact: true }).fill("12");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row).toContainText("JW/12");

  await row
    .getByRole("button", { name: "Job Work Delivery Challan", exact: true })
    .click();
  const details = typeDetails(page);
  await expect(details).toContainText("JW/12");
  await expect(
    details.getByRole("button", { name: "Delete", exact: true }),
  ).toHaveCount(0);
});

test("a custom challan is added, renumbered and deleted", async ({ page }) => {
  await openTypes(page);
  const add = page.getByRole("button", {
    name: "Add custom challan",
    exact: true,
  });
  await add.click();
  const form = typeForm(page);
  const save = form.getByRole("button", {
    name: "Add custom challan",
    exact: true,
  });
  const name = form.getByLabel("Name", { exact: true });
  await expect(form.getByLabel("Prefix", { exact: true })).toHaveValue("");
  await save.click();
  await expect(name).toHaveAttribute("aria-invalid", "true");

  // A fixed name is taken, and nothing typed is lost.
  await name.fill("delivery  challan");
  await form.getByLabel("Prefix", { exact: true }).fill("EXP/");
  await form.getByLabel("Start from", { exact: true }).fill("41");
  await form.getByLabel("Suffix", { exact: true }).fill("/26");
  await form.getByLabel("Terms", { exact: true }).fill("Export terms.");
  await expect(form.locator(".challan-type-preview-value")).toHaveText(
    "EXP/41/26",
  );
  await save.click();
  await expect(
    page.getByText(/Another challan already has this name/).first(),
  ).toBeVisible();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(form.getByLabel("Terms", { exact: true })).toHaveValue(
    "Export terms.",
  );
  await name.fill("Export challan");
  await save.click();

  const row = listRow(page, "Export challan");
  await expect(row).toContainText("EXP/41/26");
  await row
    .getByRole("button", { name: "Export challan", exact: true })
    .click();
  const details = typeDetails(page);
  await expect(details).toContainText("Export terms.");
  await details.getByRole("button", { name: "Edit", exact: true }).click();
  await form.getByLabel("Prefix", { exact: true }).fill("");
  await form.getByLabel("Suffix", { exact: true }).fill("");
  await form.getByLabel("Next number", { exact: true }).fill("7");
  await form
    .getByRole("switch", { name: "Start again from 1 every 1 April" })
    .click();
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(details).toContainText("Yes");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(row).toContainText("7");

  await row.getByRole("button", { name: /^More actions/ }).click();
  await page.getByText("Delete", { exact: true }).click();
  await page
    .getByRole("alertdialog", { name: "Delete Export challan?" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(row).toHaveCount(0);
});

test("a number already printed is refused with a plain reason", async ({
  page,
}) => {
  await page.goto("/challans?task=types,type-edit:delivery");
  const form = typeForm(page);
  await form.getByLabel("Next number", { exact: true }).fill("1");
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.getByText(/Start from a higher number or change the prefix/).first(),
  ).toBeVisible();
  await expect(form).toBeVisible();
});

test("the first job work challan asks for its settings, then opens", async ({
  page,
  sample,
}) => {
  forgetChallans(sample);
  await page.goto("/job-work");
  const create = page.getByRole("button", { name: "New challan", exact: true });
  const popup = setup(page, "Job Work Delivery Challan");
  await create.click();
  await popup.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page).toHaveURL(/\/job-work$/);

  await create.click();
  await popup.getByLabel("Prefix", { exact: true }).fill("D/");
  // A lost connection keeps what was typed.
  await page.route("**/api/challans/types/job_work", (route) => route.abort(), {
    times: 1,
  });
  const save = popup.getByRole("button", { name: "Save and continue" });
  await save.click();
  await expect(save).toBeEnabled();
  await expect(popup.getByLabel("Prefix", { exact: true })).toHaveValue("D/");
  await save.click();
  const challan = page.locator('[data-work-page="job-work-form"]');
  await expect(challan).toContainText("New challan / D/1");
  await expect(popup).toHaveCount(0);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL(/\/job-work$/);
});

test("the first delivery asks too, and switching asks for the other one", async ({
  page,
  sample,
}) => {
  forgetChallans(sample);
  await page.goto("/challans?task=new");
  await setup(page, "Delivery Challan")
    .getByRole("button", { name: "Save and continue" })
    .click();
  const delivery = page.locator('[data-work-page="challan-form"]');
  await expect(delivery).toContainText("New challan / 1");
  const remarks = delivery.getByLabel("Remarks", { exact: true });
  await remarks.fill("Handle dry");

  await pick(page, "Job Work Delivery Challan");
  await page
    .getByRole("alertdialog", { name: "Discard unsaved changes?" })
    .getByRole("button", { name: "Discard" })
    .click();
  const popup = setup(page, "Job Work Delivery Challan");
  // Changing one's mind keeps the form and everything in it.
  await popup.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(remarks).toHaveValue("Handle dry");
  await expect(
    page.getByRole("combobox", { name: "Challan type" }),
  ).toContainText("Delivery Challan");

  await remarks.fill("");
  await pick(page, "Job Work Delivery Challan");
  await popup.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.locator('[data-work-page="job-work-form"]')).toContainText(
    "New challan / 1",
  );
});

test("a draft asks when it becomes a challan, and the save carries on", async ({
  page,
  sample,
  sampleApi,
}) => {
  forgetChallans(sample);
  const saved = await sampleApi.request(
    `http://test.local/api/challans/drafts?company=${COMPANY}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": crypto.randomUUID(),
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify({
        fields: {
          challanType: "delivery",
          typeId: "delivery",
          date: "2026-12-28",
          partyId: "test-owner",
          partyName: "Shah Textiles",
          rows: [{ key: "r1", denier: "150/48", cones: "3", grossKg: "3" }],
        },
      }),
    },
  );
  const { id } = (await saved.json()) as { id: string };
  await page.goto(`/challans?task=draft:${id}`);
  const form = page.locator('[data-work-page="challan-form"]');
  await form.getByRole("button", { name: "Save challan", exact: true }).click();
  const popup = setup(page, "Delivery Challan");
  await popup.getByLabel("Start from", { exact: true }).fill("30");
  await popup.getByRole("button", { name: "Save and continue" }).click();
  await expect(form).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Details for 30", exact: true }),
  ).toBeVisible();
});

test("when someone else sets it up first, theirs stands and work goes on", async ({
  page,
  sample,
  sampleApi,
}) => {
  forgetChallans(sample);
  await page.goto("/challans?task=new");
  const popup = setup(page, "Delivery Challan");
  await popup.getByLabel("Prefix", { exact: true }).fill("MINE");
  await setUpChallan(sampleApi, "delivery", { prefix: "THEIRS" });
  await popup.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.locator('[data-work-page="challan-form"]')).toContainText(
    "New challan / THEIRS-1",
  );
});

test.describe("someone who may only make job work challans", () => {
  test.use({ staff: { job_work: "edit" } });
  test("can answer the first popup, and only looks at the settings", async ({
    page,
    sample,
  }) => {
    forgetChallans(sample);
    await openTypes(page);
    await expect(typesPage(page)).toContainText("Not set up yet");
    await expect(typesPage(page).locator("h2.section-title")).toHaveText([
      "Delivery Challan",
    ]);
    await expect(
      page.getByRole("button", { name: /Add custom|^More actions/ }),
    ).toHaveCount(0);
    await page.goto("/challans?task=new");
    await setup(page, "Job Work Delivery Challan")
      .getByRole("button", { name: "Save and continue" })
      .click();
    await expect(
      page.locator('[data-work-page="job-work-form"]'),
    ).toContainText("New challan / 1");
  });
});

test("changing the type swaps the form and asks before losing work", async ({
  page,
}) => {
  await page.goto("/challans?task=new");
  const delivery = page.locator('[data-work-page="challan-form"]');
  const jobWork = page.locator('[data-work-page="job-work-form"]');
  await expect(delivery).toContainText("New challan / DC1-");
  await delivery.getByLabel("Remarks", { exact: true }).fill("Handle dry");
  await pick(page, "Job Work Delivery Challan");
  const ask = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(delivery.getByLabel("Remarks", { exact: true })).toHaveValue(
    "Handle dry",
  );
  await pick(page, "Job Work Delivery Challan");
  await ask.getByRole("button", { name: "Discard" }).click();
  await expect(jobWork).toContainText("New challan / JW1-");
  // Clean now, so going back to Delivery asks nothing.
  await pick(page, "Delivery Challan");
  await expect(delivery).toBeVisible();
});

test("the Challans list opens every kind of challan", async ({ page }) => {
  await page.goto("/challans");
  await page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Job Work Delivery Challan\b/ })
    .click();
  await page
    .getByRole("button", { name: "Details for JW1-1", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: /JW1-1 \/ Surat Dye Works/ }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/challans\?task=job/);
});

test("on a PC a challan is a page, and focus goes back to its row", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "A phone uses the whole screen.");
  await page.goto("/challans");
  const row = page.getByRole("button", {
    name: "Details for DC1-1",
    exact: true,
  });
  const register = page.locator(".register-section-chips");
  await row.click();
  const detail = page.locator('[data-work-page="challan-detail"]');
  await expect(detail).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(register, "the list gives way to the page").toBeHidden();

  // Back from editing returns to the challan, and Escape to its row.
  await detail.getByRole("button", { name: "Edit challan" }).click();
  await expect(page.locator('[data-work-page="challan-form"]')).toBeVisible();
  await expect(detail).toBeHidden();
  await page
    .locator('[data-work-page="challan-form"]')
    .getByRole("button", { name: "Back", exact: true })
    .click();
  await expect(detail).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  await expect(register).toBeVisible();
  await expect(row).toBeFocused();
});
