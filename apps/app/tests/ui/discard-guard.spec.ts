import { expect, newOrder, test } from "./fixtures/app";

test("order form closes cleanly when unchanged and confirms discard after edits", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();

  // A page on a phone has Back, a window on a PC has Close.
  const leave = page.getByRole("button", {
    name: isMobile ? "Back" : "Close",
    exact: true,
  });
  // Unchanged form leaves at once without prompting.
  await leave.click();
  const discardDialog = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toHaveCount(0);

  // Reopen, enter an order, and verify keep-editing vs discard choices.
  await newOrder(page, "40");
  const entered = form.getByLabel("Cones", { exact: true });
  await leave.click();
  await expect(discardDialog).toBeVisible();

  await discardDialog
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toBeVisible();
  await expect(entered).toHaveValue("40");

  await leave.click();
  await expect(discardDialog).toBeVisible();
  await discardDialog
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(discardDialog).toHaveCount(0);
  await expect(form).toHaveCount(0);
});

test("a second browser Back waits for the answer too", async ({ page }) => {
  await page.goto("/masters?list=party");
  await page.getByRole("button", { name: "Add party", exact: true }).click();
  const name = page.getByLabel("Name", { exact: true });
  await name.fill("Half typed");
  const question = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await page.goBack();
  await expect(question).toBeVisible();
  await page.goBack();
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(name).toHaveValue("Half typed");
});

test("browser Back over an open picker asks before the form closes", async ({
  page,
}) => {
  await page.goto("/masters?list=party");
  await page.getByRole("button", { name: "Add party", exact: true }).click();
  const name = page.getByLabel("Name", { exact: true });
  await name.fill("Half typed");
  await page.getByRole("button", { name: /^Country,/ }).click();
  await expect(page.getByText("Afghanistan", { exact: true })).toBeVisible();
  await page.goBack();
  const question = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(name).toHaveValue("Half typed");
});

test("the question stands over an open calendar, so it can be answered", async ({
  page,
}) => {
  await page.goto("/challans");
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const form = page.locator('[data-work-page="challan-form"]');
  await form.getByLabel("Remarks", { exact: true }).fill("Half typed");
  await form.getByRole("button", { name: /^Choose challan date/ }).click();
  await expect(
    page.getByRole("dialog", { name: "Choose challan date" }),
  ).toBeVisible();
  await page.goBack();
  await page
    .getByRole("alertdialog", { name: "Discard unsaved changes?" })
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(form.getByLabel("Remarks", { exact: true })).toHaveValue(
    "Half typed",
  );
});
