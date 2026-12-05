import { expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { purgeExpiredBin } from "./bin-maintenance";

type Step = {
  query: RegExp;
  row?: Record<string, string>;
  rows?: Record<string, string>[];
  fail?: boolean;
  inspect?: (query: string) => void;
};
function database(steps: Step[]) {
  let cursor = 0;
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
      const step = steps[cursor++];
      if (!step) throw new Error(`Unexpected query: ${body.query}`);
      expect(body.query).toMatch(step.query);
      step.inspect?.(body.query);
      const rows = step.rows ?? (step.row ? [step.row] : []);
      if (step.fail)
        return Response.json(
          { code: "1105", message: "Simulated database error" },
          {
            status: 400,
            headers: { "TiDB-Session": "bin-test-session" },
          },
        );
      return Response.json(
        {
          rows: rows.map((row) => Object.values(row)),
          types: (rows[0] ? Object.keys(rows[0]) : []).map((name) => ({
            name,
            type: "VARCHAR",
          })),
          rowsAffected: 1,
        },
        { headers: { "TiDB-Session": "bin-test-session" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(cursor).toBe(steps.length),
  };
}

test("purge candidates exclude protected stock sources without starving later records", async () => {
  const { db, done } = database([
    {
      query: /^select .* from `raw_entries`/,
      inspect: (query) => {
        expect(query).toContain("not exists");
        expect(query).toContain("raw_stock_evidence");
        expect(query).toContain("job_sends");
        expect(query).toContain("`source_batch_id` = `raw_entries`.`batch_id`");
        expect(query).toContain("`batch_id` = `raw_entries`.`batch_id`");
      },
    },
  ]);
  expect(await purgeExpiredBin(db)).toBe(0);
  done();
});

test("purge rechecks evidence under the source lock and retains both source records", async () => {
  const { db, done } = database([
    { query: /^select .* from `raw_entries`/, row: { id: "entry" } },
    { query: /^BEGIN$/ },
    {
      query: /^select .* from `raw_entries`.*for update$/,
      row: { batch_id: "batch" },
    },
    {
      query: /^select .* from `raw_stock_evidence`.*for update$/,
      row: { id: "check" },
    },
    { query: /^COMMIT$/ },
  ]);
  expect(await purgeExpiredBin(db)).toBe(0);
  done();
});

test("ordinary expired unlinked receipts still purge in bounded scheduled work", async () => {
  const { db, done } = database([
    { query: /^select .* from `raw_entries`/, row: { id: "entry" } },
    { query: /^BEGIN$/ },
    {
      query: /^select .* from `raw_entries`.*for update$/,
      row: { batch_id: "batch" },
    },
    { query: /^select .* from `raw_stock_evidence`.*for update$/ },
    { query: /^select .* from `job_sends`/ },
    { query: /^delete from `raw_entries`/ },
    { query: /^delete from `batches`/ },
    { query: /^COMMIT$/ },
  ]);
  expect(await purgeExpiredBin(db)).toBe(1);
  done();
});

test("an issued send retains its receipt and source after bin expiry", async () => {
  const { db, done } = database([
    { query: /^select .* from `raw_entries`/, row: { id: "entry" } },
    { query: /^BEGIN$/ },
    {
      query: /^select .* from `raw_entries`.*for update$/,
      row: { batch_id: "batch" },
    },
    { query: /^select .* from `raw_stock_evidence`.*for update$/ },
    {
      query: /^select .* from `job_sends`.*for update$/,
      row: { id: "issued-send" },
    },
    { query: /^COMMIT$/ },
  ]);
  expect(await purgeExpiredBin(db)).toBe(0);
  done();
});

test("a failure on one row keeps the purge another row already committed", async () => {
  const { db, done } = database([
    {
      query: /^select .* from `raw_entries`/,
      rows: [{ id: "entry-1" }, { id: "entry-2" }],
    },
    // The first candidate fails inside its own transaction and rolls back alone.
    { query: /^BEGIN$/ },
    {
      query: /^select .* from `raw_entries`.*for update$/,
      fail: true,
    },
    { query: /^ROLLBACK$/ },
    // The second one still purges and commits.
    { query: /^BEGIN$/ },
    {
      query: /^select .* from `raw_entries`.*for update$/,
      row: { batch_id: "batch-2" },
    },
    { query: /^select .* from `raw_stock_evidence`.*for update$/ },
    { query: /^select .* from `job_sends`.*for update$/ },
    { query: /^delete from `raw_entries`/ },
    { query: /^delete from `batches`/ },
    { query: /^COMMIT$/ },
  ]);
  expect(await purgeExpiredBin(db)).toBe(1);
  done();
});
