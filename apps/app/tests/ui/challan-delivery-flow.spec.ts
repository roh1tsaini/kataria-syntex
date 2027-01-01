import type { Locator, Page } from "@playwright/test";
import { challanTotal, expect, test, showDetails } from "./fixtures/app";

const COMPANY = "test-company";

async function apiJson<T>(
  sampleApi: {
    request: (url: string, init?: RequestInit) => Response | Promise<Response>;
  },
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await sampleApi.request(`http://test.local${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    throw new Error(
      `${init?.method ?? "GET"} ${path} -> ${response.status} ${await response.text()}`,
    );
  }
  return (await response.json()) as T;
}

async function createOrder(
  sampleApi: Parameters<typeof apiJson>[0],
  input: {
    partyId: string;
    deliveryLocationId: string | null;
    denier: string;
    colorId: string | null;
    jobWorkerId: string | null;
    targetCones: number | null;
    targetKg: number | null;
  },
) {
  const res = await apiJson<{
    orders: { id: string; orderNo: string; number: number }[];
  }>(sampleApi, "/api/orders", {
    method: "POST",
    headers: {
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      companyId: COMPANY,
      date: "2026-12-20",
      orders: [
        {
          partyId: input.partyId,
          deliveryLocationId: input.deliveryLocationId,
          denier: input.denier,
          colorId: input.colorId,
          jobWorkerId: input.jobWorkerId,
          targetCones: input.targetCones,
          targetKg: input.targetKg,
          notes: null,
        },
      ],
    }),
  });
  const created = res.orders[0];
  if (!created) throw new Error("Expected created order");
  return created;
}

async function createJobWorkAndReturn(
  sampleApi: Parameters<typeof apiJson>[0],
  input: {
    orderId: string;
    orderNo: string;
    partyName: string;
    denier: string;
    colorId: string | null;
    colorLabel: string;
    lotNo: string;
    sentCones: number;
    returnCones: number | null;
    rejectedCones?: number;
  },
) {
  const saved = await apiJson<{ id: string }>(
    sampleApi,
    "/api/job-work/records",
    {
      method: "POST",
      headers: {
        "X-Operation-Id": crypto.randomUUID(),
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: COMPANY,
          date: "2026-12-21",
          jobWorkerId: "test-worker",
          jobWorkerName: "Surat Dye Works",
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "",
          makeChallan: true,
          typeId: "job_work",
          typeName: "Job Work Delivery Challan",
          lots: [
            {
              key: crypto.randomUUID(),
              lotNo: input.lotNo,
              denier: input.denier,
              colorId: input.colorId,
              colorLabel: input.colorLabel,
              allocations: [
                {
                  orderId: input.orderId,
                  orderNo: input.orderNo,
                  partyName: input.partyName,
                  cones: input.sentCones,
                },
              ],
              redyeOf: [],
              boxes: [
                {
                  key: crypto.randomUUID(),
                  boxNo: "",
                  cones: String(input.sentCones),
                  grossKg: String(input.sentCones + 5),
                  packingTareKg: "5",
                  skipTareIds: [],
                  packType: "box",
                },
              ],
            },
          ],
        },
      }),
    },
  );
  const detail = await apiJson<{ lotStates: { id: string }[] }>(
    sampleApi,
    `/api/job-work/records/${saved.id}?company=${COMPANY}`,
  );
  const lotId = detail.lotStates[0]?.id;
  if (!lotId) throw new Error("Missing created lot");
  await apiJson(
    sampleApi,
    `/api/job-work/lots/${lotId}/returns?company=${COMPANY}`,
    {
      method: "POST",
      headers: {
        "X-Operation-Id": crypto.randomUUID(),
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify({
        date: "2026-12-23",
        cones: input.returnCones,
        kg: null,
        rejectedCones: input.rejectedCones ?? 0,
        rejectedKg: 0,
        rest: "close",
      }),
    },
  );
  return lotId;
}

async function pickOption(
  page: Page,
  scope: Page | Locator,
  fieldLabel: string,
  searchQuery: string,
  optionMatch: RegExp,
  isMobile: boolean,
) {
  const combobox = scope.getByRole("combobox", {
    name: fieldLabel,
    exact: true,
  });
  await combobox.click();
  const input = isMobile
    ? page.getByRole("combobox", {
        name: new RegExp(`Search ${fieldLabel.split(",")[0]}`, "i"),
      })
    : combobox;
  if (await input.count()) await input.fill(searchQuery);
  const option = page.getByRole("option", { name: optionMatch }).first();
  await expect(option).toBeVisible();
  if (isMobile) await option.tap();
  else await option.click();
}

test("opens from two orders of one party, fills lot & cursor on gross, Enter adds box, saves & reopens on edit/delete", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  const order1 = await createOrder(sampleApi, {
    partyId: "test-owner",
    deliveryLocationId: "test-owner-location-2",
    denier: "150/48",
    colorId: "test-color-red",
    jobWorkerId: "test-worker",
    targetCones: 100,
    targetKg: null,
  });
  const order2 = await createOrder(sampleApi, {
    partyId: "test-owner",
    deliveryLocationId: "test-owner-location-2",
    denier: "75/36",
    colorId: "test-color-sky",
    jobWorkerId: "test-worker",
    targetCones: 100,
    targetKg: null,
  });

  // Order 1 has TWO returned lots: pick the one with more yarn left (70 > 25).
  await createJobWorkAndReturn(sampleApi, {
    orderId: order1.id,
    orderNo: order1.orderNo,
    partyName: "Shah Textiles",
    denier: "150/48",
    colorId: "test-color-red",
    colorLabel: "RED",
    lotNo: "501",
    sentCones: 30,
    returnCones: 30,
    rejectedCones: 5,
  });
  await createJobWorkAndReturn(sampleApi, {
    orderId: order1.id,
    orderNo: order1.orderNo,
    partyName: "Shah Textiles",
    denier: "150/48",
    colorId: "test-color-red",
    colorLabel: "RED",
    lotNo: "502",
    sentCones: 70,
    returnCones: 70,
    rejectedCones: 0,
  });

  // Order 2 has an uncounted return -> should show "sent" and ask to finish!
  await createJobWorkAndReturn(sampleApi, {
    orderId: order2.id,
    orderNo: order2.orderNo,
    partyName: "Shah Textiles",
    denier: "75/36",
    colorId: "test-color-sky",
    colorLabel: "SKY",
    lotNo: "503",
    sentCones: 100,
    returnCones: null,
  });

  await page.goto(
    `/challans?task=new&rows=${encodeURIComponent(`${order1.id},${order2.id}`)}`,
  );
  const form = page.locator('[data-work-page="challan-form"]');
  await expect(form).toBeVisible();
  // Address param cleaned from URL.
  await expect(page).not.toHaveURL(/rows=/);

  const groups = form.locator(".dc-group-card");
  await expect(groups).toHaveCount(2);

  // Party filled and no header Order picker.
  await expect(
    form.getByRole("combobox", { name: "Order", exact: true }),
  ).toHaveCount(0);
  await expect(
    form.getByRole("combobox", { name: "Party", exact: true }),
  ).toHaveValue("Shah Textiles");

  // Group 1 offers both returned lots and picked 502 (70 cones > 25).
  const group1 = groups.nth(0);
  await expect(group1).toContainText(`ORD-${order1.number}`);
  await expect(group1).toHaveAttribute("aria-label", "150/48 · RED");
  await expect(group1.getByRole("combobox", { name: /Lot for/ })).toContainText(
    "Lot 502",
  );
  const g1Gross = group1.locator('input[data-dc-field="grossKg"]').first();
  await expect(g1Gross).toBeFocused();

  // Fill box 1 cones 50, gross 54.5, tare 4.5 -> net 50; press Enter on tare -> adds box 2 with cones 50, a blank packing tare, and focuses gross.
  const g1Cones = group1.locator('input[data-dc-field="cones"]').first();
  const g1Tare = group1.locator('input[data-dc-field="packingTareKg"]').first();
  await g1Cones.fill("50");
  await g1Gross.fill("54.5");
  await g1Tare.fill("4.5");
  await expect(group1.locator(".br-net").first()).toContainText("50");
  await g1Tare.press("Enter");
  await expect(group1.locator('input[data-dc-field="grossKg"]')).toHaveCount(2);
  await expect(
    group1.locator('input[data-dc-field="cones"]').nth(1),
  ).toHaveValue("50");
  await expect(
    group1.locator('input[data-dc-field="packingTareKg"]').nth(1),
  ).toHaveValue("");
  await group1
    .locator('input[data-dc-field="packingTareKg"]')
    .nth(1)
    .fill("4.5");
  await group1.locator('input[data-dc-field="grossKg"]').nth(1).focus();
  await expect(
    group1.locator('input[data-dc-field="grossKg"]').nth(1),
  ).toBeFocused();
  // Over-delivery allowed with a calm note (100 of 95 ready).
  await group1.locator('input[data-dc-field="grossKg"]').nth(1).fill("55");
  await expect(group1).toContainText("100 of 95 cones ready");
  await expect(group1).toContainText("5 more than the 95 ready.");
  // Finish switch automatically turned ON (100 >= 95 good).
  await expect(group1.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  // Ready rows picker collapsed to one line once rows came from Orders.
  await expect(
    form.getByRole("button", { name: /Add more from Shah Textiles/ }),
  ).toBeVisible();

  // Group 2 has uncounted return: enter 95 cones -> shows "95 of 100 sent" & asks!
  const group2 = groups.nth(1);
  await expect(group2).toContainText(`ORD-${order2.number}`);
  await group2.locator('input[data-dc-field="cones"]').first().fill("95");
  await group2.locator('input[data-dc-field="grossKg"]').first().fill("100");
  await expect(group2).toContainText("95 of 100 sent");
  await expect(group2).toContainText(
    "Sent 100, delivering 95. Complete this order?",
  );
  await expect(group2.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  // Flip switch by hand to finish group 2 too.
  await group2.getByRole("switch").click();
  await expect(group2.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "true",
  );

  // Save challan.
  await form.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(
    page
      .locator(".toast-slot", { hasText: "Challan saved" })
      .getByRole("button", {
        name: "Print",
        exact: true,
      }),
  ).toBeVisible();

  // Open details for the saved challan and verify grouped view.
  const list = await apiJson<{
    records: { id: string; challanNo: string; finishOrderIds: string[] }[];
  }>(sampleApi, `/api/challans?company=${COMPANY}&q=502`);
  const saved = list.records[0];
  expect(saved).toBeDefined();
  expect(saved.finishOrderIds).toHaveLength(2);
  await page.goto(`/challans?task=view:${saved.id}`);
  const detail = page.locator('[data-work-page="challan-detail"]');
  await expect(detail).toBeVisible();
  await showDetails(detail);
  // Wide prints the lot in its own table column, phone as a badge.
  for (const lot of ["502", "503"]) {
    await expect(
      isMobile
        ? detail.getByText(new RegExp(`^Lot ${lot}\\b`)).first()
        : detail.locator(".lot-line").filter({ hasText: `Lot ${lot}` }),
    ).toBeVisible();
  }
  await expect(detail).toContainText(`ORD-${order1.number}`);
  await expect(detail).toContainText(`ORD-${order2.number}`);
  await expect(detail).toContainText("Order completed");

  // Edit challan and toggle off group 1 finish switch -> explains reopen!
  await detail
    .getByRole("button", { name: "Edit challan", exact: true })
    .click();
  const editForm = page.locator('[data-work-page="challan-form"]');
  await expect(editForm).toBeVisible();
  await editForm.locator(".dc-group-card").nth(0).getByRole("switch").click();
  await expect(editForm).toContainText(
    "Saving will reopen 1 order that this challan completed.",
  );
  await page.getByRole("button", { name: "Back", exact: true }).click();
  const discard = page.getByRole("alertdialog");
  await discard.getByRole("button", { name: /Discard/i }).click();
  await expect(editForm).toBeHidden();

  // Delete confirmation explains reopening 2 orders.
  if (isMobile)
    await detail
      .getByRole("button", { name: "Delete challan", exact: true })
      .click();
  else {
    await detail.getByRole("button", { name: "More challan actions" }).click();
    await page.getByRole("menuitem", { name: "Delete challan" }).click();
  }
  const confirmDialog = page.getByRole("alertdialog", {
    name: /^Delete .+\?$/,
  });
  await expect(confirmDialog).toContainText(
    "2 orders completed by this challan will be reopened.",
  );
  await confirmDialog
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
});

test("without an order: pick party to see ready rows, or add standalone yarn with auto lot & box", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  const order = await createOrder(sampleApi, {
    partyId: "test-owner",
    deliveryLocationId: "test-owner-location-1",
    denier: "300/96",
    colorId: "test-color-sky",
    jobWorkerId: "test-worker",
    targetCones: 40,
    targetKg: null,
  });
  await createJobWorkAndReturn(sampleApi, {
    orderId: order.id,
    orderNo: order.orderNo,
    partyName: "Shah Textiles",
    denier: "300/96",
    colorId: "test-color-sky",
    colorLabel: "SKY",
    lotNo: "601",
    sentCones: 40,
    returnCones: 40,
  });

  await page.goto("/challans?task=new");
  const form = page.locator('[data-work-page="challan-form"]');
  await expect(form).toBeVisible();

  await pickOption(page, form, "Party", "Shah", /Shah Textiles/, isMobile);

  // Ready orders appear after choosing party, and no empty New yarn card sits below.
  const readyPanel = form.getByRole("region", {
    name: "Orders for Shah Textiles",
  });
  await expect(readyPanel).toBeVisible();
  const groups = form.locator(".dc-group-card");
  await expect(groups).toHaveCount(0);
  const rowCheck = readyPanel
    .locator(".dc-ready-item")
    .filter({ hasText: `ORD-${order.number}` });
  await expect(rowCheck).toBeVisible();
  await rowCheck.click();

  // Ticked order shows at the top and the ready picker folds to one line.
  await expect(groups).toHaveCount(1);
  await expect(groups.first()).toContainText("Lot 601");
  await groups
    .first()
    .locator('input[data-dc-field="grossKg"]')
    .first()
    .fill("42");

  // Also add standalone yarn without an order (only denier + weight required).
  await form
    .getByRole("button", { name: "Add yarn without an order", exact: true })
    .click();
  await expect(groups).toHaveCount(2);
  const standalone = groups.nth(1);
  await expect(standalone).toHaveAttribute("aria-label", /^New yarn/);
  await pickOption(
    page,
    standalone,
    "Denier, New yarn 2",
    "150/48",
    /^150\/48$/,
    isMobile,
  );
  // Once denier is picked, the yarn is named by it instead of New yarn.
  await expect(standalone).toHaveAttribute("aria-label", "150/48");
  // Leave color, lot, box, cones and tare blank -> still saves!
  await standalone.locator('input[data-dc-field="grossKg"]').first().fill("20");
  // Quiet one-line totals strip under the last card.
  await expect(challanTotal(form, "boxes")).toHaveText("2");

  await form.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(
    page.locator(".toast-slot", { hasText: "Challan saved" }),
  ).toBeVisible();
});

test("a delivery challan asks for a party before saving", async ({ page }) => {
  await page.goto("/challans?task=new");
  const form = page.locator('[data-work-page="challan-form"]');
  await form.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(
    page.locator(".toast-slot", { hasText: /Choose a party/ }),
  ).toBeVisible();
});
