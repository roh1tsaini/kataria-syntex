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
          orderType: null,
          deliveryLocationId: null,
          partyReference: `OV-BATCH-${index + 1}`,
          notes: null,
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
      packing: true,
      challans: true,
    });
    expect(overview.summary.ordersCount).toBe(32);
    expect(overview.summary.packingCount).toBe(1);
    expect(overview.summary.packingBoxesCount).toBe(1);
    expect(overview.summary.packingNetKg).toBe(10);
    expect(overview.summary.challansCount).toBe(0);
    expect(overview.orders?.items).toHaveLength(20);
    expect(overview.orders?.nextCursor).not.toBeNull();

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

    const searched = overviewResponseSchema.parse(
      await (
        await api.request("/api/overview?company=demo-company&q=OV-BATCH-30")
      ).json(),
    );
    expect(searched.summary.ordersCount).toBe(1);
    expect(searched.summary.packingCount).toBe(0);
  });
});
