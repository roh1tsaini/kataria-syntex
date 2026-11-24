import { expect, test, type Page, type Route } from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";

test.beforeEach(async ({ page }) => {
  const api = createDemoApi();
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const result = await api.request(request.url(), {
      method: request.method(),
      headers: { "Content-Type": "application/json" },
      body: request.postData() ?? undefined,
    });
    await route.fulfill({
      status: result.status,
      contentType: "application/json",
      body: await result.text(),
    });
  });
});

test("failed initial loading can retry into an actionable empty list and list links support Back", async ({
  page,
}) => {
  let release: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const failLoad = async (route: Route) => {
    await pending;
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal_server_error" }),
    });
  };
  await page.route("**/api/masters/color", failLoad);
  await page.goto("/masters?list=color");
  await expect(
    page.getByRole("status", { name: "Loading color book" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add color", exact: true }),
  ).toBeDisabled();
  release();
  await expect(
    page.getByText("Something went wrong on our side. Try again in a moment."),
  ).toBeVisible();
  await page.unroute("**/api/masters/color", failLoad);
  await page.route(
    "**/api/masters/color",
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ records: [] }),
      }),
    { times: 1 },
  );
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByText("No colors yet", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add color", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Add color", exact: true }),
  ).toHaveCount(1);
  const tare = page
    .getByRole("navigation", { name: "Master lists" })
    .getByRole("link", { name: "Tare items", exact: true });
  await tare.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Tare items", exact: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(
    page
      .getByRole("navigation", { name: "Master lists" })
      .getByRole("link", { name: "Color book", exact: true }),
  ).toHaveAttribute("aria-current", "page");
});

async function choose(page: Page, field: string, option: string) {
  await page.getByRole("combobox", { name: field, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("recipe dye suggestions show shades and allow typing an unlisted chemical", async ({
  page,
}, testInfo) => {
  if (testInfo.project.name === "narrow-phone")
    await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/masters?list=color");
  await page.getByRole("button", { name: "Add color", exact: true }).click();
  const form = page.locator('[data-work-page="master-form"]');
  await form
    .getByLabel("Name", { exact: true })
    .fill("Recipe suggestions test");
  await form.getByRole("button", { name: "Add recipe" }).click();
  await form.getByLabel("Yarn / raw material").fill("Polyester yarn");
  const dye = form.getByRole("combobox", { name: "Dye / chemical 1" });
  await dye.fill("coralite bl");
  const option = page.getByRole("option", {
    name: /Coralite Blue R-HL.*#658eb4/,
  });
  await expect(option).toBeVisible();
  if (testInfo.project.name === "wide") {
    await dye.press("ArrowDown");
    await dye.press("Enter");
  } else {
    await option.tap();
  }
  await expect(dye).toHaveValue("Coralite Blue R-HL");
  await form.getByLabel("Quantity (g per kg)").fill("5");

  await form.getByRole("button", { name: "Add chemical" }).click();
  const chemical = form.getByRole("combobox", { name: "Dye / chemical 2" });
  await chemical.fill("Salt");
  await expect(page.getByText("No matching dyes.")).toBeVisible();
  await expect(page.getByRole("option")).toHaveCount(0);
  await form.getByLabel("Quantity (g per kg)").nth(1).fill("12");
  await fits(page);
  await form.getByRole("button", { name: "Add record", exact: true }).click();
  await expect(form).toBeHidden();
  await page
    .getByRole("button", { name: "Edit Recipe suggestions test" })
    .click();
  await expect(form.getByLabel("Dye / chemical 1")).toHaveValue(
    "Coralite Blue R-HL",
  );
  await expect(form.getByLabel("Dye / chemical 2")).toHaveValue("Salt");
});

async function fits(page: Page) {
  const overflow = await page
    .locator(
      ".master-list-nav, .master-field-grid, .master-subsection, .master-ingredient, .master-section-heading, .master-table td, .receipt-card, .work-page-form",
    )
    .evaluateAll((elements) =>
      elements
        .filter(
          (element) =>
            element.getClientRects().length &&
            element.scrollWidth > element.clientWidth + 1,
        )
        .map((element) => ({
          text: element.textContent,
          width: element.clientWidth,
          scroll: element.scrollWidth,
          children: [...element.children].map((child) => ({
            tag: child.tagName,
            cls: child.className,
            width: child.clientWidth,
            scroll: child.scrollWidth,
            rect: child.getBoundingClientRect().toJSON(),
          })),
        })),
    );
  expect(overflow).toEqual([]);
}

async function expectCompanySwitcher(page: Page, name: string) {
  const phone = (page.viewportSize()?.width ?? 1440) < 768;
  if (phone) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  }
  await expect(
    page.getByRole("combobox", {
      name: `Company: ${name}`,
      exact: true,
    }),
  ).toBeVisible();
  if (phone) {
    await page
      .getByRole("button", { name: "Close navigation", exact: true })
      .click();
    await expect(page.locator(".shell-nav-drawer")).toBeHidden();
  }
}

test("company details validate, survive a failed save, update the switcher and restore with history", async ({
  page,
}) => {
  await page.goto("/masters");
  await page
    .getByRole("button", { name: "Edit Kataria Syntex", exact: true })
    .click();
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Kataria Syntex Trading");
  await form.getByLabel("Address", { exact: true }).fill("Factory road, Surat");
  await form.getByLabel("GSTIN", { exact: true }).fill("BAD");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form.getByText("Enter a 15-character GSTIN.")).toBeVisible();
  await form.getByLabel("GSTIN", { exact: true }).fill("24ABCDE1234F1Z5");
  await form.getByLabel("PAN", { exact: true }).fill("ABCDE1234F");
  await form
    .getByLabel("Challan terms", { exact: true })
    .fill("Check material on receipt.");
  await page.route(
    "**/api/masters/company/*",
    async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "internal_server_error" }),
      });
    },
    { times: 1 },
  );
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(
    form.getByText("Something went wrong on our side. Try again in a moment."),
  ).toBeVisible();
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
    "Kataria Syntex Trading",
  );
  await fits(page);
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form).not.toBeVisible();
  await expectCompanySwitcher(page, "Kataria Syntex Trading");
  await page
    .getByRole("button", {
      name: "History for Kataria Syntex Trading",
      exact: true,
    })
    .click();
  const history = page.locator('[data-work-page="master-history"]');
  await history.getByRole("button", { name: "View details" }).nth(1).click();
  await expect(
    history
      .getByRole("term")
      .filter({ hasText: /^Name$/ })
      .locator(".."),
  ).toContainText(/After\s*Kataria Syntex\s*$/);
  await history.getByRole("button", { name: "Restore this version" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Restore version", exact: true })
    .click();
  await expect(
    history.getByRole("heading", {
      name: "Version 3 · Restored · Current",
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(history).toBeHidden();
  await expectCompanySwitcher(page, "Kataria Syntex");
});

test("party locations keep one default and job-worker details persist", async ({
  page,
}) => {
  await page.goto("/masters?list=party");
  await page.getByRole("button", { name: "Add party", exact: true }).click();
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Surat Dyeing Works");
  await form.getByRole("button", { name: "supplier", exact: true }).click();
  await form
    .getByRole("checkbox", { name: "Job worker details", exact: true })
    .check();
  await form
    .getByRole("spinbutton", { name: "Dye batch capacity (cones)" })
    .fill("80");
  await form
    .getByRole("spinbutton", { name: "Pending alert after (days)" })
    .fill("7");
  await expect(
    form.getByRole("combobox", { name: "Worker's kg includes tubes" }),
  ).toHaveCount(0);
  for (const [name, address] of [
    ["Factory", "Factory road"],
    ["Warehouse", "Ring road"],
  ]) {
    await form
      .getByRole("button", { name: "Add location", exact: true })
      .click();
    await form.getByLabel("Location name", { exact: true }).last().fill(name);
    await form
      .getByLabel("Delivery address", { exact: true })
      .last()
      .fill(address);
  }
  await form
    .getByLabel("Default delivery location", { exact: true })
    .nth(1)
    .check();
  await expect(
    form.getByLabel("Default delivery location", { exact: true }).nth(0),
  ).not.toBeChecked();
  await fits(page);
  await form.getByRole("button", { name: "Add record", exact: true }).click();
  await expect(form).not.toBeVisible();
  await page
    .getByRole("button", { name: "Edit Surat Dyeing Works", exact: true })
    .click();
  const edit = page.locator('[data-work-page="master-form"]');
  await expect(
    edit.getByRole("spinbutton", { name: "Dye batch capacity (cones)" }),
  ).toHaveValue("80");
  await expect(
    edit.getByLabel("Default delivery location", { exact: true }).nth(1),
  ).toBeChecked();
  await edit.getByRole("button", { name: "Remove location 2" }).click();
  await expect(
    edit.getByLabel("Default delivery location", { exact: true }),
  ).toBeChecked();
});

test("color recipes retain revisions and party shades can share a name", async ({
  page,
}) => {
  await page.goto("/masters?list=color");
  await page.getByRole("button", { name: "Add color", exact: true }).click();
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Maroon");
  await form.getByLabel("Color code", { exact: true }).fill("NEW-8016");
  await form.getByLabel("Dark color", { exact: true }).check();
  await form.getByRole("button", { name: "Add recipe", exact: true }).click();
  await form
    .getByLabel("Yarn / raw material", { exact: true })
    .fill("150/48 polyester");
  await form.getByLabel("Yarn type", { exact: true }).fill("Polyester");
  await form.getByRole("spinbutton", { name: "Time (minutes)" }).fill("45");
  await form.getByRole("spinbutton", { name: "Temperature (°C)" }).fill("130");
  const dye = form.getByRole("combobox", { name: "Dye / chemical 1" });
  await dye.fill("Red dye");
  await dye.press("Tab");
  await form
    .getByRole("spinbutton", { name: "Quantity (g per kg)" })
    .fill("15");
  await fits(page);
  await form.getByRole("button", { name: "Add record", exact: true }).click();
  await expect(form).not.toBeVisible();
  await page.getByRole("searchbox").fill("NEW-8016");
  await page.getByRole("button", { name: "Edit Maroon", exact: true }).click();
  const edit = page.locator('[data-work-page="master-form"]');
  await edit
    .getByRole("spinbutton", { name: "Quantity (g per kg)" })
    .fill("20");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).not.toBeVisible();
  await page
    .getByRole("button", { name: "History for Maroon", exact: true })
    .click();
  const history = page.locator('[data-work-page="master-history"]');
  await history.getByRole("button", { name: "View details" }).first().click();
  await expect(
    history.getByRole("button", { name: "View details" }).first(),
  ).toHaveAttribute("aria-expanded", "true");
  const quantity = history
    .getByRole("term")
    .filter({ hasText: "Ingredient 1 (g/kg)" })
    .locator("..");
  await expect(quantity).toContainText(/Before\s*15\b/);
  await expect(quantity).toContainText(/After\s*20\s*$/);
  await history.getByRole("button", { name: "View details" }).nth(1).click();
  await expect(
    history.getByRole("button", { name: "View details" }).nth(1),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(quantity).toContainText(/After\s*15\s*$/);
});

test("tare average converts kg and grams without changing saved weight", async ({
  page,
}) => {
  await page.goto("/masters?list=tare_item");
  await page
    .getByRole("button", { name: "Add tare item", exact: true })
    .click();
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Measured tube");
  await form
    .getByText("Calculate from several pieces", { exact: true })
    .click();
  await form.getByRole("spinbutton", { name: "Number of pieces" }).fill("20");
  await form
    .getByRole("textbox", { name: "Total measured weight (kg)" })
    .fill("0.5");
  await form.getByRole("button", { name: "Use average weight" }).click();
  await expect(
    form.getByRole("textbox", { name: "Weight per piece (kg)" }),
  ).toHaveValue("0.025");
  await choose(page, "Weight unit", "g");
  await expect(
    form.getByRole("textbox", { name: "Weight per piece (g)" }),
  ).toHaveValue("25");
  await form.getByLabel("Active for use in forms", { exact: true }).uncheck();
  await fits(page);
  await form.getByRole("button", { name: "Add record" }).click();
  await expect(form).not.toBeVisible();
  await page
    .getByRole("button", { name: "Edit Measured tube", exact: true })
    .click();
  const edit = page.locator('[data-work-page="master-form"]');
  await expect(
    edit.getByRole("textbox", { name: "Weight per piece (kg)" }),
  ).toHaveValue("0.025");
  await expect(
    edit.getByLabel("Active for use in forms", { exact: true }),
  ).not.toBeChecked();
});

test("denier creation updates entry pickers and master searches show an empty result", async ({
  page,
}) => {
  await page.goto("/masters?list=quality");
  await page
    .getByRole("button", { name: "Add denier / quality", exact: true })
    .click();
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("600/192");
  await form.getByRole("button", { name: "Add record" }).click();
  await expect(form).not.toBeVisible();
  await page.getByRole("searchbox").fill("not-a-denier");
  await expect(
    page.getByText("No matching records", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Clear all", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Edit 600/192", exact: true }),
  ).toBeVisible();
  await page.goto("/raw-material");
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  await page.getByRole("combobox", { name: "Denier", exact: true }).fill("600");
  await expect(
    page.getByRole("option", { name: "600/192", exact: true }),
  ).toBeVisible();
});

test("masters remain within the viewport across skins, modes and doubled text", async ({
  page,
}, testInfo) => {
  await page.goto("/masters?list=party");
  await page
    .getByRole("button", {
      name: "Edit Mahavir Polyester and Yarn Trading",
      exact: true,
    })
    .click();
  const form = page.locator('[data-work-page="master-form"]');
  await form
    .getByLabel("Address", { exact: true })
    .fill("Long address, Industrial estate, Ring road, Surat, Gujarat");
  for (const skin of ["tokyo", "solar-blue", "matcha", "nord", "graphite"]) {
    for (const dark of [false, true]) {
      await page.evaluate(
        ({ skin, dark }) => {
          document.documentElement.dataset.skin = skin;
          document.documentElement.classList.toggle("dark", dark);
        },
        { skin, dark },
      );
      await fits(page);
    }
  }
  await page.screenshot({ path: testInfo.outputPath("masters.png") });
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  await fits(page);
  await expect(
    form.getByRole("button", { name: "Save changes" }),
  ).toBeVisible();
});
