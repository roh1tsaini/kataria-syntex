import { describe, expect, test } from "bun:test";
import {
  overviewLanePageSchema,
  overviewResponseSchema,
} from "@kataria-syntex/shared";
import { createDemoApi } from "./api.ts";
import { createDemoRecords } from "./content/records.ts";
import { createDemoJobWorkFlow } from "./job-work-flow.ts";
import { demoOperationRegisters } from "./operation-registers.ts";
import { demoOrdersApi } from "./orders.ts";
import { demoOverviewApi } from "./overview.ts";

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
            },
          ],
        }),
      });
      expect(res.status).toBe(201);
    }

    const overview = overviewResponseSchema.parse(
      await (await api.request("/api/overview?company=demo-company")).json(),
    );
    expect(overview.allowed).toEqual({
      orders: true,
      job_work: true,
      ready: true,
      challans: true,
    });
    expect(overview.summary.ordersCount).toBeGreaterThanOrEqual(30);
    expect(overview.summary.jobWorkCount).toBeGreaterThanOrEqual(1);
    expect(overview.summary.jobWorkPendingKg).toBeGreaterThan(0);
    expect(overview.summary.readyCount).toBeGreaterThanOrEqual(1);
    expect(overview.summary.challansCount).toBeGreaterThanOrEqual(2);
    expect(overview.summary.challansNetKg).toBeGreaterThan(0);
    expect(overview.orders?.items).toHaveLength(20);
    expect(overview.orders?.nextCursor).not.toBeNull();
    expect(overview.job_work?.items.length).toBeGreaterThan(0);
    expect(overview.job_work?.items.every((item) => item.needs.atWorker)).toBe(
      true,
    );
    expect(overview.ready?.items.length).toBeGreaterThan(0);
    expect(overview.ready?.items.every((item) => item.needs.ready)).toBe(true);

    const nextOrders = overviewLanePageSchema.parse(
      await (
        await api.request(
          `/api/overview?company=demo-company&lane=orders&cursor=${encodeURIComponent(JSON.stringify(overview.orders?.nextCursor))}`,
        )
      ).json(),
    );
    expect(nextOrders.lane).toBe("orders");
    expect(nextOrders.count).toBe(overview.summary.ordersCount ?? 0);
    expect(nextOrders.orders?.items.length).toBeGreaterThanOrEqual(10);
    expect(nextOrders.orders?.prevCursor?.edge).toBe("prev");

    const jobWorkLane = overviewLanePageSchema.parse(
      await (
        await api.request("/api/overview?company=demo-company&lane=job_work")
      ).json(),
    );
    expect(jobWorkLane.lane).toBe("job_work");
    expect(jobWorkLane.count).toBe(overview.summary.jobWorkCount ?? 0);
    expect(jobWorkLane.job_work?.items.length).toBeGreaterThan(0);

    const readyLane = overviewLanePageSchema.parse(
      await (
        await api.request("/api/overview?company=demo-company&lane=ready")
      ).json(),
    );
    expect(readyLane.lane).toBe("ready");
    expect(readyLane.count).toBe(overview.summary.readyCount ?? 0);
    expect(readyLane.ready?.items.length).toBeGreaterThan(0);

    const searched = overviewResponseSchema.parse(
      await (
        await api.request("/api/overview?company=demo-company&q=NO-MATCH-ZZZZZ")
      ).json(),
    );
    expect(searched.summary.ordersCount).toBe(0);
    expect(searched.summary.jobWorkCount).toBe(0);
    expect(searched.summary.readyCount).toBe(0);
  });

  test("challan drafts do not affect overview counts or lanes", async () => {
    const api = createDemoApi();
    const before = overviewResponseSchema.parse(
      await (await api.request("/api/overview?company=demo-company")).json(),
    );
    const draft = await api.request("/api/challans/drafts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fields: {
          companyId: "demo-company",
          challanType: "delivery",
          partyName: "Shah Textiles",
          orderId: "0a000000-0000-4000-8000-000000000001",
          date: new Date().toISOString().slice(0, 10),
          rows: [
            {
              key: "draft-row",
              lotNo: "DRAFT-OVERVIEW-LOT",
              denier: "150/48",
              grossKg: "5",
              lessKg: "0",
            },
          ],
        },
      }),
    });
    expect(draft.status).toBe(201);
    const after = overviewResponseSchema.parse(
      await (await api.request("/api/overview?company=demo-company")).json(),
    );
    expect(after.summary).toEqual(before.summary);
    expect(after.challans).toEqual(before.challans);
    const searched = overviewResponseSchema.parse(
      await (
        await api.request(
          "/api/overview?company=demo-company&q=DRAFT-OVERVIEW-LOT",
        )
      ).json(),
    );
    expect(searched.summary.challansCount).toBe(0);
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
        boxNo: "",
        lotNo: "OV-LEGACY-RETURN",
      })),
    } as unknown as typeof delivery.record;
    data.operationSeeds.push({ kind: "challan", record: legacyReturn });
    const operations = demoOperationRegisters(data);
    const orders = demoOrdersApi(data, operations);
    const flow = createDemoJobWorkFlow(data, () => ({
      allActiveOrders: orders.allActiveOrders,
      findOrder: orders.findOrder,
      syncOrderStatus: orders.syncOrderStatus,
    }));
    flow.seedFlowData();
    const overviewApp = demoOverviewApi({ data, operations, flow });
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

  test("overview order rows include progress and needs", async () => {
    const api = createDemoApi();
    const overview = overviewResponseSchema.parse(
      await (await api.request("/api/overview?company=demo-company")).json(),
    );
    const rows = overview.orders?.items ?? [];
    expect(rows.length).toBeGreaterThan(0);
    expect(
      rows.every((row) => row.progress !== undefined && row.needs.toSend),
    ).toBe(true);
  });
});
