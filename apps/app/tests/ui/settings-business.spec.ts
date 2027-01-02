import type { Page } from "@playwright/test";
import { addChallanType } from "../fixtures/sample-api";
import { expect, test } from "./fixtures/app";

const ORDERS = "/settings?section=orders";
const CHALLANS = "/settings?section=challans";

const settings = (page: Page) =>
  page.locator("[data-settings-dialog], [data-settings-page]");
const save = (page: Page) =>
  settings(page).getByRole("button", { name: "Save", exact: true });
const prefix = (page: Page) =>
  settings(page).getByLabel("Prefix", { exact: true });
const firm = (page: Page) =>
  settings(page).getByRole("combobox", { name: "Company" });
const title = (page: Page) => settings(page).locator("h1");
const question = (page: Page) =>
  page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
const answer = (page: Page, name: "Cancel" | "Discard") =>
  question(page).getByRole("button", { name, exact: true }).click();

async function pickFirm(page: Page, name: string) {
  await firm(page).click();
  await page.getByRole("option", { name, exact: true }).click();
}

test("order numbers are changed where they stand", async ({ page }) => {
  await page.goto(ORDERS);
  const pane = settings(page);
  const next = pane.getByLabel("Next number", { exact: true });
  await expect(prefix(page)).toHaveValue("ORD");
  await expect(save(page)).toHaveCount(0);

  // The number follows the typing, and Cancel puts everything back.
  const first = await pane.getByRole("status").textContent();
  await prefix(page).fill("KS/");
  await next.fill("80");
  await expect(pane.getByRole("status")).toHaveText("KS/80");
  await expect(save(page)).toBeInViewport();
  await pane.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(prefix(page)).toHaveValue("ORD");
  await expect(pane.getByRole("status")).toHaveText(first ?? "");
  await expect(save(page)).toHaveCount(0);

  await next.fill("0");
  await expect(pane.getByRole("status")).toHaveText("…");
  await save(page).click();
  await expect(next).toBeFocused();
  await expect(next).toHaveAccessibleDescription(
    "Enter a whole number from 1 to 999999999.",
  );

  await next.fill("80");
  await expect(next).not.toHaveAttribute("aria-invalid", "true");
  // Enter in the last field saves, without reaching for the button.
  await pane.getByLabel("Suffix", { exact: true }).press("Enter");
  await expect(
    page.locator(".toast-slot", { hasText: "Next order is ORD-80" }),
  ).toBeVisible();
  await expect(save(page)).toHaveCount(0);
  await expect(next).toHaveValue("80");
});

test("an order number already used is refused on its own field", async ({
  page,
}) => {
  await page.goto(ORDERS);
  const next = settings(page).getByLabel("Next number", { exact: true });
  await next.fill("1");
  await save(page).click();
  await expect(next).toHaveAccessibleDescription(
    /Orders already use these numbers/,
  );
});

test("a save keeps what someone else changed meanwhile", async ({
  page,
  sampleApi,
}) => {
  const change = async (path: string, body: Record<string, unknown>) => {
    const response = await sampleApi.request(`/api${path}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId: "test-company", ...body }),
    });
    expect(response.ok).toBe(true);
  };
  const suffix = settings(page).getByLabel("Suffix", { exact: true });

  await page.goto(ORDERS);
  await suffix.fill("/S");
  await change("/orders/numbering", {
    prefix: "NEW",
    suffix: "",
    resetOnFinancialYear: false,
  });
  await save(page).click();
  await expect(save(page)).toHaveCount(0);
  await expect(prefix(page)).toHaveValue("NEW");
  await expect(suffix).toHaveValue("/S");

  await page.goto(`${CHALLANS}&challan=delivery`);
  await suffix.fill("/S");
  await change("/challans/types/delivery", {
    name: "Delivery Challan",
    prefix: "NEW",
    suffix: "",
    terms: "No returns",
    resetOnFinancialYear: false,
  });
  await save(page).click();
  await expect(save(page)).toHaveCount(0);
  await expect(prefix(page)).toHaveValue("NEW");
  await expect(suffix).toHaveValue("/S");
  await expect(settings(page).getByLabel("Terms")).toHaveValue("No returns");
});

test("the firm picked here changes only what Settings shows", async ({
  page,
  isMobile,
}) => {
  await page.goto(ORDERS);
  await expect(firm(page)).toContainText("Kataria Syntex");
  await prefix(page).fill("KS/");
  await save(page).click();
  await expect(save(page)).toHaveCount(0);

  await pickFirm(page, "Second test company");
  await expect(firm(page)).toContainText("Second test company");
  await expect(prefix(page)).toHaveValue("ORD");
  await prefix(page).fill("TWO/");
  await save(page).click();
  await expect(save(page)).toHaveCount(0);

  // The other section keeps the firm, until Settings is opened again.
  if (isMobile) {
    await page.getByRole("button", { name: "Back to Settings" }).click();
  }
  await settings(page)
    .getByRole("link", { name: "Challans", exact: true })
    .click();
  await expect(firm(page)).toContainText("Second test company");
  await expect(settings(page).getByText("Not set up yet")).toHaveCount(2);

  await page.goto("/orders?task=new");
  await expect(
    page.locator('[data-work-page="order-form"]').getByRole("heading").first(),
  ).toContainText("KS/");
  await page.goto(ORDERS);
  await expect(firm(page)).toContainText("Kataria Syntex");
  await expect(prefix(page)).toHaveValue("KS/");
});

test("with one firm nothing asks which", async ({ page }) => {
  await page.route(/\/api\/companies$/, async (route) => {
    await route.fulfill({
      json: { companies: [{ id: "test-company", name: "Kataria Syntex" }] },
    });
  });
  await page.goto(CHALLANS);
  await expect(
    settings(page).getByRole("button", { name: "Add custom challan" }),
  ).toBeVisible();
  await expect(firm(page)).toHaveCount(0);
});

test("every way out of an unsaved form asks once", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await page.goto(CHALLANS);
  await settings(page)
    .getByRole("button", { name: /^Delivery Challan/ })
    .click();
  const back = page.getByRole("button", { name: "Back to Challans" });
  const ways: [string, () => Promise<unknown>][] = [
    ["Back", () => back.click()],
    ["the firm", () => pickFirm(page, "Second test company")],
    ["browser Back", () => page.goBack()],
    ...(isMobile
      ? []
      : ([
          [
            "another section",
            () =>
              settings(page)
                .getByRole("link", { name: "Appearance", exact: true })
                .click(),
          ],
          [
            "its own section",
            () =>
              settings(page)
                .getByRole("link", { name: "Challans", exact: true })
                .click(),
          ],
          [
            "Close",
            () => page.getByRole("button", { name: "Close settings" }).click(),
          ],
          ["Escape", () => page.keyboard.press("Escape")],
        ] satisfies [string, () => Promise<unknown>][])),
  ];
  await settings(page).getByLabel("Suffix", { exact: true }).fill("/X");
  for (const [way, go] of ways)
    await test.step(way, async () => {
      await go();
      await expect(question(page)).toBeVisible();
      await answer(page, "Cancel");
      await expect(question(page)).toBeHidden();
      await expect(
        settings(page).getByLabel("Suffix", { exact: true }),
      ).toHaveValue("/X");
    });

  await back.click();
  await answer(page, "Discard");
  await expect(title(page)).toHaveText("Challans");
  await expect(save(page)).toHaveCount(0);
  await expect(
    settings(page).getByRole("button", { name: /^Delivery Challan/ }),
  ).toBeFocused();
  await expect(question(page)).toBeHidden();
});

test("Back steps from a challan to the section, then out", async ({ page }) => {
  await page.goto("/orders");
  await page.goto(CHALLANS);
  const row = settings(page).getByRole("button", {
    name: /^Job Work Delivery Challan/,
  });
  await row.click();
  await expect(page).toHaveURL(/challan=job_work/);
  await page.goBack();
  await expect(page).toHaveURL(/section=challans$/);
  await expect(row).toBeFocused();

  // Our own Back leaves no second copy of the list behind.
  await row.click();
  await page.getByRole("button", { name: "Back to Challans" }).click();
  await expect(page).toHaveURL(/section=challans$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(settings(page)).toHaveCount(0);
});

test("a PC opens Settings where it was left", async ({ page, isMobile }) => {
  test.skip(isMobile, "A phone opens on its index.");
  await page.goto("/orders");
  const open = page
    .locator(".shell-sidebar-footer")
    .getByRole("link", { name: "Settings", exact: true });
  await open.click();
  await expect(title(page)).toHaveText("Appearance");
  await settings(page)
    .getByRole("link", { name: "Challans", exact: true })
    .click();
  await expect(title(page)).toHaveText("Challans");
  await page.keyboard.press("Escape");
  await expect(settings(page)).toBeHidden();
  await open.click();
  await expect(title(page)).toHaveText("Challans");
});

test("Settings over an open form keeps it", async ({ page, isMobile }) => {
  test.skip(isMobile, "A phone has one page at a time.");
  await page.goto("/challans?task=new");
  const form = page.locator('[data-work-page="challan-form"]');
  await form.getByLabel("Remarks", { exact: true }).fill("Handle dry");
  await page.keyboard.press("Control+,");
  await settings(page)
    .getByRole("link", { name: "Orders", exact: true })
    .click();
  await prefix(page).fill("KS/");
  await page.keyboard.press("Escape");
  await answer(page, "Discard");
  await expect(settings(page)).toBeHidden();
  await expect(form.getByLabel("Remarks", { exact: true })).toHaveValue(
    "Handle dry",
  );
});

test("everyday words find each setting", async ({ page, isMobile }) => {
  test.skip(isMobile, "Settings search is wide only.");
  await page.goto("/settings?section=appearance");
  const search = page.getByRole("searchbox", { name: "Search settings" });
  const hits = page.locator(".settings-search-hit");
  for (const [words, found] of [
    ["prefix", ["Prefix", "Prefix"]],
    ["next number", ["Next number", "Next number"]],
    ["1 April", ["Restart every 1 April", "Restart every 1 April"]],
    ["terms", ["Terms"]],
    ["challan type", ["Challan types", "Custom challans"]],
  ] as const) {
    await search.fill(words);
    await expect(hits.locator(".settings-search-hit-title"), words).toHaveText([
      ...found,
    ]);
  }
  await search.fill("order number");
  await expect(hits).toHaveCount(4);

  // A hit for an order setting lands on that row.
  await search.fill("suffix");
  await hits.first().click();
  await expect(page.locator("#setting-order-suffix")).toHaveClass(
    /settings-anchor-flash/,
  );
  await search.fill("terms");
  await hits.first().click();
  await expect(page.locator("#setting-challan-fixed")).toHaveClass(
    /settings-anchor-flash/,
  );
});

test("the keyboard alone changes a challan", async ({ page, isMobile }) => {
  test.skip(isMobile, "A PC's keys.");
  await page.goto("/settings?section=appearance");
  const link = (name: string) =>
    settings(page).getByRole("link", { name, exact: true });
  await link("Account").focus();
  await page.keyboard.press("ArrowUp");
  await expect(link("Challans")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(link("Orders")).toBeFocused();
  await page.keyboard.press("End");
  await expect(link("Updates")).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowUp");
  await expect(
    page.getByRole("searchbox", { name: "Search settings" }),
  ).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveText("Challans");

  const row = settings(page).getByRole("button", { name: /^Delivery Challan/ });
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(
    settings(page).getByRole("heading", { name: "Delivery Challan", level: 2 }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(prefix(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("KS/");
  await page.keyboard.press("Control+Enter");
  await expect(save(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Back to Challans" }).press("Enter");
  await expect(row).toBeFocused();
  await expect(row).toContainText("KS/");
});

test.describe("someone who only looks at Challans", () => {
  test.use({ staff: { challans: "view" } });
  test("sees the settings and changes nothing", async ({ page, sample }) => {
    const state = sample.exportState();
    const delivery = state.challanTypes.find((type) => type.id === "delivery");
    if (!delivery) throw new Error("The sample has no Delivery Challan.");
    sample.importState({
      ...state,
      challanTypes: [
        ...state.challanTypes,
        {
          ...delivery,
          id: "export",
          name: "Export challan",
          terms: "Export terms.",
        },
      ],
    });
    await page.goto(CHALLANS);
    await expect(
      page
        .getByRole("link", { name: "Orders", exact: true })
        .and(page.locator(".settings-nav-item")),
    ).toHaveCount(0);
    await expect(
      settings(page).getByRole("button", { name: /Add custom|Set up/ }),
    ).toHaveCount(0);
    await settings(page)
      .getByRole("button", { name: /^Export challan/ })
      .click();
    await expect(settings(page)).toContainText("Export terms.");
    await expect(settings(page).getByRole("textbox")).toHaveCount(0);
    await expect(settings(page).getByRole("switch")).toHaveCount(0);
    await expect(
      settings(page).getByRole("button", { name: "Delete custom challan" }),
    ).toHaveCount(0);
  });
});

test.describe("someone without orders or challans", () => {
  test.use({ staff: { masters: "edit" } });
  test("has no Business group", async ({ page, isMobile }) => {
    await page.goto("/settings");
    await expect(
      page.locator(
        isMobile
          ? ".settings-page-navigation .settings-group-title"
          : ".settings-nav-category",
      ),
    ).toHaveText(["Account", "App"]);
    await expect(prefix(page)).toHaveCount(0);
  });
});

test.describe("someone who may edit challans but not delete", () => {
  test.use({ staff: { challans: "edit" } });
  test("has no Delete", async ({ page, sample }) => {
    const id = await addChallanType(sample.app, { name: "Export challan" });
    await page.goto(`${CHALLANS}&challan=${id}`);
    await expect(
      settings(page).getByLabel("Name", { exact: true }),
    ).toHaveValue("Export challan");
    await expect(
      settings(page).getByRole("button", { name: "Delete custom challan" }),
    ).toHaveCount(0);
  });
});
