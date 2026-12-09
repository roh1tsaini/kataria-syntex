import { expect, test } from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";

let demoApi: ReturnType<typeof createDemoApi>;

test.beforeEach(async ({ page }) => {
  demoApi = createDemoApi();
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(request.headers())) {
      headers[key] = value;
    }
    const result = await demoApi.request(request.url(), {
      method: request.method(),
      headers,
      body: request.postData() ?? undefined,
    });
    await route.fulfill({
      status: result.status,
      contentType: "application/json",
      body: await result.text(),
    });
  });
});

test("PVC tubes register, new item, ledger movement and correction work across wide and phone", async ({
  page,
  isMobile,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/pvc-tubes");
  await expect(
    page.getByRole("heading", { name: "PVC tubes", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Details for Shreeji Yarns 57x170",
      exact: true,
    }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Open the ledger for Shreeji Yarns 57x170" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Shreeji Yarns · 57x170", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Tube item details" }).getByText("80.9 g"),
  ).toBeVisible();

  const directionSelect = page.getByRole("combobox", { name: "Movement" });
  await directionSelect.click();
  const outOption = page.getByRole("option", { name: "Outward" });
  if (isMobile) await outOption.tap();
  else await outOption.click();

  await page.getByLabel("Challan number").fill("JW-105");
  await page.getByLabel("Weight").fill("100");
  await expect(page.getByText("2% allowance takes off 2 kg.")).toBeVisible();

  await page.getByRole("button", { name: "Add movement" }).click();
  await expect(page.getByText("Challan JW-105")).toBeVisible();
  await expect(
    page.getByText("Net 98 kg · 2% allowance (−2 kg)"),
  ).toBeVisible();

  await page
    .getByRole("button", { name: /Correct the Outward of/ })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Correct movement", level: 2 }),
  ).toBeVisible();
  await page.getByLabel("Weight").fill("150");
  await expect(page.getByText("2% allowance takes off 3 kg.")).toBeVisible();
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(
    page.getByText("Net 147 kg · 2% allowance (−3 kg)"),
  ).toBeVisible();

  await page.getByRole("button", { name: "Back" }).first().click();
  await expect(
    page.getByRole("heading", { name: "PVC tubes", level: 1 }),
  ).toBeVisible();
  await expect(
    page
      .locator(isMobile ? ".receipt-card" : ".data-table tbody")
      .getByText(isMobile ? /286\.928\s*kg balance/ : /^286\.928$/),
  ).toBeVisible();

  expect(errors).toEqual([]);
});
