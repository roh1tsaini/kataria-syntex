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
    // Only loaded rows have a named menu; the loading rows do not.
    await expect(
      page.getByRole("button", { name: /^More actions for / }).first(),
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
      page.getByRole("button", { name: /^(Send|Mark returned|Deliver)/ }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: /^More actions for / })
      .first()
      .click();
    await expect(menuChoices(page)).toHaveText(["Open order"]);
    await menuChoice(page, /^Open /).click();
    const details = page.locator('[data-work-page="order-details"]');
    await expect(details).toBeVisible();
    await expect(
      details.getByRole("button", {
        name: /Edit order|Delete order|Complete order|Finish row/,
      }),
    ).toHaveCount(0);
    // Order by order has nothing to do per record, so no column for it.
    await page.goto("/orders");
    await page
      .getByRole("group", { name: "Rows or orders" })
      .getByRole("button", { name: "Orders", exact: true })
      .click();
    await expect(
      page
        .getByRole("list", { name: "Orders" })
        .or(page.getByRole("table", { name: "Orders" })),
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
    await page.goto("/history");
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
      tracker: "hidden",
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
