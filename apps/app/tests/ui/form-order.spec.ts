import type { Locator } from "@playwright/test";
import { addChallanType } from "../fixtures/sample-api";
import { expect, menuChoice, test } from "./fixtures/app";
import { choose } from "./fixtures/choose";

/**
 * What is filled once for the whole record stands above the line, and what
 * varies for each item below it, on every entry form.
 */
async function expectHeadFirst(form: Locator, head: readonly string[]) {
  await expect(form.locator(".form-head")).toHaveCount(1);
  const fields = await form.evaluate((element) => {
    const line = element.querySelector(".form-head");
    const edge = line?.getBoundingClientRect().bottom ?? 0;
    return {
      ruled: line ? getComputedStyle(line).borderBottomStyle : "none",
      labels: [
        ...element.querySelectorAll<HTMLElement>('[data-slot="field-label"]'),
      ].map((label) => ({
        text: (label.textContent ?? "").replace(/\W+$/, "").trim(),
        inHead: Boolean(line?.contains(label)),
        above: label.getBoundingClientRect().bottom < edge,
      })),
    };
  });
  expect(fields.ruled).toBe("solid");
  const { labels } = fields;
  // Page order is Tab and Enter order, so the head's fields are also first.
  expect(labels.slice(0, head.length).map(({ text }) => text)).toEqual(head);
  expect(labels.length).toBeGreaterThan(head.length);
  labels.forEach(({ text, inHead, above }, index) => {
    const first = index < head.length;
    expect({ text, inHead, above }).toEqual({
      text,
      inHead: first,
      above: first,
    });
  });
}

const PAGES: readonly {
  name: string;
  path: string;
  /** A challan type to change to first. */
  type?: string;
  form: string;
  head: readonly string[];
}[] = [
  {
    name: "order",
    path: "/orders?task=new",
    form: "order-form",
    head: ["Order date", "Party", "Address"],
  },
  {
    name: "delivery challan",
    path: "/challans?task=new&type=delivery",
    form: "challan-form",
    head: ["Challan type", "Challan date", "Party", "Address"],
  },
  {
    name: "custom challan",
    path: "/challans?task=new&type=delivery",
    type: "Gate pass",
    form: "challan-form",
    head: ["Challan type", "Challan date", "Party", "Address"],
  },
  {
    name: "job work challan",
    path: "/challans?task=new&type=job_work",
    form: "job-work-form",
    head: ["Challan type", "Challan date", "Job worker", "Address"],
  },
];

for (const { name, path, type, form, head } of PAGES)
  test(`${name}: once-only fields stand above the line`, async ({
    page,
    sampleApi,
  }) => {
    if (type) await addChallanType(sampleApi, { name: type, prefix: "GP" });
    await page.goto(path);
    const body = page.locator(`[data-work-page="${form}"] form`);
    await expect(body).toBeVisible();
    if (type) {
      await choose(page, "Challan type", type);
      await expect(body.getByRole("heading", { name: "Items" })).toBeVisible();
    }
    await expectHeadFirst(body, head);
  });

test("return: the date stands above the line, the counts below", async ({
  page,
  sampleApi,
}) => {
  const made = await sampleApi.request("/api/job-work/records", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      revision: null,
      reason: "",
      fields: {
        companyId: "test-company",
        date: "2026-12-26",
        jobWorkerId: "test-worker",
        jobWorkerName: "Worker",
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        remarks: "",
        makeChallan: true,
        typeId: "job_work",
        typeName: "Job Work Delivery Challan",
        lots: [
          {
            key: crypto.randomUUID(),
            lotNo: "KS901",
            denier: "300/96",
            colorId: null,
            colorLabel: "",
            allocations: [],
            redyeOf: [],
            boxes: [
              {
                key: crypto.randomUUID(),
                boxNo: "",
                cones: "100",
                grossKg: "204",
                packingTareKg: "4",
                skipTareIds: [],
                packType: "box",
              },
            ],
          },
        ],
      },
    }),
  });
  expect(made.ok, await made.clone().text()).toBe(true);
  await page.goto("/job-work?worker=test-worker");
  await page
    .getByRole("button", { name: "More actions for Lot KS901" })
    .click();
  await menuChoice(page, /with count/).click();
  const sheet = page.getByRole("dialog").last();
  await sheet.getByText("More", { exact: true }).click();
  await expect(sheet.getByLabel("Note")).toBeVisible();
  await expectHeadFirst(sheet.locator("form"), ["Return date"]);
});
