import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/** The number in a challan form's heading (spec.md, Numbering). */

const CUSTOM = "a2000000-0000-4000-8000-000000000003";
const button = (page: Page) =>
  page
    .getByRole("button", { name: "Change challan number", exact: true })
    .filter({ visible: true });
const field = (page: Page) =>
  page.getByRole("textbox", { name: "Challan number", exact: true });
const popup = (page: Page) => page.getByRole("dialog");

/** The title as it stands: a phone shows it in the floating header. */
const title = (page: Page, isMobile: boolean) =>
  isMobile
    ? page.locator(".shell-page-topic-title").last()
    : page.locator(".work-page .page-title").last();

async function newChallan(page: Page) {
  await page.goto("/challans?task=new");
  await expect(button(page)).toBeVisible();
}

async function typeNumber(page: Page, value: string) {
  await button(page).click();
  await field(page).fill(value);
  await field(page).press("Enter");
}

test("a free lower number is taken without a question, and Escape restores", async ({
  page,
  isMobile,
  sampleApi,
}) => {
  const types = (await (
    await sampleApi.request("/api/challans/types?company=test-company")
  ).json()) as { types: { id: string }[] };
  const { nextChallanNo: _next, ...type } = types.types.find(
    (row) => row.id === "dc1",
  ) as Record<string, unknown>;
  await sampleApi.request("/api/challans/types/dc1", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...type,
      companyId: "test-company",
      nextNumber: 20,
    }),
  });
  await newChallan(page);
  await expect(title(page, isMobile)).toContainText("DC1-20");
  await typeNumber(page, "0012x");
  await expect(popup(page)).toHaveCount(0);
  await expect(title(page, isMobile)).toContainText("DC1-12");
  await expect(title(page, isMobile).locator(".number-box")).toHaveText("12");
  await button(page).click();
  await field(page).fill("15");
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveCount(0);
  await expect(title(page, isMobile)).toContainText("DC1-12");
  await expect(button(page)).toBeFocused();
});

test("the number is plain text until it is pressed", async ({
  page,
  isMobile,
}) => {
  await newChallan(page);
  const box = page.locator(".number-box").filter({ visible: true });
  const edge = () =>
    box.evaluate((el) => getComputedStyle(el, "::after").borderTopWidth);
  const line = await title(page, isMobile).boundingBox();
  expect(await edge()).toBe("0px");
  if (isMobile) {
    const target = await button(page).boundingBox();
    expect(target?.height).toBeGreaterThanOrEqual(44);
    await button(page).click();
    await expect(field(page)).toHaveAttribute("inputmode", "numeric");
    return;
  }
  await button(page).click();
  await expect(field(page)).toBeFocused();
  expect(await edge()).toBe("1px");
  // The heading keeps its height, so nothing under it moves.
  expect((await title(page, isMobile).boundingBox())?.height).toBe(
    line?.height,
  );
  await page.keyboard.press("Escape");
});

test("a used number names its challan and keeps the field open", async ({
  page,
}) => {
  await newChallan(page);
  await typeNumber(page, "1");
  await expect(page.getByText("DC1-1 is already used").first()).toBeVisible();
  await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  await field(page).fill("5");
  await expect(field(page)).not.toHaveAttribute("aria-invalid", "true");
});

test("a higher number asks once, with two choices and a way back", async ({
  page,
  isMobile,
}) => {
  await newChallan(page);
  await typeNumber(page, "50");
  await expect(popup(page)).toContainText("DC1-50 skips ahead");
  await expect(popup(page)).toContainText("The next number is DC1-3.");
  await popup(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(field(page)).toHaveValue("50");
  await field(page).press("Enter");
  await page.getByRole("button", { name: "Only this challan" }).click();
  await expect(title(page, isMobile)).toContainText("DC1-50");
  await typeNumber(page, "60");
  await page.getByRole("button", { name: "Continue from DC1-61" }).click();
  await expect(title(page, isMobile)).toContainText("DC1-60");
  // Another type has its own numbers.
  await page.getByRole("combobox", { name: "Challan type" }).click();
  await page.getByRole("option", { name: /Custom challan/ }).click();
  await expect(title(page, isMobile)).toContainText("CH1-2");
});

test("a saved challan asks once before its number changes", async ({
  page,
  isMobile,
  sampleApi,
}) => {
  await page.goto(`/challans?task=edit:${CUSTOM}`);
  await expect(button(page)).toBeVisible();
  await typeNumber(page, "9");
  await expect(popup(page)).toContainText("Change CH1-1 to CH1-9?");
  await expect(popup(page)).toContainText("Printed copies keep CH1-1.");
  await page.getByRole("button", { name: "Only this challan" }).click();
  await expect(popup(page)).toHaveCount(0);
  await expect(title(page, isMobile)).toContainText("CH1-9");
  await page.getByRole("textbox", { name: /Reason/ }).fill("Wrong number");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Challan updated").first()).toBeVisible();
  const { record } = (await (
    await sampleApi.request(`/api/challans/${CUSTOM}?company=test-company`)
  ).json()) as { record: { challanNo: string } };
  expect(record.challanNo).toBe("CH1-9");
});

test("a draft drops the number and shows none", async ({
  page,
  isMobile,
  sampleApi,
}) => {
  await newChallan(page);
  await typeNumber(page, "90");
  await page.getByRole("button", { name: "Only this challan" }).click();
  await expect(title(page, isMobile)).toContainText("DC1-90");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved").first()).toBeVisible();
  const { drafts } = (await (
    await sampleApi.request("/api/challans/drafts?company=test-company")
  ).json()) as { drafts: { id: string }[] };
  expect(drafts).toHaveLength(1);
  expect(JSON.stringify(drafts)).not.toMatch(/"(number|challanNo)"|DC1-90/);
  await page.goto(`/challans?task=draft:${drafts[0]?.id ?? ""}`);
  await expect(title(page, isMobile)).toHaveText(/Edit challan draft/);
  await expect(button(page)).toHaveCount(0);
  await expect(page.locator(".number-box")).toHaveCount(0);
});

test("the number stays whole at 320px with the largest text", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "A phone's header is the tight one.");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() =>
    localStorage.setItem("threads-text-size.v1", "20"),
  );
  await newChallan(page);
  await typeNumber(page, "5000");
  await page.getByRole("button", { name: "Only this challan" }).click();
  const box = page.locator(".shell-page-topic .number-box").last();
  await expect(box).toHaveText("5000");
  const edge = await box.boundingBox();
  const circle = await page
    .getByRole("button", { name: "Calculator", exact: true })
    .boundingBox();
  expect((edge?.x ?? 0) + (edge?.width ?? 0)).toBeLessThanOrEqual(
    circle?.x ?? 0,
  );
});
