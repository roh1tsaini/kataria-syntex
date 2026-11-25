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
      ".work-page-body, .job-field-grid, .job-batch, .job-facts, .receipt-card",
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
    isMobile,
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
    await page
      .getByRole("button", { name: "Record recovered yarn", exact: true })
      .click();
    const form = page.locator('[data-work-page="worker-arrival"]');
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("task") === `new:send:${issued.id}:recovered`,
    );
    await page.reload();
    await expect(form).toBeVisible();
    if (isMobile)
      await expect(
        form.getByRole("region", { name: "Arrival portion 1", exact: true }),
      ).toContainText(`Recovered yarn · From ${issued.number}`);
    const portion = await rowFields(page, form, isMobile, "Edit portion 1");
    const originalSend = (
      isMobile
        ? portion
        : form.getByRole("region", { name: "Arrival portion 1", exact: true })
    ).getByRole("combobox", { name: "Original send", exact: true });
    if (isMobile) await expect(originalSend).toContainText(issued.number);
    else await expect(originalSend).toHaveValue(new RegExp(issued.number));
    await expect(
      portion.getByLabel("Portion 1 is recovered missing yarn", {
        exact: true,
      }),
    ).toBeChecked();
    await expect(
      portion.getByLabel("Portion 1 net kg", { exact: true }),
    ).toHaveValue("");
    await expect(
      portion.getByLabel("Portion 1 cones", { exact: true }),
    ).toHaveValue("");
    await portion.getByLabel("Portion 1 net kg", { exact: true }).fill("5");
    await choose(page, "Portion 1 quality", "Good");
    if (isMobile) await saveRowSheet(portion, "Save changes");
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
      isMobile
        ? form.getByRole("button", { name: "Edit portion 1", exact: true })
        : form.getByLabel("Portion 1 is recovered missing yarn", {
            exact: true,
          }),
    ).toBeDisabled();
    await form
      .getByRole("button", { name: "Check save status", exact: true })
      .click();
    const detail = page.locator('[data-work-page="worker-arrival-details"]');
    await expect(
      detail.getByText("Missing-case allocation pending", { exact: true }),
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
    ).toBeVisible();
  });
  test(`${theme}: unweighed unmatched arrival retains counts, quality and identity when weighed later`, async ({
    page,
    demoApi,
    isMobile,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/receive-from-job-worker");
    await page
      .getByRole("button", { name: "Receive yarn", exact: true })
      .first()
      .click();
    const form = page.locator('[data-work-page="worker-arrival"]');
    await choose(page, "Job worker", "Surat Dye Works");
    await form
      .getByLabel("Worker challan no", { exact: true })
      .fill("UNMATCHED-ARRIVAL");
    const portion = await rowFields(page, form, isMobile, "Edit portion 1");
    await portion.getByLabel("Portion 1 cones", { exact: true }).fill("12");
    await portion.getByLabel("Portion 1 bags", { exact: true }).fill("-1");
    // A phone portion is checked when its island is saved.
    await (
      isMobile
        ? portion.getByRole("button", { name: "Save changes", exact: true })
        : form.getByRole("button", { name: "Save arrival", exact: true })
    ).click();
    await expect(
      portion.getByText("Enter a valid whole count, zero or more.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      portion.getByLabel("Portion 1 cones", { exact: true }),
    ).toHaveValue("12");
    await portion.getByLabel("Portion 1 bags", { exact: true }).fill("0");
    await choose(page, "Portion 1 quality", "Failed / keep separate");
    if (isMobile) await saveRowSheet(portion, "Save changes");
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
    const weighed = await rowFields(page, edit, isMobile, "Edit portion 1");
    await weighed.getByLabel("Portion 1 gross kg", { exact: true }).fill("42");
    await weighed.getByLabel("Portion 1 tare kg", { exact: true }).fill("2");
    await expect(
      weighed.getByLabel("Portion 1 net kg", { exact: true }),
    ).toHaveValue("40");
    if (isMobile) {
      await saveRowSheet(weighed, "Save changes");
      await expect(
        edit.getByRole("region", { name: "Arrival portion 1", exact: true }),
      ).toContainText("40 kg");
    }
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
      .getByRole("button", { name: "Add original send", exact: true })
      .click();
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
  await details
    .getByRole("button", { name: "Receive yarn", exact: true })
    .click();
  const form = page.locator('[data-work-page="worker-arrival"]');
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Save arrival", exact: true }).click();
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
  await expect(details.getByText("101 kg", { exact: true })).toBeVisible();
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
  allowLookup = true;
  await details
    .getByRole("button", { name: "Check completion status", exact: true })
    .click();
  await expect(details.getByText("Closed", { exact: true })).toBeVisible();
  await expect(
    details.getByRole("button", { name: "Receive yarn", exact: true }),
  ).toHaveCount(0);
  await expect(details.getByText("101 kg", { exact: true })).toBeVisible();
  await fits(page);
});
