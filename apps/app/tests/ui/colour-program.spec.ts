import { expect, test } from "./fixtures/app";
import type { Locator, Page } from "@playwright/test";

async function choose(page: Page, field: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: field, exact: true }).click();
  await page
    .getByRole("option", { name: option, exact: typeof option === "string" })
    .click();
}

function entryActionItem(page: Page, name: string) {
  // Wide layouts open a menu; phone opens a sheet of buttons.
  return page
    .getByRole("menuitem", { name, exact: true })
    .or(
      page
        .getByRole("dialog", { name: "More entry actions", exact: true })
        .getByRole("button", { name, exact: true }),
    );
}

async function openEntryAction(page: Page, details: Locator, name: string) {
  await details
    .getByRole("button", { name: "More entry actions", exact: true })
    .click();
  await entryActionItem(page, name).click();
}

async function fits(page: Page) {
  const overflow = await page
    .locator(
      ".work-page-body > :not(.work-page-actions), .work-page-actions, .job-field-grid, .job-facts, .receipt-card",
    )
    .evaluateAll((nodes) =>
      nodes
        .filter(
          (node) =>
            node.getClientRects().length &&
            node.scrollWidth > node.clientWidth + 1,
        )
        .map((node) => node.textContent),
    );
  expect(overflow).toEqual([]);
}

test("send allowance, planned kg color program delivery, optional QC and worker invoice, and negative closing quality ledger", async ({
  page,
  isMobile,
}) => {
  await page.goto("/job-work");
  await page.getByRole("button", { name: "Send yarn", exact: true }).click();

  await choose(page, "Worker", "Surat Dye Works");
  await choose(page, "Yarn source", /KS-1048/);

  const sendForm = page.locator('[data-work-page="job-send"]');
  await sendForm.getByLabel("Gross weight", { exact: true }).fill("100");
  await sendForm
    .getByRole("button", { name: "Packaging tare and bags" })
    .click();
  await sendForm
    .getByLabel("Send allowance (expected excess)", { exact: true })
    .fill("20");
  await sendForm.getByRole("button", { name: "Planned color groups" }).click();
  await choose(page, "Planned color", "Maroon-8016");
  await sendForm
    .getByLabel("Planned kg (color program)", { exact: true })
    .fill("120");
  await choose(page, "Delivery party", "Shah Textiles");
  await choose(page, "Broker", "Navkar Yarn Agency");

  await sendForm
    .getByRole("button", { name: "Review send-out", exact: true })
    .click();
  await expect(
    sendForm.getByText("Expected return (with +20 kg allowance)"),
  ).toBeVisible();
  await expect(sendForm.getByText("120 kg").first()).toBeVisible();
  await sendForm
    .getByRole("button", { name: "Issue challan and send", exact: true })
    .click();

  const details = page.locator('[data-work-page="job-send-details"]');
  await expect(details).toBeVisible();
  await expect(
    details.getByText("Expected return (+20 kg allowance)"),
  ).toBeVisible();
  await expect(
    details.getByText("Quality balance · Surat Dye Works"),
  ).toBeVisible();
  await fits(page);

  await details
    .getByRole("button", { name: "Receive yarn", exact: true })
    .click();
  const arrivalForm = page.locator('[data-work-page="worker-arrival"]');
  await expect(arrivalForm).toBeVisible();
  await expect(
    arrivalForm.getByRole("button", {
      name: "Quality check (QC) · Not recorded",
    }),
  ).toHaveAttribute("aria-expanded", "false");
  await arrivalForm.getByLabel("Portion 1 net kg", { exact: true }).fill("350");
  // Dismiss weight input focus so the floating phone scan pill closes cleanly.
  await arrivalForm.getByLabel("Portion 1 net kg", { exact: true }).blur();
  await arrivalForm.getByRole("button", { name: "Challan and notes" }).click();
  await arrivalForm
    .getByLabel("Worker challan no", { exact: true })
    .fill("J/2481");
  await arrivalForm
    .getByLabel("Worker invoice no", { exact: true })
    .fill("25020722");
  await fits(page);
  await arrivalForm
    .getByRole("button", { name: "Save arrival", exact: true })
    .click();

  const arrivalDetails = page.locator(
    '[data-work-page="worker-arrival-details"]',
  );
  await expect(arrivalDetails).toBeVisible();
  await expect(
    arrivalDetails.getByText("25020722", { exact: true }),
  ).toBeVisible();
  await expect(
    arrivalDetails.getByText("QC not recorded", { exact: true }),
  ).toBeVisible();

  await page.goto("/job-work");
  if (isMobile) {
    const card = page.locator(".receipt-card").filter({ hasText: "JW1-2" });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: /^More actions for / }).click();
  } else {
    await expect(
      page.getByRole("button", { name: /JW1-2/ }).first(),
    ).toBeVisible();
  }
  await page
    .getByRole("button", { name: "Details JW1-2", exact: true })
    .click();
  await expect(details).toBeVisible();
  await expect(
    details.getByText("Over-returned", { exact: true }),
  ).toBeVisible();
  await expect(details.getByText(/-90 kg/)).toBeVisible();

  await page.goto("/job-work/color-program");
  await expect(page.getByText("Maroon").first()).toBeVisible();
  await expect(page.getByText("Navkar Yarn Agency").first()).toBeVisible();
  await fits(page);

  await page
    .getByRole("button", { name: /Record delivery for 8016 · Maroon/ })
    .click();
  const cpDetails = page.locator('[data-work-page="colour-program-details"]');
  await expect(cpDetails).toBeVisible();
  await cpDetails.getByLabel("Delivered kg", { exact: true }).fill("80");
  await cpDetails
    .getByLabel("Challan / dispatch ref", { exact: true })
    .fill("DC-210");
  await cpDetails
    .getByRole("button", { name: "Save delivery", exact: true })
    .click();
  await expect(cpDetails.getByText("40 kg").first()).toBeVisible();
  await fits(page);

  // Recording a delivery is the next step; correcting one and its retained
  // changes sit behind More entry actions.
  const recordDeliveryBtn = cpDetails.getByRole("button", {
    name: "Record delivery",
    exact: true,
  });
  await expect(recordDeliveryBtn).toBeVisible();
  const newDeliveryTrigger = cpDetails.getByRole("button", {
    name: "New delivery",
    exact: true,
  });
  await expect(newDeliveryTrigger).toHaveAttribute("aria-expanded", "true");
  await newDeliveryTrigger.click();
  await expect(newDeliveryTrigger).toHaveAttribute("aria-expanded", "false");
  await recordDeliveryBtn.click();
  await expect(newDeliveryTrigger).toHaveAttribute("aria-expanded", "true");
  await expect(
    cpDetails.getByLabel("Delivery date", { exact: true }),
  ).toBeFocused();
  await openEntryAction(page, cpDetails, "Edit entry");
  const editEntry = page.locator('[data-work-page="colour-program-edit"]');
  await expect(editEntry).toBeVisible();
  const plannedWeight = editEntry.getByLabel("Planned weight", { exact: true });
  await expect(plannedWeight).toHaveValue("120");
  await plannedWeight.fill("100");
  await fits(page);
  await editEntry
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(cpDetails).toBeVisible();
  await expect(cpDetails.getByText("20 kg").first()).toBeVisible();
  await expect(
    cpDetails.getByRole("button", { name: "Delete entry", exact: true }),
  ).toBeVisible();
  await fits(page);

  await openEntryAction(page, cpDetails, "Change history");
  const entryHistory = page.locator(
    '[data-work-page="colour-program-history"]',
  );
  await expect(entryHistory).toBeVisible();
  await expect(
    entryHistory.getByText("Version 2", { exact: true }),
  ).toBeVisible();
  await expect(entryHistory.getByText("Edited", { exact: true })).toBeVisible();
  await expect(
    entryHistory.getByText("Planned weight", { exact: true }),
  ).toBeVisible();
  await expect(entryHistory.getByText("100 kg", { exact: true })).toBeVisible();
  await fits(page);
});
