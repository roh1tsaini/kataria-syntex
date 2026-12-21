import { describe, expect, test } from "bun:test";
import {
  overviewLanePageSchema,
  overviewResponseSchema,
} from "@kataria-syntex/shared";
import { createDemoApi } from "./api.ts";
import { createDemoRecords } from "./content/records.ts";
import { demoOperationRegisters } from "./operation-registers.ts";
import { demoOrdersApi } from "./orders.ts";
import { demoOverviewApi } from "./overview.ts";

const operationHeaders = () => ({
  "Content-Type": "application/json",
  "X-Operation-Id": crypto.randomUUID(),
  "X-Operation-Created-At": new Date().toISOString(),
});

describe("demo overview endpoint", () => {
  test("returns full-dataset aggregates, bounded initial batches, and bidirectional lane pagination with server search", async () => {
    const api = createDemoApi();
    const baseDate = new Date().toISOString().slice(0, 10);
    for (let index = 0; index < 30; index += 1) {
      const res = await api.request("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Operation-Id": crypto.randomUUID(),
          "X-Operation-Created-At": new Date().toISOString(),
        },
        body: JSON.stringify({
          companyId: "demo-company",
          partyId: "demo-owner",
          date: baseDate,
          dueDate: null,
          deliveryLocationId: null,
          notes: `OV-BATCH-${index + 1}`,
          lines: [
            {
              denier: "150/48",
              colorId: null,
              targetKg: 50 + index,
              targetCones: null,
              notes: null,
            },
          ],
        }),
      });
      expect(res.status).toBe(201);
    }

    const packingRes = await api.request("/api/packing", {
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
          companyId: "demo-company",
          date: baseDate,
          lotNo: "OV-PACK-LOT",
          colorId: null,
          colorLabel: "Sky",
          denier: "150D/48",
          tubeTareId: null,
          tubeTareLabel: "",
          tubeGrams: 0,
          boxTareId: null,
          boxTareLabel: "",
          boxGrams: 0,
          remarks: "",
          boxes: [
            {
              key: crypto.randomUUID(),
              boxNo: "B1",
              unit: "kg",
              gross: "10",
              cones: "10",
              manualLess: false,
              less: "",
              isReject: false,
              rejectNote: "",
            },
          ],
        },
      }),
    });
    expect(packingRes.status).toBe(201);

    const overview = overviewResponseSchema.parse(
      await (await api.request("/api/overview?company=demo-company")).json(),
    );
    expect(overview.allowed).toEqual({
      orders: true,
      job_work: true,
      packing: true,
      challans: true,
    });
    expect(overview.summary.ordersCount).toBe(32);
    expect(overview.summary.jobWorkCount).toBeGreaterThanOrEqual(2);
    expect(overview.summary.jobWorkPendingKg).toBeGreaterThan(0);
    expect(overview.summary.jobWorkOverdueCount).toBeGreaterThanOrEqual(1);
    expect(overview.summary.packingCount).toBeGreaterThanOrEqual(1);
    expect(overview.summary.packingBoxesCount).toBeGreaterThanOrEqual(1);
    expect(overview.summary.packingNetKg).toBeGreaterThanOrEqual(10);
    expect(overview.summary.packingAvailableBoxesCount).toBeGreaterThanOrEqual(
      1,
    );
    expect(overview.summary.packingAvailableNetKg).toBeGreaterThanOrEqual(10);
    expect(overview.summary.challansCount).toBeGreaterThanOrEqual(2);
    expect(overview.summary.challansNetKg).toBeGreaterThan(0);
    expect(overview.orders?.items).toHaveLength(20);
    expect(overview.orders?.nextCursor).not.toBeNull();
    expect(overview.job_work?.records.length).toBeGreaterThan(0);
    expect(
      overview.job_work?.records.every(
        (record) => record.pendingStatus !== "completed",
      ),
    ).toBe(true);
    expect(
      overview.packing?.records.every(
        (record) => (record.availableBoxes ?? 0) > 0,
      ),
    ).toBe(true);

    const nextOrders = overviewLanePageSchema.parse(
      await (
        await api.request(
          `/api/overview?company=demo-company&lane=orders&cursor=${encodeURIComponent(JSON.stringify(overview.orders?.nextCursor))}`,
        )
      ).json(),
    );
    expect(nextOrders.lane).toBe("orders");
    expect(nextOrders.count).toBe(32);
    expect(nextOrders.orders?.items).toHaveLength(12);
    expect(nextOrders.orders?.prevCursor?.edge).toBe("prev");

    const jobWorkLane = overviewLanePageSchema.parse(
      await (
        await api.request("/api/overview?company=demo-company&lane=job_work")
      ).json(),
    );
    expect(jobWorkLane.lane).toBe("job_work");
    expect(jobWorkLane.count).toBe(overview.summary.jobWorkCount ?? 0);
    expect(jobWorkLane.job_work?.records.length).toBeGreaterThan(0);

    const searched = overviewResponseSchema.parse(
      await (
        await api.request("/api/overview?company=demo-company&q=OV-BATCH-30")
      ).json(),
    );
    expect(searched.summary.ordersCount).toBe(1);
    expect(searched.summary.packingCount).toBe(0);
  });

  test("counts good boxes and net kg only in the overview packing summary", async () => {
    const api = createDemoApi();
    const baseDate = new Date().toISOString().slice(0, 10);
    const packingRes = await api.request("/api/packing", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: "demo-company",
          date: baseDate,
          lotNo: "OV-GOOD-ONLY",
          colorId: null,
          colorLabel: "",
          denier: "150/48",
          customerId: "demo-owner",
          customerName: "Shah Textiles",
          orderId: null,
          orderNo: "",
          sourceReceiveId: null,
          sourceReceiveNo: "",
          tubeTareId: null,
          tubeTareLabel: "",
          tubeGrams: 0,
          boxTareId: null,
          boxTareLabel: "",
          boxGrams: 0,
          remarks: "",
          boxes: [
            {
              key: crypto.randomUUID(),
              boxNo: "OV-GOOD-BOX",
              unit: "kg",
              gross: "10",
              cones: "5",
              manualLess: false,
              less: "",
              isReject: false,
              rejectNote: "",
            },
            {
              key: crypto.randomUUID(),
              boxNo: "OV-REJECT-BOX",
              unit: "kg",
              gross: "4",
              cones: "2",
              manualLess: true,
              less: "1",
              isReject: true,
              rejectNote: "Off shade",
            },
          ],
        },
      }),
    });
    expect(packingRes.status).toBe(201);
    const overview = overviewResponseSchema.parse(
      await (
        await api.request("/api/overview?company=demo-company&q=OV-GOOD-ONLY")
      ).json(),
    );
    expect(overview.summary.packingCount).toBe(1);
    expect(overview.summary.packingBoxesCount).toBe(1);
    expect(overview.summary.packingNetKg).toBe(10);
    expect(overview.summary.packingAvailableBoxesCount).toBe(1);
    expect(overview.summary.packingAvailableNetKg).toBe(10);
  });

  test("excludes custom and legacy non-delivery challans from overview aggregates", async () => {
    const data = createDemoRecords();
    const delivery = data.operationSeeds.find(
      (seed) =>
        seed.kind === "challan" && seed.record.challanType === "delivery",
    );
    if (!delivery || delivery.kind !== "challan") {
      throw new Error("Missing delivery challan sample");
    }
    const legacyReturn = {
      ...delivery.record,
      id: crypto.randomUUID(),
      challanNo: "RT1-1",
      seriesCode: "RT1",
      challanType: "return",
      rows: delivery.record.rows.map((row) => ({
        ...row,
        key: crypto.randomUUID(),
        sourceBatchId: null,
        boxNo: "",
        lotNo: "OV-LEGACY-RETURN",
      })),
    } as unknown as typeof delivery.record;
    data.operationSeeds.push({ kind: "challan", record: legacyReturn });
    const operations = demoOperationRegisters(data);
    const orders = demoOrdersApi(data, operations);
    const overviewApp = demoOverviewApi({ data, orders, operations });
    const filtered = overviewResponseSchema.parse(
      await (
        await overviewApp.request("/?company=demo-company&q=OV-LEGACY-RETURN")
      ).json(),
    );
    expect(filtered.summary.challansCount).toBe(0);
    expect(filtered.summary.challansNetKg).toBe(0);
    const all = overviewResponseSchema.parse(
      await (await overviewApp.request("/?company=demo-company")).json(),
    );
    // Two seeded delivery challans; the seeded custom and legacy return are out.
    expect(all.summary.challansCount).toBe(2);
  });

  test("overview orders include hydrated progress", async () => {
    const api = createDemoApi();
    const overview = overviewResponseSchema.parse(
      await (await api.request("/api/overview?company=demo-company")).json(),
    );
    const orders = overview.orders?.items ?? [];
    expect(orders.length).toBeGreaterThan(0);
    expect(orders.every((order) => order.progress !== undefined)).toBe(true);
    const first = orders[0];
    if (!first) throw new Error("Missing overview order");
    const detail = (await (
      await api.request(`/api/orders/${first.id}?company=demo-company`)
    ).json()) as { order: { progress: typeof first.progress } };
    expect(first.progress).toEqual(detail.order.progress);
    expect(first.progress?.orderedKg).toBeGreaterThan(0);
  });
});
