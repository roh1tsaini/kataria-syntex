import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import {
  overviewLanePageSchema,
  overviewResponseSchema,
} from "@kataria-syntex/shared";
import { app } from "../../src/server/index";
import { databaseEnv, headers, sessionReply } from "./session-fixture";

afterEach(() => mock.restore());

const company = "00000000-0000-4000-8000-000000000001";

function tidbResponse(fields: string[], rows: unknown[][]) {
  return Response.json(
    {
      rows: rows.map((row) =>
        row.map((val) => (val === null ? null : String(val))),
      ),
      types: fields.map((name, index) => {
        const sample = rows
          .map((row) => row[index])
          .find((value) => value !== null && value !== undefined);
        return {
          name,
          type:
            typeof sample === "number"
              ? Number.isInteger(sample)
                ? "INT"
                : "DOUBLE"
              : "VARCHAR",
        };
      }),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "overview-api-test-session" } },
  );
}

function fullAccessTransport(overrides: { packingCount?: number } = {}) {
  const queries: string[] = [];
  spyOn(globalThis, "fetch").mockImplementation((async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { query: string };
    const q = body.query;
    queries.push(q);
    if (q.includes("from `sessions`")) return sessionReply();
    if (q.includes("from `orders`")) {
      return q.includes("count(*)")
        ? tidbResponse(["count"], [[0]])
        : tidbResponse(["id"], []);
    }
    if (q.includes("from `job_workers`")) {
      return tidbResponse(["party_id", "alert_days"], []);
    }
    if (q.includes("WITH RECURSIVE box_indexes")) {
      const count = overrides.packingCount ?? 0;
      return tidbResponse(
        [
          "record_count",
          "total_boxes",
          "total_gross_kg",
          "total_less_kg",
          "total_net_kg",
          "total_cones",
          "reject_boxes",
          "reject_net_kg",
        ],
        [[count, count * 2, count * 10, 0, count * 10, 0, 0, 0]],
      );
    }
    if (
      q.includes("from `operation_records`") &&
      q.includes("inner join `packing_box_links`") &&
      q.includes("count(*)")
    ) {
      return tidbResponse(["boxes", "kg"], [[0, 0]]);
    }
    if (q.includes("from `operation_records`") && q.includes("count(*)")) {
      const packing = q.includes("'packing'");
      const count = packing ? (overrides.packingCount ?? 0) : 0;
      return tidbResponse(
        ["count", "boxesCount", "netKg"],
        [[count, packing ? count * 2 : 0, packing ? count * 10 : 0]],
      );
    }
    if (q.includes("from `operation_records`")) {
      return tidbResponse(["id"], []);
    }
    throw new Error(`Unexpected query: ${q}`);
  }) as typeof fetch);
  return queries;
}

describe("overview HTTP route", () => {
  test("rejects unknown legacy lanes like stock and job", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sessionReply(),
    );
    const res = await app.request(
      `/api/overview?company=${company}&lane=stock`,
      { headers },
      databaseEnv,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("returns every lane for any signed-in user", async () => {
    const queries = fullAccessTransport({ packingCount: 2 });
    const res = await app.request(
      `/api/overview?company=${company}`,
      { headers },
      databaseEnv,
    );
    expect(res.status).toBe(200);
    const parsed = overviewResponseSchema.parse(await res.json());
    expect(parsed.allowed).toEqual({
      orders: true,
      job_work: true,
      packing: true,
      challans: true,
    });
    expect(parsed.summary).toEqual({
      ordersCount: 0,
      jobWorkCount: 0,
      jobWorkPendingKg: 0,
      jobWorkOverdueCount: 0,
      packingCount: 2,
      packingBoxesCount: 4,
      packingNetKg: 20,
      packingAvailableBoxesCount: 0,
      packingAvailableNetKg: 0,
      challansCount: 0,
      challansNetKg: 0,
    });
    expect(parsed.orders?.items).toEqual([]);
    expect(parsed.job_work?.records).toEqual([]);
    expect(parsed.packing?.records).toEqual([]);
    expect(parsed.challans?.records).toEqual([]);
    expect(queries.some((q) => q.includes("from `orders`"))).toBe(true);
    const challanQueries = queries.filter((q) =>
      q.includes("`operation_records`.`kind` = 'challan'"),
    );
    expect(challanQueries.length).toBeGreaterThan(0);
    expect(challanQueries.every((q) => q.includes("= 'delivery'"))).toBe(true);
    const packingSummary = queries.find((q) =>
      q.includes("WITH RECURSIVE box_indexes"),
    );
    expect(packingSummary).toContain("$.boxes[");
    expect(packingSummary).not.toContain("$.totalBoxes");
    expect(packingSummary).not.toContain("$.totalNetKg");
    const allocationQueries = queries.filter((q) => q.includes("alloc_record"));
    expect(allocationQueries.length).toBeGreaterThan(0);
    expect(allocationQueries.every((q) => q.includes("<> 'custom'"))).toBe(
      true,
    );
  });

  test("lane queries are open for every signed-in user", async () => {
    fullAccessTransport({ packingCount: 3 });
    const packing = await app.request(
      `/api/overview?company=${company}&lane=packing`,
      { headers },
      databaseEnv,
    );
    expect(packing.status).toBe(200);
    expect(overviewLanePageSchema.parse(await packing.json())).toEqual({
      lane: "packing",
      count: 3,
      packing: {
        records: [],
        nextCursor: null,
        prevCursor: null,
      },
    });

    const orders = await app.request(
      `/api/overview?company=${company}&lane=orders`,
      { headers },
      databaseEnv,
    );
    expect(orders.status).toBe(200);
    expect(overviewLanePageSchema.parse(await orders.json())).toEqual({
      lane: "orders",
      count: 0,
      orders: {
        items: [],
        nextCursor: null,
        prevCursor: null,
      },
    });
  });
});
