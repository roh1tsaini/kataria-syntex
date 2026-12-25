import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";

const FORMS = [
  {
    name: "Order",
    path: "/orders?task=new",
    page: "order-form",
    partyLabel: "Party",
    partyName: "Shah Textiles",
    addressOption: "Shah Textiles Godown",
    addressField: "input",
    placeholder: "Choose party first",
  },
  {
    name: "Challan",
    path: "/challans?task=new",
    page: "challan-form",
    partyLabel: "Party",
    partyName: "Shah Textiles",
    addressOption: "Shah Textiles Warehouse",
    addressField: "select",
    placeholder: "Choose party first",
  },
  {
    name: "Job Work Challan",
    path: "/job-work?task=new",
    page: "job-work-send-form",
    partyLabel: "Job worker",
    partyName: "Surat Dye Works",
    addressOption: "Surat Dye Works Unit 2",
    addressField: "select",
    placeholder: "Choose job worker first",
  },
  {
    name: "Job Work Receive",
    path: "/job-work?tab=received&task=new",
    page: "job-work-receive-form",
    partyLabel: "Job worker",
    partyName: "Surat Dye Works",
    addressOption: "Surat Dye Works Unit 1",
    addressField: "select",
    placeholder: "Choose job worker first",
  },
] as const;

async function pickOption(
  page: Page,
  scope: Page | Locator,
  label: string,
  searchQuery: string,
  optionMatch: RegExp,
  mobile: boolean,
) {
  const combobox = scope.getByRole("combobox", { name: label, exact: true });
  const tag = await combobox.evaluate((element) => element.tagName);
  await combobox.click();
  if (tag === "INPUT") {
    await combobox.fill(searchQuery);
  } else if (mobile) {
    const search = page.getByRole("combobox", {
      name: new RegExp(`Search ${label}`, "i"),
    });
    if (await search.count()) await search.fill(searchQuery);
  }
  const option = page.getByRole("option", { name: optionMatch }).first();
  await expect(option).toBeVisible();
  if (mobile) await option.tap();
  else await option.click();
}

async function pickDenier(
  page: Page,
  scope: Page | Locator,
  value: string,
  mobile: boolean,
) {
  const box = scope
    .getByRole("combobox", { name: /^Denier \/ quality/ })
    .first();
  await box.click();
  if (!mobile) {
    await box.fill(value);
  } else {
    const search = page.getByRole("combobox", {
      name: /Search Denier \/ quality/i,
    });
    if (await search.count()) await search.fill(value);
  }
  const option = page
    .getByRole("option", { name: new RegExp(`^${value}$`) })
    .first();
  await expect(option).toBeVisible();
  if (mobile) await option.tap();
  else await option.click();
}

test("Party and Delivery address sit together and the address follows the party", async ({
  page,
  isMobile,
}) => {
  for (const form of FORMS) {
    await page.goto(form.path);
    const scope = page.locator(`[data-work-page="${form.page}"]`);
    await expect(scope).toBeVisible();
    const pair = scope.locator(".party-address-pair");
    await expect(pair).toBeVisible();
    const fields = pair.locator(":scope > [data-slot='field']");
    await expect(fields).toHaveCount(2);
    const partyBox = await fields.nth(0).boundingBox();
    const addressBox = await fields.nth(1).boundingBox();
    expect(partyBox).not.toBeNull();
    expect(addressBox).not.toBeNull();
    if (!partyBox || !addressBox) continue;
    if (isMobile) {
      expect(addressBox.y).toBeGreaterThan(partyBox.y + partyBox.height - 1);
      expect(Math.abs(addressBox.x - partyBox.x)).toBeLessThan(2);
    } else {
      expect(Math.abs(addressBox.y - partyBox.y)).toBeLessThan(2);
      expect(addressBox.x).toBeGreaterThan(partyBox.x + partyBox.width - 1);
    }

    const address = scope.getByRole("combobox", {
      name: "Delivery address",
      exact: true,
    });
    await expect(address).toBeDisabled();
    if (form.addressField === "input") {
      await expect(address).toHaveAttribute("placeholder", form.placeholder);
    } else {
      await expect(address).toContainText(form.placeholder);
    }

    await pickOption(
      page,
      scope,
      form.partyLabel,
      form.partyName,
      new RegExp(form.partyName),
      isMobile,
    );
    await expect(address).toBeEnabled();
    if (form.addressField === "input") {
      await expect(address).toHaveValue("None");
    } else {
      await expect(address).toContainText("Use party address");
    }

    await address.click();
    const option = page
      .getByRole("option", { name: new RegExp(form.addressOption) })
      .first();
    await expect(option).toBeVisible();
    await option.click();
    if (form.addressField === "input") {
      await expect(address).toHaveValue(new RegExp(form.addressOption));
    } else {
      await expect(address).toContainText(form.addressOption);
    }
  }
});

test("Delivery address saves and persists on Order, Challan and Job Work forms", async ({
  page,
  isMobile,
}) => {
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

  // Order
  await page.goto("/orders?task=new");
  let form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();
  await pickOption(
    page,
    form,
    "Party",
    "Shah Textiles",
    /Shah Textiles/,
    isMobile,
  );
  await pickOption(
    page,
    form,
    "Delivery address",
    "Shah Textiles Godown",
    /Shah Textiles Godown/,
    isMobile,
  );
  if (isMobile) {
    const sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add item", exact: true }),
      "Add item",
    );
    await pickDenier(page, sheet, "150/48", true);
    await sheet.getByLabel("Target weight").fill("10");
    await saveRowSheet(sheet, "Add item");
  } else {
    await pickDenier(page, form, "150/48", false);
    await form.getByLabel("Target weight").first().fill("10");
  }
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  const orderDetail = page.locator('[data-work-page="order-details"]');
  await expect(orderDetail).toBeVisible();
  await expect(orderDetail).toContainText("Delivery address");
  await expect(orderDetail).toContainText("Shah Textiles Godown");

  // Challan
  await page.goto("/challans?task=new");
  form = page.locator('[data-work-page="challan-form"]');
  await expect(form).toBeVisible();
  await pickOption(
    page,
    form,
    "Party",
    "Shah Textiles",
    /Shah Textiles/,
    isMobile,
  );
  await pickOption(
    page,
    form,
    "Delivery address",
    "Shah Textiles Warehouse",
    /Shah Textiles Warehouse/,
    isMobile,
  );
  if (isMobile) {
    const sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add item", exact: true }),
      "Add item",
    );
    await sheet.getByLabel(/^Lot number/).fill("KS-ADDR-1");
    await pickDenier(page, sheet, "150/48", true);
    await sheet.getByLabel(/^Gross weight/).fill("10");
    await sheet.getByLabel(/^Cones/).fill("10");
    await saveRowSheet(sheet, "Add item");
  } else {
    const row = form.locator("tr.entry-row").first();
    await row.getByLabel(/^Lot number/).fill("KS-ADDR-1");
    await pickDenier(page, row, "150/48", false);
    await row.getByLabel(/^Gross weight/).fill("10");
    await row.getByLabel(/^Cones/).fill("10");
  }
  await page.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(form).toBeHidden();
  await page
    .getByRole("button", { name: "Details for DC1-3", exact: true })
    .click();
  const challanDetail = page.locator('[data-work-page="challan-detail"]');
  await expect(challanDetail).toBeVisible();
  await expect(challanDetail).toContainText("Delivery address");
  await expect(challanDetail).toContainText("Shah Textiles Warehouse");

  // Job Work Challan
  await page.goto("/job-work?task=new");
  form = page.locator('[data-work-page="job-work-send-form"]');
  await expect(form).toBeVisible();
  await pickOption(
    page,
    form,
    "Job worker",
    "Surat Dye Works",
    /Surat Dye Works/,
    isMobile,
  );
  await pickOption(
    page,
    form,
    "Delivery address",
    "Surat Dye Works Unit 2",
    /Surat Dye Works Unit 2/,
    isMobile,
  );
  if (isMobile) {
    const sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add row", exact: true }),
      "Add row",
    );
    await sheet.getByLabel(/^Lot number/).fill("KS-JW-ADDR");
    await pickDenier(page, sheet, "150/48", true);
    await sheet.getByLabel(/^Gross weight/).fill("10");
    await sheet.getByLabel(/^Tare weight/).fill("0.5");
    await sheet.getByLabel(/^Cones/).fill("5");
    await saveRowSheet(sheet, "Add row");
  } else {
    const row = form.locator("tr.entry-row").first();
    await row.getByLabel(/^Lot number/).fill("KS-JW-ADDR");
    await pickDenier(page, row, "150/48", false);
    await row.getByLabel(/^Gross weight/).fill("10");
    await row.getByLabel(/^Tare weight/).fill("0.5");
    await row.getByLabel(/^Cones/).fill("5");
  }
  await page
    .getByRole("button", { name: "Save Job Work Challan", exact: true })
    .click();
  await expect(form).toBeHidden();
  await page
    .getByRole("button", { name: "Details for JW1-4", exact: true })
    .click();
  const sendDetail = page.locator('[data-work-page="job-work-send-detail"]');
  await expect(sendDetail).toBeVisible();
  await expect(sendDetail).toContainText("Delivery address");
  await expect(sendDetail).toContainText("Surat Dye Works Unit 2");
  await page
    .getByRole("button", { name: "More Job Work Challan actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Print Job Work Challan", exact: true })
    .or(
      page.getByRole("button", { name: "Print Job Work Challan", exact: true }),
    )
    .first()
    .click();
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __capturedPrints?: string[] })
            .__capturedPrints ?? [],
      ),
    )
    .toEqual([expect.stringContaining("Delivery At:")]);
  const prints = await page.evaluate(
    () =>
      (window as unknown as { __capturedPrints?: string[] }).__capturedPrints ??
      [],
  );
  expect(prints.join("\n")).toContain("Surat Dye Works Unit 2");

  // Job Work Receive
  await page.goto("/job-work?tab=received&task=new");
  form = page.locator('[data-work-page="job-work-receive-form"]');
  await expect(form).toBeVisible();
  await pickOption(
    page,
    form,
    "Job worker",
    "Surat Dye Works",
    /Surat Dye Works/,
    isMobile,
  );
  await pickOption(
    page,
    form,
    "Delivery address",
    "Surat Dye Works Unit 1",
    /Surat Dye Works Unit 1/,
    isMobile,
  );
  if (isMobile) {
    const sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add row", exact: true }),
      "Add row",
    );
    await sheet.getByLabel(/^Box number/).fill("BOX-ADDR-1");
    await sheet.getByLabel(/^Lot number/).fill("KS-RCV-ADDR");
    await pickDenier(page, sheet, "150/48", true);
    await sheet.getByLabel(/^Gross weight/).fill("10");
    await sheet.getByLabel(/^Cones/).fill("5");
    await saveRowSheet(sheet, "Add row");
  } else {
    const row = form.locator("tr.entry-row").first();
    await row.getByLabel(/^Box number/).fill("BOX-ADDR-1");
    await row.getByLabel(/^Lot number/).fill("KS-RCV-ADDR");
    await pickDenier(page, row, "150/48", false);
    await row.getByLabel(/^Gross weight/).fill("10");
    await row.getByLabel(/^Cones/).fill("5");
  }
  await page.getByRole("button", { name: "Save receive", exact: true }).click();
  await expect(form).toBeHidden();
  await page
    .getByRole("button", { name: "Details for JWR-3", exact: true })
    .click();
  const receiveDetail = page.locator(
    '[data-work-page="job-work-receive-detail"]',
  );
  await expect(receiveDetail).toBeVisible();
  await expect(receiveDetail).toContainText("Delivery address");
  await expect(receiveDetail).toContainText("Surat Dye Works Unit 1");
});
