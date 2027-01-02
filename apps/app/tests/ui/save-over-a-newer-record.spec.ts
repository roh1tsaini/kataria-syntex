import type { JobWorkLotStateRecord } from "@kataria-syntex/shared/job-work-flow";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import { expect, pickRowAction, registerRows, test } from "./fixtures/app";

const FIRM = "company=test-company";

/** The list on screen is older than the server: someone else saved since. */
test("an edit from an old list never writes over a newer challan", async ({
  page,
  sampleApi,
}) => {
  const read = async <T>(path: string) =>
    (await (await sampleApi.request(path)).json()) as T;
  type Saved = { id: string; revision: number; remarks: string };
  const { records } = await read<{ records: Saved[] }>(
    `/api/challans?${FIRM}&typeId=delivery`,
  );
  const id = records[0]?.id ?? "";
  const path = `/api/challans/${id}`;
  const now = async () =>
    (
      await read<{ record: Saved & { finishOrderIds?: string[] } }>(
        `${path}?${FIRM}`,
      )
    ).record;

  await page.goto("/challans");
  await page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Delivery Challan/ })
    .click();
  const row = registerRows(page).first();
  await expect(row).toBeVisible();

  const { finishOrderIds = [], revision, ...fields } = await now();
  const answer = await sampleApi.request(path, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      revision,
      reason: "",
      finishOrderIds,
      fields: { ...fields, companyId: "test-company", remarks: "Gate 2" },
    }),
  });
  expect(answer.ok).toBe(true);

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().method() === "GET") await held;
      await route.fallback();
    },
  );
  await pickRowAction(row, /^Edit/);
  const form = page.locator('[data-work-page="challan-form"]');
  await form.getByLabel("Remarks", { exact: true }).fill("Mine");
  await form.getByLabel("Reason for changes").fill("Late");
  const fresh = page.waitForResponse((response) =>
    response.url().includes(path),
  );
  release();
  await fresh;
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("This entry changed.").first()).toBeVisible();
  await expect(form.getByLabel("Remarks", { exact: true })).toHaveValue("Mine");
  expect((await now()).remarks).toBe("Gate 2");
});

test("an order form opened from an old list takes the newer order until something is typed", async ({
  page,
  sampleApi,
}) => {
  await page.goto("/orders");
  const row = registerRows(page).first();
  await expect(row).toBeVisible();
  const { orders } = (await (
    await sampleApi.request(`/api/orders?${FIRM}&status=open`)
  ).json()) as { orders: OrderRecord[] };
  const [order] = orders;
  if (!order) throw new Error("no open order");
  const path = `/api/orders/${order.id}`;
  let { revision } = order;
  const { date, partyId, deliveryLocationId, denier, colorId } = order;
  const { jobWorkerId, targetCones, targetKg } = order;
  const change = async (notes: string) => {
    const answer = await sampleApi.request(`${path}?${FIRM}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...{ date, partyId, deliveryLocationId, denier, colorId },
        ...{ jobWorkerId, targetCones, targetKg, notes },
        revision: revision++,
      }),
    });
    expect(answer.status).toBe(200);
  };
  await change("Gate 2");
  await pickRowAction(row, "Edit order");
  const form = page.locator('[data-work-page="order-form"]');
  const note = form.getByLabel("Note", { exact: true });
  await expect(note).toHaveValue("Gate 2");

  await note.fill("Mine");
  await change("Gate 3");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form.getByText("This order changed elsewhere.")).toBeVisible();
  await expect(note).toHaveValue("Mine");
  await form.getByRole("button", { name: "Reload order" }).click();
  await expect(note).toHaveValue("Gate 3");
  await note.fill("Gate 4");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form).toBeHidden();
});

test("a return someone else changed meanwhile keeps what they saved", async ({
  page,
  sampleApi,
}) => {
  const { lots } = (await (
    await sampleApi.request(`/api/job-work/lots?${FIRM}`)
  ).json()) as { lots: JobWorkLotStateRecord[] };
  const lot = lots.find((item) => item.returns?.length === 1);
  const back = lot?.returns?.[0];
  if (!lot || !back) throw new Error("no lot with one return");
  await page.goto(`/job-work?task=view:${lot.recordId}`);
  await page
    .getByLabel("Returns")
    .getByRole("button", { name: "Edit" })
    .first()
    .click();
  const sheet = page.getByRole("dialog");
  const cones = sheet.getByLabel("Cones back");
  await expect(cones).toBeVisible();
  await cones.fill("7");
  const answer = await sampleApi.request(
    `/api/job-work/returns/${back.id}?${FIRM}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...back, cones: 9, rejectedCones: 0 }),
    },
  );
  expect(answer.status).toBe(200);
  await sheet.getByRole("button", { name: "Save return" }).click();
  await expect(page.getByText("This entry changed.").first()).toBeVisible();
  await expect(cones).toHaveValue("7");
});
