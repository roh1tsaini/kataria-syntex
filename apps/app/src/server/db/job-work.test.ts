import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  jobSendSchema,
  jobReceiptSchema,
  jobSendRecordSchema,
} from "@kataria-syntex/shared";
import {
  issueJobSend,
  receiveJobSend,
  guardRawAllocation,
  listJobStock,
} from "../modules/job-work";
import { createDemoApi } from "../../../scripts/demo/api";
import { fixtureAuth, writeAuthority } from "./auth-fixture";

type Step = {
  query: RegExp;
  row?: Record<string, string | number | null>;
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
      if (steps[0]?.query.test("BEGIN") && cursor > 1)
        expect(init?.headers["TiDB-Session"]).toBe("job-test-session");
      step.inspect?.(body.query);
      const fields =
        /select (.+?) from /i
          .exec(body.query)?.[1]
          ?.split(", ")
          .map(
            (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
          ) ?? [];
      return Response.json(
        step.fail
          ? { code: "1105", message: "Simulated write failure" }
          : {
              rows: step.row
                ? [
                    fields.map((field) =>
                      step.row?.[field] === undefined ||
                      step.row[field] === null
                        ? null
                        : String(step.row[field]),
                    ),
                  ]
                : [],
              types: fields.map((name) => ({
                name,
                type:
                  typeof step.row?.[name] === "number" ? "DOUBLE" : "VARCHAR",
              })),
              rowsAffected: 1,
            },
        {
          status: step.fail ? 400 : 200,
          headers: { "TiDB-Session": "job-test-session" },
        },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(cursor).toBe(steps.length),
  };
}

function historyAllocation(version = 0): Step[] {
  return [
    { query: /^select .*history.*order by.*limit/ },
    { query: /^insert into .history_version_counters/ },
    {
      query: /^select .*history_version_counters.*for update$/,
      row: { last_version: version },
    },
    { query: /^insert into .history_version_counters/ },
  ];
}

const begin: Step = { query: /^BEGIN$/ };
const businessAuth = fixtureAuth("user");
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };
const source = {
  id: "source",
  company_id: "company",
  owner_id: "company",
  owner_type: "company",
  holder_id: "company",
  holder_type: "factory",
  stage: "raw",
  kg: 100,
  allocated_kg: 20,
  deleted_at: null,
};
const input = () =>
  jobSendSchema.parse({
    id: crypto.randomUUID(),
    companyId: "company",
    workerId: "worker",
    sourceBatchId: "source",
    date: "2026-10-28",
    material: "raw",
    grossKg: 50,
    manualLessKg: 0,
    cones: null,
    bags: 0,
    tubeTareId: null,
    bagTareId: null,
    colorIds: [null],
    remarks: null,
  });
const sendReads = (batch = source): Step[] => [
  begin,
  ...writeAuthority(businessAuth.userId),
  {
    query: /^select .* from `companies`.*for update$/,
    row: { id: "company", name: "Company" },
  },
  { query: /^select .* from `job_sends`.*for update$/ },
  {
    query: /^select .* from `parties`.*for update$/,
    row: { id: "worker", name: "Worker", tags: '["job worker"]' },
  },
  {
    query: /^select .* from `job_workers`/,
    row: { capacity_cones: null, alert_days: 3, kg_basis: "unknown" },
  },
  { query: /^select .* from `batches`.*for update$/, row: batch },
  { query: /^select .* from `raw_entries`/, row: { date: "2026-10-25" } },
];
const sendWrites = (historyFails = false): Step[] => [
  {
    query: /^select .* from `job_sequences`.*for update$/,
    row: { company_id: "company", next_number: 8 },
  },
  { query: /^update `job_sequences`/ },
  { query: /^select .* from `users`/, row: { name: "User" } },
  { query: /^select .* from `companies`/, row: { name: "Company" } },
  { query: /^insert into `batches`/ },
  { query: /^insert into `movements`/ },
  { query: /^update `batches`.*`allocated_kg`/ },
  { query: /^insert into `job_sends`/ },
  {
    query: /^select .* from `parties`.*for update$/,
    row: { tags: '["job worker"]' },
  },
  ...historyAllocation(),
  { query: /^insert into `history`/, fail: historyFails },
];

describe("TiDB job-work transactions", () => {
  test("available stock uses the existing raw receipt factory holder and deducts prior sends", async () => {
    const { db, done } = database([
      {
        query: /^select .* from `batches`.*inner join `raw_entries`/,
        row: { ...source, date: "2026-10-25" },
        inspect: (query) => expect(query).toContain("'factory'"),
      },
      {
        query: /^select .* from `companies`.* in /,
        row: { id: "company", name: "Company" },
      },
      { query: /^select .* from `parties`.* in / },
    ]);
    expect(await listJobStock(db, "company")).toMatchObject([
      { id: "source", ownerType: "company", availableKg: 80 },
    ]);
    done();
  });
  for (const failHistory of [false, true]) {
    test(
      failHistory
        ? "a receipt history failure rolls back both stocks and the send status"
        : "received stock, covered sent weight, receipt and histories commit together",
      async () => {
        const response = await createDemoApi().request(
          "http://demo/api/job-work?company=demo-company",
        );
        const raw: unknown = await response.json();
        if (
          !raw ||
          typeof raw !== "object" ||
          !("sends" in raw) ||
          !Array.isArray(raw.sends)
        )
          throw new Error("Missing fixture");
        const send = jobSendRecordSchema.parse(raw.sends[0]);
        const row = send.rows[0];
        if (!row) throw new Error("Missing row");
        const body = jobReceiptSchema.parse({
          id: crypto.randomUUID(),
          companyId: send.companyId,
          sendId: send.id,
          date: "2026-10-28",
          challanNo: "W-45",
          rows: [
            {
              sendRowId: row.id,
              full: true,
              cones: null,
              coveredKg: null,
              returnedKg: 85,
              colorId: null,
              lotNo: "DYE-1",
            },
          ],
        });
        const { db, done } = database([
          begin,
          ...writeAuthority(businessAuth.userId),
          {
            query: /^select .* from `job_sends`.*for update$/,
            row: { data: JSON.stringify(send) },
          },
          { query: /^select .* from `job_receipts`.*for update$/ },
          { query: /^select .* from `users`/, row: { name: "User" } },
          {
            query: /^select .* from `batches`.*for update$/,
            row: { id: row.batchId, kg: row.kg, allocated_kg: 0 },
          },
          { query: /^insert into `batches`/ },
          { query: /^update `batches`.*`allocated_kg`/ },
          { query: /^insert into `movements`/ },
          { query: /^insert into `job_receipts`/ },
          { query: /^update `job_sends`/ },
          ...historyAllocation(),
          { query: /^insert into `history`/ },
          ...historyAllocation(),
          { query: /^insert into `history`/, fail: failHistory },
          failHistory ? rollback : commit,
        ]);
        if (failHistory)
          await expect(
            receiveJobSend(db, body, businessAuth),
          ).rejects.toThrow();
        else {
          const result = await receiveJobSend(db, body, businessAuth);
          expect(result.rows[0]?.coveredKg).toBe(80);
          expect(result.rows[0]?.receivedCones).toBe(80);
          expect(result.receipts[0]?.rows[0]).toMatchObject({
            returnedKg: 85,
            stockKg: 85,
            coveredKg: 80,
            colorChanged: true,
          });
          expect(result.rows[1]?.coveredKg).toBe(0);
        }
        done();
      },
    );
  }
  test("send number, source allocation, child stock, movement and history commit together", async () => {
    const { db, done } = database([...sendReads(), ...sendWrites(), commit]);
    const send = await issueJobSend(db, input(), businessAuth);
    expect(send).toMatchObject({
      number: "JW1-8",
      netKg: 50,
      ownerId: "company",
    });
    expect(send.rows).toHaveLength(1);
    expect(send.rows[0]?.kg).toBe(50);
    done();
  });
  test("a history failure rolls back the number and all stock writes", async () => {
    const { db, done } = database([
      ...sendReads(),
      ...sendWrites(true),
      rollback,
    ]);
    await expect(issueJobSend(db, input(), businessAuth)).rejects.toThrow();
    done();
  });
  test("availability is checked from the locked balance before any writes", async () => {
    const { db, done } = database([
      ...sendReads({ ...source, allocated_kg: 80 }),
      rollback,
    ]);
    await expect(issueJobSend(db, input(), businessAuth)).rejects.toMatchObject(
      {
        code: "stock_unavailable",
      },
    );
    done();
  });
  test("an exact retry returns the saved send without allocating stock or a number again", async () => {
    const body = input();
    const response = await createDemoApi().request(
      "http://demo/api/job-work?company=demo-company",
    );
    const raw: unknown = await response.json();
    if (
      !raw ||
      typeof raw !== "object" ||
      !("sends" in raw) ||
      !Array.isArray(raw.sends)
    )
      throw new Error("Missing fixture");
    const saved = jobSendRecordSchema.parse(raw.sends[0]);
    saved.id = body.id;
    saved.companyId = body.companyId;
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify(body)),
    );
    const hash = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const { db, done } = database([
      begin,
      ...writeAuthority(businessAuth.userId),
      {
        query: /^select .* from `companies`.*for update$/,
        row: { id: "company", name: "Company" },
      },
      {
        query: /^select .* from `job_sends`.*for update$/,
        row: {
          company_id: "company",
          request_hash: hash,
          user_id: "user",
          data: JSON.stringify(saved),
        },
      },
      commit,
    ]);
    expect((await issueJobSend(db, body, businessAuth)).id).toBe(body.id);
    done();
  });
  test("a stale full receipt cannot close a batch that is already fully allocated", async () => {
    const response = await createDemoApi().request(
      "http://demo/api/job-work?company=demo-company",
    );
    const raw: unknown = await response.json();
    if (
      !raw ||
      typeof raw !== "object" ||
      !("sends" in raw) ||
      !Array.isArray(raw.sends)
    )
      throw new Error("Missing fixture");
    const send = jobSendRecordSchema.parse(raw.sends[0]);
    const row = send.rows[0];
    if (!row) throw new Error("Missing row");
    const body = jobReceiptSchema.parse({
      id: crypto.randomUUID(),
      companyId: send.companyId,
      sendId: send.id,
      date: "2026-10-28",
      challanNo: null,
      rows: [
        {
          sendRowId: row.id,
          full: true,
          cones: null,
          coveredKg: null,
          returnedKg: null,
          colorId: null,
          lotNo: null,
        },
      ],
    });
    const { db, done } = database([
      begin,
      ...writeAuthority(businessAuth.userId),
      {
        query: /^select .* from `job_sends`.*for update$/,
        row: { data: JSON.stringify(send) },
      },
      { query: /^select .* from `job_receipts`.*for update$/ },
      { query: /^select .* from `users`/, row: { name: "User" } },
      {
        query: /^select .* from `batches`.*for update$/,
        row: { kg: row.kg, allocated_kg: row.kg },
      },
      rollback,
    ]);
    await expect(receiveJobSend(db, body, businessAuth)).rejects.toMatchObject({
      code: "job_work_conflict",
    });
    done();
  });
  test("raw history cannot restore a weight below sent kg or change its owner", async () => {
    for (const values of [
      { netKg: 10, ownerId: "company", denier: null },
      { netKg: 100, ownerId: "other", denier: null },
    ]) {
      const { db, done } = database([
        begin,
        { query: /^select .* from `batches`.*for update$/, row: source },
        rollback,
      ]);
      await expect(
        db.transaction((tx) => guardRawAllocation(tx, "source", values)),
      ).rejects.toMatchObject({ code: "stock_already_moved" });
      done();
    }
  });
});
