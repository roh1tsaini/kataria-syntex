import { createDevInstance } from "../../scripts/dev-mode/api";
import type { JobWorkLotsPage } from "@kataria-syntex/shared/job-work-flow";
import { describe, expect, test } from "bun:test";
import {
  setUpChallan,
  createSampleApi,
  createSampleInstance,
} from "../fixtures/sample-api";

const json = (body: unknown) => ({
  headers: {
    "Content-Type": "application/json",
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  },
  body: JSON.stringify(body),
});

describe("job work flow end-to-end (test API)", () => {
  test("blank Dev mode starts completely empty and endpoints handle empty state", async () => {
    const api = createDevInstance().app;
    const rows = await api.request("/api/orders/rows?company=test-company");
    expect(rows.status).toBe(200);
    expect(await rows.json()).toMatchObject({
      rows: [],
      next: null,
      summary: { total: 0 },
    });

    const lots = await api.request("/api/job-work/lots?company=test-company");
    expect(lots.status).toBe(200);
    expect(await lots.json()).toMatchObject({
      lots: [],
      next: null,
      summary: { total: 0 },
    });

    const workers = await api.request(
      "/api/job-work/workers?company=test-company",
    );
    expect(workers.status).toBe(200);
    expect(await workers.json()).toEqual({ workers: [] });

    const rejects = await api.request(
      "/api/job-work/rejects?company=test-company",
    );
    expect(rejects.status).toBe(200);
    expect(await rejects.json()).toEqual({ rejects: [] });
  });

  test("full flow: order -> two lots (typed+auto) -> partial return w/ rejects -> redye -> uncounted return -> delivery -> finish/reopen -> workers", async () => {
    const api = createDevInstance().app;

    // Create firm, parties (including In-House as normal party), quality, color.
    const compRes = await api.request("/api/masters/company", {
      method: "POST",
      ...json({ kind: "company", name: "Test Firm" }),
    });
    expect(compRes.status).toBe(201);
    const company = ((await compRes.json()) as { record: { id: string } })
      .record;

    // Duplicate party address (trimmed, case-insensitive) refused.
    const dupParty = await api.request("/api/masters/party", {
      method: "POST",
      ...json({
        kind: "party",
        name: "Bad Party",
        locations: [
          { id: "l1", address: "Plot 1, Surat" },
          { id: "l2", address: "  plot 1, surat " },
        ],
      }),
    });
    expect(dupParty.status).toBe(400);

    const custRes = await api.request("/api/masters/party", {
      method: "POST",
      ...json({
        kind: "party",
        name: "Shah Customer",
        locations: [{ id: "cust-loc-1", address: "Shop 1\nRing Road, Surat" }],
      }),
    });
    const customer = ((await custRes.json()) as { record: { id: string } })
      .record;

    const workerRes = await api.request("/api/masters/party", {
      method: "POST",
      ...json({ kind: "party", name: "In-House" }),
    });
    const worker = ((await workerRes.json()) as { record: { id: string } })
      .record;

    await api.request("/api/masters/quality", {
      method: "POST",
      ...json({ kind: "quality", name: "150/48" }),
    });
    const colorRes = await api.request("/api/masters/color", {
      method: "POST",
      ...json({ kind: "color", name: "Red" }),
    });
    const red = ((await colorRes.json()) as { record: { id: string } }).record;

    // Create 2 orders together (one Red, one blank color).
    const orderRes = await api.request("/api/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": "11111111-1111-4111-8111-111111111111",
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify({
        companyId: company.id,
        date: "2026-12-20",
        orders: [
          {
            partyId: customer.id,
            deliveryLocationId: "cust-loc-1",
            denier: "150/48",
            colorId: red.id,
            jobWorkerId: worker.id,
            targetCones: 100,
            targetKg: 100,
            notes: null,
          },
          {
            partyId: customer.id,
            deliveryLocationId: "cust-loc-1",
            denier: "150/48",
            colorId: null,
            jobWorkerId: worker.id,
            targetCones: 50,
            targetKg: null,
            notes: null,
          },
        ],
      }),
    });
    expect(orderRes.status).toBe(201);
    const createdOrders = (
      (await orderRes.json()) as {
        orders: { id: string; orderNo: string; colorId: string | null }[];
      }
    ).orders;
    const orderRed = createdOrders[0];
    const orderBlank = createdOrders[1];
    expect(orderRed && orderBlank).toBeTruthy();

    // Send 2 lots: first typed "20" (moves counter past 20 -> next auto is 21), second auto.
    const jwPayload = {
      revision: null,
      reason: "",
      fields: {
        companyId: company.id,
        date: "2026-12-21",
        jobWorkerId: worker.id,
        jobWorkerName: "In-House",
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        remarks: "",
        makeChallan: true,
        typeId: await setUpChallan(api, "job_work", {
          companyId: company.id,
          prefix: "JW1",
        }),
        typeName: "Job Work Delivery Challan",
        lots: [
          {
            key: "lot-k1",
            lotNo: "20",
            denier: "150/48",
            colorId: red.id,
            colorLabel: "Red",
            allocations: [
              {
                orderId: orderRed?.id,
                orderNo: orderRed?.orderNo,
                partyName: "Shah Customer",
                cones: 100,
              },
            ],
            redyeOf: [],
            boxes: [
              {
                key: "box-1",
                boxNo: "",
                cones: "50",
                grossKg: "55",
                packingTareKg: "5",
                skipTareIds: [],
                packType: "box",
              },
              {
                key: "box-2",
                boxNo: "",
                cones: "50",
                grossKg: "55",
                packingTareKg: "5",
                skipTareIds: [],
                packType: "box",
              },
            ],
          },
          {
            key: "lot-k2",
            lotNo: "",
            denier: "150/48",
            colorId: null,
            colorLabel: "",
            allocations: [
              {
                orderId: orderBlank?.id,
                orderNo: orderBlank?.orderNo,
                partyName: "Shah Customer",
                cones: 50,
              },
            ],
            redyeOf: [],
            boxes: [
              {
                key: "box-3",
                boxNo: "",
                cones: "50",
                grossKg: "",
                packingTareKg: "",
                skipTareIds: [],
                packType: "box",
              },
            ],
          },
        ],
      },
    };
    const opHeaders = {
      "Content-Type": "application/json",
      "X-Operation-Id": "22222222-2222-4222-8222-222222222222",
      "X-Operation-Created-At": new Date().toISOString(),
    };
    const jwRes = await api.request("/api/job-work/records", {
      method: "POST",
      headers: opHeaders,
      body: JSON.stringify(jwPayload),
    });
    expect(jwRes.status).toBe(201);
    const jwId = ((await jwRes.json()) as { id: string }).id;

    // Idempotent replay returns same id.
    const replay = await api.request("/api/job-work/records", {
      method: "POST",
      headers: opHeaders,
      body: JSON.stringify(jwPayload),
    });
    expect(replay.status).toBe(201);
    expect(await replay.json()).toEqual({ id: jwId });

    // Next numbers moved past typed lot 20 and auto lot 21 -> next is 22!
    const nextNums = (await (
      await api.request(`/api/job-work/next-numbers?company=${company.id}`)
    ).json()) as {
      lot: number;
      jobBox: number;
      deliveryBox: number;
    };
    expect(nextNums).toEqual({
      lot: 22,
      jobBox: 4,
      deliveryBox: 1,
    });

    // Duplicate lot number is refused (`lot_number_taken`).
    const dupLot = await api.request("/api/job-work/records", {
      method: "POST",
      ...json({
        revision: null,
        reason: "",
        fields: {
          ...jwPayload.fields,
          lots: [
            {
              ...jwPayload.fields.lots[0],
              key: "dup-k",
              lotNo: "20",
              boxes: [
                {
                  key: "dup-b",
                  boxNo: "",
                  cones: "10",
                  grossKg: "",
                  packingTareKg: "",
                  skipTareIds: [],
                  packType: "box",
                },
              ],
            },
          ],
        },
      }),
    });
    expect(dupLot.status).toBe(409);
    expect(await dupLot.json()).toEqual({ error: "lot_number_taken" });

    const detail = (await (
      await api.request(`/api/job-work/records/${jwId}?company=${company.id}`)
    ).json()) as { lotStates: { id: string; lotNo: string }[] };
    const lot20 = detail.lotStates.find((l) => l.lotNo === "20");
    const lot21 = detail.lotStates.find((l) => l.lotNo === "21");
    expect(lot20 && lot21).toBeTruthy();

    // Partial counted return on lot 20 with 10 rejects, rest pending.
    const retRes = await api.request(
      `/api/job-work/lots/${lot20?.id}/returns?company=${company.id}`,
      {
        method: "POST",
        ...json({
          date: "2026-12-22",
          cones: 60,
          kg: 59,
          rejectedCones: 10,
          rejectedKg: 9.8,
          rest: "pending",
        }),
      },
    );
    expect(retRes.status).toBe(201);
    const retData = (await retRes.json()) as {
      lot: {
        state: string;
        pendingCones: number;
        goodCones: number;
        availableRejectsCones: number;
      };
    };
    expect(retData.lot.state).toBe("partial");
    expect(retData.lot.pendingCones).toBe(40);
    expect(retData.lot.goodCones).toBe(50);
    expect(retData.lot.availableRejectsCones).toBe(10);

    // Re-dye taking MORE than available rejects is refused (`rejects_changed`).
    const tooManyRedye = await api.request("/api/job-work/records", {
      method: "POST",
      ...json({
        revision: null,
        reason: "",
        fields: {
          companyId: company.id,
          date: "2026-12-23",
          jobWorkerId: worker.id,
          jobWorkerName: "In-House",
          makeChallan: false,
          typeId: null,
          typeName: "",
          lots: [
            {
              key: "rd-bad",
              lotNo: "",
              denier: "150/48",
              colorId: red.id,
              colorLabel: "Red",
              allocations: [],
              redyeOf: [{ lotId: lot20?.id, lotNo: "20", cones: 11 }],
              boxes: [
                {
                  key: "rd-b-bad",
                  boxNo: "",
                  cones: "11",
                  grossKg: "",
                  packingTareKg: "",
                  skipTareIds: [],
                  packType: "box",
                },
              ],
            },
          ],
        },
      }),
    });
    expect(tooManyRedye.status).toBe(409);
    expect(await tooManyRedye.json()).toEqual({ error: "rejects_changed" });

    // Re-dye taking exact 10 rejects succeeds (and No challan!).
    const redyeOk = await api.request("/api/job-work/records", {
      method: "POST",
      ...json({
        revision: null,
        reason: "",
        fields: {
          companyId: company.id,
          date: "2026-12-23",
          jobWorkerId: worker.id,
          jobWorkerName: "In-House",
          makeChallan: false,
          typeId: null,
          typeName: "",
          lots: [
            {
              key: "rd-ok",
              lotNo: "",
              denier: "150/48",
              colorId: red.id,
              colorLabel: "Red",
              allocations: [],
              redyeOf: [{ lotId: lot20?.id, lotNo: "20", cones: 10 }],
              boxes: [
                {
                  key: "rd-b-ok",
                  boxNo: "",
                  cones: "10",
                  grossKg: "",
                  packingTareKg: "",
                  skipTareIds: [],
                  packType: "box",
                },
              ],
            },
          ],
        },
      }),
    });
    expect(redyeOk.status).toBe(201);

    // Rejects list is now empty.
    const rejectsAfter = (await (
      await api.request(`/api/job-work/rejects?company=${company.id}`)
    ).json()) as { rejects: unknown[] };
    expect(rejectsAfter.rejects).toEqual([]);

    // Uncounted one-tap return on lot 21.
    const bulkRes = await api.request(
      `/api/job-work/returns?company=${company.id}`,
      {
        method: "POST",
        ...json({ lotIds: [lot21?.id], date: "2026-12-23" }),
      },
    );
    expect(bulkRes.status).toBe(201);
    const bulkData = (await bulkRes.json()) as {
      lots: { state: string; counted: boolean }[];
    };
    expect(bulkData.lots[0]?.state).toBe("returned");
    expect(bulkData.lots[0]?.counted).toBe(false);

    // Deleting a record whose lot has returns is refused (`lot_in_use`).
    const delFail = await api.request(
      `/api/job-work/records/${jwId}?company=${company.id}`,
      {
        method: "DELETE",
        ...json({ revision: 1 }),
      },
    );
    expect(delFail.status).toBe(409);
    expect(await delFail.json()).toEqual({ error: "lot_in_use" });

    // Deliver lineRed with blank lotNo (inherits lot 20) & blank boxNo (DCBOX 1), finish lineBlank.
    const dcRes = await api.request("/api/challans", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": "33333333-3333-4333-8333-333333333333",
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify({
        revision: null,
        reason: "",
        finishOrderIds: [orderBlank?.id],
        fields: {
          companyId: company.id,
          challanType: "delivery",
          typeId: await setUpChallan(api, "delivery", {
            companyId: company.id,
            prefix: "DC1",
          }),
          typeName: "Delivery Challan",
          date: "2026-12-24",
          partyId: customer.id,
          partyName: "Shah Customer",
          deliveryLocationId: "cust-loc-1",
          deliveryLocationLabel: "",
          tareItems: [],
          remarks: "",
          rows: [
            {
              key: "dc-r1",
              boxNo: "",
              lotNo: "",
              denier: "150/48",
              colorId: red.id,
              colorLabel: "Red",
              bags: "1",
              cones: "50",
              grossKg: "50",
              packingTareKg: "0",
              skipTareIds: [],
              packType: "box",
              orderId: orderRed?.id,
              lotId: lot20?.id,
            },
          ],
        },
      }),
    });
    expect(dcRes.status).toBe(201);
    const dcId = ((await dcRes.json()) as { id: string }).id;
    const dcDetail = (await (
      await api.request(`/api/challans/${dcId}?company=${company.id}`)
    ).json()) as { record: { rows: { lotNo: string; boxNo: string }[] } };
    expect(dcDetail.record.rows[0]?.lotNo).toBe("20");
    expect(dcDetail.record.rows[0]?.boxNo).toBe("1");

    // Check order rows and workers numbers!
    // By default `GET /api/orders/rows` returns only active (not finished/cancelled) rows.
    const orderRows = (await (
      await api.request(`/api/orders/rows?company=${company.id}`)
    ).json()) as {
      rows: {
        id: string;
        stage: string;
        needs: { toSend: boolean; atWorker: boolean; ready: boolean };
        progress: {
          sentCones: number;
          goodCones: number;
          deliveredCones: number;
          counted: boolean;
          rejectedCones: number;
          rejectedOpenCones: number;
        };
      }[];
      summary: {
        toSendCount: number;
        atWorkerCount: number;
        readyCount: number;
        finishedCount: number;
        cancelledCount: number;
      };
    };
    const rowRed = orderRows.rows.find((r) => r.id === orderRed?.id);
    expect(orderRows.rows.some((r) => r.id === orderBlank?.id)).toBe(false);
    expect(rowRed?.stage).toBe("at_worker");
    expect(rowRed?.needs).toEqual({
      toSend: false,
      atWorker: true,
      ready: false,
    });
    expect(rowRed?.progress.sentCones).toBe(100);
    expect(rowRed?.progress.goodCones).toBe(50);
    expect(rowRed?.progress.deliveredCones).toBe(50);
    expect(rowRed?.progress.rejectedCones).toBe(10);
    expect(rowRed?.progress.rejectedOpenCones).toBe(0);
    expect(orderRows.summary.finishedCount).toBe(1);

    const finishedRows = (await (
      await api.request(`/api/orders/rows?company=${company.id}&needs=finished`)
    ).json()) as {
      rows: { id: string; stage: string; progress: { counted: boolean } }[];
    };
    const rowBlank = finishedRows.rows.find((r) => r.id === orderBlank?.id);
    expect(rowBlank?.stage).toBe("finished");
    expect(rowBlank?.progress.counted).toBe(false);

    const workers = (await (
      await api.request(`/api/job-work/workers?company=${company.id}`)
    ).json()) as {
      workers: {
        sentCones: number;
        pendingCones: number;
        uncountedLots: number;
        lotsOut: number;
        conesOutNoOrder: number;
      }[];
    };
    expect(workers.workers[0]).toMatchObject({
      sentCones: 160,
      pendingCones: 50, // 40 from lot 20 + 10 from redye lot 22
      lotsOut: 2,
      conesOutNoOrder: 10,
      uncountedLots: 1,
    });

    // Deleting delivery challan reopens finished order line!
    const delDc = await api.request(
      `/api/challans/${dcId}?company=${company.id}`,
      {
        method: "DELETE",
        ...json({ revision: 1 }),
      },
    );
    expect(delDc.status).toBe(204);
    const orderRowsAfter = (await (
      await api.request(`/api/orders/rows?company=${company.id}`)
    ).json()) as { rows: { id: string; stage: string }[] };
    expect(
      orderRowsAfter.rows.find((r) => r.id === orderBlank?.id)?.stage,
    ).toBe("ready");
  });

  test("tare items reduce what a job work challan sent, box by box", async () => {
    const api = createSampleApi();
    const item = (id: string, weightKg: number, appliesTo: "cone" | "row") => ({
      id,
      label: id,
      weightKg,
      appliesTo,
      oneTime: id === "once",
    });
    const box = (key: string, skipTareIds: string[]) => ({
      key,
      boxNo: "",
      cones: "50",
      grossKg: "60",
      packingTareKg: "1",
      skipTareIds,
    });
    const send = (grossKg: string) =>
      api.request("/api/job-work/records", {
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
            date: "2026-12-21",
            jobWorkerId: "test-owner",
            jobWorkerName: "Shah Textiles",
            deliveryLocationId: null,
            deliveryLocationLabel: "",
            remarks: "",
            makeChallan: false,
            typeId: null,
            tareItems: [item("tube", 0.02, "cone"), item("once", 0.5, "row")],
            lots: [
              {
                key: "lot",
                lotNo: "",
                denier: "150/48",
                colorId: null,
                colorLabel: "",
                allocations: [],
                redyeOf: [],
                boxes: [{ ...box("a", []), grossKg }, box("b", ["once"])],
              },
            ],
          },
        }),
      });
    const saved = await send("60");
    expect(saved.status).toBe(201);
    const { id } = (await saved.json()) as { id: string };
    const { record, lotStates } = (await (
      await api.request(`/api/job-work/records/${id}?company=test-company`)
    ).json()) as {
      record: Record<string, unknown>;
      lotStates: Array<{ sentKg: number }>;
    };
    // 1 + 50 x 0.02 + 0.5 = 2.5 on the first box, 2 on the second.
    expect(record).toMatchObject({
      totalGrossKg: 120,
      totalLessKg: 4.5,
      totalNetKg: 115.5,
    });
    expect(lotStates[0]?.sentKg).toBe(115.5);
    // Tare above the gross weight is refused.
    expect((await send("2")).status).toBe(400);
  });

  test("seeded test API covers every state including rejects, uncounted, no-order and In-House party", async () => {
    const api = createSampleApi();
    const parties = (await (
      await api.request("/api/masters/party")
    ).json()) as {
      records: { name: string }[];
    };
    expect(parties.records.some((p) => p.name === "In-House")).toBe(true);

    const rejects = (await (
      await api.request("/api/job-work/rejects?company=test-company")
    ).json()) as { rejects: { lotNo: string; availableCones: number }[] };
    expect(
      rejects.rejects.some((r) => r.lotNo === "102" && r.availableCones === 4),
    ).toBe(true);

    const workers = (await (
      await api.request("/api/job-work/workers?company=test-company")
    ).json()) as {
      workers: { jobWorkerName: string; uncountedLots: number }[];
    };
    expect(workers.workers.some((w) => w.jobWorkerName === "In-House")).toBe(
      true,
    );
    expect(workers.workers.some((w) => w.uncountedLots > 0)).toBe(true);
  });

  test("Section 9: non-exclusive needs filter, rejectedOpenCones, return edit keeps close/open, lot number freed on delete, and derived order completion", async () => {
    const api = createDevInstance().app;
    const comp = (
      (await (
        await api.request("/api/masters/company", {
          method: "POST",
          ...json({ kind: "company", name: "S9 Firm" }),
        })
      ).json()) as { record: { id: string } }
    ).record;
    const cust = (
      (await (
        await api.request("/api/masters/party", {
          method: "POST",
          ...json({ kind: "party", name: "S9 Customer" }),
        })
      ).json()) as { record: { id: string } }
    ).record;
    const worker = (
      (await (
        await api.request("/api/masters/party", {
          method: "POST",
          ...json({ kind: "party", name: "S9 Worker" }),
        })
      ).json()) as { record: { id: string } }
    ).record;
    await api.request("/api/masters/quality", {
      method: "POST",
      ...json({ kind: "quality", name: "150/48" }),
    });
    const order = (
      (await (
        await api.request("/api/orders", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Operation-Id": "aaaa1111-1111-4111-8111-111111111111",
            "X-Operation-Created-At": new Date().toISOString(),
          },
          body: JSON.stringify({
            companyId: comp.id,
            date: "2026-12-20",
            orders: [
              {
                partyId: cust.id,
                deliveryLocationId: null,
                denier: "150/48",
                colorId: null,
                jobWorkerId: worker.id,
                targetCones: 500,
                targetKg: 500,
                notes: null,
              },
            ],
          }),
        })
      ).json()) as { orders: { id: string; orderNo: string }[] }
    ).orders[0]!;
    const orderId = order.id;

    // Send two lots: 80 cones (lot 10) and 100 cones (lot 11).
    const jw1 = (
      (await (
        await api.request("/api/job-work/records", {
          method: "POST",
          ...json({
            revision: null,
            reason: "",
            fields: {
              companyId: comp.id,
              date: "2026-12-21",
              jobWorkerId: worker.id,
              jobWorkerName: "S9 Worker",
              makeChallan: true,
              typeId: await setUpChallan(api, "job_work", {
                companyId: comp.id,
                prefix: "JW1",
              }),
              typeName: "Job Work Delivery Challan",
              lots: [
                {
                  key: "l10",
                  lotNo: "10",
                  denier: "150/48",
                  colorId: null,
                  colorLabel: "",
                  allocations: [
                    {
                      orderId,
                      orderNo: order.orderNo,
                      partyName: "S9 Customer",
                      cones: 80,
                    },
                  ],
                  redyeOf: [],
                  boxes: [
                    {
                      key: "b10",
                      boxNo: "",
                      cones: "80",
                      grossKg: "80",
                      packingTareKg: "0",
                      skipTareIds: [],
                      packType: "box",
                    },
                  ],
                },
                {
                  key: "l11",
                  lotNo: "11",
                  denier: "150/48",
                  colorId: null,
                  colorLabel: "",
                  allocations: [
                    {
                      orderId,
                      orderNo: order.orderNo,
                      partyName: "S9 Customer",
                      cones: 100,
                    },
                  ],
                  redyeOf: [],
                  boxes: [
                    {
                      key: "b11",
                      boxNo: "",
                      cones: "100",
                      grossKg: "100",
                      packingTareKg: "0",
                      skipTareIds: [],
                      packType: "box",
                    },
                  ],
                },
              ],
            },
          }),
        })
      ).json()) as { id: string }
    ).id;
    const detail = (await (
      await api.request(`/api/job-work/records/${jw1}?company=${comp.id}`)
    ).json()) as { lotStates: { id: string; lotNo: string }[] };
    const lot10 = detail.lotStates.find((l) => l.lotNo === "10");

    // Partial return on lot 10 with rest: "close" and 10 rejects -> keeps closed on note edit!
    const ret = (await (
      await api.request(
        `/api/job-work/lots/${lot10?.id}/returns?company=${comp.id}`,
        {
          method: "POST",
          ...json({
            date: "2026-12-22",
            cones: 60,
            kg: 59,
            rejectedCones: 10,
            rejectedKg: 9,
            rest: "close",
          }),
        },
      )
    ).json()) as { return: { id: string }; lot: { closedAt: string | null } };
    expect(ret.lot.closedAt).not.toBeNull();

    const editedClosed = (await (
      await api.request(
        `/api/job-work/returns/${ret.return.id}?company=${comp.id}`,
        {
          method: "PUT",
          ...json({
            date: "2026-12-22",
            cones: 60,
            kg: 59,
            rejectedCones: 10,
            rejectedKg: 9,
            note: "updated note",
          }),
        },
      )
    ).json()) as { lot: { closedAt: string | null } };
    expect(editedClosed.lot.closedAt).not.toBeNull();

    // Reopen lot 10 by hand -> editing note keeps it OPEN!
    await api.request(
      `/api/job-work/lots/${lot10?.id}/reopen?company=${comp.id}`,
      { method: "POST" },
    );
    const editedOpen = (await (
      await api.request(
        `/api/job-work/returns/${ret.return.id}?company=${comp.id}`,
        {
          method: "PUT",
          ...json({
            date: "2026-12-22",
            cones: 60,
            kg: 59,
            rejectedCones: 10,
            rejectedKg: 9,
            note: "still open",
          }),
        },
      )
    ).json()) as { lot: { closedAt: string | null } };
    expect(editedOpen.lot.closedAt).toBeNull();

    // Close lot 10 again explicitly with rest: "close".
    const reclosed = (await (
      await api.request(
        `/api/job-work/returns/${ret.return.id}?company=${comp.id}`,
        {
          method: "PUT",
          ...json({
            date: "2026-12-22",
            cones: 60,
            kg: 59,
            rejectedCones: 10,
            rejectedKg: 9,
            note: "closed again",
            rest: "close",
          }),
        },
      )
    ).json()) as { lot: { closedAt: string | null } };
    expect(reclosed.lot.closedAt).not.toBeNull();

    // Row now needs ALL THREE: to_send (320), at_worker (lot 11 = 100), ready (lot 10 good = 50).
    for (const need of ["to_send", "at_worker", "ready"] as const) {
      const page = (await (
        await api.request(`/api/orders/rows?company=${comp.id}&needs=${need}`)
      ).json()) as {
        rows: {
          id: string;
          stage: string;
          progress: {
            rejectedCones: number;
            rejectedOpenCones: number;
            toSendCones: number;
            readyCones: number;
          };
        }[];
        summary: {
          toSendCount: number;
          atWorkerCount: number;
          readyCount: number;
        };
      };
      expect(page.rows.map((r) => r.id)).toEqual([orderId]);
      expect(page.rows[0]?.stage).toBe("ready");
      expect(page.rows[0]?.progress.toSendCones).toBe(320);
      expect(page.rows[0]?.progress.readyCones).toBe(50);
      expect(page.summary).toMatchObject({
        toSendCount: 1,
        atWorkerCount: 1,
        readyCount: 1,
      });
    }

    // Re-dye 6 of 10 rejects -> rejectedOpenCones drops to 4 while rejectedCones stays 10.
    const rd = await api.request("/api/job-work/records", {
      method: "POST",
      ...json({
        revision: null,
        reason: "",
        fields: {
          companyId: comp.id,
          date: "2026-12-23",
          jobWorkerId: worker.id,
          jobWorkerName: "S9 Worker",
          makeChallan: false,
          typeId: null,
          typeName: "",
          lots: [
            {
              key: "rd-6",
              lotNo: "99",
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              allocations: [
                {
                  orderId,
                  orderNo: order.orderNo,
                  partyName: "S9 Customer",
                  cones: 6,
                },
              ],
              redyeOf: [{ lotId: lot10?.id, lotNo: "10", cones: 6 }],
              boxes: [
                {
                  key: "b-rd",
                  boxNo: "",
                  cones: "6",
                  grossKg: "6",
                  packingTareKg: "0",
                  skipTareIds: [],
                  packType: "box",
                },
              ],
            },
          ],
        },
      }),
    });
    expect(rd.status).toBe(201);
    const rdId = ((await rd.json()) as { id: string }).id;
    const afterRedye = (await (
      await api.request(`/api/orders/rows?company=${comp.id}&needs=ready`)
    ).json()) as {
      rows: {
        progress: { rejectedCones: number; rejectedOpenCones: number };
      }[];
    };
    expect(afterRedye.rows[0]?.progress.rejectedCones).toBe(10);
    expect(afterRedye.rows[0]?.progress.rejectedOpenCones).toBe(4);

    // Deleting the re-dye frees lot number "99" immediately; reusing it blocks restore with lot_number_taken.
    const delRd = await api.request(
      `/api/job-work/records/${rdId}?company=${comp.id}`,
      {
        method: "DELETE",
        ...json({ revision: 1 }),
      },
    );
    expect(delRd.status).toBe(204);
    const reuse = await api.request("/api/job-work/records", {
      method: "POST",
      ...json({
        revision: null,
        reason: "",
        fields: {
          companyId: comp.id,
          date: "2026-12-24",
          jobWorkerId: worker.id,
          jobWorkerName: "S9 Worker",
          makeChallan: false,
          typeId: null,
          typeName: "",
          lots: [
            {
              key: "reuse-99",
              lotNo: "99",
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              allocations: [],
              redyeOf: [],
              boxes: [
                {
                  key: "b-reuse",
                  boxNo: "",
                  cones: "5",
                  grossKg: "",
                  packingTareKg: "",
                  skipTareIds: [],
                  packType: "box",
                },
              ],
            },
          ],
        },
      }),
    });
    expect(reuse.status).toBe(201);
    const restoreRes = await api.request(
      `/api/recycle-bin/job_work/${rdId}/restore?company=${comp.id}`,
      { method: "POST" },
    );
    expect(restoreRes.status).toBe(409);
    expect(await restoreRes.json()).toEqual({ error: "lot_number_taken" });

    // Finishing the last open row via delivery challan sets orders.status = "completed".
    const dcRes = await api.request("/api/challans", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": "bbbb2222-2222-4222-8222-222222222222",
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify({
        revision: null,
        reason: "",
        finishOrderIds: [orderId],
        fields: {
          companyId: comp.id,
          challanType: "delivery",
          typeId: await setUpChallan(api, "delivery", {
            companyId: comp.id,
            prefix: "DC1",
          }),
          typeName: "Delivery Challan",
          date: "2026-12-25",
          partyId: cust.id,
          partyName: "S9 Customer",
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          tareItems: [],
          remarks: "",
          rows: [
            {
              key: "d1",
              boxNo: "",
              lotNo: "",
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "50",
              grossKg: "50",
              packingTareKg: "0",
              skipTareIds: [],
              packType: "box",
              orderId,
              lotId: lot10?.id,
            },
          ],
        },
      }),
    });
    expect(dcRes.status).toBe(201);
    const orderAfter = (await (
      await api.request(`/api/orders/${order.id}?company=${comp.id}`)
    ).json()) as { order: { status: string } };
    expect(orderAfter.order.status).toBe("completed");
  });

  test("lots list filters by redyeOf", async () => {
    const api = createSampleApi();
    // Seeded lot 104 is a re-dye of lot 102.
    const allLots = (await (
      await api.request("/api/job-work/lots?company=test-company")
    ).json()) as {
      lots: { id: string; lotNo: string; redyeOf: { lotId: string }[] }[];
    };
    const lot102 = allLots.lots.find((l) => l.lotNo === "102");
    expect(lot102).toBeDefined();
    const filtered = (await (
      await api.request(
        `/api/job-work/lots?company=test-company&redyeOf=${encodeURIComponent(lot102?.id ?? "")}`,
      )
    ).json()) as { lots: { lotNo: string }[] };
    expect(filtered.lots.map((l) => l.lotNo)).toEqual(["104"]);
  });

  test("order rows page cleanly across boundaries with flat ids", async () => {
    const api = createSampleApi();
    const compId = "test-company";
    const partyId = "test-owner";
    const batch = Array.from({ length: 52 }, (_, i) => ({
      partyId,
      deliveryLocationId: null,
      denier: i % 3 === 0 ? "150/48" : i % 3 === 1 ? "300/96" : "75/36",
      colorId: null,
      jobWorkerId: null,
      targetKg: 10 + i,
      targetCones: 10 + i,
      notes: `item-${i}`,
    }));
    // One save takes at most 50 orders, so the rest go in a second one.
    const saved: { id: string }[] = [];
    for (const orders of [batch.slice(0, 50), batch.slice(50)]) {
      const created = await api.request("/api/orders", {
        method: "POST",
        ...json({ companyId: compId, date: "2026-12-20", orders }),
      });
      expect(created.status).toBe(201);
      saved.push(
        ...((await created.json()) as { orders: { id: string }[] }).orders,
      );
    }
    expect(saved).toHaveLength(52);

    const p1 = (await (
      await api.request(`/api/orders/rows?company=${compId}&q=150/48`)
    ).json()) as { rows: { id: string }[] };
    expect(p1.rows.length).toBeGreaterThan(0);

    const allRows: { id: string }[] = [];
    let cursor: { id: string; date: string; scope: string } | null = null;
    for (let pageIdx = 0; pageIdx < 4; pageIdx++) {
      const qs = new URLSearchParams({
        company: compId,
        ...(cursor ? { cursor: JSON.stringify(cursor) } : {}),
      });
      const res = (await (
        await api.request(`/api/orders/rows?${qs.toString()}`)
      ).json()) as {
        rows: { id: string }[];
        next: { id: string; date: string; scope: string } | null;
      };
      allRows.push(...res.rows);
      if (!res.next) break;
      cursor = res.next;
    }
    expect(new Set(allRows.map((r) => r.id)).size).toBe(allRows.length);
    for (const item of saved) {
      expect(allRows.some((r) => r.id === item.id)).toBe(true);
    }
  });
});

describe("job work lots date range (test API)", () => {
  test("reads, counts and pages only the lots sent between two days", async () => {
    const { app, flow } = createSampleInstance();
    const read = async (query: string) =>
      (await (
        await app.request(`/api/job-work/lots?company=test-company${query}`)
      ).json()) as JobWorkLotsPage;
    const before = await read("");
    for (const date of ["2031-03-31", "2031-04-01", "2031-04-30"])
      flow.saveRecord(
        {
          revision: null,
          reason: "",
          fields: {
            companyId: "test-company",
            date,
            jobWorkerId: "test-worker",
            jobWorkerName: "Surat Dye Works",
            makeChallan: false,
            typeId: null,
            lots: Array.from({ length: 30 }, (_, index) => ({
              key: `${date}-${index}`,
              denier: "150/48",
              boxes: [{ key: `${date}-box-${index}`, cones: "1" }],
            })),
          },
        },
        null,
      );

    const range = "&first=2031-04-01&last=2031-04-30";
    const page = await read(range);
    expect(page.summary).toMatchObject({
      count: 60,
      outCount: 60,
      total: before.summary.total + 90,
      openTotal: before.summary.openTotal + 90,
    });
    expect(page.lots).toHaveLength(50);
    const cursor = encodeURIComponent(JSON.stringify(page.next));
    const rest = await read(`${range}&cursor=${cursor}`);
    expect(rest.lots).toHaveLength(10);
    expect(rest.next).toBeNull();
    expect(
      new Set([...page.lots, ...rest.lots].map((lot) => lot.date)),
    ).toEqual(new Set(["2031-04-30", "2031-04-01"]));
    expect((await read("&first=2031-04-30&last=2031-04-01")).lots).toEqual([]);

    const otherRange = await app.request(
      `/api/job-work/lots?company=test-company&first=2031-04-02&cursor=${cursor}`,
    );
    expect(otherRange.status).toBe(400);
  });
});

describe("Dev mode follows the server", () => {
  const firm = "company=test-company";
  const date = "2026-12-21";
  const headers = () => ({
    "Content-Type": "application/json",
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  });
  async function setUp() {
    const api = createSampleApi();
    const call = async <T>(method: string, path: string, body?: object) => {
      const answer = await api.request(`/api${path}`, {
        method,
        headers: headers(),
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await answer.text();
      return { status: answer.status, body: JSON.parse(text || "{}") as T };
    };
    const [order] = (
      await call<{
        orders: { id: string; revision: number; partyId: string }[];
      }>("POST", "/orders", {
        companyId: "test-company",
        date,
        orders: [
          {
            partyId: "test-owner",
            deliveryLocationId: null,
            denier: "150/48",
            colorId: null,
            jobWorkerId: null,
            targetCones: 100,
            targetKg: null,
            notes: null,
          },
        ],
      })
    ).body.orders;
    if (!order) throw new Error("No order");
    return { call, order };
  }
  type Lot = { id: string; state: string; lotNo: string } & Record<
    "pendingCones" | "lostCones",
    number
  >;

  test("an undone return, a second count, and an edit after both", async () => {
    const { call, order } = await setUp();
    const save = (
      method: string,
      path: string,
      lot: object,
      revision: number | null,
    ) =>
      call<{ id: string }>(method, path, {
        revision,
        reason: "",
        fields: {
          companyId: "test-company",
          date,
          jobWorkerId: "test-worker",
          jobWorkerName: "Surat Dye Works",
          makeChallan: false,
          lots: [
            {
              key: "lot",
              denier: "150/48",
              allocations: [{ orderId: order.id }],
              boxes: [{ key: "box", cones: "20" }],
              ...lot,
            },
          ],
        },
      });
    const { id } = (await save("POST", "/job-work/records", {}, null)).body;
    const lot = async () => {
      const read = await call<{ lotStates: Lot[] }>(
        "GET",
        `/job-work/records/${id}?${firm}`,
      );
      const [state] = read.body.lotStates;
      if (!state) throw new Error("No lot");
      return state;
    };
    const own = await lot();
    const back = (cones: number, rest = "pending") =>
      call<{ return: { id: string } }>(
        "POST",
        `/job-work/lots/${own.id}/returns?${firm}`,
        { date, cones, rest },
      );
    await back(8);
    const second = (await back(7, "lost")).body.return.id;
    await call("DELETE", `/job-work/returns/${second}?${firm}`);
    expect(await lot()).toMatchObject({
      state: "partial",
      pendingCones: 12,
      lostCones: 0,
    });
    expect((await back(14)).status).toBe(201);
    expect((await back(1)).status).toBe(409);
    await call("DELETE", `/orders/${order.id}?${firm}&revision=1`);
    // Two more came back than were sent, and the order is gone.
    const kept = { id: own.id, lotNo: own.lotNo };
    const path = `/job-work/records/${id}`;
    expect((await save("PUT", path, kept, 1)).status).toBe(200);
  });

  test("a restored delivery challan counts for its order again", async () => {
    const { call, order } = await setUp();
    const challan = await call<{ id: string }>("POST", "/challans", {
      revision: null,
      reason: "",
      fields: {
        companyId: "test-company",
        challanType: "delivery",
        typeId: "delivery",
        date,
        partyId: "test-owner",
        partyName: "Shah Textiles",
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        remarks: "",
        rows: [
          {
            key: "row",
            boxNo: "",
            lotNo: "",
            denier: "150/48",
            colorId: null,
            colorLabel: "",
            bags: "",
            cones: "30",
            grossKg: "30",
            orderId: order.id,
          },
        ],
      },
    });
    const { id } = challan.body;
    const delivered = async () =>
      (
        await call<{ order: { progress: { deliveredCones: number } } }>(
          "GET",
          `/orders/${order.id}?${firm}`,
        )
      ).body.order.progress.deliveredCones;
    expect(await delivered()).toBe(30);
    await call("DELETE", `/challans/${id}?${firm}`, { revision: 1 });
    expect(await delivered()).toBe(0);
    await call("POST", `/recycle-bin/challan/${id}/restore?${firm}`);
    expect(await delivered()).toBe(30);
  });
});
