import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  overviewCriteriaSchema,
  overviewLanePageSchema,
  overviewResponseSchema,
} from "@kataria-syntex/shared/overview";
import { readOverview } from "./overview";

type SqlRecord = Record<string, string | number | null>;

function makeMockDb(handler: (query: string) => SqlRecord[]) {
  const queries: string[] = [];
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const body: unknown = JSON.parse(String(init?.body ?? "{}"));
      if (
        !body ||
        typeof body !== "object" ||
        !("query" in body) ||
        typeof body.query !== "string"
      )
        throw new Error("invalid_test_request");
      const queryText = body.query;
      queries.push(queryText);
      const rows = handler(queryText);
      const rawSelect =
        /^select (?:distinct )?(.+?) from /is.exec(queryText)?.[1] ?? "";
      const fieldList: string[] = [];
      let depth = 0;
      let start = 0;
      for (let i = 0; i < rawSelect.length; i++) {
        if (rawSelect[i] === "(") depth++;
        else if (rawSelect[i] === ")") depth--;
        else if (depth === 0 && rawSelect.startsWith(", ", i)) {
          fieldList.push(rawSelect.slice(start, i));
          start = i + 2;
        }
      }
      fieldList.push(rawSelect.slice(start));
      const isOpSummary =
        queryText.includes("from `operation_records`") &&
        queryText.includes("count(*)");
      const isLineSummary =
        queryText.includes("from `order_lines`") &&
        queryText.includes("count(*)");
      const isLineRows =
        queryText.includes("from `order_lines`") &&
        !queryText.includes("count(*)");
      const lineRowKeys = [
        "lineId",
        "orderId",
        "orderNumber",
        "date",
        "dueDate",
        "partyId",
        "partyName",
        "deliveryLocationId",
        "deliveryLocationAddress",
        "position",
        "denier",
        "colorId",
        "colorName",
        "jobWorkerId",
        "jobWorkerName",
        "status",
        "targetCones",
        "targetKg",
        "sentCones",
        "sentKg",
        "toSendCones",
        "toSendKg",
        "pendingCones",
        "pendingKg",
        "goodCones",
        "goodKg",
        "readyCones",
        "readyKg",
        "rejectedCones",
        "rejectedOpenCones",
        "lostCones",
        "lostKg",
        "deliveredCones",
        "deliveredKg",
        "counted",
        "hasReturn",
        "hasOpenLot",
      ];
      const fields = isOpSummary
        ? ["count", "netKg"]
        : isLineSummary
          ? ["count", "pendingKg"]
          : isLineRows
            ? lineRowKeys
            : fieldList.map(
                (field) =>
                  [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field.trim(),
              );
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((field) => {
              const camel = field.replace(/_([a-z])/g, (_, ch: string) =>
                ch.toUpperCase(),
              );
              const value =
                row[field] ??
                row[camel] ??
                (fields.length === 1 ? Object.values(row)[0] : undefined);
              return value === undefined || value === null
                ? null
                : String(value);
            }),
          ),
          types: fields.map((name) => {
            const camel = name.replace(/_([a-z])/g, (_, ch: string) =>
              ch.toUpperCase(),
            );
            const sample = rows[0]?.[name] ?? rows[0]?.[camel];
            return {
              name,
              type: typeof sample === "number" ? "DOUBLE" : "VARCHAR",
            };
          }),
          rowsAffected: 0,
        },
        { headers: { "TiDB-Session": "overview-test-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

function orderRowFixture(
  lineId: string,
  overrides: Partial<SqlRecord> = {},
): SqlRecord {
  return {
    lineId,
    orderId: "ord-1",
    orderNumber: 1,
    date: "2026-12-10",
    dueDate: "2026-12-20",
    partyId: "party-1",
    partyName: "Shah Textiles",
    deliveryLocationId: null,
    deliveryLocationAddress: null,
    position: 0,
    denier: "150/48",
    colorId: "col-1",
    colorName: "Maroon 8016",
    jobWorkerId: "worker-1",
    jobWorkerName: "Surat Dye Works",
    status: "open",
    targetCones: 100,
    targetKg: 100,
    sentCones: 60,
    sentKg: 60,
    toSendCones: 40,
    toSendKg: 40,
    pendingCones: 20,
    pendingKg: 20,
    goodCones: 40,
    goodKg: 40,
    readyCones: 40,
    readyKg: 40,
    rejectedCones: 0,
    rejectedOpenCones: 0,
    lostCones: 0,
    lostKg: 0,
    deliveredCones: 0,
    deliveredKg: 0,
    counted: 1,
    hasReturn: 1,
    hasOpenLot: 1,
    ...overrides,
  };
}

describe("readOverview", () => {
  test("reads orders, job_work and ready lanes from order_line_progress in SQL", async () => {
    const scope = "s".repeat(43);
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("from `order_lines`")) {
        if (query.includes("count(*)")) {
          if (query.includes("`need_to_send` = 1"))
            return [{ count: 2, pendingKg: 0 }];
          if (query.includes("`need_at_worker` = 1"))
            return [{ count: 1, pendingKg: 20.5 }];
          if (query.includes("`need_ready` = 1"))
            return [{ count: 1, pendingKg: 0 }];
        }
        if (query.includes("`need_to_send` = 1")) {
          return [
            orderRowFixture("line-1"),
            orderRowFixture("line-2", { date: "2026-12-09" }),
          ];
        }
        if (query.includes("`need_at_worker` = 1")) {
          return [orderRowFixture("line-jw", { pendingKg: 20.5 })];
        }
        if (query.includes("`need_ready` = 1")) {
          return [orderRowFixture("line-ready", { readyCones: 40 })];
        }
      }
      if (query.includes("from `operation_records`")) {
        if (query.includes("count(*)")) return [{ count: 0, netKg: 0 }];
        return [];
      }
      throw new Error(`Unexpected query: ${query}`);
    });

    const result = overviewResponseSchema.parse(
      await readOverview(
        db,
        overviewCriteriaSchema.parse({ company: "c1" }),
        scope,
      ),
    );
    expect(result.allowed).toEqual({
      orders: true,
      job_work: true,
      ready: true,
      challans: true,
    });
    expect(result.summary).toEqual({
      ordersCount: 2,
      jobWorkCount: 1,
      jobWorkPendingKg: 20.5,
      readyCount: 1,
      challansCount: 0,
      challansNetKg: 0,
    });
    expect(result.orders?.items.map((r) => r.id)).toEqual(["line-1", "line-2"]);
    expect(result.job_work?.items.map((r) => r.id)).toEqual(["line-jw"]);
    expect(result.ready?.items.map((r) => r.id)).toEqual(["line-ready"]);
    expect(queries.some((q) => q.includes("`order_line_progress`"))).toBe(true);
    expect(queries.every((q) => !q.includes("job_work_send"))).toBe(true);
  });

  test("single-lane request queries only that lane", async () => {
    const scope = "s".repeat(43);
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("from `order_lines`")) {
        if (query.includes("count(*)")) return [{ count: 1, pendingKg: 0 }];
        return [orderRowFixture("line-ready", { readyCones: 35 })];
      }
      throw new Error(`Unexpected query: ${query}`);
    });

    const page = overviewLanePageSchema.parse(
      await readOverview(
        db,
        overviewCriteriaSchema.parse({ company: "c1", lane: "ready" }),
        scope,
      ),
    );
    expect(page.lane).toBe("ready");
    expect(page.count).toBe(1);
    expect(page.ready?.items.map((r) => r.id)).toEqual(["line-ready"]);
    expect(queries).toHaveLength(2);
    expect(queries.every((q) => q.includes("`need_ready` = 1"))).toBe(true);
  });
});
