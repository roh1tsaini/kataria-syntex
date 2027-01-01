import type { Locator, Page } from "@playwright/test";
import type { createSampleInstance } from "../fixtures/sample-api";
import { expect, menuChoice, pickOrderField, test } from "./fixtures/app";

type Api = ReturnType<typeof createSampleInstance>["app"];

const jobWorkForm = (page: Page) =>
  page.locator('[data-work-page="job-work-form"]');
const notice = (page: Page, text: string) =>
  page.locator(".toast-slot", { hasText: text });
const gross = (form: Locator) => form.locator('[data-dc-field="grossKg"]');

/** Two orders of one yarn, each for its own job worker unless they share one. */
async function addOrders(api: Api, workers: readonly [string, string]) {
  const response = await api.request("/api/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      companyId: "test-company",
      date: "2026-12-01",
      orders: workers.map((jobWorkerId, index) => ({
        partyId: "test-owner",
        deliveryLocationId: null,
        denier: "300/96",
        colorId: null,
        jobWorkerId,
        targetCones: 40 + index * 20,
        targetKg: null,
        notes: null,
      })),
    }),
  });
  expect(response.status).toBe(201);
  const { orders } = (await response.json()) as {
    orders: { id: string; orderNo: string }[];
  };
  return orders;
}

async function savedDrafts(api: Api): Promise<string[]> {
  const response = await api.request(
    "/api/challans/drafts?company=test-company",
  );
  const { drafts } = (await response.json()) as {
    drafts: { remarks: string }[];
  };
  return drafts.map(({ remarks }) => remarks);
}

const sendOrders = (orders: readonly { id: string }[]) =>
  `/challans?task=new&type=job_work&rows=${orders.map(({ id }) => id).join(",")}`;

test("a half-filled job work challan is kept as a draft without a denier", async ({
  page,
}) => {
  await page.goto("/challans?task=new&type=job_work");
  const form = jobWorkForm(page);
  await gross(form).fill("12.");
  await form.getByRole("button", { name: "Save draft" }).click();
  await expect(notice(page, "Draft saved")).toBeVisible();
});

test("a draft for one job worker goes on to the next one", async ({
  page,
  sampleApi,
}) => {
  const orders = await addOrders(sampleApi, ["test-worker", "test-in-house"]);
  await page.goto(sendOrders(orders));
  const form = jobWorkForm(page);
  await expect(form.getByText("1 of 2")).toBeVisible();
  await form.getByRole("button", { name: "Save draft" }).click();
  await expect(form.getByText("2 of 2")).toBeVisible();
  // The second job worker gets a draft of its own, never the first one again.
  await form.getByRole("button", { name: "Save draft" }).click();
  await expect(form).toBeHidden();
  expect(await savedDrafts(sampleApi)).toHaveLength(2);
});

test("a draft whose answer was lost keeps what is typed after it", async ({
  page,
  sampleApi,
}) => {
  await page.goto("/challans?task=new");
  const form = page.locator('[data-work-page="challan-form"]');
  const remarks = form.getByLabel("Remarks");
  let lose = true;
  await page.route("**/api/challans/drafts*", async (route) => {
    const request = route.request();
    if (!lose || request.method() !== "POST") return route.fallback();
    lose = false;
    const headers = request.headers();
    await sampleApi.request(request.url(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": headers["x-operation-id"] ?? "",
        "X-Operation-Created-At": headers["x-operation-created-at"] ?? "",
      },
      body: request.postData() ?? "",
    });
    return route.abort("connectionreset");
  });
  await remarks.fill("first");
  await form.getByRole("button", { name: "Save draft" }).click();
  await expect(notice(page, "Could not save the draft")).toBeVisible();
  await remarks.fill("second");
  await form.getByRole("button", { name: "Save draft" }).click();
  await expect(form).toBeHidden();
  expect(await savedDrafts(sampleApi)).toEqual(["second"]);
});

test("an unconfirmed job work save says so and is sent once", async ({
  page,
}) => {
  let posts = 0;
  await page.route("**/api/job-work/records?**", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posts += 1;
    return posts === 1 ? route.abort("failed") : route.fallback();
  });
  await page.route("**/api/job-work/records", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posts += 1;
    return posts === 1 ? route.abort("failed") : route.fallback();
  });
  await page.goto("/challans?task=new&type=job_work");
  const form = jobWorkForm(page);
  await pickOrderField(page, form, "Job worker", /Surat Dye Works/);
  await pickOrderField(page, form, "Denier, lot 1", "150/48");
  await gross(form).fill("12.5");
  await form.getByRole("button", { name: "Save challan" }).click();
  await expect(
    form.getByText(/The app could not confirm the save/),
  ).toBeInViewport();
  await expect(gross(form)).toHaveValue("12.5");
  await form.getByRole("button", { name: "Retry original save" }).click();
  await expect(notice(page, "Challan saved")).toBeVisible();
  expect(posts).toBe(2);
});

test("a refused job work save marks the boxes that stop it", async ({
  page,
}) => {
  await page.goto("/challans?task=new&type=job_work");
  const form = jobWorkForm(page);
  await gross(form).fill("12.34567");
  await form.getByRole("button", { name: "Save challan" }).click();
  await expect(gross(form)).toHaveAttribute("aria-invalid", "true");
  await expect(
    form.getByRole("combobox", { name: "Job worker", exact: true }),
  ).toBeFocused();
});

test("more yarn back than was sent is warned about and still saved", async ({
  page,
  sampleApi,
}) => {
  const orders = await addOrders(sampleApi, ["test-worker", "test-worker"]);
  await page.goto(sendOrders(orders));
  const form = jobWorkForm(page);
  await form.getByRole("button", { name: "Edit lot details, lot 1" }).click();
  await form.getByRole("textbox", { name: "Lot number, lot 1" }).fill("KS900");
  await form.getByRole("button", { name: "Save challan" }).click();
  await expect(notice(page, "Challan saved")).toBeVisible();

  await page.goto("/job-work?worker=test-worker");
  const open = async (choice: RegExp) => {
    await page
      .getByRole("button", { name: "More actions for Lot KS900" })
      .click();
    await menuChoice(page, choice).click();
    return page.getByRole("dialog").last();
  };
  // Both orders keep their share when only the color changes.
  const assign = await open(/Assign/);
  await expect(assign.getByLabel(/^Cones for /)).toHaveCount(2);
  await assign.getByRole("button", { name: "Save", exact: true }).click();
  await expect(assign).toHaveCount(0);
  const { lots } = (await (
    await sampleApi.request(
      "/api/job-work/lots?company=test-company&worker=test-worker&state=all",
    )
  ).json()) as {
    lots: { lotNo: string; allocations: { cones: number }[] }[];
  };
  expect(
    lots
      .find((lot) => lot.lotNo === "KS900")
      ?.allocations.map(({ cones }) => cones),
  ).toEqual([40, 60]);

  const sheet = await open(/with count/);
  await sheet.getByLabel("Cones back").fill("103");
  await expect(
    sheet.getByText("3 cones more than sent. You can still save."),
  ).toBeVisible();
  // Typed counts are not lost to a stray Escape.
  await page.keyboard.press("Escape");
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Cancel" })
    .click();
  await expect(sheet.getByLabel("Cones back")).toHaveValue("103");
  await sheet.getByRole("button", { name: "Save return" }).click();
  await expect(notice(page, "Lot KS900 return saved")).toBeVisible();
});
