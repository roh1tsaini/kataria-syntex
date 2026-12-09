import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  jobSendRecordSchema,
  jobSendRequestHash,
  jobSendSchema,
} from "@kataria-syntex/shared/job-work";
import {
  findJobSendCreate,
  issueJobSend,
  listJobStock,
} from "../modules/job-work";
import { createDemoApi } from "../../../scripts/demo/api";
import { fixtureAuth, writeAuthority } from "./auth-fixture";

type Step = {
  query: RegExp;
  row?: Record<string, string | number | null>;
  rows?: Record<string, string | number | null>[];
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
      const resultRows = step.rows ?? (step.row ? [step.row] : []);
      const fields =
        /select (.+?) from /i
          .exec(body.query)?.[1]
          ?.split(", ")
          .map((field) => {
            if (field === "`raw_entries`.`id`") return "receipt_id";
            return [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field;
          }) ?? [];
      return Response.json(
        step.fail
          ? { code: "1105", message: "Simulated write failure" }
          : {
              rows: resultRows.map((row) =>
                fields.map((field) =>
                  row[field] === undefined || row[field] === null
                    ? null
                    : String(row[field]),
                ),
              ),
              types: fields.map((name) => ({
                name,
                type:
                  typeof resultRows[0]?.[name] === "number"
                    ? "DOUBLE"
                    : "VARCHAR",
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
    {
      query: /^select .*history_version_counters.*for update$/,
      // The locked read answers the counter and the newest retained version.
      row: { last_version: version, legacy_max: version },
    },
    { query: /^update .history_version_counters.*last_version/ },
  ];
}

const begin: Step = { query: /^BEGIN$/ };
const businessAuth = fixtureAuth("user");
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };
const source: Record<string, string | number | null> = {
  id: "source",
  company_id: "company",
  owner_id: "company",
  owner_type: "company",
  holder_id: "company",
  holder_type: "factory",
  stage: "raw",
  kg: 100,
  allocated_kg: 20,
  stock_revision: 1,
  all_material_moved: 0,
  quantity_review_required: 0,
  deleted_at: null,
};
const input = (allMaterialMoved = false, grossKg = 50) =>
  jobSendSchema.parse({
    id: crypto.randomUUID(),
    companyId: "company",
    workerId: "worker",
    sourceBatchId: "source",
    date: "2026-10-28",
    material: "raw",
    grossKg,
    manualLessKg: 0,
    cones: null,
    bags: 0,
    allMaterialMoved,
    tubeTareId: null,
    bagTareId: null,
    colorIds: [null],
    remarks: null,
  });
const latestChecks = (
  rows: Record<string, string | number | null>[] = [],
): Step => ({
  query: /^select .* from `raw_stock_evidence`.*inner join.*group by/i,
  rows,
  inspect: (query) => expect(query).not.toMatch(/for update/i),
});
const lockedCheck = (row?: Record<string, string | number | null>): Step => ({
  query: /^select .* from `raw_stock_evidence`.*for update$/i,
  row,
  inspect: (query) => expect(query.toLowerCase()).toContain("for update"),
});
const physicalCheckRow = (values: {
  batchId?: string;
  revision: number;
  remainingKg: number;
  allocatedKgAtCheck: number;
}): Record<string, string | number | null> => ({
  id: `check-${values.batchId ?? "source"}-${values.revision}`,
  batch_id: values.batchId ?? "source",
  kind: "physical_check",
  stock_revision: values.revision,
  user_id: "user",
  at: "2026-11-07T09:00:00.000Z",
  evidence: JSON.stringify({
    kind: "physical_check",
    remainingKg: values.remainingKg,
    allocatedKgAtCheck: values.allocatedKgAtCheck,
  }),
});
const sendReads = (
  batch = source,
  check = lockedCheck(),
  settings: Record<string, string | number | null> = {
    capacity_cones: null,
    alert_days: 3,
  },
): Step[] => [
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
    row: settings,
  },
  { query: /^select .* from `batches`.*for update$/, row: batch },
  { query: /^select .* from `raw_entries`/, row: { date: "2026-10-25" } },
  check,
];
const sendWrites = (historyFails = false): Step[] => [
  {
    query: /^select .* from `job_sequences`.*for update$/,
    row: { company_id: "company", next_number: 8 },
  },
  { query: /^update `job_sequences`/ },
  { query: /^select .* from `users`/, row: { name: "User" } },
  { query: /^select .* from `companies`/, row: { name: "Company" } },
  {
    query: /^update `batches`.*`allocated_kg`/,
    inspect: (query) => {
      expect(query).toContain("all_material_moved");
      expect(query).toContain("stock_revision");
    },
  },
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
        row: {
          ...source,
          receipt_id: "receipt-distinct-from-batch",
          bags: 4,
          cones: 80,
          date: "2026-10-25",
        },
        inspect: (query) => {
          expect(query).toContain("'factory'");
          expect(query).not.toContain(
            "`batches`.`kg` > `batches`.`allocated_kg`",
          );
        },
      },
      latestChecks(),
      {
        query: /^select .* from `companies`.* in /,
        row: { id: "company", name: "Company" },
      },
      { query: /^select .* from `parties`.* in / },
    ]);
    expect(await listJobStock(db, "company")).toMatchObject([
      {
        id: "source",
        receiptId: "receipt-distinct-from-batch",
        ownerType: "company",
        availableKg: 80,
        bags: 4,
        cones: 80,
      },
    ]);
    done();
  });
  test("unweighed stock stays unknown after earlier measured allocations", async () => {
    const { db, done } = database([
      {
        query: /^select .* from `batches`.*inner join `raw_entries`/,
        row: {
          ...source,
          kg: null,
          allocated_kg: 7,
          bags: 4,
          cones: 30,
          date: "2026-10-25",
        },
        inspect: (query) =>
          expect(query).not.toMatch(
            /`batches`\.`kg` > `batches`\.`allocated_kg`/,
          ),
      },
      latestChecks(),
      {
        query: /^select .* from `companies`.* in /,
        row: { id: "company", name: "Company" },
      },
      { query: /^select .* from `parties`.* in / },
    ]);
    expect(await listJobStock(db, "company")).toMatchObject([
      { id: "source", availableKg: null, bags: 4, cones: 30 },
    ]);
    done();
  });
  test("closed unweighed stock is omitted from the source list", async () => {
    const { db, done } = database([
      {
        query: /^select .* from `batches`.*inner join `raw_entries`/,
        row: {
          ...source,
          kg: null,
          all_material_moved: 1,
          date: "2026-10-25",
        },
      },
      latestChecks(),
    ]);
    expect(await listJobStock(db, "company")).toEqual([]);
    done();
  });
  test("the source list keeps checked stock past the receipt paper balance", async () => {
    const checkedSource = {
      ...source,
      kg: 80,
      allocated_kg: 90,
      stock_revision: 2,
      bags: 2,
      cones: 24,
      date: "2026-10-25",
    };
    const { db, done } = database([
      {
        query: /^select .* from `batches`.*inner join `raw_entries`/,
        row: checkedSource,
      },
      latestChecks([
        physicalCheckRow({
          revision: 2,
          remainingKg: 20,
          allocatedKgAtCheck: 90,
        }),
      ]),
      {
        query: /^select .* from `companies`.* in /,
        row: { id: "company", name: "Company" },
      },
      { query: /^select .* from `parties`.* in / },
    ]);
    expect(await listJobStock(db, "company")).toMatchObject([
      { id: "source", availableKg: 20, bags: 2, cones: 24 },
    ]);
    done();
  });
  test("zero and check-required stock are omitted while unknown usable stock remains", async () => {
    const zero = {
      ...source,
      id: "zero",
      kg: 100,
      allocated_kg: 100,
      stock_revision: 2,
      date: "2026-10-26",
    };
    const held = {
      ...source,
      id: "held",
      stock_revision: 3,
      quantity_review_required: 1,
      date: "2026-10-25",
    };
    const unknown = {
      ...source,
      id: "unknown",
      kg: null,
      allocated_kg: 10,
      date: "2026-10-24",
    };
    const { db, done } = database([
      {
        query: /^select .* from `batches`.*inner join `raw_entries`/,
        rows: [zero, held, unknown],
      },
      latestChecks([
        physicalCheckRow({
          batchId: "zero",
          revision: 2,
          remainingKg: 0,
          allocatedKgAtCheck: 100,
        }),
      ]),
      {
        query: /^select .* from `companies`.* in /,
        row: { id: "company", name: "Company" },
      },
      { query: /^select .* from `parties`.* in / },
    ]);
    expect(await listJobStock(db, "company")).toMatchObject([
      { id: "unknown", availableKg: null },
    ]);
    done();
  });
  test("send number, whole-send source allocation and history commit together", async () => {
    const { db, done } = database([...sendReads(), ...sendWrites(), commit]);
    const send = await issueJobSend(db, input(), businessAuth);
    expect(send).toMatchObject({
      number: "JW1-8",
      netKg: 50,
      ownerId: "company",
    });
    expect(send.rows).toHaveLength(1);
    expect(Object.keys(send.rows[0] ?? {}).sort()).toEqual([
      "colorId",
      "colorName",
      "cones",
      "id",
    ]);
    done();
  });
  test("several planned cone groups allocate the measured send once without creating group stock", async () => {
    const writes = sendWrites();
    writes.splice(
      4,
      0,
      ...[0].map(() => ({
        query: /^select .* from `colors`/,
        row: { id: "color", name: "Blue", code: null },
      })),
    );
    const { db, done } = database([
      ...sendReads(source, lockedCheck(), {
        capacity_cones: 80,
        alert_days: 3,
      }),
      ...writes,
      commit,
    ]);
    const body = jobSendSchema.parse({
      ...input(),
      material: "soft",
      cones: 250,
      colorIds: ["color"],
    });
    const result = await issueJobSend(db, body, businessAuth);
    expect(result.netKg).toBe(50);
    expect(result.rows.map((row) => row.cones)).toEqual([80, 80, 80, 10]);
    for (const row of result.rows)
      expect(Object.keys(row).sort()).toEqual([
        "colorId",
        "colorName",
        "cones",
        "id",
      ]);
    expect(new Set(result.rows.map((row) => row.id)).size).toBe(4);
    done();
  });
  test("200 separately coloured cone groups use one colour lookup without guessing their weights", async () => {
    const planned = Array.from({ length: 200 }, (_, index) => ({
      id: `color-${index}`,
      name: `Color ${index}`,
      code: null,
    }));
    const writes = sendWrites();
    writes.splice(4, 0, {
      query: /^select .* from `colors`/,
      rows: [...planned].reverse(),
    });
    const data = database([
      ...sendReads(source, lockedCheck(), { capacity_cones: 1, alert_days: 3 }),
      ...writes,
      commit,
    ]);
    const body = jobSendSchema.parse({
      ...input(),
      material: "soft",
      cones: 200,
      colorIds: planned.map((row) => row.id),
    });
    const result = await issueJobSend(data.db, body, businessAuth);
    expect(
      result.rows.map((row) => ({
        cones: row.cones,
        colorId: row.colorId,
        colorName: row.colorName,
      })),
    ).toEqual(
      planned.map((row) => ({
        cones: 1,
        colorId: row.id,
        colorName: row.name,
      })),
    );
    expect(result.netKg).toBe(50);
    expect(result.rows.some((row) => "kg" in row || "bags" in row)).toBe(false);
    data.done();
  });
  test("a measured partial send leaves an unweighed source total unknown", async () => {
    const writes = sendWrites();
    const allocationWrite = writes[4];
    if (!allocationWrite) throw new Error("Missing source allocation write");
    writes[4] = {
      query: allocationWrite.query,
      inspect: (query) => {
        expect(query).toContain("all_material_moved");
        expect(query).not.toMatch(/`kg`\s*=/);
      },
    };
    const unknown = { ...source, kg: null, allocated_kg: 0 };
    const { db, done } = database([...sendReads(unknown), ...writes, commit]);
    const send = await issueJobSend(db, input(), businessAuth);
    expect(send).toMatchObject({ netKg: 50, allMaterialMoved: false });
    done();
  });
  test("the final measured movement closes an unweighed source in its transaction", async () => {
    const writes = sendWrites();
    const allocationWrite = writes[4];
    if (!allocationWrite) throw new Error("Missing source allocation write");
    writes[4] = {
      query: allocationWrite.query,
      inspect: (query) => expect(query).toMatch(/`all_material_moved`\s*=\s*1/),
    };
    const { db, done } = database([
      ...sendReads({ ...source, kg: null, allocated_kg: 0 }),
      ...writes,
      commit,
    ]);
    const send = await issueJobSend(db, input(true), businessAuth);
    expect(send.allMaterialMoved).toBe(true);
    done();
  });
  test("a closed unweighed source rejects a new send", async () => {
    const { db, done } = database([
      ...sendReads({ ...source, kg: null, all_material_moved: 1 }),
      rollback,
    ]);
    await expect(issueJobSend(db, input(), businessAuth)).rejects.toMatchObject(
      { code: "stock_unavailable" },
    );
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
  test("an 80 kg receipt, 90 kg moved and 20 kg check allows a 5 kg send", async () => {
    const checkedSource = {
      ...source,
      kg: 80,
      allocated_kg: 90,
      stock_revision: 2,
    };
    const writes = sendWrites();
    const allocationWrite = writes[4];
    if (!allocationWrite) throw new Error("Missing source allocation write");
    writes[4] = {
      query: allocationWrite.query,
      inspect: (query) => {
        expect(query).toContain("stock_revision");
        expect(query).toMatch(/`allocated_kg`\s*=\s*95/);
        expect(query).toMatch(/`stock_revision`\s*=\s*3/);
      },
    };
    const { db, done } = database([
      ...sendReads(
        checkedSource,
        lockedCheck(
          physicalCheckRow({
            revision: 2,
            remainingKg: 20,
            allocatedKgAtCheck: 90,
          }),
        ),
      ),
      ...writes,
      commit,
    ]);
    const send = await issueJobSend(db, input(false, 5), businessAuth);
    expect(send.netKg).toBe(5);
    done();
  });
  test("checked availability caps an originally unweighed receipt", async () => {
    const checkedUnknown = {
      ...source,
      kg: null,
      allocated_kg: 10,
      stock_revision: 2,
    };
    const { db, done } = database([
      ...sendReads(
        checkedUnknown,
        lockedCheck(
          physicalCheckRow({
            revision: 2,
            remainingKg: 20,
            allocatedKgAtCheck: 10,
          }),
        ),
      ),
      rollback,
    ]);
    await expect(
      issueJobSend(db, input(false, 25), businessAuth),
    ).rejects.toMatchObject({ code: "stock_unavailable" });
    done();

    const { db: closedDb, done: closedDone } = database([
      ...sendReads(
        checkedUnknown,
        lockedCheck(
          physicalCheckRow({
            revision: 2,
            remainingKg: 20,
            allocatedKgAtCheck: 10,
          }),
        ),
      ),
      rollback,
    ]);
    await expect(
      issueJobSend(closedDb, input(true, 5), businessAuth),
    ).rejects.toMatchObject({ code: "invalid_job_work" });
    closedDone();
  });
  test("a source on hold fails with the physical-check-required error", async () => {
    const held = { ...source, quantity_review_required: 1 };
    const { db, done } = database([...sendReads(held), rollback]);
    await expect(issueJobSend(db, input(), businessAuth)).rejects.toMatchObject(
      { code: "stock_check_required" },
    );
    done();
  });
  test("a zero physical check cannot authorize another send", async () => {
    const zeroChecked = {
      ...source,
      kg: 80,
      allocated_kg: 90,
      stock_revision: 2,
    };
    const { db, done } = database([
      ...sendReads(
        zeroChecked,
        lockedCheck(
          physicalCheckRow({
            revision: 2,
            remainingKg: 0,
            allocatedKgAtCheck: 90,
          }),
        ),
      ),
      rollback,
    ]);
    await expect(
      issueJobSend(db, input(false, 1), businessAuth),
    ).rejects.toMatchObject({ code: "stock_unavailable" });
    done();
  });
  test("a stale source list cannot authorize more than a fresh locked check", async () => {
    const staleListedSource = {
      ...source,
      kg: 80,
      allocated_kg: 90,
      stock_revision: 2,
      date: "2026-10-25",
    };
    const { db: listDb, done: listDone } = database([
      {
        query: /^select .* from `batches`.*inner join `raw_entries`/,
        row: staleListedSource,
      },
      latestChecks([
        physicalCheckRow({
          revision: 2,
          remainingKg: 20,
          allocatedKgAtCheck: 90,
        }),
      ]),
      {
        query: /^select .* from `companies`.* in /,
        row: { id: "company", name: "Company" },
      },
      { query: /^select .* from `parties`.* in / },
    ]);
    expect(await listJobStock(listDb, "company")).toMatchObject([
      { id: "source", availableKg: 20 },
    ]);
    listDone();

    const freshSource = { ...staleListedSource, stock_revision: 3 };
    const { db: sendDb, done: sendDone } = database([
      ...sendReads(
        freshSource,
        lockedCheck(
          physicalCheckRow({
            revision: 3,
            remainingKg: 4,
            allocatedKgAtCheck: 90,
          }),
        ),
      ),
      rollback,
    ]);
    await expect(
      issueJobSend(sendDb, input(false, 5), businessAuth),
    ).rejects.toMatchObject({ code: "stock_unavailable" });
    sendDone();
  });
  test("source revision exhaustion fails before allocating a send", async () => {
    const exhausted = {
      ...source,
      stock_revision: Number.MAX_SAFE_INTEGER,
    };
    const { db, done } = database([...sendReads(exhausted), rollback]);
    await expect(issueJobSend(db, input(), businessAuth)).rejects.toMatchObject(
      { code: "stock_revision_conflict" },
    );
    done();
  });
  test("an exact retry returns the saved send without allocating stock or a number again", async () => {
    const body = input(true);
    const response = await createDemoApi().request(
      "http://demo/api/job-work/sends?company=demo-company",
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
    saved.allMaterialMoved = true;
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
    expect(await issueJobSend(db, body, businessAuth)).toMatchObject({
      id: body.id,
      allMaterialMoved: true,
    });
    done();
  });
  test("create lookup is scoped by user, company and id, and distinguishes conflict from unknown", async () => {
    const body = input();
    const response = await createDemoApi().request(
      "/api/job-work/sends?company=demo-company",
    );
    const data = (await response.json()) as { sends: unknown[] };
    const saved = {
      ...jobSendRecordSchema.parse(data.sends[0]),
      id: body.id,
      companyId: body.companyId,
    };
    const hash = await jobSendRequestHash(body);
    const row = {
      id: body.id,
      company_id: body.companyId,
      user_id: "user",
      request_hash: hash,
      data: JSON.stringify(saved),
    };
    const lookup = (value?: typeof row) =>
      database([
        {
          query: /^select .* from `job_sends`/,
          row: value,
          inspect: (query) => {
            expect(query).toContain("`company_id` = 'company'");
            expect(query).toContain("`user_id` = 'user'");
            expect(query).toContain(body.id);
          },
        },
      ]);
    const committed = lookup(row);
    expect(
      await findJobSendCreate(committed.db, "company", "user", body.id, hash),
    ).toMatchObject({ status: "committed", send: { id: body.id } });
    committed.done();
    const conflict = lookup(row);
    expect(
      await findJobSendCreate(
        conflict.db,
        "company",
        "user",
        body.id,
        "f".repeat(64),
      ),
    ).toEqual({ status: "conflict" });
    conflict.done();
    const absent = lookup();
    expect(
      await findJobSendCreate(absent.db, "company", "user", body.id, hash),
    ).toEqual({ status: "unknown" });
    absent.done();
  });
});
