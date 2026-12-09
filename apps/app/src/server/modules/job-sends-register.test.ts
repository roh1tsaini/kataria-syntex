import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  jobSendListCriteriaSchema,
  jobSendRecordSchema,
} from "@kataria-syntex/shared/job-work";
import type { JobSend } from "@kataria-syntex/shared/job-work";
import { hasAvailableJobStock, listJobSendsRegister } from "./job-work";

type SqlRecord = Record<string, string | number | null>;

function makeSend(index: number): JobSend {
  return jobSendRecordSchema.parse({
    id: `send-${String(index).padStart(3, "0")}`,
    companyId: "c1",
    number: `JW1-${index}`,
    date: `2026-11-${String(((index - 1) % 28) + 1).padStart(2, "0")}`,
    workerId: index % 2 === 0 ? "w1" : "w2",
    workerName: index % 2 === 0 ? "Ramesh Dying" : "Anil Process",
    workerAddress: null,
    workerGstin: null,
    companyName: "Kataria Syntex",
    companyAddress: null,
    companyGstin: null,
    companyPan: null,
    companyMobile: null,
    companyTerms: null,
    ownerId: "c1",
    ownerType: "company",
    ownerName: "Kataria Syntex",
    sourceBatchId: "batch-1",
    lotNo: `KS-${1000 + index}`,
    denier: "150/48",
    material: "raw",
    grossKg: 50 + index,
    lessKg: 0,
    netKg: 50 + index,
    allMaterialMoved: false,
    bags: 1,
    cones: 12,
    capacityCones: 24,
    alertDays: 7,
    tubeTare: null,
    bagTare: null,
    manualLess: true,
    remarks: null,
    byName: "Staff",
    createdAt: `2026-11-26T10:00:${String(index % 60).padStart(2, "0")}.000Z`,
    rows: [{ id: `row-${index}`, colorId: null, colorName: null, cones: 12 }],
  });
}

function splitSelectFields(query: string): string[] {
  const rawSelect = /^select (?:distinct )?(.+?) from /is.exec(query)?.[1];
  if (!rawSelect) return [];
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
  return fieldList.map((field, index) => {
    const alias = [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1];
    return index === 1 && !/^\s*`[^`]+`\.`[^`]+`\s*$/.test(field)
      ? "cursorValue"
      : (alias ?? field.trim());
  });
}

function makeMockDb(handler: (query: string, args: unknown) => SqlRecord[]) {
  const queries: { query: string; args: unknown }[] = [];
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
      const query = body.query;
      const args =
        "args" in body ? body.args : "params" in body ? body.params : undefined;
      queries.push({ query, args });
      const rows = handler(query, args);
      const fields = splitSelectFields(query);
      return Response.json(
        {
          rows: rows.map((row) =>
            query.includes("count(case")
              ? [
                  row.count,
                  row.openCount,
                  row.closedCount,
                  row.knownPendingKg,
                  row.unweighedPending,
                  row.openWorkers,
                ].map((v) => (v === undefined || v === null ? null : String(v)))
              : query.includes("count(*)")
                ? [row.total].map((v) =>
                    v === undefined || v === null ? null : String(v),
                  )
                : query.includes("select distinct")
                  ? [row.id, row.name].map((v) =>
                      v === undefined || v === null ? null : String(v),
                    )
                  : fields.map((field) => {
                      const camel = field.replace(
                        /_([a-z])/g,
                        (_, ch: string) => ch.toUpperCase(),
                      );
                      const value =
                        row[field] ??
                        row[camel] ??
                        (fields.length === 1
                          ? Object.values(row)[0]
                          : undefined);
                      return value === undefined || value === null
                        ? null
                        : String(value);
                    }),
          ),
          types: (query.includes("count(case")
            ? [
                "count",
                "openCount",
                "closedCount",
                "knownPendingKg",
                "unweighedPending",
                "openWorkers",
              ]
            : query.includes("count(*)")
              ? ["total"]
              : query.includes("select distinct")
                ? ["id", "name"]
                : fields
          ).map((name) => {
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
        { headers: { "TiDB-Session": "job-sends-test-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

describe("listJobSendsRegister", () => {
  test("queries keyset page, aggregates, facets, and bidirectional cursors without full-list fetch", async () => {
    const scope = "s".repeat(43);
    const records = Array.from({ length: 51 }, (_, idx) => makeSend(idx + 1));
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("limit 51") && query.includes("from `job_sends`")) {
        return records.map((send) => ({
          data: JSON.stringify(send),
          cursorValue: (send.netKg ?? 0) * 1000,
        }));
      }
      if (query.includes("count(*)") && query.includes("from `job_sends`")) {
        return [
          {
            total: 120,
            count: 65,
            openCount: 40,
            closedCount: 25,
            knownPendingKg: 312.5,
            unweighedPending: 2,
            openWorkers: 3,
          },
        ];
      }
      if (
        query.includes("select distinct") &&
        query.includes("from `job_sends`")
      ) {
        return [
          { id: "w2", name: "Anil Process" },
          { id: "w1", name: "Ramesh Dying" },
        ];
      }
      if (query.includes("from `batches`")) {
        return [
          {
            id: "batch-1",
            companyId: "c1",
            holderType: "factory",
            holderId: "c1",
            stage: "raw",
            ownerType: "company",
            ownerId: "c1",
            lotNo: "KS-1001",
            denier: "150/48",
            receiptKg: 400,
            allocatedKg: 100,
            allMaterialMoved: 0,
            quantityReviewRequired: 0,
            stockRevision: 1,
            createdAt: "2026-11-01T00:00:00.000Z",
            deletedAt: null,
          },
        ];
      }
      if (query.includes("from `raw_stock_evidence`")) return [];
      // No projection rows: every send on the page reads as a fresh,
      // open balance, which is what the page response must carry.
      if (query.includes("from `worker_send_balances`")) return [];
      throw new Error(`Unexpected query: ${query}`);
    });

    const page1 = await listJobSendsRegister(
      db,
      jobSendListCriteriaSchema.parse({
        company: "c1",
        sort: "pendingKg",
        direction: "asc",
        q: "KS-100",
        status: "pending",
      }),
      scope,
    );
    expect(page1.sends).toHaveLength(50);
    expect(page1.prevCursor).toBeNull();
    expect(page1.nextCursor).not.toBeNull();
    expect(page1.nextCursor?.edge).toBeUndefined();
    expect(page1.summary).toEqual({
      total: 120,
      count: 65,
      openCount: 40,
      closedCount: 25,
      knownPendingKg: 312.5,
      unweighedPending: 2,
      openWorkers: 3,
      hasAvailableStock: true,
    });
    expect(page1.workers).toEqual([
      { id: "w2", name: "Anil Process" },
      { id: "w1", name: "Ramesh Dying" },
    ]);
    const firstSendId = records[0]?.id ?? "";
    expect(Object.keys(page1.balances)).toHaveLength(50);
    expect(page1.balances[firstSendId]).toMatchObject({
      sendId: firstSendId,
      revision: 0,
      quantities: { closed: false },
    });

    const mainQuery = queries.find(
      ({ query }) =>
        query.includes("limit 51") && query.includes("from `job_sends`"),
    );
    expect(mainQuery?.query).toContain("limit 51");
    expect(mainQuery?.query).toContain(
      "`worker_send_balances`.`closed_at` is null",
    );
    expect(mainQuery?.query).toContain("json_extract");

    // The summary splits into a company total and a matching aggregate
    // with the search and status predicate in WHERE, not in a CASE gate.
    const aggregateQueries = queries.filter(
      ({ query }) =>
        query.includes("count(*)") && query.includes("from `job_sends`"),
    );
    expect(aggregateQueries).toHaveLength(2);
    const totalQuery = aggregateQueries.find(({ query }) =>
      /^select count\(\*\) from/is.test(query),
    );
    const matchedQuery = aggregateQueries.find(
      ({ query }) => query !== totalQuery?.query,
    );
    const whereOf = (query: string) =>
      query.slice(query.lastIndexOf(" where "));
    expect(whereOf(totalQuery?.query ?? "")).not.toContain("instr");
    expect(whereOf(matchedQuery?.query ?? "")).toContain("instr");
    expect(whereOf(matchedQuery?.query ?? "")).toContain(
      "`worker_send_balances`.`closed_at` is null",
    );
    expect(matchedQuery?.query.split(" from ")[0]).not.toContain("instr");

    const reverse = await listJobSendsRegister(
      db,
      jobSendListCriteriaSchema.parse({
        company: "c1",
        sort: "pendingKg",
        direction: "asc",
      }),
      scope,
      { ...page1.nextCursor!, edge: "prev" },
    );
    expect(reverse.sends).toHaveLength(50);
    expect(reverse.sends[0]?.id).toBe(records[49]?.id);
    expect(reverse.workers).toBeUndefined();
    expect(reverse.prevCursor?.edge).toBe("prev");
  });

  test("hasAvailableJobStock stops loading checks at the first available batch", async () => {
    const batchRow = (index: number, moved: boolean) => ({
      id: `batch-${index}`,
      kg: 400,
      allocatedKg: 100,
      stockRevision: 1,
      quantityReviewRequired: 0,
      allMaterialMoved: moved ? 1 : 0,
    });
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("from `batches`")) {
        return [
          ...Array.from({ length: 200 }, (_, index) => batchRow(index, true)),
          batchRow(200, false),
          ...Array.from({ length: 50 }, (_, index) =>
            batchRow(201 + index, true),
          ),
        ];
      }
      if (query.includes("from `raw_stock_evidence`")) return [];
      throw new Error(`Unexpected query: ${query}`);
    });

    await expect(hasAvailableJobStock(db, "c1")).resolves.toBe(true);
    // Two 200-id check loads: the first chunk is fully moved, the second
    // chunk's first batch is available, so the third chunk is never read.
    expect(
      queries.filter(({ query }) => query.includes("raw_stock_evidence")),
    ).toHaveLength(2);
  });
});
