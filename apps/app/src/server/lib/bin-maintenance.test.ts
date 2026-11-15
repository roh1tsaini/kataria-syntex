import { expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { purgeExpiredBin } from "./bin-maintenance";

type Step = {
  query: RegExp;
  row?: Record<string, string>;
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
      return Response.json(
        {
          rows: step.row ? [Object.values(step.row)] : [],
          types: step.row
            ? Object.keys(step.row).map((name) => ({ name, type: "VARCHAR" }))
            : [],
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
