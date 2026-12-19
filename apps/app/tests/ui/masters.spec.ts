import { expect, test, type Page, type Route } from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";
import { serveDemoApi } from "./fixtures/demo-api";
import { registerRows, searchAndSettle } from "./fixtures/app";
import { choose } from "./fixtures/choose";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";

test.beforeEach(async ({ page }) => {
  await serveDemoApi(page, createDemoApi());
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
  await page.route("**/api/masters/color/register?*", failLoad);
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
  await page.unroute("**/api/masters/color/register?*", failLoad);
  await page.route(
    "**/api/masters/color/register?*",
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          records: [],
          recipeCounts: {},
          count: 0,
          total: 0,
          nextCursor: null,
          prevCursor: null,
        }),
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

async function chooseUnit(page: Page, unit: "kg" | "g") {
  await page
    .getByRole("group", { name: "Weight unit", exact: true })
    .getByRole("button", { name: unit, exact: true })
    .click();
}

async function pickQuality(
  page: Page,
  form: ReturnType<Page["locator"]>,
  qualityName: string,
  isMobile: boolean,
) {
  const combobox = form.getByRole("combobox", {
    name: "Denier / quality",
    exact: true,
  });
  await combobox.click();
  const input = isMobile
    ? page.getByRole("combobox", {
        name: "Search denier / quality",
        exact: true,
      })
    : combobox;
  if (await input.count()) {
    await input.fill(qualityName);
  }
  const option = page.getByRole("option", { name: qualityName, exact: true });
  await expect(option).toBeVisible();
  if (isMobile) await option.tap();
  else await option.click();
}

test("recipe dye suggestions show shades and allow typing an unlisted chemical", async ({
  page,
  isMobile,
}, testInfo) => {
  if (testInfo.project.name === "narrow-phone")
    await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/masters?list=color");
  await page.getByRole("button", { name: "Add color", exact: true }).click();
  const form = page.locator('[data-work-page="master-form"]');
  await form
    .getByLabel("Name", { exact: true })
    .fill("Recipe suggestions test");
  await expect(
    form.getByText(
      "Save this color first to add or edit its recipes in Color recipes.",
      { exact: true },
    ),
  ).toBeVisible();
  await fits(page);
  await form.getByRole("button", { name: "Add color", exact: true }).click();
  await expect(form).toBeHidden();

  await page
    .getByRole("button", { name: "Edit Recipe suggestions test", exact: true })
    .click();
  await form.getByRole("button", { name: "Add recipe", exact: true }).click();

  const recipeForm = page.locator('[data-work-page="color-recipe-form"]');
  await expect(recipeForm).toBeVisible();
  await expect(page).toHaveURL(/\/color-recipes\?task=color:/);
  await expect(
    recipeForm.getByLabel("Shade name", { exact: true }),
  ).toHaveValue("Recipe suggestions test");
  await pickQuality(page, recipeForm, "300 LICHI", isMobile);

  if (isMobile) {
    // A new phone recipe starts with no ingredient card; the first one is
    // added through the row sheet like every later one.
    await expect(
      recipeForm.getByRole("region", { name: "Ingredient 1", exact: true }),
    ).toHaveCount(0);
    const first = await openRowSheet(
      page,
      recipeForm.getByRole("button", { name: "Add ingredient", exact: true }),
      "Add ingredient",
    );
    const dye = first.getByRole("combobox", {
      name: "Dye / chemical",
      exact: true,
    });
    await dye.click();
    await page
      .getByRole("combobox", { name: "Search dye / chemical", exact: true })
      .fill("coralite bl");
    const option = page.getByRole("option", {
      name: /Coralite Blue R-HL.*#658eb4/,
    });
    await expect(option).toBeVisible();
    await option.tap();
    await expect(dye).toHaveText("Coralite Blue R-HL");
    await first.getByLabel("Dose", { exact: true }).fill("5");
    await saveRowSheet(first, "Add ingredient");

    const second = await openRowSheet(
      page,
      recipeForm.getByRole("button", { name: "Add ingredient", exact: true }),
      "Add ingredient",
    );
    const chemical = second.getByRole("combobox", {
      name: "Dye / chemical",
      exact: true,
    });
    await chemical.click();
    await page
      .getByRole("combobox", { name: "Search dye / chemical", exact: true })
      .fill("Salt");
    await expect(page.getByText("No matching dyes.")).toBeVisible();
    await expect(page.getByRole("option")).toHaveCount(0);
    await page.getByRole("button", { name: "Use “Salt”" }).click();
    await expect(chemical).toHaveText("Salt");
    await second.getByLabel("Dose", { exact: true }).fill("12");
    await saveRowSheet(second, "Add ingredient");
  } else {
    // Wide entry-table rows carry role "row", and inputs carry the row name
    // in their aria-label.
    const ing1 = recipeForm.getByRole("row", {
      name: "Ingredient 1",
      exact: true,
    });
    const dye = ing1.getByRole("combobox", {
      name: "Dye / chemical for ingredient 1",
      exact: true,
    });
    await dye.fill("coralite bl");
    const option = page.getByRole("option", {
      name: /Coralite Blue R-HL.*#658eb4/,
    });
    await expect(option).toBeVisible();
    await dye.press("ArrowDown");
    await dye.press("Enter");
    await expect(dye).toHaveValue("Coralite Blue R-HL");
    await ing1.getByLabel("Dose for ingredient 1", { exact: true }).fill("5");

    await recipeForm
      .getByRole("button", { name: "Add ingredient", exact: true })
      .click();
    const ing2 = recipeForm.getByRole("row", {
      name: "Ingredient 2",
      exact: true,
    });
    const chemical = ing2.getByRole("combobox", {
      name: "Dye / chemical for ingredient 2",
      exact: true,
    });
    await chemical.fill("Salt");
    await expect(page.getByText("No matching dyes.")).toBeVisible();
    await expect(page.getByRole("option")).toHaveCount(0);
    await ing2.getByLabel("Dose for ingredient 2", { exact: true }).fill("12");
  }

  await recipeForm
    .getByRole("button", { name: "Save recipe", exact: true })
    .click();
  await expect(recipeForm).toBeHidden();

  await page.goto("/masters?list=color");
  await page
    .getByRole("button", { name: "Edit Recipe suggestions test", exact: true })
    .click();
  const recipeSummary = form.getByRole("region", {
    name: "Recipe 1",
    exact: true,
  });
  await expect(recipeSummary).toContainText(
    "Recipe 1 · Version 1 · 300 LICHI · Recipe suggestions test · 2 ingredients",
  );
  await fits(page);
  await form
    .getByRole("button", { name: "Open recipe 1", exact: true })
    .click();
  await expect(recipeForm).toBeVisible();
  await expect(page).toHaveURL(/\/color-recipes\?task=color:[^:]+:[^:]+$/);
  if (isMobile) {
    // A saved recipe reopens as compact cards with their own Edit actions.
    const ing1 = recipeForm.getByRole("region", {
      name: "Ingredient 1",
      exact: true,
    });
    await expect(ing1).toContainText("Coralite Blue R-HL");
    await expect(
      ing1.getByRole("button", { name: "Edit ingredient 1", exact: true }),
    ).toBeVisible();
    const ing2 = recipeForm.getByRole("region", {
      name: "Ingredient 2",
      exact: true,
    });
    await expect(ing2).toContainText("Salt");
    await expect(
      ing2.getByRole("button", { name: "Edit ingredient 2", exact: true }),
    ).toBeVisible();
    return;
  }
  await expect(
    recipeForm
      .getByRole("row", { name: "Ingredient 1", exact: true })
      .getByRole("combobox", {
        name: "Dye / chemical for ingredient 1",
        exact: true,
      }),
  ).toHaveValue("Coralite Blue R-HL");
  await expect(
    recipeForm
      .getByRole("row", { name: "Ingredient 2", exact: true })
      .getByRole("combobox", {
        name: "Dye / chemical for ingredient 2",
        exact: true,
      }),
  ).toHaveValue("Salt");
});

async function fits(page: Page) {
  const overflow = await page
    .locator(
      // The list switcher scrolls sideways on phone by design.
      ".master-field-grid, .master-subsection, .master-section-heading, .master-table td, .receipt-card, .work-page-form",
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
  // Save stays enabled on every edit, like the other work forms.
  await expect(
    form.getByRole("button", { name: "Save changes" }),
  ).toBeEnabled();
  await form.getByLabel("Name", { exact: true }).fill("  Kataria Syntex  ");
  await expect(
    form.getByRole("button", { name: "Save changes" }),
  ).toBeEnabled();
  await form.getByLabel("Name", { exact: true }).fill("Kataria Syntex Trading");
  await expect(
    form.getByRole("button", { name: "Save changes" }),
  ).toBeEnabled();
  await form.getByLabel("Address", { exact: true }).fill("Factory road, Surat");
  await form.getByLabel("Phone number 1", { exact: true }).fill("9876543210");
  await form.getByRole("button", { name: "Add phone", exact: true }).click();
  await form.getByLabel("Phone number 2", { exact: true }).fill("9876543211");
  await form
    .getByLabel("Email", { exact: true })
    .fill("accounts@katariasyntex.com");
  await form
    .getByLabel("Website", { exact: true })
    .fill("https://katariasyntex.com");
  await form.getByLabel("GST number", { exact: true }).fill("BAD");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form.getByText("Enter a 15-character GSTIN.")).toBeVisible();
  await form.getByLabel("GST number", { exact: true }).fill("24ABCDE1234F1Z5");
  await form.getByLabel("PAN number", { exact: true }).fill("ABCDE1234F");
  // Challan terms moved out of the Company form into per-series terms in
  // Challan settings; the Company form must not offer the field.
  await expect(
    form.getByLabel("Challan terms", { exact: true }),
  ).not.toBeVisible();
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
  await expect(
    page.getByText("9876543210, 9876543211 · accounts@katariasyntex.com"),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Edit Kataria Syntex Trading", exact: true })
    .click();
  await expect(form.getByLabel("Phone number 1", { exact: true })).toHaveValue(
    "9876543210",
  );
  await expect(form.getByLabel("Phone number 2", { exact: true })).toHaveValue(
    "9876543211",
  );
  await expect(form.getByLabel("Email", { exact: true })).toHaveValue(
    "accounts@katariasyntex.com",
  );
  await expect(form.getByLabel("Website", { exact: true })).toHaveValue(
    "https://katariasyntex.com",
  );
  await form.getByRole("button", { name: "Close", exact: true }).click();
  await expect(form).not.toBeVisible();
  await expectCompanySwitcher(page, "Kataria Syntex Trading");
  // Every row action lives inside the row's three-dot menu now: open it
  // first, then choose the action from the menu (wide) or the sheet (phone).
  await page
    .getByRole("button", {
      name: "More actions for Kataria Syntex Trading",
      exact: true,
    })
    .click();
  await page
    .getByRole("menuitem", {
      name: "Change history for Kataria Syntex Trading",
      exact: true,
    })
    .or(
      page.getByRole("button", {
        name: "Change history for Kataria Syntex Trading",
        exact: true,
      }),
    )
    .first()
    .click();
  const history = page.locator('[data-work-page="master-history"]');
  const version1 = history.getByRole("listitem").filter({
    has: page.getByText("Version 1", { exact: true }),
  });
  await version1.getByRole("button", { name: "Show details" }).click();
  await expect(
    version1
      .getByRole("term")
      .filter({ hasText: /^Name$/ })
      .locator(".."),
  ).toContainText("Kataria Syntex");
  await version1.getByRole("button", { name: "Restore version 1" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Restore version", exact: true })
    .click();
  const version3 = history.getByRole("listitem").filter({
    has: page.getByText("Version 3", { exact: true }),
  });
  await expect(version3).toContainText("Restored");
  await expect(version3).toContainText("Current");
  await history.getByRole("button", { name: "Close", exact: true }).click();
  await expect(history).toBeHidden();
  await expectCompanySwitcher(page, "Kataria Syntex");
});

test("party locations keep one default and job-worker details persist", async ({
  page,
  isMobile,
}) => {
  await page.goto("/masters?list=party");
  await page.getByRole("button", { name: "Add party", exact: true }).click();
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Surat Dyeing Works");
  await form.getByRole("button", { name: "supplier", exact: true }).click();
  // The job worker role reveals its own details; no second switch repeats it.
  const jobWorkerRole = form.getByRole("button", {
    name: "job worker",
    exact: true,
  });
  await jobWorkerRole.click();
  await expect(jobWorkerRole).toHaveAttribute("aria-pressed", "true");
  await expect(
    // The worker details are a section, never a second checkbox switch.
    form.getByRole("checkbox", { name: /^Job\s+worker details$/ }),
  ).toHaveCount(0);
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
    const location = isMobile
      ? await openRowSheet(
          page,
          form.getByRole("button", { name: "Add location", exact: true }),
          "Add location",
        )
      : form;
    if (!isMobile)
      await form
        .getByRole("button", { name: "Add location", exact: true })
        .click();
    await location
      .getByLabel("Location name", { exact: true })
      .last()
      .fill(name);
    await location
      .getByLabel("Delivery address", { exact: true })
      .last()
      .fill(address);
    if (isMobile) await saveRowSheet(location, "Add location");
  }
  if (isMobile) {
    const second = await openRowSheet(
      page,
      form.getByRole("button", { name: "Edit location 2", exact: true }),
      "Edit location 2",
    );
    await second
      .getByLabel("Default delivery location", { exact: true })
      .check();
    await saveRowSheet(second, "Save changes");
    await expect(
      form.getByRole("region", { name: "Location 1", exact: true }),
    ).not.toContainText("Default");
    await expect(
      form.getByRole("region", { name: "Location 2", exact: true }),
    ).toContainText("Default");
    await expect(
      form.getByRole("region", { name: "Location 2", exact: true }),
    ).toContainText("Ring road");
  } else {
    // Wide entry-table checkboxes carry the row number in their aria-label.
    await form
      .getByLabel("Default delivery location 2", { exact: true })
      .check();
    await expect(
      form.getByLabel("Default delivery location 1", { exact: true }),
    ).not.toBeChecked();
  }
  await fits(page);
  await form.getByRole("button", { name: "Add party", exact: true }).click();
  await expect(form).not.toBeVisible();
  await page
    .getByRole("button", { name: "Edit Surat Dyeing Works", exact: true })
    .click();
  const edit = page.locator('[data-work-page="master-form"]');
  await expect(
    edit.getByRole("spinbutton", { name: "Dye batch capacity (cones)" }),
  ).toHaveValue("80");
  if (isMobile) {
    await expect(
      edit.getByRole("region", { name: "Location 2", exact: true }),
    ).toContainText("Default");
    await edit.getByRole("button", { name: "Remove location 2" }).click();
    await expect(
      edit.getByRole("region", { name: "Location 1", exact: true }),
    ).toContainText("Default");
    return;
  }
  await expect(
    edit.getByLabel("Default delivery location 2", { exact: true }),
  ).toBeChecked();
  await edit.getByRole("button", { name: "Remove location 2" }).click();
  await expect(
    edit.getByLabel("Default delivery location 1", { exact: true }),
  ).toBeChecked();
});

test("color recipes retain revisions and party shades can share a name", async ({
  page,
  isMobile,
}) => {
  await page.goto("/masters?list=color");
  await page.getByRole("button", { name: "Add color", exact: true }).click();
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Maroon");
  await form.getByLabel("Color code", { exact: true }).fill("NEW-8016");
  await form.getByLabel("Dark color", { exact: true }).check();
  await fits(page);
  await form.getByRole("button", { name: "Add color", exact: true }).click();
  await expect(form).not.toBeVisible();

  await searchAndSettle(
    page,
    page.getByRole("searchbox"),
    registerRows(page),
    "NEW-8016",
  );
  const record = page
    .getByRole((page.viewportSize()?.width ?? 0) < 768 ? "listitem" : "row")
    .filter({ hasText: "NEW-8016" });
  await record
    .getByRole("button", { name: "Edit Maroon", exact: true })
    .click();
  const edit = page.locator('[data-work-page="master-form"]');
  await edit.getByRole("button", { name: "Add recipe", exact: true }).click();

  const recipeForm = page.locator('[data-work-page="color-recipe-form"]');
  await expect(recipeForm).toBeVisible();
  await pickQuality(page, recipeForm, "150/48", isMobile);
  await recipeForm.getByLabel("Yarn type", { exact: true }).fill("Polyester");
  await recipeForm.getByLabel("Time", { exact: true }).fill("45");
  await recipeForm.getByLabel("Temperature", { exact: true }).fill("130");
  if (isMobile) {
    // A new phone recipe starts with no ingredient card; the first one is
    // added through the row sheet like every later one.
    const ing = await openRowSheet(
      page,
      recipeForm.getByRole("button", { name: "Add ingredient", exact: true }),
      "Add ingredient",
    );
    await ing
      .getByRole("combobox", { name: "Dye / chemical", exact: true })
      .click();
    await page
      .getByRole("combobox", { name: "Search dye / chemical", exact: true })
      .fill("Red dye");
    await page.getByRole("button", { name: "Use “Red dye”" }).click();
    await ing.getByLabel("Dose", { exact: true }).fill("15");
    await saveRowSheet(ing, "Add ingredient");
  } else {
    await recipeForm
      .getByRole("combobox", {
        name: "Dye / chemical for ingredient 1",
        exact: true,
      })
      .fill("Red dye");
    await recipeForm
      .getByLabel("Dose for ingredient 1", { exact: true })
      .fill("15");
  }
  await recipeForm
    .getByRole("button", { name: "Save recipe", exact: true })
    .click();
  await expect(recipeForm).not.toBeVisible();

  await page.goto("/masters?list=color");
  await searchAndSettle(
    page,
    page.getByRole("searchbox"),
    registerRows(page),
    "NEW-8016",
  );
  await record
    .getByRole("button", { name: "Edit Maroon", exact: true })
    .click();
  await expect(
    edit.getByRole("region", { name: "Recipe 1", exact: true }),
  ).toContainText(
    "Recipe 1 · Version 1 · 150/48 · NEW-8016 Maroon · 1 ingredient",
  );
  await fits(page);
  await edit
    .getByRole("button", { name: "Open recipe 1", exact: true })
    .click();
  await expect(recipeForm).toBeVisible();
  if (isMobile) {
    const saved = await openRowSheet(
      page,
      recipeForm.getByRole("button", {
        name: "Edit ingredient 1",
        exact: true,
      }),
      "Edit ingredient 1",
    );
    await saved.getByLabel("Dose", { exact: true }).fill("20");
    await saveRowSheet(saved, "Save changes");
  } else {
    await recipeForm
      .getByLabel("Dose for ingredient 1", { exact: true })
      .fill("20");
  }
  await recipeForm
    .getByRole("button", { name: "Save recipe", exact: true })
    .click();
  await expect(recipeForm).not.toBeVisible();

  await page.goto("/masters?list=color");
  await searchAndSettle(
    page,
    page.getByRole("searchbox"),
    registerRows(page),
    "NEW-8016",
  );
  await record
    .getByRole("button", { name: "Edit Maroon", exact: true })
    .click();
  await expect(
    edit.getByRole("region", { name: "Recipe 1", exact: true }),
  ).toContainText("Version 2");
  await edit.getByRole("button", { name: "Close", exact: true }).click();
  await expect(edit).not.toBeVisible();

  // Every row action lives inside the row's three-dot menu now: open it
  // first, then choose the action from the menu (wide) or the sheet (phone).
  await record
    .getByRole("button", { name: "More actions for Maroon", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Change history for Maroon", exact: true })
    .or(
      page.getByRole("button", {
        name: "Change history for Maroon",
        exact: true,
      }),
    )
    .first()
    .click();
  const history = page.locator('[data-work-page="master-history"]');
  const version3 = history.getByRole("listitem").filter({
    has: page.getByText("Version 3", { exact: true }),
  });
  await expect(
    version3.getByRole("button", { name: "Hide details" }),
  ).toHaveAttribute("aria-expanded", "true");
  const quantity3 = version3
    .getByRole("term")
    .filter({ hasText: "Ingredient 1 (% on weight)" })
    .locator("..");
  await expect(quantity3.locator(".history-diff-before")).toHaveText("15.000");
  await expect(quantity3.locator(".history-diff-after")).toHaveText("20.000");
  const version2 = history.getByRole("listitem").filter({
    has: page.getByText("Version 2", { exact: true }),
  });
  await version2.getByRole("button", { name: "Show details" }).click();
  await expect(
    version2.getByRole("button", { name: "Hide details" }),
  ).toHaveAttribute("aria-expanded", "true");
  const quantity2 = version2
    .getByRole("term")
    .filter({ hasText: "Ingredient 1 (% on weight)" })
    .locator("..");
  await expect(quantity2.locator(".history-diff-after")).toHaveText("15.000");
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
  await chooseUnit(page, "g");
  await expect(
    form.getByRole("textbox", { name: "Weight per piece (g)" }),
  ).toHaveValue("25");
  await form.getByLabel("Active for use in forms", { exact: true }).uncheck();
  await fits(page);
  await form.getByRole("button", { name: "Add tare item" }).click();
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
  isMobile,
}) => {
  await page.goto("/masters?list=quality");
  await page
    .getByRole("button", { name: "Add denier / quality", exact: true })
    .click();
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("600/192");
  await form.getByRole("button", { name: "Add denier / quality" }).click();
  await expect(form).not.toBeVisible();
  if (!isMobile) {
    // An empty result is what the wide list's own field reaches; phone has no
    // field to type in, so the list keeps every denier.
    const search = page.getByRole("searchbox");
    await search.fill("not-a-denier");
    await expect(
      page.getByText("No matching records", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Clear all", exact: true }).click();
  }
  await expect(
    page.getByRole("button", { name: "Edit 600/192", exact: true }),
  ).toBeVisible();
  await page.goto("/packing");
  await page.getByRole("button", { name: "New packing", exact: true }).click();
  const lotDetails = page.getByRole("button", {
    name: "Lot, shade and denier",
    exact: true,
  });
  if ((await lotDetails.getAttribute("aria-expanded")) !== "true")
    await lotDetails.click();
  await page
    .getByRole("combobox", { name: "Denier / quality", exact: true })
    .fill("600");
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

async function expectActiveMasterTabVisible(page: Page, label: string) {
  const link = page
    .getByRole("navigation", { name: "Master lists" })
    .getByRole("link", { name: label, exact: true });
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect
    .poll(async () => {
      return page.evaluate(() => {
        const strip = document.querySelector(".master-list-nav");
        const active = strip?.querySelector('a[aria-current="page"]');
        if (!strip || !active) return null;
        const sr = strip.getBoundingClientRect();
        const ar = active.getBoundingClientRect();
        return {
          inStripLeft: ar.left >= sr.left - 1,
          inStripRight: ar.right <= sr.right + 1,
          inViewportLeft: ar.left >= -1,
          inViewportRight: ar.right <= window.innerWidth + 1,
        };
      });
    })
    .toEqual({
      inStripLeft: true,
      inStripRight: true,
      inViewportLeft: true,
      inViewportRight: true,
    });
}

test("narrow 320px dark 150% text keeps active master tab visible on direct load and Back and wraps the card three-dot menu cleanly", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "narrow-phone",
    "Covers the narrow 320px phone layout at 150% text.",
  );
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    localStorage.setItem("kataria-text-size.v1", "150");
  });

  // Direct load Color book: active tab is visible and Maroon's 8016 stays unbroken with the three-dot menu on the next row.
  await page.goto("/masters?list=color");
  await expect(
    page.getByRole("button", { name: "Edit Maroon", exact: true }),
  ).toBeVisible();
  await expectActiveMasterTabVisible(page, "Color book");

  const colorLayout = await page.evaluate(() => {
    const cards = [...document.querySelectorAll(".receipt-card")];
    const maroon = cards.find((card) => card.textContent?.includes("Maroon"));
    const info = maroon?.querySelector(".master-card-info");
    // Every card action lives inside the one three-dot trigger now.
    const more = maroon?.querySelector(
      ".receipt-actions .register-more-button",
    );
    const cardRect = maroon?.getBoundingClientRect();
    const infoRect = info?.getBoundingClientRect();
    const moreRect = more?.getBoundingClientRect();
    let codeLineCount = 0;
    if (info?.firstChild && info.firstChild.nodeType === Node.TEXT_NODE) {
      const text = info.firstChild.textContent ?? "";
      const start = text.indexOf("8016");
      if (start >= 0) {
        const range = document.createRange();
        range.setStart(info.firstChild, start);
        range.setEnd(info.firstChild, start + 4);
        codeLineCount = range.getClientRects().length;
      }
    }
    const cardRects = cards
      .map((card) => card.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    const overlaps = cardRects.some(
      (rect, idx) => idx > 0 && rect.top < cardRects[idx - 1].bottom - 1,
    );
    return {
      pageOverflow:
        document.documentElement.scrollWidth > window.innerWidth + 1,
      cardOverflow: maroon ? maroon.scrollWidth > maroon.clientWidth + 1 : true,
      infoWidth: infoRect?.width ?? 0,
      cardWidth: cardRect?.width ?? 0,
      codeLineCount,
      menuBelowInfo:
        moreRect && infoRect ? moreRect.top >= infoRect.bottom - 1 : false,
      menuHeight: moreRect?.height ?? 0,
      overlaps,
    };
  });
  expect(colorLayout.pageOverflow).toBe(false);
  expect(colorLayout.cardOverflow).toBe(false);
  expect(colorLayout.codeLineCount).toBe(1);
  expect(colorLayout.infoWidth).toBeGreaterThan(colorLayout.cardWidth * 0.7);
  expect(colorLayout.menuBelowInfo).toBe(true);
  expect(colorLayout.menuHeight).toBeGreaterThanOrEqual(44);
  expect(colorLayout.overlaps).toBe(false);

  // Scroll the main view down, open Edit Maroon, then close it: main scroll stays restored and Color book stays visible.
  const scrolledBefore = await page.evaluate(() => {
    const scroller =
      document.querySelector<HTMLElement>(".app-main") ??
      document.scrollingElement;
    if (!scroller) return 0;
    scroller.scrollTop = 90;
    return scroller.scrollTop;
  });
  await page.getByRole("button", { name: "Edit Maroon", exact: true }).click();
  await expect(page.locator('[data-work-page="master-form"]')).toBeVisible();
  await page
    .locator('[data-work-page="master-form"]')
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await expect(page.locator('[data-work-page="master-form"]')).toBeHidden();
  await expectActiveMasterTabVisible(page, "Color book");
  const scrolledAfter = await page.evaluate(() => {
    const scroller =
      document.querySelector<HTMLElement>(".app-main") ??
      document.scrollingElement;
    return scroller?.scrollTop ?? 0;
  });
  if (scrolledBefore > 0) {
    expect(Math.abs(scrolledAfter - scrolledBefore)).toBeLessThanOrEqual(4);
  }

  // Direct load Tare items and navigate Back to Color book: active tab stays visible on both.
  await page.goto("/masters?list=tare_item");
  await expect(
    page.getByRole("heading", { name: "Tare items", exact: true }),
  ).toBeVisible();
  await expectActiveMasterTabVisible(page, "Tare items");
  const tareLayout = await page.evaluate(() => {
    const cards = [...document.querySelectorAll(".receipt-card")];
    const first = cards[0];
    const info = first?.querySelector(".master-card-info");
    // Every card action lives inside the one three-dot trigger now.
    const more = first?.querySelector(".receipt-actions .register-more-button");
    const infoRect = info?.getBoundingClientRect();
    const moreRect = more?.getBoundingClientRect();
    const cardRects = cards
      .map((card) => card.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    return {
      pageOverflow:
        document.documentElement.scrollWidth > window.innerWidth + 1,
      cardOverflow: first ? first.scrollWidth > first.clientWidth + 1 : true,
      menuBelowInfo:
        moreRect && infoRect ? moreRect.top >= infoRect.bottom - 1 : false,
      overlaps: cardRects.some(
        (rect, idx) => idx > 0 && rect.top < cardRects[idx - 1].bottom - 1,
      ),
    };
  });
  expect(tareLayout).toEqual({
    pageOverflow: false,
    cardOverflow: false,
    menuBelowInfo: true,
    overlaps: false,
  });

  await page.goBack();
  await expectActiveMasterTabVisible(page, "Color book");
});

test("master tabs stay visible across viewports and keyboard navigation and keep the phone three-dot trigger right-aligned in the card footer", async ({
  page,
}, testInfo) => {
  await page.goto("/masters?list=color");
  await expect(
    page.getByRole("button", { name: "Edit Maroon", exact: true }),
  ).toBeVisible();
  await expectActiveMasterTabVisible(page, "Color book");

  if (testInfo.project.name === "phone") {
    const phoneCard = await page.evaluate(() => {
      const maroon = [...document.querySelectorAll(".receipt-card")].find(
        (card) => card.textContent?.includes("Maroon"),
      );
      const info = maroon?.querySelector(".master-card-info");
      // Every card action lives inside the one three-dot trigger now.
      const more = maroon?.querySelector(
        ".receipt-actions .register-more-button",
      );
      const cardRect = maroon?.getBoundingClientRect();
      const infoRect = info?.getBoundingClientRect();
      const moreRect = more?.getBoundingClientRect();
      return {
        pageOverflow:
          document.documentElement.scrollWidth > window.innerWidth + 1,
        cardOverflow: maroon
          ? maroon.scrollWidth > maroon.clientWidth + 1
          : true,
        menuBelowInfo:
          moreRect && infoRect ? moreRect.top >= infoRect.bottom - 1 : false,
        menuRightAligned:
          moreRect && cardRect ? cardRect.right - moreRect.right <= 16 : false,
        menuHeight: moreRect?.height ?? 0,
      };
    });
    expect(phoneCard.pageOverflow).toBe(false);
    expect(phoneCard.cardOverflow).toBe(false);
    expect(phoneCard.menuBelowInfo).toBe(true);
    expect(phoneCard.menuRightAligned).toBe(true);
    expect(phoneCard.menuHeight).toBeGreaterThanOrEqual(44);
  }

  // Keyboard navigation between Color book and Tare items keeps the active tab visible.
  const nav = page.getByRole("navigation", { name: "Master lists" });
  const colorLink = nav.getByRole("link", { name: "Color book", exact: true });
  const qualityLink = nav.getByRole("link", {
    name: "Denier / quality",
    exact: true,
  });
  await colorLink.focus();
  await page.keyboard.press("Tab");
  await expect(qualityLink).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    nav.getByRole("link", { name: "Tare items", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Tare items", exact: true }),
  ).toBeVisible();
  await expectActiveMasterTabVisible(page, "Tare items");

  await page.keyboard.press("Shift+Tab");
  await expect(qualityLink).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(colorLink).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Color book", exact: true }),
  ).toBeVisible();
  await expectActiveMasterTabVisible(page, "Color book");
});

test("masters bounds cache to five pages and restores earlier records on upward scroll", async ({
  page,
}) => {
  const allColors = Array.from({ length: 264 }, (_, index) => ({
    kind: "color" as const,
    id: `color-${index}`,
    name: `Shade ${String(index + 1).padStart(3, "0")}`,
    partyId: null,
    code: `C-${index + 1}`,
    notes: "",
    isDark: false,
    recipes: [],
  }));
  await page.route("**/api/masters/color/register?*", async (route) => {
    const url = new URL(route.request().url());
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const direction = url.searchParams.get("direction") === "desc" ? -1 : 1;
    const cursorRaw = url.searchParams.get("cursor");
    const cursor = cursorRaw
      ? (JSON.parse(cursorRaw) as { id: string; edge?: "prev" })
      : null;
    const matching = allColors
      .filter((row) => !q || row.name.toLowerCase().includes(q))
      .sort((a, b) => direction * a.name.localeCompare(b.name));
    const reverse = cursor?.edge === "prev";
    const foundIndex = cursor
      ? matching.findIndex((row) => row.id === cursor.id)
      : -1;
    const end = reverse
      ? Math.max(0, foundIndex)
      : Math.min(
          matching.length,
          (foundIndex === -1 ? 0 : foundIndex + 1) + 50,
        );
    const start = reverse
      ? Math.max(0, end - 50)
      : foundIndex === -1
        ? 0
        : foundIndex + 1;
    const records = matching.slice(start, end);
    const first = records[0];
    const last = records.at(-1);
    const scope = "s".repeat(43);
    await route.fulfill({
      json: {
        records,
        recipeCounts: {},
        count: matching.length,
        total: allColors.length,
        nextCursor:
          last && end < matching.length
            ? { scope, id: last.id, name: last.name.toLowerCase() }
            : null,
        prevCursor:
          first && start > 0
            ? {
                scope,
                id: first.id,
                name: first.name.toLowerCase(),
                edge: "prev",
              }
            : null,
      },
    });
  });
  await page.goto("/masters?list=color");
  const end = page.locator(".register-server-end");
  await expect(end).toHaveAttribute("data-shown", "50");
  await expect(end).toHaveAttribute("data-total", "264");
  // The register states no total at its end: the heading pill owns the count.
  await expect(page.locator(".register-reveal-end")).toHaveCount(0);
  await expect(end).toHaveText("");
  await expect(page.getByText(/Showing (?:all )?\d+/)).toHaveCount(0);
  const scrollRegion = page.locator(".shell-scroll:visible").first();
  for (const shown of ["100", "150", "200", "250", "214"]) {
    await scrollRegion.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect(end).toHaveAttribute("data-shown", shown);
    await expect(end).toHaveAttribute("data-total", "264");
  }
  const prevResponse = page.waitForResponse(
    (res) =>
      res.url().includes("/api/masters/color/register") &&
      res.url().includes("edge") &&
      res.status() === 200,
  );
  await scrollRegion.evaluate((node) => {
    node.scrollTop = 0;
  });
  await prevResponse;
  await expect(end).toHaveAttribute("data-shown", "250");
});

test("quality parts build the fused name, spellings find it and duplicates are refused", async ({
  page,
  isMobile,
}) => {
  await page.goto("/masters?list=quality");
  await page
    .getByRole("button", { name: "Add denier / quality", exact: true })
    .click();
  const form = page.locator('[data-work-page="master-form"]');
  await choose(page, "Family", "Spun");
  await form.getByRole("spinbutton", { name: "Count", exact: true }).fill("30");
  await form.getByRole("spinbutton", { name: "Ply", exact: true }).fill("3");
  await form.getByLabel("Quality word", { exact: true }).fill("spun");
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
    "3/30 SPUN",
  );
  // HSN, tube nose and other names are optional extras under More details.
  await form.getByRole("button", { name: "More details", exact: true }).click();
  await form.getByLabel("HSN code", { exact: true }).fill("55092100");
  await form.getByLabel("Tube nose color", { exact: true }).fill("Pink");
  await fits(page);
  await form.getByRole("button", { name: "Add denier / quality" }).click();
  await expect(form).not.toBeVisible();
  if (!isMobile) {
    // Another spelling finds the new record through the wide field only.
    const search = page.getByRole("searchbox");
    await search.fill("3-30");
    await expect(
      page.getByRole("button", { name: "Edit 3/30 SPUN", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Spun · HSN 55092100 · Pink tube nose"),
    ).toBeVisible();
    await search.fill("");
  }
  await page
    .getByRole("button", { name: "Add denier / quality", exact: true })
    .click();
  const duplicate = page.locator('[data-work-page="master-form"]');
  await duplicate.getByLabel("Name", { exact: true }).fill("3-30 spun");
  await duplicate.getByRole("button", { name: "Add denier / quality" }).click();
  await expect(
    duplicate.getByText(
      "This name is already in the list. Open that record or use another name.",
    ),
  ).toBeVisible();
  await expect(duplicate.getByLabel("Name", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
});

test("shades search by code pair and Hindi name, parties keep role details", async ({
  page,
  isMobile,
}) => {
  await page.goto("/masters?list=color");
  if (!isMobile) {
    // The wide field matches a shade's Hindi alias; phone has no field.
    await page.getByRole("searchbox").fill("लाल");
    await expect(
      page.getByRole("button", { name: "Edit RED", exact: true }),
    ).toBeVisible();
  }
  // Wide narrows the list with the shade's code pair; phone keeps the list and
  // picks the card by the pair it shows.
  await searchAndSettle(
    page,
    page.getByRole("searchbox"),
    registerRows(page),
    "MEHNDI-1043",
  );
  await expect(
    page.getByRole("button", { name: "Edit MEHNDI", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit MEHNDI", exact: true }).click();
  const color = page.locator('[data-work-page="master-form"]');
  await expect(color.getByText("Shows as MEHNDI-1043")).toBeVisible();
  await color.getByLabel("Color code", { exact: true }).fill("60LL");
  await expect(
    color.getByRole("combobox", { name: "Shade system", exact: true }),
  ).toContainText("RAJ shade card");
  await expect(
    color.getByRole("combobox", { name: "Depth", exact: true }),
  ).toContainText("Lightest (LL)");

  await page.goto("/masters?list=party");

  // The built-in In-house worker keeps its name and job-worker role fixed.
  // Wide narrows the list to it first; phone taps the card it already shows.
  if (!isMobile) await page.getByRole("searchbox").fill("In-house");
  await page
    .getByRole("button", { name: "Edit In-house", exact: true })
    .click();
  const inHouse = page.locator('[data-work-page="master-form"]');
  const inHouseName = inHouse.getByLabel("Name", { exact: true });
  await expect(inHouseName).toHaveValue("In-house");
  await expect(inHouseName).toHaveAttribute("readonly", "");
  await expect(inHouseName).toHaveAttribute("data-readonly", /.*/);
  const inHouseRole = inHouse.getByRole("button", {
    name: "job worker",
    exact: true,
  });
  await expect(inHouseRole).toHaveAttribute("aria-pressed", "true");
  await expect(inHouseRole).toBeDisabled();
  await page.goBack();

  await page.getByRole("button", { name: "Add party", exact: true }).click();
  const party = page.locator('[data-work-page="master-form"]');
  await party.getByLabel("Name", { exact: true }).fill("Quiet test buyer");
  await party.getByRole("button", { name: "customer", exact: true }).click();
  await expect(
    party.getByRole("combobox", { name: "Default broker", exact: true }),
  ).toBeVisible();
  await party
    .getByLabel("Print name on challans and stickers", { exact: true })
    .uncheck();
  await expect(
    party.getByText("Challans and carton stickers leave the party name blank."),
  ).toBeVisible();
  await fits(page);
  await party.getByRole("button", { name: "Add party" }).click();
  await expect(party).not.toBeVisible();
  // The wide field finds a party by its printed-name setting; phone keeps the
  // new party in the list it already shows.
  if (!isMobile) await page.getByRole("searchbox").fill("name not printed");
  await expect(
    page.getByRole("button", { name: "Edit Quiet test buyer", exact: true }),
  ).toBeVisible();
});

test("entry pickers find a quality by another spelling and tare material saves", async ({
  page,
  isMobile,
}) => {
  await page.goto("/packing");
  await page.getByRole("button", { name: "New packing", exact: true }).click();
  const lotDetails = page.getByRole("button", {
    name: "Lot, shade and denier",
    exact: true,
  });
  if ((await lotDetails.getAttribute("aria-expanded")) !== "true")
    await lotDetails.click();
  await page
    .getByRole("combobox", { name: "Denier / quality", exact: true })
    .fill("2-40 spun");
  await expect(
    page.getByRole("option", { name: "2/40 SPUN", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Denier / quality", exact: true })
    .fill("300d lichi");
  await expect(
    page.getByRole("option", { name: "300 LICHI", exact: true }),
  ).toBeVisible();

  await page.goto("/masters?list=tare_item");
  await page
    .getByRole("button", { name: "Add tare item", exact: true })
    .click();
  const tare = page.locator('[data-work-page="master-form"]');
  await choose(page, "Item type", "Tube / cone");
  await choose(page, "Tube material", "PVC");
  await tare.getByLabel("Name", { exact: true }).fill("42g PVC test cone");
  await chooseUnit(page, "g");
  await tare
    .getByRole("textbox", { name: "Weight per piece (g)", exact: true })
    .fill("42");
  await fits(page);
  await tare.getByRole("button", { name: "Add tare item" }).click();
  await expect(tare).not.toBeVisible();
  // Wide narrows tare items with its own field; phone taps the new cone's
  // card, which leads the list by name.
  if (!isMobile) await page.getByRole("searchbox").fill("pvc");
  await expect(
    page.getByRole("button", { name: "Edit 42g PVC test cone", exact: true }),
  ).toBeVisible();
});
