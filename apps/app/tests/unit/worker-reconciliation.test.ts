import { describe, expect, test } from "bun:test";
import {
  buildWorkerMonthlyStatement,
  jobReconciliationHtml,
  requiresWorkerArrivalCorrectionReason,
  workerArrivalCreateSchema,
  workerMonthlyStatementCsv,
  workerReconciliationResponseSchema,
} from "@kataria-syntex/shared";
import { createDemoApi } from "../../scripts/demo/api";

function makeArrivalInput(
  overrides: {
    gainKg?: number | null;
    netKg?: number | null;
    workerInvoiceNo?: string | null;
    challanNo?: string | null;
    colorId?: string | null;
    denier?: string | null;
    sendId?: string;
  } = {},
) {
  return workerArrivalCreateSchema.parse({
    id: crypto.randomUUID(),
    companyId: "demo-company",
    workerId: "demo-worker",
    date: "2026-11-12",
    challanNo: overrides.challanNo ?? "AM01307",
    workerInvoiceNo: overrides.workerInvoiceNo ?? "25020722",
    notes: null,
    measurements: {
      grossKg: null,
      tareKg: null,
      netKg: overrides.netKg === undefined ? 105 : overrides.netKg,
    },
    outputs: [
      {
        id: crypto.randomUUID(),
        matchingStatus: overrides.sendId ? "matched" : "needs_matching",
        recovered: false,
        measurements: {
          grossKg: null,
          tareKg: null,
          netKg: overrides.netKg === undefined ? 105 : overrides.netKg,
        },
        ...(overrides.gainKg !== undefined ? { gainKg: overrides.gainKg } : {}),
        qcStatus: "good",
        lotNo: "LOT-22",
        denier: overrides.denier ?? "150/48",
        colorId: overrides.colorId ?? null,
        bags: 2,
        cones: 48,
        sourceLinks: overrides.sendId
          ? [
              {
                sendId: overrides.sendId,
                netKg: overrides.netKg === undefined ? 105 : overrides.netKg,
                coneRelation: "unknown",
                cones: null,
              },
            ]
          : [],
      },
    ],
  });
}

describe("WP-4 Gain yarn & Monthly job work reconciliation contracts", () => {
  test("validates quantity-only gainKg against portion netKg and requires correction reason on change", () => {
    expect(() => makeArrivalInput({ netKg: null, gainKg: 5 })).toThrow(
      /Weigh the returned portion/,
    );

    expect(() => makeArrivalInput({ netKg: 100, gainKg: 105 })).toThrow(
      /cannot exceed/,
    );

    const withGain = makeArrivalInput({ netKg: 105, gainKg: 5 });
    expect(withGain.outputs[0]?.gainKg).toBe(5);

    const changedGain = {
      ...withGain,
      outputs: withGain.outputs.map((o) => ({ ...o, gainKg: 7 })),
    };
    expect(requiresWorkerArrivalCorrectionReason(withGain, changedGain)).toBe(
      true,
    );
  });

  test("computes multi-month job work reconciliation rollover, gain yarn, shortage settlement, A4 HTML, and CSV", () => {
    const octoberSettlement = {
      id: crypto.randomUUID(),
      companyId: "c1",
      workerId: "w1",
      month: "2026-10",
      quality: "150/48",
      colorId: null,
      shadeLabel: null,
      kind: "shortage" as const,
      kg: 5,
      notes: "October dyeing loss",
      status: "active" as const,
      revision: 1,
      createdBy: "u1",
      updatedBy: "u1",
      createdAt: "2026-10-31T10:00:00.000Z",
      updatedAt: "2026-10-31T10:00:00.000Z",
    };

    const novStatement = buildWorkerMonthlyStatement({
      companyId: "c1",
      workerId: "w1",
      workerName: "Surat Dye Works",
      workerShortCode: "SDW",
      workerCity: "Surat",
      workerGstin: "24AAAAA0000A1Z5",
      month: "2026-11",
      baseOpenings: [{ quality: "150/48", openingKg: 20 }],
      priorSends: [{ quality: "150/48", netKg: 100 }],
      priorReturns: [{ quality: "150/48", netKg: 95, gainKg: null }],
      priorSettlements: [octoberSettlement],
      monthSends: [
        {
          id: "send-nov",
          number: "KS-2627-010",
          date: "2026-11-05",
          quality: "150/48",
          denier: "150/48",
          lotNo: "L1",
          material: "raw",
          netKg: 200,
          allowanceKg: 10,
          expectedReturnKg: 210,
          pendingKg: 0,
          closed: false,
        },
      ],
      monthReturns: [
        {
          arrivalId: "arr-nov",
          outputId: "out-nov",
          date: "2026-11-18",
          challanNo: "J/2481",
          workerInvoiceNo: "25020722",
          quality: "150/48",
          denier: "150/48",
          lotNo: "L1",
          colorId: "col-1",
          shadeLabel: "1152 COFFEE",
          netKg: 208,
          gainKg: 3,
          qcStatus: "good",
          matchingStatus: "matched",
          recovered: false,
          sendNumbers: ["KS-2627-010"],
        },
      ],
      monthSettlements: [
        {
          id: crypto.randomUUID(),
          companyId: "c1",
          workerId: "w1",
          month: "2026-11",
          quality: "150/48",
          colorId: null,
          shadeLabel: null,
          kind: "shortage",
          kg: 15,
          notes: "Monthly shortage",
          status: "active",
          revision: 1,
          createdBy: "u1",
          updatedBy: "u1",
          createdAt: "2026-11-26T10:00:00.000Z",
          updatedAt: "2026-11-26T10:00:00.000Z",
        },
      ],
      settlementEvents: [],
      savedDyerComparison: {
        dyerReportNo: "RPT-NOV",
        dyerInvoiceNos: "25020722",
        dyerOpeningKg: 20,
        dyerOutKg: 200,
        dyerReturnedKg: 207,
        dyerOilKg: 4.5,
        dyerGainKg: 3,
        dyerShortageKg: 16,
        dyerClosingKg: 0,
        notes: "1 kg scale difference under review",
        qualityFigures: [
          {
            quality: "150/48",
            dyerOutKg: 200,
            dyerReturnedKg: 207,
            dyerGainKg: 3,
            dyerClosingKg: 0,
          },
        ],
        updatedBy: "u1",
        updatedAt: "2026-11-26T10:05:00.000Z",
      },
    });

    // Opening(Nov) = 20 + 100 - 95 - 5 = 20 kg
    // Closing(Nov) = 20 + 200 + 3 - 208 - 15 = 0 kg
    expect(novStatement.qualities[0]).toMatchObject({
      quality: "150/48",
      openingKg: 20,
      outKg: 200,
      returnedKg: 208,
      gainKg: 3,
      shortageSettledKg: 15,
      closingKg: 0,
      diffReturnedKg: -1,
      diffClosingKg: 0,
    });
    expect(novStatement.detectedInvoices).toEqual(["25020722"]);
    expect(novStatement.dyerComparison.differences.returnedKg).toBe(-1);

    const html = jobReconciliationHtml({
      statement: novStatement,
      firm: {
        name: "KATARIA SYNTEX",
        address: "Pandesara, Surat",
        mobile: "+91 93758 30760",
        gstin: "24ABCDE1234F1Z5",
        pan: "ABCDE1234F",
        terms: "",
      },
      printedAt: "2026-11-26T12:00:00.000Z",
    });
    expect(html).toContain("@page { size: A4 portrait");
    expect(html).toContain("JOB WORK RECONCILIATION");
    expect(html).toContain("Surat Dye Works");
    expect(html).toContain("1152 COFFEE");
    expect(html).toContain("25020722");
    expect(html).toContain("Oil / chemical (kg): 4.500");
    expect(html).not.toMatch(/₹|Amount|Rate/i);

    const csv = workerMonthlyStatementCsv(novStatement);
    expect(csv).toContain("Quality summary");
    expect(csv).toContain("150/48");
    expect(csv).toContain("KS-2627-010");
    expect(csv).toContain("25020722");
  });

  test("demo API supports gain yarn arrivals, dyer comparison, shortage settlement, replay/conflict, and reversal", async () => {
    const demo = createDemoApi();
    const sendsPage = (await (
      await demo.request("/api/job-work/sends?company=demo-company")
    ).json()) as {
      sends: { id: string; date: string; workerId: string; netKg: number }[];
    };
    const send = sendsPage.sends.find((s) => s.workerId === "demo-worker");
    expect(send).toBeTruthy();
    const month = send!.date.slice(0, 7);

    // Record return with explicit 5 kg Gain yarn and worker invoice no
    const mastersRes = await (await demo.request("/api/masters/color")).json();
    const firstColorId =
      (mastersRes as { records?: { id: string }[] }).records?.[0]?.id ?? null;

    const arrivalPayload = workerArrivalCreateSchema.parse({
      id: crypto.randomUUID(),
      companyId: "demo-company",
      workerId: "demo-worker",
      date: send!.date,
      challanNo: "AM01307",
      workerInvoiceNo: "25020722",
      notes: "Return with excess moisture/gain",
      measurements: {
        grossKg: null,
        tareKg: null,
        netKg: send!.netKg + 5,
      },
      outputs: [
        {
          id: crypto.randomUUID(),
          matchingStatus: "matched",
          recovered: false,
          measurements: {
            grossKg: null,
            tareKg: null,
            netKg: send!.netKg + 5,
          },
          gainKg: 5,
          qcStatus: "good",
          lotNo: "LOT-GAIN",
          denier: "150/48",
          colorId: firstColorId,
          bags: 2,
          cones: 24,
          sourceLinks: [
            {
              sendId: send!.id,
              netKg: send!.netKg + 5,
              coneRelation: "unknown",
              cones: null,
            },
          ],
        },
      ],
    });
    const arrRes = await demo.request("/api/job-work/arrivals", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": crypto.randomUUID(),
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify(arrivalPayload),
    });
    expect(arrRes.status).toBe(201);

    const recRes = await demo.request(
      `/api/job-work/reconciliation?company=demo-company&month=${month}&workerId=demo-worker`,
    );
    expect(recRes.status).toBe(200);
    const rec = workerReconciliationResponseSchema.parse(await recRes.json());
    expect(rec.statement?.totals.gainKg).toBe(5);
    expect(rec.statement?.detectedInvoices).toContain("25020722");

    // Save dyer comparison
    const putStatement = await demo.request(
      "/api/job-work/reconciliation/statement",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: "demo-company",
          workerId: "demo-worker",
          month,
          dyerReportNo: "DYR-11",
          dyerInvoiceNos: "25020722",
          dyerOpeningKg: rec.statement!.totals.openingKg,
          dyerOutKg: rec.statement!.totals.outKg,
          dyerReturnedKg: rec.statement!.totals.returnedKg - 1,
          dyerOilKg: 2.5,
          dyerGainKg: 5,
          dyerShortageKg: 0,
          dyerClosingKg: rec.statement!.totals.closingKg + 1,
          notes: "Checked against party wise job report",
          qualityFigures: [],
        }),
      },
    );
    expect(putStatement.status).toBe(200);
    const afterCmp = await putStatement.json();
    expect(afterCmp.statement.dyerComparison.differences.returnedKg).toBe(-1);

    // Record monthly shortage settlement idempotently
    const opId = crypto.randomUUID();
    const opCreated = new Date().toISOString();
    const settleId = crypto.randomUUID();
    const settleBody = {
      kind: "settle",
      id: settleId,
      companyId: "demo-company",
      workerId: "demo-worker",
      month,
      quality: "150/48",
      colorId: null,
      settlementKind: "shortage",
      kg: 2,
      notes: "Process shortage adjustment",
    };

    const s1 = await demo.request("/api/job-work/reconciliation/settlements", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": opId,
        "X-Operation-Created-At": opCreated,
      },
      body: JSON.stringify(settleBody),
    });
    expect(s1.status).toBe(201);

    // Replay same operation
    const sReplay = await demo.request(
      "/api/job-work/reconciliation/settlements",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Operation-Id": opId,
          "X-Operation-Created-At": opCreated,
        },
        body: JSON.stringify(settleBody),
      },
    );
    expect(sReplay.status).toBe(201);

    // Operation conflict
    const sConflict = await demo.request(
      "/api/job-work/reconciliation/settlements",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Operation-Id": opId,
          "X-Operation-Created-At": opCreated,
        },
        body: JSON.stringify({ ...settleBody, kg: 3 }),
      },
    );
    expect(sConflict.status).toBe(409);

    // Reverse settlement and verify audit log keeps both events
    const rev = await demo.request("/api/job-work/reconciliation/settlements", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": crypto.randomUUID(),
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify({
        kind: "reverse",
        companyId: "demo-company",
        workerId: "demo-worker",
        settlementId: settleId,
        expectedRevision: 1,
        notes: "Later batch accounted for weight",
      }),
    });
    expect(rev.status).toBe(201);

    const finalRec = workerReconciliationResponseSchema.parse(
      await (
        await demo.request(
          `/api/job-work/reconciliation?company=demo-company&month=${month}&workerId=demo-worker`,
        )
      ).json(),
    );
    expect(finalRec.statement?.totals.shortageSettledKg).toBe(0);
    expect(finalRec.statement?.settlementEvents).toHaveLength(2);
    expect(finalRec.statement?.settlementEvents.map((e) => e.kind)).toEqual([
      "reverse",
      "settle",
    ]);
  });
});
