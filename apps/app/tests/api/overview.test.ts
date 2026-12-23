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

function fullAccessTransport() {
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
    if (q.includes("from `operation_records`") && q.includes("count(*)")) {
      return tidbResponse(["count", "netKg"], [[0, 0]]);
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
    const queries = fullAccessTransport();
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
      challans: true,
    });
    expect(parsed.summary).toEqual({
      ordersCount: 0,
      jobWorkCount: 0,
      jobWorkPendingKg: 0,
      jobWorkOverdueCount: 0,
      challansCount: 0,
      challansNetKg: 0,
    });
    expect(parsed.orders?.items).toEqual([]);
    expect(parsed.job_work?.records).toEqual([]);
    expect(parsed.challans?.records).toEqual([]);
    expect(queries.some((q) => q.includes("from `orders`"))).toBe(true);
    const challanQueries = queries.filter((q) =>
      q.includes("`operation_records`.`kind` = 'challan'"),
    );
    expect(challanQueries.length).toBeGreaterThan(0);
    expect(challanQueries.every((q) => q.includes("= 'delivery'"))).toBe(true);
  });

  test("lane queries are open for every signed-in user", async () => {
    fullAccessTransport();
    const challans = await app.request(
      `/api/overview?company=${company}&lane=challans`,
      { headers },
      databaseEnv,
    );
    expect(challans.status).toBe(200);
    expect(overviewLanePageSchema.parse(await challans.json())).toEqual({
      lane: "challans",
      count: 0,
      challans: {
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
