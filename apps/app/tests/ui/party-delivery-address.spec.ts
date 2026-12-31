import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";

const FORMS = [
  {
    name: "Challan",
    path: "/challans?task=new",
    page: "challan-form",
    partyLabel: "Party",
    partyName: "Shah Textiles",
    defaultAddressTitle: "Shah Textiles Godown",
    addressTitle: "Shah Textiles Warehouse",
    addressText: "Near Diamond Market",
    placeholder: "Choose party first",
  },
  {
    name: "Job Work Challan",
    path: "/challans?task=new&type=job_work",
    page: "job-work-form",
    partyLabel: "Job worker",
    partyName: "Surat Dye Works",
    defaultAddressTitle: "Surat Dye Works Unit 1",
    addressTitle: "Surat Dye Works Unit 2",
    addressText: "Near Sachin GIDC",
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
  await combobox.click();
  if (!mobile) {
    await combobox.fill(searchQuery);
  } else {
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

test("Party and Address sit together and picking a party selects its first address", async ({
  page,
  isMobile,
}) => {
  for (const form of FORMS) {
    await page.goto(form.path);
    const scope = page.locator(`[data-work-page="${form.page}"]`);
    await expect(scope).toBeVisible();
    const fieldOf = (name: string) =>
      scope.locator("[data-slot='field']").filter({
        has: page.getByRole("combobox", { name, exact: true }),
      });
    const partyBox = await fieldOf(form.partyLabel).boundingBox();
    const addressBox = await fieldOf("Address").boundingBox();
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
      name: "Address",
      exact: true,
    });
    await expect(address).toBeDisabled();
    await expect(address).toHaveAttribute("placeholder", form.placeholder);

    await pickOption(
      page,
      scope,
      form.partyLabel,
      form.partyName,
      new RegExp(form.partyName),
      isMobile,
    );
    await expect(address).toBeEnabled();
    await expect(address).toHaveValue(form.defaultAddressTitle);

    await address.click();
    const option = page
      .getByRole("option", { name: new RegExp(form.addressTitle) })
      .first();
    await expect(option).toContainText(form.addressText);
    await option.click();
    await expect(address).toHaveValue(form.addressTitle);
  }
});

test("Address snapshot saves and persists on Order, Challan and Job Work forms and prints once per copy", async ({
  page,
  sampleApi,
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
  if (isMobile) {
    const sheet = await openRowSheet(
      page,
      form.getByRole("button", { name: "Add order", exact: true }),
      "Add order",
    );
    await pickOption(
      page,
      sheet,
      "Party",
      "Shah Textiles",
      /Shah Textiles/,
      true,
    );
    await expect(
      sheet.getByRole("combobox", { name: "Address", exact: true }),
    ).toContainText("Shah Textiles Godown");
    await pickDenier(page, sheet, "150/48", true);
    await sheet.getByLabel("Rough weight").fill("10");
    await saveRowSheet(sheet, "Add order");
  } else {
    const firstRow = form.locator("tbody tr").first();
    await firstRow.getByRole("combobox", { name: /^Party/ }).click();
    await page.getByRole("option", { name: /Shah Textiles/ }).click();
    await expect(
      firstRow.getByRole("combobox", { name: /^Address/ }),
    ).toHaveValue("Shah Textiles Godown");
    await firstRow
      .getByRole("combobox", { name: /^Denier \/ quality/ })
      .click();
    await page.getByRole("option", { name: "150/48", exact: true }).click();
    await firstRow.getByLabel(/^Rough weight/).fill("10");
  }
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  const orderDetail = page.locator('[data-work-page="order-details"]');
  await expect(orderDetail).toBeVisible();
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
  await pickOption(page, form, "Address", "Warehouse", /Warehouse/, isMobile);
  // Shah Textiles has returned yarn ready, so plain yarn is added by hand.
  await expect(
    form.getByRole("region", { name: "Orders for Shah Textiles" }),
  ).toBeVisible();
  await form
    .getByRole("button", { name: "Add yarn without an order", exact: true })
    .click();
  const yarn = form.locator(".dc-group-card").first();
  await pickOption(
    page,
    yarn,
    "Denier, New yarn 1",
    "150/48",
    /^150\/48$/,
    isMobile,
  );
  await yarn.getByRole("textbox", { name: /^Lot, / }).fill("KS-ADDR-1");
  await yarn.locator('input[data-dc-field="cones"]').fill("10");
  await yarn.locator('input[data-dc-field="grossKg"]').fill("10");
  await page.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(form).toBeHidden();
  const saved = (await (
    await sampleApi.request(
      "http://test.local/api/challans?company=test-company&q=KS-ADDR-1",
    )
  ).json()) as { records: { challanNo: string }[] };
  const challanNo = saved.records[0]?.challanNo;
  expect(challanNo).toBeDefined();
  await page
    .getByRole("button", { name: `Details for ${challanNo}`, exact: true })
    .click();
  const challanDetail = page.locator('[data-work-page="challan-detail"]');
  await expect(challanDetail).toBeVisible();
  await expect(challanDetail).toContainText("Shah Textiles Warehouse");

  // Job Work Challan
  await page.goto("/challans?task=new&type=job_work");
  form = page.locator('[data-work-page="job-work-form"]');
  await expect(form).toBeVisible();
  await pickOption(
    page,
    form,
    "Job worker",
    "Surat Dye Works",
    /Surat Dye Works/,
    isMobile,
  );
  await pickOption(page, form, "Address", "Unit 2", /Unit 2/, isMobile);
  await pickOption(
    page,
    form,
    "Denier, lot 1",
    "150/48",
    /^150\/48$/,
    isMobile,
  );
  await form.getByLabel("Lot number, lot 1").fill("KS-JW-ADDR");
  await form.getByLabel("Cones, lot 1, box 1").fill("5");
  await form.getByLabel("Gross weight, lot 1, box 1").fill("10");
  await form.getByLabel("Packing tare, lot 1, box 1").fill("0.5");
  await form.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(form).toBeHidden();
  await page
    .getByRole("button", { name: "Details for JW1-4", exact: true })
    .click();
  const sendDetail = page.locator('[data-work-page="job-work-detail"]');
  await expect(sendDetail).toBeVisible();
  await expect(sendDetail).toContainText("Surat Dye Works Unit 2");
  await page
    .getByRole("button", { name: "More job work actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Print", exact: true })
    .or(page.getByRole("button", { name: "Print", exact: true }))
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
    .toEqual([expect.stringContaining('class="party-address"')]);
  const prints = (
    await page.evaluate(
      () =>
        (window as unknown as { __capturedPrints?: string[] })
          .__capturedPrints ?? [],
    )
  ).join("\n");
  expect(prints).toContain("Surat Dye Works Unit 2");
  expect(prints).not.toContain("Delivery At");
  expect(prints.split("Surat Dye Works Unit 2")).toHaveLength(3); // Original + Duplicate
});
