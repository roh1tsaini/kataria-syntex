import { test, expect } from "./fixtures/app";
import {
  jobSendRecordSchema,
  workerArrivalCreateSchema,
  workerArrivalEnvelopeSchema,
  workerArrivalSaveResultSchema,
  workerResponsibilityPageSchema,
} from "@kataria-syntex/shared";
import type { Page } from "@playwright/test";
import { rowFields, saveRowSheet } from "./fixtures/row-sheet";
import type { createDemoApi } from "../../scripts/demo/api";

type Demo = ReturnType<typeof createDemoApi>;
const measurements = (netKg: number | null = null) => ({
  grossKg: null,
  tareKg: null,
  netKg,
});
async function choose(page: Page, field: string, name: string | RegExp) {
  await page.getByRole("combobox", { name: field, exact: true }).click();
  await page
    .getByRole("option", { name, exact: typeof name === "string" })
    .click();
}
async function fits(page: Page) {
  const overflow = await page
    .locator(
      ".work-page-body > :not(.work-page-actions), .work-page-actions, .job-field-grid, .job-batch, .job-facts, .receipt-card",
    )
    .evaluateAll((nodes) =>
      nodes
        .filter(
          (node) =>
            node.getClientRects().length &&
            node.scrollWidth > node.clientWidth + 1,
        )
        .map((node) => node.className),
    );
  expect(overflow).toEqual([]);
}
async function send(api: Demo) {
  const response = await api.request("/api/job-work/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: crypto.randomUUID(),
      companyId: "demo-company",
      workerId: "demo-worker",
      sourceBatchId: "demo-entry-1",
      date: new Date().toISOString().slice(0, 10),
      material: "raw",
      grossKg: 100,
      manualLessKg: 0,
      cones: null,
      bags: 0,
      allMaterialMoved: false,
      tubeTareId: null,
      bagTareId: null,
      colorIds: [null],
      remarks: null,
    }),
  });
  expect(response.status).toBe(201);
  const data = (await response.json()) as { send: unknown };
  return jobSendRecordSchema.parse(data.send);
}
async function record(
  api: Demo,
  sendId: string,
  values: { partial?: boolean; netKg?: number } = {},
) {
  const id = crypto.randomUUID();
  const firstId = crypto.randomUUID();
  const secondId = crypto.randomUUID();
  const portion = (
    id: string,
    kg: number,
    matched: boolean,
    qcStatus: "good" | "failed",
  ) => ({
    id,
    measurements: measurements(kg),
    matchingStatus: matched ? "matched" : "needs_matching",
    recovered: false,
    qcStatus,
    lotNo: null,
    denier: null,
    colorId: null,
    bags: null,
    cones: null,
    sourceLinks: matched
      ? [{ sendId, netKg: null, coneRelation: "unknown", cones: null }]
      : [],
  });
  const input = workerArrivalCreateSchema.parse({
    id,
    companyId: "demo-company",
    workerId: "demo-worker",
    date: new Date().toISOString().slice(0, 10),
    challanNo: "RETURN-TEST",
    notes: null,
    measurements: measurements(values.partial ? 100 : null),
    outputs: values.partial
      ? [
          portion(firstId, 40, true, "good"),
          portion(secondId, 60, false, "failed"),
        ]
      : [portion(firstId, values.netKg ?? 101, true, "good")],
  });
  const response = await api.request("/api/job-work/arrivals", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify(input),
  });
  expect(response.status).toBe(201);
  return workerArrivalSaveResultSchema.parse(await response.json()).record;
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: recovered yarn from a closed send keeps missing-case allocation separate and survives a lost reply`, async ({
    page,
    demoApi,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    const issued = await send(demoApi);
    await record(demoApi, issued.id, { netKg: 80 });
    const caseId = crypto.randomUUID();
    const base = {
      companyId: issued.companyId,
      sendId: issued.id,
      notes: null,
    };
    for (const action of [
      {
        ...base,
        kind: "declare",
        expectedBalanceRevision: 1,
        caseId,
        date: issued.date,
        quantity: { netKg: 20, cones: null },
        coneRelation: "unknown",
      },
      { ...base, kind: "physical_complete", expectedBalanceRevision: 2 },
      {
        ...base,
        kind: "settle",
        expectedBalanceRevision: 3,
        caseId,
        expectedCaseRevision: 1,
        quantity: "all",
      },
    ]) {
      const response = await demoApi.request("/api/job-work/responsibility", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Operation-Id": crypto.randomUUID(),
          "X-Operation-Created-At": new Date().toISOString(),
        },
        body: JSON.stringify(action),
      });
      expect(response.status).toBe(200);
    }
    await page.goto("/send-to-job-worker");
    const detailsButton = page.getByRole("button", {
      name: "Details " + issued.number,
      exact: true,
    });
    if ((page.viewportSize()?.width ?? 1440) < 768) {
      const card = page
        .locator(".receipt-card")
        .filter({ hasText: issued.number });
      await card.waitFor();
      if (!(await detailsButton.isVisible())) {
        await card.getByRole("button", { name: /^More actions for / }).click();
      }
    }
    await detailsButton.click();
    await page
      .getByRole("button", { name: "Receive yarn", exact: true })
      .click();
    const form = page.locator('[data-work-page="worker-arrival"]');
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("task") === `new:send:${issued.id}:recovered`,
    );
    await page.reload();
    await expect(form).toBeVisible();
    const portion = form;
    await expect(
      form.getByRole("combobox", { name: "Original send", exact: true }),
    ).toHaveValue(new RegExp(issued.number));
    await expect(
      portion.getByLabel("Portion 1 is recovered missing yarn", {
        exact: true,
      }),
    ).toBeChecked();
    await expect(
      portion.getByLabel("Portion 1 net kg", { exact: true }),
    ).toHaveValue("");
    // A recovered portion opens its recovery row already, so only expand a
    // collapsed row.
    await expect(
      portion.getByRole("button", { name: "More sends and recovery" }),
    ).toHaveAttribute("aria-expanded", "true");
    const yarnDetails = portion.getByRole("button", { name: "Yarn details" });
    if ((await yarnDetails.getAttribute("aria-expanded")) !== "true")
      await yarnDetails.click();
    await expect(
      portion.getByLabel("Portion 1 cones", { exact: true }),
    ).toHaveValue("");
    await portion.getByLabel("Portion 1 net kg", { exact: true }).fill("5");
    await portion
      .getByRole("button", { name: /^Quality check \(QC\)/ })
      .click();
    await choose(page, "Portion 1 quality", "Good");
    await fits(page);
    await page.screenshot({
      path: `../../tmp/recovered-arrival-${info.project.name}-${theme}.png`,
    });
    let storedId = "";
    await page.route(
      "**/api/job-work/arrivals",
      async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        const request = route.request();
        const response = await demoApi.request(request.url(), {
          method: "POST",
          headers: request.headers(),
          body: request.postData() ?? undefined,
        });
        expect(response.status).toBe(201);
        const saved = workerArrivalSaveResultSchema.parse(
          await response.json(),
        );
        storedId = saved.record.arrival.id;
        await route.abort("failed");
      },
      { times: 1 },
    );
    await form
      .getByRole("button", { name: "Save arrival", exact: true })
      .click();
    await expect(
      form.getByRole("button", { name: "Check save status", exact: true }),
    ).toBeVisible();
    await expect(
      form.getByLabel("Portion 1 is recovered missing yarn", { exact: true }),
    ).toBeDisabled();
    await form
      .getByRole("button", { name: "Check save status", exact: true })
      .click();
    await expect(form).toBeHidden();
    await page.getByRole("button", { name: "View", exact: true }).click();
    const detail = page.locator('[data-work-page="worker-arrival-details"]');
    await expect(detail).toBeVisible();
    await expect(
      detail.getByText("Recovered missing yarn.", { exact: true }),
    ).toBeVisible();
    await expect(detail.getByText("Good", { exact: true })).toBeVisible();
    const cases = workerResponsibilityPageSchema.parse(
      await (
        await demoApi.request(
          `/api/job-work/responsibility?company=${issued.companyId}&sendId=${issued.id}`,
        )
      ).json(),
    );
    expect(cases.balance.quantities).toMatchObject({
      receivedKg: 85,
      closed: true,
      settledMissingKnownNetKg: 20,
    });
    expect(cases.cases[0]?.state.settled.netKg).toBe(20);
    expect(cases.cases[0]?.state.actualRecovered.netKg).toBe(0);
    const saved = workerArrivalEnvelopeSchema.parse(
      await (
        await demoApi.request(
          `/api/job-work/arrivals/${storedId}?company=${issued.companyId}`,
        )
      ).json(),
    );
    expect(saved.record.arrival.outputs[0]).toMatchObject({
      recovered: true,
      qcStatus: "good",
      measurements: { netKg: 5 },
    });
    await fits(page);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page
        .getByText("1 recovered portion awaiting allocation", { exact: true })
        .filter({ visible: true }),
    ).toHaveCount(0);
  });
  test(`${theme}: unweighed unmatched arrival retains counts, quality and identity when weighed later`, async ({
    page,
    demoApi,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/receive-from-job-worker");
    await page
      .getByRole("button", { name: "Receive yarn", exact: true })
      .first()
      .click();
    const form = page.locator('[data-work-page="worker-arrival"]');
    await choose(page, "Worker", "Surat Dye Works");
    // Surat Dye Works starts with one open send pre-selected; clear it for an unmatched arrival.
    await choose(page, "Original send", "Original send not known");
    await form.getByRole("button", { name: "Challan and notes" }).click();
    await form
      .getByLabel("Worker challan no", { exact: true })
      .fill("UNMATCHED-ARRIVAL");
    const portion = form;
    const yarnDetails = portion.getByRole("button", { name: "Yarn details" });
    if ((await yarnDetails.getAttribute("aria-expanded")) !== "true")
      await yarnDetails.click();
    await portion.getByLabel("Portion 1 cones", { exact: true }).fill("12");
    await portion.getByLabel("Portion 1 bags", { exact: true }).fill("-1");
    await form
      .getByRole("button", { name: "Save arrival", exact: true })
      .click();
    await expect(
      portion.getByText("Enter a valid whole count, zero or more.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      portion.getByLabel("Portion 1 cones", { exact: true }),
    ).toHaveValue("12");
    await portion.getByLabel("Portion 1 bags", { exact: true }).fill("0");
    await portion
      .getByRole("button", { name: /^Quality check \(QC\)/ })
      .click();
    await choose(page, "Portion 1 quality", "Failed / keep separate");
    await fits(page);
    await page.screenshot({
      path:
        "../../tmp/worker-arrival-unmatched-" +
        testInfo.project.name +
        "-" +
        theme +
        ".png",
    });
    const request = page.waitForRequest(
      (item) =>
        item.method() === "POST" &&
        /\/api\/job-work\/arrivals$/.test(item.url()),
    );
    await form
      .getByRole("button", { name: "Save arrival", exact: true })
      .click();
    const input = workerArrivalCreateSchema.parse(
      (await request).postDataJSON(),
    );
    expect(input.outputs[0]).toMatchObject({
      matchingStatus: "needs_matching",
      measurements: measurements(),
      cones: 12,
      bags: 0,
      recovered: false,
      qcStatus: "failed",
    });
    await expect(form).toBeHidden();
    await page.getByRole("button", { name: "View", exact: true }).click();
    const details = page.locator('[data-work-page="worker-arrival-details"]');
    await expect(details).toBeVisible();
    await expect(
      details.getByText("Unknown", { exact: true }).first(),
    ).toBeVisible();
    const beforeResponse = await demoApi.request(
      "/api/job-work/arrivals/" + input.id + "?company=demo-company",
    );
    const before = workerArrivalEnvelopeSchema.parse(
      await beforeResponse.json(),
    ).record;
    expect(before.batches[input.outputs[0]?.id ?? ""]).toBeNull();
    await details
      .getByRole("button", { name: "Match or update arrival", exact: true })
      .click();
    const edit = page.locator('[data-work-page="worker-arrival"]');
    const weighed = edit;
    await weighed.getByRole("button", { name: "Gross and tare" }).click();
    await weighed.getByLabel("Portion 1 gross kg", { exact: true }).fill("42");
    await weighed.getByLabel("Portion 1 tare kg", { exact: true }).fill("2");
    await expect(
      weighed.getByLabel("Portion 1 net kg", { exact: true }),
    ).toHaveValue("40");
    await edit
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(details).toBeVisible();
    const afterResponse = await demoApi.request(
      "/api/job-work/arrivals/" + input.id + "?company=demo-company",
    );
    const after = workerArrivalEnvelopeSchema.parse(
      await afterResponse.json(),
    ).record;
    expect(after.revision).toBe(2);
    expect(after.arrival.outputs[0]?.id).toBe(input.outputs[0]?.id);
    expect(after.arrival.outputs[0]).toMatchObject({
      matchingStatus: "needs_matching",
      recovered: false,
      qcStatus: "failed",
      measurements: { grossKg: 42, tareKg: 2, netKg: 40 },
    });
    expect(after.batches).toEqual(before.batches);
    await fits(page);
  });

  test(`${theme}: matching a separate held portion preserves QC and credits only its additional quantity`, async ({
    page,
    demoApi,
    isMobile,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    const issued = await send(demoApi);
    const before = await record(demoApi, issued.id, { partial: true });
    await page.goto("/receive-from-job-worker");
    if ((page.viewportSize()?.width ?? 1440) < 768) {
      await page
        .locator(".receipt-card")
        .filter({ hasText: "RETURN-TEST" })
        .getByRole("button", { name: /^More actions for / })
        .click();
    }
    await page
      .getByRole("button", {
        name: "View arrival " + before.arrival.id,
        exact: true,
      })
      .click();
    const details = page.locator('[data-work-page="worker-arrival-details"]');
    await expect(
      details.getByText("Partly matched", { exact: true }),
    ).toBeVisible();
    await details
      .getByRole("button", { name: "Match or update arrival", exact: true })
      .click();
    const edit = page.locator('[data-work-page="worker-arrival"]');
    const second = isMobile
      ? await rowFields(page, edit, isMobile, "Edit portion 2")
      : edit.getByRole("region", { name: "Arrival portion 2", exact: true });
    await second
      .getByRole("combobox", { name: "Original send", exact: true })
      .click();
    await page.getByRole("option", { name: new RegExp(issued.number) }).click();
    await second
      .getByLabel("Some original sends are still unknown", { exact: true })
      .uncheck();
    if (isMobile) await saveRowSheet(second, "Save changes");
    await fits(page);
    await page.screenshot({
      path:
        "../../tmp/worker-arrival-match-" +
        testInfo.project.name +
        "-" +
        theme +
        ".png",
    });
    await edit
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(details).toBeVisible();
    const response = await demoApi.request(
      "/api/job-work/arrivals/" + before.arrival.id + "?company=demo-company",
    );
    const after = workerArrivalEnvelopeSchema.parse(
      await response.json(),
    ).record;
    const firstId = before.arrival.outputs[0]?.id ?? "";
    const secondId = before.arrival.outputs[1]?.id ?? "";
    expect(after.batches[firstId]).toBe(before.batches[firstId]);
    expect(after.batches[secondId]).toBeTruthy();
    expect(after.arrival.outputs[1]?.qcStatus).toBe("failed");
    expect(after.contributions).toEqual([
      { sendId: issued.id, knownNetKg: 100, hasUnknownWeight: false },
    ]);
    expect(after.matchingStatus).toBe("matched");
    await fits(page);
  });
}

test("a measured partial return and an unweighed final arrival keep unknown totals through explicit completion", async ({
  page,
  demoApi,
}) => {
  const issued = await send(demoApi);
  await record(demoApi, issued.id, { netKg: 40 });
  await page.goto("/send-to-job-worker");
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    await page
      .locator(".receipt-card")
      .filter({ hasText: issued.number })
      .getByRole("button", { name: /^More actions for / })
      .click();
  }
  await page
    .getByRole("button", { name: "Details " + issued.number, exact: true })
    .click();
  const details = page.locator('[data-work-page="job-send-details"]');
  await expect(
    details.getByText("Pending at worker", { exact: true }).locator(".."),
  ).toContainText("60 kg");
  await expect(
    details.getByText("Weight sent", { exact: true }).locator(".."),
  ).toContainText("100 kg");
  await details
    .getByRole("button", { name: "Receive yarn", exact: true })
    .click();
  const form = page.locator('[data-work-page="worker-arrival"]');
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Save arrival", exact: true }).click();
  await expect(form).toBeHidden();
  await page.getByRole("button", { name: "View", exact: true }).click();
  const arrival = page.locator('[data-work-page="worker-arrival-details"]');
  await expect(arrival).toBeVisible();
  await expect(
    arrival.getByText("Net received", { exact: true }).locator(".."),
  ).toContainText("Unknown");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.goto("/send-to-job-worker");
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    await page
      .locator(".receipt-card")
      .filter({ hasText: issued.number })
      .getByRole("button", { name: /^More actions for / })
      .click();
  }
  await page
    .getByRole("button", { name: "Details " + issued.number, exact: true })
    .click();
  await expect(
    details.getByText("Pending at worker", { exact: true }).locator(".."),
  ).toContainText("Unknown");
  await expect(
    details.getByText("Received net", { exact: true }).locator(".."),
  ).toContainText("40 kg weighed");
  await expect(details.getByText("Open", { exact: true })).toBeVisible();
  await details
    .getByRole("button", { name: "Mark fully returned", exact: true })
    .click();
  await details
    .getByRole("button", { name: "Mark fully returned", exact: true })
    .click();
  await expect(details.getByText("Closed", { exact: true })).toBeVisible();
  await expect(
    details.getByText("Weight sent", { exact: true }).locator(".."),
  ).toContainText("100 kg");
  await expect(
    details.getByText("Pending at worker", { exact: true }).locator(".."),
  ).toContainText("0 kg");
  await expect(
    details.getByText("Return difference", { exact: true }).locator(".."),
  ).toContainText("Unknown");
  await fits(page);
});

test("a weight gain stays open until explicit completion, including recovery after a lost reply", async ({
  page,
  demoApi,
}) => {
  const issued = await send(demoApi);
  await record(demoApi, issued.id, { netKg: 101 });
  await page.goto("/send-to-job-worker");
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    await page
      .locator(".receipt-card")
      .filter({ hasText: issued.number })
      .getByRole("button", { name: /^More actions for / })
      .click();
  }
  await page
    .getByRole("button", { name: "Details " + issued.number, exact: true })
    .click();
  const details = page.locator('[data-work-page="job-send-details"]');
  const received = details
    .getByRole("region", { name: "Send summary" })
    .getByText("101 kg", { exact: true });
  await expect(received).toBeVisible();
  await expect(details.getByText("Open", { exact: true })).toBeVisible();
  await details
    .getByRole("button", { name: "Mark fully returned", exact: true })
    .click();
  await page.route(
    "**/api/job-work/complete",
    async (route) => {
      const request = route.request();
      const response = await demoApi.request(request.url(), {
        method: "POST",
        headers: request.headers(),
        body: request.postData() ?? undefined,
      });
      expect(response.status).toBe(200);
      await route.abort("failed");
    },
    { times: 1 },
  );
  let allowLookup = false;
  await page.route("**/api/job-work/operations/*", async (route) => {
    if (allowLookup) return route.fallback();
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal_server_error" }),
    });
  });
  await details
    .getByRole("button", { name: "Mark fully returned", exact: true })
    .click();
  await expect(
    details.getByRole("button", {
      name: "Check completion status",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeDisabled();
  await expect(
    details.getByRole("button", { name: "View arrivals", exact: true }),
  ).toBeDisabled();
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Expected a viewport");
  await page.setViewportSize({
    ...viewport,
    width: viewport.width < 768 ? 1280 : 390,
  });
  await expect(
    details.getByRole("button", {
      name: "Check completion status",
      exact: true,
    }),
  ).toBeVisible();
  await page.setViewportSize(viewport);
  allowLookup = true;
  await details
    .getByRole("button", { name: "Check completion status", exact: true })
    .click();
  await expect(details.getByText("Closed", { exact: true })).toBeVisible();
  await expect(
    details.getByRole("button", { name: "Receive yarn", exact: true }),
  ).toBeVisible();
  await expect(received).toBeVisible();
  await fits(page);
});

test("the Received summary keeps its figures on an empty register and counts recorded arrivals", async ({
  page,
  demoApi,
}) => {
  await page.goto("/receive-from-job-worker");
  const strip = page.getByLabel("Received summary");
  await expect(strip).toBeVisible();
  await expect(strip).toContainText(/Received\s*0\s*kg/);
  await expect(strip).toContainText(/Entries\s*0/);
  await expect(strip).toContainText(/Still to match\s*0/);

  const issued = await send(demoApi);
  await record(demoApi, issued.id, { netKg: 101 });
  await page.reload();
  const single = page.getByLabel("Received summary");
  await expect(single).toContainText(/Received\s*101\s*kg/);
  await expect(single).toContainText(/Entry\s*1/);

  await record(demoApi, issued.id, { partial: true });
  await page.reload();
  const filled = page.getByLabel("Received summary");
  await expect(filled).toContainText(/Received\s*201\s*kg/);
  await expect(filled).toContainText(/Entries\s*2/);
  await expect(filled).toContainText(/Still to match\s*1/);

  // A search narrows every figure, and an unweighed receipt says so instead of
  // guessing its weight.
  const search = page.getByRole("searchbox", {
    name: "Search received yarn",
  });
  await search.fill("zzzz-no-arrival");
  const matching = page.getByLabel("Matching received summary");
  await expect(matching).toContainText(/Received\s*0\s*kg/);
  await expect(matching).toContainText(/Entries\s*0/);
  await expect(matching).toContainText(/Still to match\s*0/);
});

test("Save & add another keeps date and worker with a fresh operation id, and arrival defaults fill without overwriting typed values", async ({
  page,
  demoApi,
  isMobile,
}) => {
  await page.goto("/receive-from-job-worker");
  await page
    .getByRole("button", { name: "Receive yarn", exact: true })
    .first()
    .click();
  const form = page.locator('[data-work-page="worker-arrival"]');
  await expect(form).toBeVisible();

  // Picking a worker with one open send pre-selects it with lot, denier and color.
  await choose(page, "Worker", "Surat Dye Works");
  await expect(
    form.getByRole("combobox", { name: "Original send", exact: true }),
  ).toHaveValue(/JW1-1/);
  await expect(
    form.getByLabel("Portion 1 lot number", { exact: true }),
  ).toHaveValue("KS-1044");
  await expect(
    form.getByRole("combobox", { name: "Color", exact: true }),
  ).toHaveValue(/Maroon/);
  await expect(
    form.getByRole("combobox", { name: "Portion 1 denier", exact: true }),
  ).toHaveValue("75/36");

  // It stays clearable through "Original send not known".
  await choose(page, "Original send", "Original send not known");
  await expect(
    form.getByRole("combobox", { name: "Original send", exact: true }),
  ).toHaveValue("");

  // The form has changes, so Back asks before discarding them.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard", exact: true })
    .click();

  // Give Surat Dye Works a second open send and verify multi-send + typed preservation.
  const secondSend = await send(demoApi);
  const posts: {
    opId: string | undefined;
    body: ReturnType<typeof workerArrivalCreateSchema.parse>;
  }[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /\/api\/job-work\/arrivals$/.test(request.url())
    ) {
      posts.push({
        opId: request.headers()["x-operation-id"],
        body: workerArrivalCreateSchema.parse(request.postDataJSON()),
      });
    }
  });

  await page
    .getByRole("button", { name: "Receive yarn", exact: true })
    .first()
    .click();
  await expect(form).toBeVisible();

  // Picking a worker with multiple open sends leaves Original send empty.
  await choose(page, "Worker", "Surat Dye Works");
  await expect(
    form.getByRole("combobox", { name: "Original send", exact: true }),
  ).toHaveValue("");

  // User types a custom lot before picking a send; switching sends preserves it.
  await form.getByRole("button", { name: "Yarn details", exact: true }).click();
  await form
    .getByLabel("Portion 1 lot number", { exact: true })
    .fill("USER-LOT");
  await choose(page, "Original send", /JW1-1/);
  await expect(
    form.getByLabel("Portion 1 lot number", { exact: true }),
  ).toHaveValue("USER-LOT");
  await expect(
    form.getByRole("combobox", { name: "Color", exact: true }),
  ).toHaveValue(/Maroon/);

  // Switch to second send: inherited color clears (multi/none), typed lot stays.
  await choose(page, "Original send", new RegExp(secondSend.number));
  await expect(
    form.getByLabel("Portion 1 lot number", { exact: true }),
  ).toHaveValue("USER-LOT");
  await expect(
    form.getByRole("combobox", { name: "Color", exact: true }),
  ).toHaveValue("");

  // Extra portion inherits Portion 1's first send.
  await form
    .getByRole("button", { name: "Extra portions and combined weight" })
    .click();
  await form
    .getByRole("button", { name: "Add separate portion", exact: true })
    .click();
  if (isMobile) {
    const sheet = page.getByRole("dialog", { name: "Add separate portion" });
    await expect(
      sheet.getByRole("combobox", { name: "Original send", exact: true }),
    ).toContainText(new RegExp(secondSend.number));
    await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
  } else {
    const secondPortion = form.getByRole("region", {
      name: "Arrival portion 2",
      exact: true,
    });
    await expect(
      secondPortion.getByRole("combobox", {
        name: "Original send",
        exact: true,
      }),
    ).toHaveValue(new RegExp(secondSend.number));
    await secondPortion
      .getByRole("button", { name: "Remove portion 2", exact: true })
      .click();
  }

  await form.getByLabel("Portion 1 net kg", { exact: true }).fill("25");
  await form.getByRole("button", { name: "Challan and notes" }).click();
  await form.getByLabel("Worker challan no", { exact: true }).fill("ADD-1");

  await form
    .getByRole("button", { name: "Save & add another", exact: true })
    .click();
  await expect(form).toBeVisible();
  await expect(
    form.getByRole("combobox", { name: "Worker", exact: true }),
  ).toHaveValue("Surat Dye Works");
  await expect(
    form.getByLabel("Portion 1 net kg", { exact: true }),
  ).toBeFocused();
  await expect(
    form.getByLabel("Portion 1 net kg", { exact: true }),
  ).toHaveValue("");
  await expect(
    form.getByRole("combobox", { name: "Original send", exact: true }),
  ).toHaveValue("");
  await expect(
    form.getByRole("button", { name: "Challan and notes" }),
  ).toHaveAttribute("aria-expanded", "false");

  // Second arrival uses a fresh arrival id and operation id.
  await form.getByLabel("Portion 1 net kg", { exact: true }).fill("30");
  await form.getByRole("button", { name: "Save arrival", exact: true }).click();
  await expect(form).toBeHidden();
  expect(posts).toHaveLength(2);
  expect(posts[0]?.opId).toBeTruthy();
  expect(posts[1]?.opId).toBeTruthy();
  expect(posts[1]?.opId).not.toBe(posts[0]?.opId);
  expect(posts[1]?.body.id).not.toBe(posts[0]?.body.id);
  expect(posts[1]?.body.workerId).toBe("demo-worker");

  // Remembered worker stays first in the Worker picker on the next arrival.
  await page
    .getByRole("button", { name: "Receive yarn", exact: true })
    .first()
    .click();
  await form
    .getByRole("button", { name: "Show worker options", exact: true })
    .click();
  await expect(page.getByRole("option").first()).toContainText(
    "Surat Dye Works",
  );
});
