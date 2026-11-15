import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { appendRawStockEvidence, loadLatestRawStockChecks } from "./raw-stock";
import { type Database } from "../lib/db";

type Step = {
  query: RegExp;
  rows?: (string | null)[][];
  types?: { name: string; type: string }[];
  changed?: number;
};

function scriptedDatabase(steps: Step[]): { db: Database; done: () => void } {
  let index = 0;
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const body: unknown = JSON.parse(init?.body ?? "{}");
      if (
        !body ||
        typeof body !== "object" ||
        !("query" in body) ||
        typeof body.query !== "string"
      )
        throw new Error("invalid_test_request");
      const step = steps[index++];
      if (!step) throw new Error("unexpected_test_query");
      expect(body.query).toMatch(step.query);
      if (index > 1) expect(init?.headers["TiDB-Session"]).toBe("test-session");
      return Response.json(
        {
          rows: step.rows ?? [],
          types: step.types ?? [],
          rowsAffected: step.changed ?? 0,
        },
        { headers: { "TiDB-Session": "test-session" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(index).toBe(steps.length),
  };
}

describe("raw stock evidence persistence", () => {
  test("loads latest physical checks in one grouped join and validates JSON", async () => {
    const { db, done } = scriptedDatabase([
      {
        query: /^select .*raw_stock_evidence.*inner join.*group by/i,
        rows: [
          [
            "check-1",
            "batch-1",
            "physical_check",
            "2",
            "user-1",
            "2026-11-07T09:00:00.000Z",
            JSON.stringify({
              kind: "physical_check",
              remainingKg: 20,
              allocatedKgAtCheck: 90,
            }),
          ],
        ],
        types: [
          { name: "id", type: "VARCHAR" },
          { name: "batch_id", type: "VARCHAR" },
          { name: "kind", type: "VARCHAR" },
          { name: "stock_revision", type: "BIGINT" },
          { name: "user_id", type: "VARCHAR" },
          { name: "at", type: "VARCHAR" },
          { name: "evidence", type: "VARCHAR" },
        ],
      },
    ]);

    const checks = await loadLatestRawStockChecks(db, ["batch-1", "batch-1"]);
    expect(checks.get("batch-1")).toEqual({
      id: "check-1",
      remainingKg: 20,
      allocatedKgAtCheck: 90,
      stockRevision: 2,
      userId: "user-1",
      at: "2026-11-07T09:00:00.000Z",
    });
    done();
  });

  test("appends validated immutable evidence within the caller transaction", async () => {
    const { db, done } = scriptedDatabase([
      { query: /^BEGIN$/ },
      { query: /^insert into `raw_stock_evidence`/, changed: 1 },
      { query: /^COMMIT$/ },
    ]);
    const record = {
      id: "check-1",
      batchId: "batch-1",
      kind: "physical_check" as const,
      stockRevision: 2,
      userId: "user-1",
      at: "2026-11-07T09:00:00.000Z",
      evidence: {
        kind: "physical_check" as const,
        remainingKg: 20,
        allocatedKgAtCheck: 90,
      },
    };
    await db.transaction(async (tx) => appendRawStockEvidence(tx, record));
    done();
  });

  test("rejects mismatched evidence before writing", async () => {
    const { db, done } = scriptedDatabase([
      { query: /^BEGIN$/ },
      { query: /^ROLLBACK$/ },
    ]);
    await expect(
      db.transaction(async (tx) =>
        appendRawStockEvidence(tx, {
          id: "check-1",
          batchId: "batch-1",
          kind: "physical_check",
          stockRevision: 2,
          userId: "user-1",
          at: "2026-11-07T09:00:00.000Z",
          evidence: {
            kind: "weight_correction",
            before: { netKg: 1, grossKg: 1, tareKg: null },
            after: { netKg: 1, grossKg: 1, tareKg: null },
            reason: "correction",
          },
        }),
      ),
    ).rejects.toThrow();
    done();
  });
});
