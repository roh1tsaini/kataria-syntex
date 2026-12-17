import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { overviewCriteriaSchema } from "@kataria-syntex/shared/overview";
import {
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
import { AuthorizationError } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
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
      const isAvailableSummary =
        isOpSummary && queryText.includes("inner join `packing_box_links`");
      const isSimpleCount = queryText.includes("count(*)") && !isOpSummary;
      const fields = isAvailableSummary
        ? ["available_boxes", "available_kg"]
        : isOpSummary
          ? ["count", "boxesCount", "netKg"]
          : isSimpleCount
            ? ["count"]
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

const timestamp = "2026-12-01T00:00:00.000Z";

function sendFixture(
  id: string,
  overrides: Record<string, unknown> = {},
): SqlRecord {
  const record = jobWorkSendRecordSchema.parse({
    companyId: "c1",
    date: "2026-12-01",
    jobWorkerId: "worker-1",
    jobWorkerName: "Shree Dyers",
    rows: [
      {
        key: "row-1",
        sourceBatchId: null,
        boxNo: "B-1",
        lotNo: "L1",
        denier: "100D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "10",
        grossKg: "20",
        lessKg: "0",
      },
    ],
    id,
    revision: 1,
    updatedAt: timestamp,
    sendNo: `JW-${id}`,
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 10,
    totalGrossKg: 20,
    totalLessKg: 0,
    totalNetKg: 20,
    ...overrides,
  });
  return {
    id: record.id,
    kind: "job_work_send",
    company_id: "c1",
    date: record.date,
    data: JSON.stringify(record),
    updated_at: timestamp,
    deleted_at: null,
  };
}

function receiveFixture(
  id: string,
  sendIds: string[],
  overrides: Record<string, unknown> = {},
): SqlRecord {
  const record = jobWorkReceiveRecordSchema.parse({
    companyId: "c1",
    date: "2026-12-02",
    jobWorkerId: "worker-1",
    jobWorkerName: "Shree Dyers",
    sendLinks: sendIds.map((sendId) => ({ sendId })),
    rows: [
      {
        key: "row-1",
        unit: "kg",
        boxNo: "B-2",
        lotNo: "L1",
        denier: "100D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "10",
        gross: "20",
        manualLess: false,
        less: "",
        isReject: false,
        rejectNote: "",
      },
    ],
    id,
    revision: 1,
    updatedAt: timestamp,
    receiveNo: `JWR-${id}`,
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 10,
    totalGoodKg: 20,
    totalRejectKg: 0,
    totalGrossKg: 20,
    totalLessKg: 0,
    totalNetKg: 20,
    ...overrides,
  });
  return {
    id: record.id,
    kind: "job_work_receive",
    company_id: "c1",
    date: record.date,
    data: JSON.stringify(record),
    updated_at: timestamp,
    deleted_at: null,
  };
}

/** Distinguishes the job-work lane reads from the packing and challan lanes. */
function jobWorkLaneHandler(
  sends: SqlRecord[],
  receives: SqlRecord[],
  extra?: (query: string) => SqlRecord[] | undefined,
) {
  return (query: string): SqlRecord[] => {
    // Full-row send read: the select lists every operation_records column.
    if (
      query.includes("`operation_records`.`kind` = 'job_work_send'") &&
      query.startsWith("select `id`") &&
      !query.includes("count(*)")
    )
      return sends;
    // Receive read for the split: selects only the data payload.
    if (
      query.includes("`operation_records`.`kind` = 'job_work_receive'") &&
      query.startsWith("select `data`") &&
      !query.includes("count(*)") &&
      !query.includes("packing_box_links")
    )
      return receives.map((r) => ({ data: r.data }));
    if (query.includes("from `job_workers`"))
      return [{ party_id: "worker-1", alert_days: 7 }];
    if (extra) {
      const rows = extra(query);
      if (rows) return rows;
    }
    throw new Error(`Unexpected query: ${query}`);
  };
}

describe("readOverview", () => {
  test("executes zero unauthorized SQL queries for staff limited to packing.manage", async () => {
    const scope = "s".repeat(43);
    const auth: AuthContext = {
      userId: "user-1",
      sessionId: "sess-1",
      deviceId: "dev-1",
      role: "staff",
      permissionVersion: 1,
      workRoleId: "role-1",
      workRoleVersion: 1,
      workPermissions: ["packing.manage"],
    };
    const { db, queries } = makeMockDb((query) => {
      if (
        query.includes("from `orders`") ||
        query.includes("`operation_records`.`kind` = 'challan'")
      )
        throw new Error(`Unauthorized query executed: ${query}`);
      if (
        query.includes("from `operation_records`") &&
        query.includes("count(*)")
      )
        return [{ count: 0, boxesCount: 0, netKg: 0 }];
      if (query.includes("from `operation_records`")) return [];
      throw new Error(`Unexpected query: ${query}`);
    });

    const result = await readOverview(
      db,
      auth,
      overviewCriteriaSchema.parse({ company: "c1", q: "surat" }),
      scope,
    );
    expect("allowed" in result && result.allowed).toEqual({
      orders: false,
      job_work: false,
      packing: true,
      challans: false,
    });
    expect("orders" in result && result.orders).toBeNull();
    expect("challans" in result && result.challans).toBeNull();
    expect(queries.some((q) => q.includes("from `orders`"))).toBe(false);
    expect(queries.some((q) => q.includes("limit 21"))).toBe(true);

    await expect(
      readOverview(
        db,
        auth,
        overviewCriteriaSchema.parse({ company: "c1", lane: "orders" }),
        scope,
      ),
    ).rejects.toThrow(AuthorizationError);
  });

  test("the job work lane counts only sends still pending after the exact receive split", async () => {
    const scope = "s".repeat(43);
    const auth: AuthContext = {
      userId: "user-1",
      sessionId: "sess-1",
      deviceId: "dev-1",
      role: "staff",
      permissionVersion: 1,
      workRoleId: "role-1",
      workRoleVersion: 1,
      workPermissions: ["job_work.manage"],
    };
    // Two sends share one receive of 20 kg. The split credits the first send
    // whole and leaves the second pending, so only one send counts.
    const sends = [
      sendFixture("send-1", { date: "2099-12-01" }),
      sendFixture("send-2", { date: "2099-12-03" }),
    ];
    const receives = [receiveFixture("recv-1", ["send-1", "send-2"])];
    const { db } = makeMockDb(jobWorkLaneHandler(sends, receives));

    const result = await readOverview(
      db,
      auth,
      overviewCriteriaSchema.parse({ company: "c1", lane: "job_work" }),
      scope,
    );
    expect(result).toMatchObject({
      lane: "job_work",
      count: 1,
      job_work: {
        records: [
          expect.objectContaining({
            id: "send-2",
            pendingStatus: "open",
            pendingKg: 20,
          }),
        ],
        nextCursor: null,
        prevCursor: null,
      },
    });
  });

  test("a receive shared by two sends is never credited whole to both", async () => {
    const scope = "s".repeat(43);
    const auth: AuthContext = {
      userId: "user-1",
      sessionId: "sess-1",
      deviceId: "dev-1",
      role: "staff",
      permissionVersion: 1,
      workRoleId: "role-1",
      workRoleVersion: 1,
      workPermissions: ["job_work.manage"],
    };
    // One receive of 20 kg links two sends of 20 kg each. The split gives the
    // first send 20 kg (completed) and the second 0 kg (still open).
    const sends = [
      sendFixture("send-a", { date: "2099-12-01" }),
      sendFixture("send-b", { date: "2099-12-02" }),
    ];
    const receives = [receiveFixture("recv-shared", ["send-a", "send-b"])];
    const { db } = makeMockDb(jobWorkLaneHandler(sends, receives));

    const result = await readOverview(
      db,
      auth,
      overviewCriteriaSchema.parse({ company: "c1", lane: "job_work" }),
      scope,
    );
    // Only send-b is still pending; send-a absorbed the whole receive.
    expect(result).toMatchObject({
      lane: "job_work",
      count: 1,
      job_work: {
        records: [expect.objectContaining({ id: "send-b" })],
      },
    });
  });

  test("the home response fills the job work summary beside stock lanes", async () => {
    const scope = "s".repeat(43);
    const auth: AuthContext = {
      userId: "user-1",
      sessionId: "sess-1",
      deviceId: "dev-1",
      role: "staff",
      permissionVersion: 1,
      workRoleId: "role-1",
      workRoleVersion: 1,
      workPermissions: ["job_work.manage", "stock.view"],
    };
    const sends = [
      sendFixture("send-1", { date: "2026-12-01" }),
      sendFixture("send-2", { date: "2099-12-03" }),
    ];
    // Receive fully covers send-1 only; send-2 stays pending at 20 kg.
    const receives = [receiveFixture("recv-1", ["send-1"])];
    const { db } = makeMockDb(
      jobWorkLaneHandler(sends, receives, (query) => {
        if (query.includes("count(*)")) {
          if (query.includes("inner join `packing_box_links`"))
            return [{ availableBoxes: 4, availableKg: 30.5 }];
          if (query.includes("`operation_records`.`kind` = 'packing'"))
            return [{ count: 2, boxesCount: 5, netKg: 42.5 }];
          if (query.includes("`operation_records`.`kind` = 'challan'"))
            return [{ count: 1, boxesCount: 0, netKg: 18.25 }];
        }
        if (
          query.includes("from `operation_records`") &&
          !query.includes("`operation_records`.`kind` = 'job_work_send'") &&
          !query.includes("`operation_records`.`kind` = 'job_work_receive'")
        )
          return [];
        return undefined;
      }),
    );

    const result = await readOverview(
      db,
      auth,
      overviewCriteriaSchema.parse({ company: "c1" }),
      scope,
    );
    expect(result).toMatchObject({
      allowed: {
        orders: false,
        job_work: true,
        packing: true,
        challans: true,
      },
      summary: {
        ordersCount: null,
        jobWorkCount: 1,
        jobWorkPendingKg: 20,
        jobWorkOverdueCount: 0,
        packingCount: 2,
        packingBoxesCount: 5,
        packingNetKg: 42.5,
        packingAvailableBoxesCount: 4,
        packingAvailableNetKg: 30.5,
        challansCount: 1,
        challansNetKg: 18.25,
      },
    });
  });
});
