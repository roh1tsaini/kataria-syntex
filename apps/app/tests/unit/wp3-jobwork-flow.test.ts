import { expect, test } from "bun:test";
import {
  colourProgramListResponseSchema,
  jobSendRecordSchema,
  workerArrivalSaveResultSchema,
  workerQualityLedgerResponseSchema,
} from "@kataria-syntex/shared";
import { createDemoApi } from "../../scripts/demo/api";

// The sample stock is dated today, so a send cannot use a fixed past date.
const today = new Date().toLocaleDateString("en-CA");

test("WP-3 send allowance, colour program deliveries, optional QC & worker invoice, and negative closing ledger flow", async () => {
  const demo = createDemoApi();
  const sendId = crypto.randomUUID();
  const sendRes = await demo.request("/api/job-work/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: sendId,
      companyId: "demo-company",
      workerId: "demo-worker",
      sourceBatchId: "demo-entry-1",
      date: today,
      material: "raw",
      grossKg: 100,
      manualLessKg: 0,
      allowanceKg: 20,
      cones: null,
      bags: 0,
      allMaterialMoved: false,
      tubeTareId: null,
      bagTareId: null,
      colorIds: ["demo-color"],
      colorPlans: [
        {
          colorId: "demo-color",
          plannedKg: 120,
          deliveryPartyId: "demo-owner",
          brokerId: "demo-broker",
        },
      ],
      remarks: "20 kg expected excess",
    }),
  });
  expect(sendRes.status).toBe(201);
  const { send } = (await sendRes.json()) as { send: unknown };
  const parsedSend = jobSendRecordSchema.parse(send);
  expect(parsedSend.allowanceKg).toBe(20);
  expect(parsedSend.rows[0]?.plannedKg).toBe(120);
  expect(parsedSend.rows[0]?.deliveryPartyName).toBe("Shah Textiles");
  expect(parsedSend.rows[0]?.brokerName).toBe("Navkar Yarn Agency");

  const cpRes = await demo.request(
    "/api/job-work/colour-program?company=demo-company&q=Maroon",
  );
  expect(cpRes.status).toBe(200);
  const cp = colourProgramListResponseSchema.parse(await cpRes.json());
  const createdPlan = cp.items.find((item) => item.sendId === sendId);
  expect(createdPlan).toBeDefined();
  expect(createdPlan?.pendingKg).toBe(120);

  const deliverRes = await demo.request(
    `/api/job-work/colour-program/${createdPlan?.id}/deliveries`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: crypto.randomUUID(),
        companyId: "demo-company",
        entryId: createdPlan?.id,
        date: today,
        kg: 80,
        challanNo: "DC-210",
        notes: null,
      }),
    },
  );
  expect(deliverRes.status).toBe(201);
  const deliveredJson = (await deliverRes.json()) as {
    entry: { deliveredKg: number; pendingKg: number; status: string };
  };
  expect(deliveredJson.entry).toMatchObject({
    deliveredKg: 80,
    pendingKg: 40,
    status: "partial",
  });

  // Record over-return exceeding Out weight so Closing goes negative (-79.75 kg pattern),
  // with optional QC defaulting to "unchecked" (Not recorded) and workerInvoiceNo recorded.
  const arrivalRes = await demo.request("/api/job-work/arrivals", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      id: crypto.randomUUID(),
      companyId: "demo-company",
      workerId: "demo-worker",
      date: today,
      challanNo: "J/2481",
      workerInvoiceNo: "25020722",
      notes: null,
      measurements: { grossKg: null, tareKg: null, netKg: 350 },
      outputs: [
        {
          id: crypto.randomUUID(),
          matchingStatus: "matched",
          recovered: false,
          qcStatus: "unchecked",
          lotNo: null,
          denier: parsedSend.denier,
          colorId: "demo-color",
          bags: null,
          cones: null,
          measurements: { grossKg: null, tareKg: null, netKg: 350 },
          sourceLinks: [
            {
              sendId: parsedSend.id,
              netKg: null,
              coneRelation: "unknown",
              cones: null,
            },
          ],
        },
      ],
    }),
  });
  expect(arrivalRes.status).toBe(201);
  const arrivalSaved = workerArrivalSaveResultSchema.parse(
    await arrivalRes.json(),
  );
  expect(arrivalSaved.record.arrival.workerInvoiceNo).toBe("25020722");

  const ledgerRes = await demo.request(
    "/api/job-work/worker-ledger?company=demo-company&workerId=demo-worker",
  );
  expect(ledgerRes.status).toBe(200);
  const ledger = workerQualityLedgerResponseSchema.parse(
    await ledgerRes.json(),
  );
  const row = ledger.rows.find(
    (entry) => entry.quality === (parsedSend.denier ?? "150/48"),
  );
  expect(row).toBeDefined();
  // Demo initial send JW1-1 sends 160 kg (150/48), plus our 100 kg = 260 Out, 350 Returned => -90 kg Closing.
  expect(row?.closingKg).toBeLessThan(0);
  expect(row?.overReturned).toBe(true);

  const openingRes = await demo.request("/api/job-work/worker-ledger/opening", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      companyId: "demo-company",
      workerId: "demo-worker",
      quality: row?.quality ?? "150/48",
      openingKg: 100,
    }),
  });
  expect(openingRes.status).toBe(200);
  const updatedLedger = workerQualityLedgerResponseSchema.parse(
    await openingRes.json(),
  );
  const updatedRow = updatedLedger.rows.find(
    (entry) => entry.quality === row?.quality,
  );
  expect(updatedRow?.openingKg).toBe(100);
  expect(updatedRow?.closingKg).toBe((row?.closingKg ?? 0) + 100);
});
