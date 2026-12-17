import { describe, expect, test } from "bun:test";
import {
  overviewLanePageSchema,
  overviewResponseSchema,
} from "@kataria-syntex/shared";
import { createDemoApi } from "./api.ts";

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
    expect(overview.summary.challansCount).toBeGreaterThanOrEqual(4);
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
});
