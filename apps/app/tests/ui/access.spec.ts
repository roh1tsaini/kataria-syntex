import {
  test,
  expect,
  menuChoice,
  menuChoices,
  registerRows,
} from "./fixtures/app";
import type { Page } from "@playwright/test";

const phoneLayout = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** A wide browser ends the menu with Download app, whatever the access. */
const menu = (page: Page, ...pages: string[]) =>
  phoneLayout(page) ? pages : [...pages, "Download app"];

/** The links of the sidebar, or of the phone drawer opened from its corner
 *  button. */
async function navigationLinks(page: Page) {
  if (phoneLayout(page))
    await page.getByRole("button", { name: "Open navigation" }).click();
  return page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link");
}

/** The server refusing anything means the screen offered too much. */
function watchRefusals(page: Page) {
  const refused: string[] = [];
  page.on("response", (response) => {
    if (response.status() === 403)
      refused.push(`${response.request().method()} ${response.url()}`);
  });
  return refused;
}

const noAccess = (page: Page) =>
  page.getByRole("heading", { name: "You do not have access" });

test.describe("staff with no access", () => {
  test.use({ staff: {} });

  test("get a friendly Home and nothing else", async ({ page }) => {
    const refused = watchRefusals(page);
    await page.goto("/");
    await expect(
      page.getByText("An admin needs to give you access."),
    ).toBeVisible();
    await expect(await navigationLinks(page)).toHaveText(menu(page, "Home"));
    await page.goto("/orders");
    await expect(noAccess(page)).toBeVisible();
    await page.goto("/users");
    await expect(noAccess(page)).toBeVisible();
    await page.getByRole("button", { name: "Go home" }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(refused).toEqual([]);
  });
});

test.describe("staff who may only view Orders", () => {
  test.use({ staff: { orders: "view" } });

  test("see Orders without a way to change them", async ({ page }) => {
    const refused = watchRefusals(page);
    await page.goto("/orders");
    await expect(
      page.locator('button[aria-label^="Details for "]').first(),
    ).toBeVisible();
    await expect(await navigationLinks(page)).toHaveText(
      menu(page, "Home", "Orders"),
    );
    if (phoneLayout(page)) await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "New order" })).toHaveCount(
      0,
    );
    await expect(page.getByRole("checkbox", { name: /^Select / })).toHaveCount(
      0,
    );
    await expect(
      page.getByRole("button", { name: /^(Send|Mark returned|Deliver)$/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^More actions for / }),
    ).toHaveCount(0);
    await page.locator('button[aria-label^="Details for "]').first().click();
    const details = page.locator('[data-work-page="order-details"]');
    await expect(details).toBeVisible();
    await expect(
      details.getByRole("button", {
        name: /Edit order|Delete order|Complete order/,
      }),
    ).toHaveCount(0);
    // Orders list has nothing to do per record, so no Actions column for it.
    await page.goto("/orders");
    await expect(
      page
        .getByRole("list", { name: "Orders" })
        .or(page.getByRole("region", { name: "Orders" })),
    ).toBeVisible();
    await expect(
      page.getByRole("columnheader", { name: "Actions" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^More actions for / }),
    ).toHaveCount(0);
    // A direct link to a form answers the same way.
    await page.goto("/orders?task=new");
    await expect(noAccess(page)).toBeVisible();
    await page.goto("/job-work");
    await expect(noAccess(page)).toBeVisible();
    await page.goto("/recycle-bin");
    await expect(noAccess(page)).toBeVisible();
    await page.goto("/");
    await expect(
      page.getByRole("region", { name: "Home overview" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^(Send|Mark returned|Deliver)$/ }),
    ).toHaveCount(0);
    expect(refused).toEqual([]);
  });
});

test.describe("staff who may edit Masters and Color recipes", () => {
  test.use({ staff: { masters: "edit", color_recipes: "edit" } });

  test("change records but cannot delete them or manage firms", async ({
    page,
  }) => {
    const refused = watchRefusals(page);
    await page.goto("/masters?list=party");
    await expect(
      page.getByRole("button", { name: "Add party", exact: true }),
    ).toBeVisible();
    await registerRows(page)
      .first()
      .getByRole("button", { name: /^More actions for / })
      .click();
    await expect(menuChoices(page)).toHaveText(["Edit"]);
    await page.keyboard.press("Escape");
    await page.goto("/masters?list=company");
    await expect(registerRows(page).first()).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Add company", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^More actions for / }),
    ).toHaveCount(0);
    // Non-managers can still open a company's read-only view.
    await registerRows(page).first().getByRole("button").first().click();
    const companyView = page.locator('[data-work-page="master-details"]');
    await expect(companyView).toBeVisible();
    await expect(
      companyView.getByRole("button", { name: /^(Edit|Delete)$/ }),
    ).toHaveCount(0);
    await page
      .getByRole("button", {
        name: phoneLayout(page) ? "Back" : "Close",
        exact: true,
      })
      .click();
    await expect(companyView).toHaveCount(0);
    await page.goto("/color-recipes");
    await expect(
      page.getByRole("button", { name: "Add recipe", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Recycle bin" })).toHaveCount(
      0,
    );
    expect(refused).toEqual([]);
  });
});

test.describe("staff who may only view Masters and Color recipes", () => {
  test.use({ staff: { masters: "view", color_recipes: "view" } });

  test("open read-only master and color recipe views without Edit or Delete", async ({
    page,
  }) => {
    const refused = watchRefusals(page);
    await page.goto("/masters?list=party");
    await page
      .getByRole("button", { name: "Shah Textiles", exact: true })
      .click();
    const partyView = page.locator('[data-work-page="master-details"]');
    await expect(partyView).toBeVisible();
    await expect(partyView).toContainText("+91 98765 43220");
    await expect(partyView).toContainText("24ABCDE1234F1Z5");
    await expect(
      partyView.getByRole("button", { name: /^(Edit|Delete)$/ }),
    ).toHaveCount(0);
    await page.goto("/color-recipes");
    await page
      .getByRole("button", { name: "150/48 · Maroon", exact: true })
      .click();
    const recipeView = page.locator('[data-work-page="color-recipe-details"]');
    await expect(recipeView).toBeVisible();
    await expect(recipeView).toContainText("150/48");
    await expect(recipeView).toContainText("Maroon");
    await expect(recipeView).not.toContainText("#7a1e2e");
    await expect(
      recipeView.getByRole("button", { name: /^(Edit|Delete)$/ }),
    ).toHaveCount(0);
    expect(refused).toEqual([]);
  });
});

test.describe("staff who may edit and delete", () => {
  test.use({
    staff: {
      orders: "view",
      job_work: "edit",
      challans: "edit",
      masters: "edit",
      delete: true,
    },
  });

  test("delete, restore and send, but never reach manager pages", async ({
    page,
  }) => {
    const refused = watchRefusals(page);
    await page.goto("/masters?list=party");
    await registerRows(page)
      .first()
      .getByRole("button", { name: /^More actions for / })
      .click();
    await expect(menuChoices(page)).toHaveText(["Edit", "Delete"]);
    await menuChoice(page, /^Delete /).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await page.goto("/recycle-bin");
    await expect(registerRows(page).first()).toBeVisible();
    await registerRows(page)
      .first()
      .getByRole("button", { name: /^More actions for / })
      .click();
    await expect(menuChoice(page, /^Restore /)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto("/job-work");
    await expect(
      page.getByRole("button", { name: /New (Job Work )?Challan/i }),
    ).toBeVisible();
    await page.goto("/logs");
    await expect(noAccess(page)).toBeVisible();
    await page.goto("/users");
    await expect(noAccess(page)).toBeVisible();
    expect(refused).toEqual([]);
  });
});

test("an access change applies while the app is open", async ({
  page,
  sample,
}) => {
  Object.assign(sample.data.user, {
    role: "staff",
    access: {
      orders: "edit",
      job_work: "hidden",
      challans: "hidden",
      color_recipes: "view",
      masters: "hidden",
      delete: false,
    },
  });
  await page.goto("/orders");
  await expect(
    page.getByRole("button", { name: "New order", exact: true }),
  ).toBeVisible();
  // An admin takes Orders away; the next answer carries the new version.
  sample.data.user.access = { ...sample.data.user.access, orders: "hidden" };
  sample.data.user.authVersion += 1;
  // Coming back to the app re-checks the session, which applies the change.
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await expect(noAccess(page)).toBeVisible();
  await expect(await navigationLinks(page)).toHaveText(
    menu(page, "Home", "Color recipes"),
  );
});

test("an access change leaves the person in the firm they work in", async ({
  page,
  sample,
  isMobile,
}) => {
  await page.goto("/orders");
  const firm = page.getByRole("combobox", { name: /^Company/ }).first();
  const menuButton = page.getByRole("button", { name: "Open navigation" });
  if (isMobile) await menuButton.click();
  await firm.click();
  await page.getByRole("option", { name: "Second test company" }).click();
  await expect(page.getByText("No orders yet")).toBeVisible();

  sample.data.user.authVersion += 1;
  const reread = page.waitForResponse(/\/api\/companies$/);
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await reread;
  if (isMobile) await menuButton.click();
  await expect(firm).toContainText("Second test company");
});

test("a save refused by an access change says so", async ({ page, sample }) => {
  const access = {
    orders: "edit",
    job_work: "edit",
    challans: "edit",
    color_recipes: "edit",
    masters: "edit",
    delete: true,
  } as const;
  Object.assign(sample.data.user, { role: "staff", access });
  await page.goto("/masters?list=party&task=new");
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Half typed");
  // Taken away just as the save arrives: a background check must not see it
  // before the button is pressed.
  await page.route(/\/api\/masters\/party$/, async (route) => {
    if (route.request().method() === "POST") {
      sample.data.user.access = { ...access, masters: "view" };
      sample.data.user.authVersion += 1;
    }
    await route.fallback();
  });
  await page.getByRole("button", { name: "Add party", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(
    page.locator(".toast-slot", {
      hasText: "You do not have access to do this",
    }),
  ).toBeVisible();
});
