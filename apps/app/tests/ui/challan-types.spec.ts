import type { Page } from "@playwright/test";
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

test("a firm adds, renumbers and deletes its own challan type", async ({
  page,
}) => {
  await openTypes(page);
  await page.getByRole("button", { name: "Add type", exact: true }).click();
  const form = typeForm(page);
  await expect(form).toBeVisible();

  // Nothing is filled in for them, and a missing answer is asked for.
  await expect(form.getByLabel("Prefix", { exact: true })).toHaveValue("");
  await form.getByRole("button", { name: "Add type", exact: true }).click();
  await expect(form.getByLabel("Name", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );

  await form.getByRole("radio", { name: "Delivery" }).check();
  await form.getByLabel("Name", { exact: true }).fill("Export challan");
  await form.getByLabel("Prefix", { exact: true }).fill("EXP/");
  await form.getByLabel("Start from", { exact: true }).fill("41");
  await form.getByLabel("Suffix", { exact: true }).fill("/26");
  await expect(form.locator(".challan-type-preview-value")).toHaveText(
    "EXP/41/26",
  );
  await form.getByLabel("Terms", { exact: true }).fill("Export terms.");
  await form.getByRole("button", { name: "Add type", exact: true }).click();

  await expect(form).toHaveCount(0);
  const row = typesPage(page)
    .getByRole("row")
    .or(typesPage(page).getByRole("listitem"))
    .filter({ hasText: "Export challan" });
  await expect(row).toContainText("EXP/41/26");

  await row
    .getByRole("button", { name: "Export challan", exact: true })
    .click();
  const details = typeDetails(page);
  await expect(details).toBeVisible();
  await expect(details).toContainText("Delivery");
  await expect(details).toContainText("EXP/41/26");
  await expect(details).toContainText("No");
  await expect(details).toContainText("Export terms.");
  await details.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(form.getByLabel("Terms", { exact: true })).toHaveValue(
    "Export terms.",
  );
  await form.getByLabel("Prefix", { exact: true }).fill("");
  await form.getByLabel("Suffix", { exact: true }).fill("");
  await form.getByLabel("Next number", { exact: true }).fill("7");
  await form
    .getByRole("switch", { name: "Start again from 1 every 1 April" })
    .click();
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(details).toBeVisible();
  await expect(details).toContainText("7");
  await expect(details).toContainText("Yes");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(row).toContainText("7");

  await row
    .getByRole("button", { name: /More actions for Export challan/ })
    .click();
  await page
    .getByRole("menuitem", { name: /Delete/ })
    .or(page.getByRole("button", { name: /^Delete/ }))
    .first()
    .click();
  await page
    .getByRole("alertdialog", { name: "Delete Export challan?" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(row).toHaveCount(0);
});

test("a number already printed is refused with a plain reason", async ({
  page,
}) => {
  await page.goto("/challans?task=types,type-edit:dc1");
  const form = typeForm(page);
  await form.getByLabel("Next number", { exact: true }).fill("1");
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.getByText(/Start from a higher number or change the prefix/).first(),
  ).toBeVisible();
  await expect(form).toBeVisible();
});

test("the first challan asks for its type once, then opens", async ({
  page,
  sampleApi,
}) => {
  for (const id of ["dc1", "jw1", "ch1"])
    await sampleApi.request(
      `http://test.local/api/challans/types/${id}?company=${COMPANY}`,
      { method: "DELETE" },
    );
  await page.goto("/job-work");
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const form = typeForm(page);
  await expect(form).toContainText("Set this up once");
  // Coming from Job work already says what the type does.
  await expect(form.getByRole("radio")).toHaveCount(0);
  await form.getByLabel("Name", { exact: true }).fill("Dyeing challan");
  await form.getByLabel("Prefix", { exact: true }).fill("D/");
  await form.getByRole("button", { name: "Add type", exact: true }).click();
  const challan = page.locator('[data-work-page="job-work-form"]');
  await expect(challan).toContainText("New challan / D/1");

  // Back leaves for the page it came from.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL(/\/job-work$/);
});

test("changing the type swaps the form and asks before losing work", async ({
  page,
}) => {
  await page.goto("/challans?task=new");
  const delivery = page.locator('[data-work-page="challan-form"]');
  const jobWork = page.locator('[data-work-page="job-work-form"]');
  await expect(delivery).toContainText("New challan / DC1-");
  await delivery.getByLabel("Remarks", { exact: true }).fill("Handle dry");
  const pick = async (name: string) => {
    await page.getByRole("combobox", { name: "Challan type" }).click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  await pick("Job Work Challan");
  const ask = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(delivery.getByLabel("Remarks", { exact: true })).toHaveValue(
    "Handle dry",
  );
  await pick("Job Work Challan");
  await ask.getByRole("button", { name: "Discard" }).click();
  await expect(jobWork).toContainText("New challan / JW1-");
  // Clean now, so going back to Delivery asks nothing.
  await pick("Delivery Challan");
  await expect(delivery).toBeVisible();
});

test("the Challans list opens every kind of challan", async ({ page }) => {
  await page.goto("/challans");
  await page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Job Work Challan\b/ })
    .click();
  await page
    .getByRole("button", { name: "Details for JW1-1", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: /JW1-1 \/ Surat Dye Works/ }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/challans\?task=job/);
});

test("on a PC short work is a window over the page, and focus goes back", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "A phone uses the whole screen.");
  await page.goto("/challans");
  const row = page.getByRole("button", {
    name: "Details for DC1-1",
    exact: true,
  });
  // By class: a window over the page hides its roles, not the page itself.
  const register = page.locator(".register-section-chips");
  await row.click();
  const detail = page.getByRole("dialog", { name: /^DC1-1 \/ / });
  await expect(detail).toBeVisible();
  await expect(register, "the list stays in view").toBeVisible();

  // Editing needs the whole page; Back returns to the window over the list.
  await detail.getByRole("button", { name: "Edit challan" }).click();
  await expect(page.locator('[data-work-page="challan-form"]')).toBeVisible();
  await expect(register).toBeHidden();
  await expect(detail).toHaveCount(0);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(detail).toBeVisible();
  await expect(register).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  await expect(row).toBeFocused();
});
