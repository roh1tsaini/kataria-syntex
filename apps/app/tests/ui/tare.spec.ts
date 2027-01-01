import type { Locator, Page } from "@playwright/test";
import {
  challanTotal,
  closeTareWorking,
  expect,
  openTareWorking,
  pickTareItems,
  test,
} from "./fixtures/app";

async function openForm(page: Page, type: "delivery" | "job_work") {
  await page.goto(
    type === "job_work"
      ? "/challans?task=new&type=job_work"
      : "/challans?task=new",
  );
  const form = page.locator(
    `[data-work-page="${type === "job_work" ? "job-work-form" : "challan-form"}"]`,
  );
  await expect(form).toBeVisible();
  await expect(
    form.getByRole("button", { name: "Add tare", exact: true }),
  ).toBeVisible();
  return form;
}

/** A box's typed fields carry the same names on every challan. */
const boxField = (form: Locator, name: string, box: number) =>
  form.getByLabel(new RegExp(`^${name}, .*box ${box}$`));
const totalTare = (form: Locator, box: number) =>
  form.getByRole("button", {
    name: new RegExp(`^Total tare, .*box ${box}, `),
  });

async function finishPanel(page: Page, name: string, isMobile: boolean) {
  if (!isMobile) return page.keyboard.press("Escape");
  await page
    .getByRole("dialog", { name, exact: true })
    .getByRole("button", { name: "Done", exact: true })
    .click();
}

for (const type of ["delivery", "job_work"] as const)
  test(`tare on a ${type} challan: items, a one-time weight and a box left out`, async ({
    page,
    isMobile,
  }) => {
    const form = await openForm(page, type);
    // Nothing is filled in beforehand.
    await expect(
      form.getByRole("button", { name: "Add tare", exact: true }),
    ).toBeVisible();
    await expect(form.getByRole("group", { name: "Tare items" })).toHaveCount(
      0,
    );
    await expect(boxField(form, "Packing tare", 1)).toHaveValue("");

    await boxField(form, "Cones", 1).fill("50");
    await boxField(form, "Gross weight", 1).fill("60");
    await boxField(form, "Packing tare", 1).fill("1");
    const summary = form.getByRole("region", { name: "Summary", exact: true });
    await expect(challanTotal(form, "boxes")).toHaveText("1");
    await expect(challanTotal(form, "cones")).toHaveText("50");
    await expect(challanTotal(form, "gross")).toHaveText("60 kg");
    await expect(challanTotal(form, "tare")).toHaveText("1 kg");
    await expect(challanTotal(form, "net")).toHaveText("59 kg");

    await pickTareItems(page, form, [/Paper tube/], isMobile);
    await expect(challanTotal(form, "tare")).toHaveText("2.25 kg");
    await expect(summary).toContainText("Packing 1 + items 1.25");
    await expect(challanTotal(form, "net")).toHaveText("57.75 kg");

    // A weight for this challan alone, flat on every box.
    await form.getByRole("button", { name: "Add tare", exact: true }).click();
    const add = page.getByRole("button", { name: "Add", exact: true });
    await add.click();
    await expect(page.getByRole("alert")).toContainText("above zero");
    await page.getByRole("textbox", { name: "One-time weight" }).fill("0.5");
    await page.getByRole("button", { name: "Per row", exact: true }).click();
    await add.click();
    const once = form.getByRole("button", { name: /^One-time weight/ });
    await expect(once).toContainText("0.5 kg per row");
    await expect(totalTare(form, 1)).toHaveText("2.75");

    // The next box copies cones only, and takes every chosen item.
    await boxField(form, "Packing tare", 1).press("Enter");
    await expect(boxField(form, "Cones", 2)).toHaveValue("50");
    await expect(boxField(form, "Packing tare", 2)).toHaveValue("");
    await boxField(form, "Gross weight", 2).fill("58");
    await expect(totalTare(form, 2)).toHaveText("1.75");

    // Left out of box 1 from the tag.
    await once.click();
    await page.getByRole("checkbox", { name: /^Box / }).first().click();
    await finishPanel(page, "One-time weight", isMobile);
    await expect(once).toContainText("1 of 2 boxes");
    await expect(totalTare(form, 1)).toHaveText("2.25");
    await expect(totalTare(form, 2)).toHaveText("1.75");

    // And put back from the box's own working.
    const working = await openTareWorking(page, totalTare(form, 1), isMobile);
    await expect(working).toContainText("Gross60");
    await expect(working).toContainText("Paper tube 50 × 0.025");
    await working.getByRole("checkbox", { name: /One-time weight/ }).click();
    await expect(working).toContainText("Total tare2.75");
    await expect(working).toContainText("Net57.25 kg");
    await closeTareWorking(page, totalTare(form, 1), working, isMobile);
    await expect(once).not.toContainText("boxes");

    // Removing the item from the challan removes it from every box.
    await once.click();
    await page
      .getByRole("button", { name: "Remove from challan", exact: true })
      .click();
    await expect(once).toHaveCount(0);
    await expect(challanTotal(form, "boxes")).toHaveText("2");
    await expect(challanTotal(form, "gross")).toHaveText("118 kg");
    await expect(challanTotal(form, "tare")).toHaveText("3.5 kg");
    await expect(challanTotal(form, "net")).toHaveText("114.5 kg");
    // Nothing runs past the edge of the screen.
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
  });
