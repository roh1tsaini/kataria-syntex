import { insertedRows } from "../db/sql-fixture";
import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { jobSendRecordSchema } from "@kataria-syntex/shared/job-work";
import { WORKER_ARRIVAL_CREATE_SCOPE } from "@kataria-syntex/shared/worker-arrival-core";
import { workerArrivalCreateSchema } from "@kataria-syntex/shared/worker-arrival";
import type { WorkerArrivalInput } from "@kataria-syntex/shared/worker-arrival";
import { fixtureAuth, writeAuthority } from "../db/auth-fixture";
import { listWorkerArrivals, readWorkerArrival } from "./worker-arrival-data";
import { recordWorkerArrival } from "./worker-arrivals";

type Row = Record<string, string | number | null>;
type Request = { query: string; args: unknown };
type Step = {
  query: RegExp;
  row?: Row;
  rows?: readonly Row[];
  changed?: number;
  fail?: boolean;
  inspect?: (request: Request) => void;
};

function database(steps: Step[]) {
  let cursor = 0;
  const queries: string[] = [];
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

      const query = body.query;
      const args =
        "args" in body ? body.args : "params" in body ? body.params : undefined;
      const request = { query, args };
      const step = steps[cursor++];
      if (!step) throw new Error(`Unexpected query: ${query}`);
      expect(query).toMatch(step.query);
      // Independent reads run concurrently instead of on one transaction
      // session, so only a transaction fixture must carry the session id.
      if (cursor > 1 && steps[0]?.query.test("BEGIN"))
        expect(init?.headers["TiDB-Session"]).toBe(
          "worker-arrival-test-session",
        );
      queries.push(query);
      step.inspect?.(request);

      if (step.fail)
        return Response.json(
          { code: "1105", message: "Simulated write failure" },
          {
            status: 400,
            headers: { "TiDB-Session": "worker-arrival-test-session" },
          },
        );

      const resultRows = step.rows ?? (step.row ? [step.row] : []);
      const rawSelect = /^select (.+?) from /i.exec(query)?.[1];
      const fieldList: string[] = [];
      if (rawSelect) {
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
      }
      // A join repeats column names across tables, so a fixture row may spell a
      // value as `table.column`; a bare column name still answers on its own.
      const fields = fieldList.map((field) => {
        const path = [...field.matchAll(/`([^`]+)`/g)].map(
          (match) => match[1]!,
        );
        const column = path.at(-1) ?? field;
        return {
          column,
          key: path.length > 1 ? `${path.at(-2)}.${column}` : column,
        };
      });
      return Response.json(
        {
          rows: resultRows.map((row) =>
            fields.map((field) => {
              const value = row[field.key] ?? row[field.column];
              return value === undefined || value === null
                ? null
                : String(value);
            }),
          ),
          types: fields.map((field) => ({
            name: field.column,
            type:
              typeof (
                resultRows[0]?.[field.key] ?? resultRows[0]?.[field.column]
              ) === "number"
                ? "DOUBLE"
                : "VARCHAR",
          })),
          rowsAffected: step.changed ?? 1,
        },
        { headers: { "TiDB-Session": "worker-arrival-test-session" } },
      );
    },
  });

  return {
    db: drizzle({ client }),
    queries,
    done: () => expect(cursor).toBe(steps.length),
  };
}

const auth = fixtureAuth("user");
const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };
const companyLock: Step = {
  query: /^select .* from `companies`.*for update$/,
  row: { id: "company" },
};
const arrivalLock: Step = {
  query: /^select .* from `worker_arrivals`.*for update$/,
};
const workerLock: Step = {
  query: /^select .* from `parties`.*for update$/,
  row: { id: "worker" },
};
const outputInsert: Step = { query: /^insert into `worker_return_outputs`/ };
const sourceInsert: Step = { query: /^insert into `worker_return_sources`/ };
const evidenceInsert: Step = { query: /^insert into `worker_return_evidence`/ };
const operationUpdate: Step = {
  query: /^update `stock_operations`/,
  changed: 1,
};

function operation() {
  return { id: crypto.randomUUID(), createdAt: new Date().toISOString() };
}

function measurements(
  overrides: Partial<WorkerArrivalInput["measurements"]> = {},
): WorkerArrivalInput["measurements"] {
  return { grossKg: null, tareKg: null, netKg: null, ...overrides };
}

function sourceLink(
  sendId: string,
  overrides: Partial<
    WorkerArrivalInput["outputs"][number]["sourceLinks"][number]
  > = {},
): WorkerArrivalInput["outputs"][number]["sourceLinks"][number] {
  return {
    sendId,
    netKg: null,
    coneRelation: "unknown",
    cones: null,
    ...overrides,
  };
}

function output(
  overrides: Partial<WorkerArrivalInput["outputs"][number]> = {},
): WorkerArrivalInput["outputs"][number] {
  return {
    id: crypto.randomUUID(),
    matchingStatus: "matched",
    measurements: measurements(),
    recovered: false,
    qcStatus: "unchecked",
    lotNo: null,
    denier: null,
    colorId: null,
    bags: null,
    cones: null,
    sourceLinks: [sourceLink("send-a")],
    ...overrides,
  };
}

function arrival(
  outputs: WorkerArrivalInput["outputs"],
  overrides: Partial<WorkerArrivalInput> = {},
): WorkerArrivalInput {
  return workerArrivalCreateSchema.parse({
    id: crypto.randomUUID(),
    companyId: "company",
    workerId: "worker",
    date: "2026-11-02",
    challanNo: null,
    notes: null,
    measurements: measurements(),
    outputs,
    ...overrides,
  });
}

function sendRow(
  options: {
    id?: string;
    companyId?: string;
    workerId?: string;
    ownerId?: string;
    ownerType?: "company" | "party";
    sourceBatchId?: string;
    tubeTare?: { name: string; grams: number } | null;
  } = {},
): Row {
  const id = options.id ?? "send-a";
  const companyId = options.companyId ?? "company";
  const workerId = options.workerId ?? "worker";
  const sourceBatchId = options.sourceBatchId ?? `batch-${id}`;
  const ownerType = options.ownerType ?? "company";
  const ownerId =
    options.ownerId ?? (ownerType === "company" ? companyId : "owner-a");
  const send = jobSendRecordSchema.parse({
    id,
    companyId,
    number: `JW-${id}`,
    date: "2026-11-01",
    workerId,
    workerName: "Worker",
    workerAddress: null,
    workerGstin: null,
    companyName: "Company",
    companyAddress: null,
    companyGstin: null,
    companyPan: null,
    companyMobile: null,
    companyTerms: null,
    ownerId,
    ownerType,
    ownerName: ownerType === "company" ? "Company" : ownerId,
    sourceBatchId,
    lotNo: "LOT-1",
    denier: "150/48",
    material: "soft",
    grossKg: 100,
    lessKg: 0,
    netKg: 100,
    allMaterialMoved: false,
    bags: 0,
    cones: 100,
    capacityCones: 100,
    alertDays: 3,
    tubeTare: options.tubeTare ?? null,
    bagTare: null,
    manualLess: false,
    remarks: null,
    byName: "User",
    createdAt: "2026-11-01T00:00:00.000Z",
    rows: [],
  });
  return {
    id,
    company_id: companyId,
    worker_id: workerId,
    source_batch_id: sourceBatchId,
    data: JSON.stringify(send),
  };
}

function start(row?: Row): Step[] {
  return [
    begin,
    ...writeAuthority(auth.userId),
    companyLock,
    { query: /^select .* from `stock_operations`.*for update$/, row },
    ...(row ? [] : [{ query: /^insert into `stock_operations`/ }]),
  ];
}

function inspectRows(
  expected: Record<string, unknown>[],
): (request: Request) => void {
  return (request) => {
    const actual = insertedRows(request);
    expect(actual).toHaveLength(expected.length);
    for (const [index, row] of expected.entries())
      expect(actual[index]).toMatchObject(row);
  };
}

function arrivalSteps(
  input: WorkerArrivalInput,
  sends: Row[],
  options: { failEvidence?: boolean } = {},
): Step[] {
  const steps: Step[] = [
    ...start(),
    arrivalLock,
    workerLock,
    ...(sends.length
      ? [
          {
            query: /^select .* from `job_sends`.*for update$/,
            rows: sends,
            inspect: ({ query }: Request) =>
              expect(query).toMatch(
                /order by .*`job_sends`.`id` asc.*for update$/,
              ),
          },
        ]
      : []),
    { query: /^insert into `worker_arrivals`/ },
  ];
  const sendById = new Map(
    sends.map((row) => [
      row.id,
      jobSendRecordSchema.parse(JSON.parse(String(row.data))),
    ]),
  );
  const stock = input.outputs
    .filter((item) => item.matchingStatus === "matched")
    .map((item) => {
      const linked = item.sourceLinks[0];
      const send = linked ? sendById.get(linked.sendId) : undefined;
      if (!send) throw new Error("Missing matched fixture send");
      return {
        company_id: input.companyId,
        owner_id: send.ownerId,
        owner_type: send.ownerType,
        holder_id: input.companyId,
        holder_type: "factory",
        stage: "returned",
        kg: item.measurements.netKg,
        weight_supplied: Number(item.measurements.netKg !== null),
      };
    });
  if (stock.length)
    steps.push({
      query: /^insert into `batches`/,
      inspect: inspectRows(stock),
    });
  steps.push({
    ...outputInsert,
    inspect: inspectRows(
      input.outputs.map((item, position) => ({
        id: item.id,
        position,
        matching_status: item.matchingStatus,
        batch_id: item.matchingStatus === "matched" ? expect.any(String) : null,
        net_kg: item.measurements.netKg,
      })),
    ),
  });
  const sources = input.outputs.flatMap((item) =>
    item.sourceLinks.map((link) => ({
      output_id: item.id,
      send_id: link.sendId,
      source_batch_id: sendById.get(link.sendId)?.sourceBatchId,
      net_kg: link.netKg,
      cone_relation: link.coneRelation,
      cones: link.cones,
    })),
  );
  if (sources.length)
    steps.push({ ...sourceInsert, inspect: inspectRows(sources) });
  const ids = [
    ...new Set(
      input.outputs
        .filter((item) => item.matchingStatus === "matched")
        .flatMap((item) => item.sourceLinks.map((link) => link.sendId)),
    ),
  ].sort();
  if (ids.length) {
    const expected = ids.map((sendId) => {
      const parts = input.outputs.filter(
        (item) => item.matchingStatus === "matched",
      );
      const unknown = parts.some((item) =>
        item.sourceLinks.some(
          (link) =>
            link.sendId === sendId &&
            link.netKg === null &&
            (item.sourceLinks.length !== 1 || item.measurements.netKg === null),
        ),
      );
      const known = parts.reduce(
        (total, item) =>
          item.sourceLinks.reduce(
            (sum, link) =>
              link.sendId !== sendId
                ? sum
                : sum +
                  (link.netKg ??
                    (item.sourceLinks.length === 1
                      ? item.measurements.netKg
                      : null) ??
                    0),
            total,
          ),
        0,
      );
      return {
        send_id: sendId,
        sent_net_kg: 100,
        received_known_net_kg: known,
        unknown_return_count: Number(unknown),
      };
    });
    steps.push(
      {
        query: /^select .* from `worker_send_balances`.*for update$/,
        inspect: ({ query }) =>
          expect(query).toMatch(/order by .*`send_id` asc.*for update$/),
      },
      {
        query: /^insert into `worker_send_balances`/,
        inspect: inspectRows(expected),
      },
    );
  }
  steps.push(
    options.failEvidence ? { ...evidenceInsert, fail: true } : evidenceInsert,
    ...(options.failEvidence ? [rollback] : [operationUpdate, commit]),
  );
  return steps;
}

function canonical(value: unknown): string {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  ) {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new Error("invalid_test_value");
    return encoded;
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object")
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  throw new Error("invalid_test_value");
}

async function savedOperationRow(
  input: WorkerArrivalInput,
  currentOperation: ReturnType<typeof operation>,
  result: unknown,
): Promise<Row> {
  const normalized = workerArrivalCreateSchema.parse(input);
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      canonical({ scope: WORKER_ARRIVAL_CREATE_SCOPE, payload: normalized }),
    ),
  );
  return {
    user_id: auth.userId,
    id: currentOperation.id,
    created_at: currentOperation.createdAt,
    expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    scope: WORKER_ARRIVAL_CREATE_SCOPE,
    request_hash: Array.from(new Uint8Array(bytes), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join(""),
    state: "committed",
    result_version: 1,
    result: JSON.stringify(result),
  };
}

describe("worker arrival reads", () => {
  const portion = (
    arrivalId: string,
    options: {
      id: string;
      position: number;
      matchingStatus: string;
      netKg: number | null;
      batchId: string | null;
    },
  ): Row => ({
    "worker_return_outputs.id": options.id,
    "worker_return_outputs.arrival_id": arrivalId,
    "worker_return_outputs.position": options.position,
    "worker_return_outputs.batch_id": options.batchId,
    "worker_return_outputs.matching_status": options.matchingStatus,
    "worker_return_outputs.recovered": 0,
    "worker_return_outputs.qc_status": "unchecked",
    "worker_return_outputs.lot_no": null,
    "worker_return_outputs.color_id": null,
    "worker_return_outputs.denier": null,
    "worker_return_outputs.cones": null,
    "worker_return_outputs.bags": null,
    "worker_return_outputs.gross_kg": null,
    "worker_return_outputs.tare_kg": null,
    "worker_return_outputs.net_kg": options.netKg,
    "worker_return_outputs.gain_kg": null,
  });
  const link = (outputId: string, sendId: string): Row => ({
    "worker_return_sources.output_id": outputId,
    "worker_return_sources.send_id": sendId,
    "worker_return_sources.source_batch_id": `batch-${sendId}`,
    "worker_return_sources.net_kg": null,
    "worker_return_sources.cone_relation": "unknown",
    "worker_return_sources.cones": null,
  });
  const header = (arrivalId: string, revision = 3): Row => ({
    "worker_arrivals.id": arrivalId,
    "worker_arrivals.company_id": "company",
    "worker_arrivals.worker_id": "worker",
    "worker_arrivals.date": "2026-11-02",
    "worker_arrivals.challan_no": null,
    "worker_arrivals.worker_invoice_no": null,
    "worker_arrivals.notes": null,
    "worker_arrivals.gross_kg": 100,
    "worker_arrivals.tare_kg": 0,
    "worker_arrivals.net_kg": 100,
    "worker_arrivals.revision": revision,
    "worker_arrivals.created_by": "user",
    "worker_arrivals.updated_by": "user",
    "worker_arrivals.created_at": "2026-11-02T00:00:00.000Z",
    "worker_arrivals.updated_at": "2026-11-02T00:00:00.000Z",
  });
  const joinedRead =
    /^select .* from `worker_arrivals` left join `worker_return_outputs`.*left join `worker_return_sources`.*where /;

  test("one joined read keeps every portion and source in order from one snapshot", async () => {
    const arrivalId = crypto.randomUUID();
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    const unlinked = crypto.randomUUID();
    const row = header(arrivalId);
    const firstPortion = portion(arrivalId, {
      id: first,
      position: 0,
      matchingStatus: "matched",
      netKg: 40,
      batchId: "batch-portions",
    });
    const secondPortion = portion(arrivalId, {
      id: second,
      position: 1,
      matchingStatus: "matched",
      netKg: 30,
      batchId: "batch-second",
    });
    const unlinkedPortion = portion(arrivalId, {
      id: unlinked,
      position: 2,
      matchingStatus: "needs_matching",
      netKg: null,
      batchId: null,
    });
    const fixture = database([
      {
        query: joinedRead,
        rows: [
          { ...row, ...firstPortion, ...link(first, "send-a") },
          { ...row, ...firstPortion, ...link(first, "send-b") },
          { ...row, ...secondPortion, ...link(second, "send-a") },
          { ...row, ...unlinkedPortion },
        ],
        inspect: ({ query }) => {
          expect(query).toMatch(
            /left join `worker_return_outputs` on `worker_return_outputs`.`arrival_id` = `worker_arrivals`.`id`/,
          );
          expect(query).toMatch(
            /left join `worker_return_sources` on `worker_return_sources`.`output_id` = `worker_return_outputs`.`id`/,
          );
          // One snapshot read: no lock, and no separate portion or link read.
          expect(query).not.toContain("for update");
        },
      },
      {
        query:
          /^select .* from `job_sends` where .*order by .*`job_sends`.`id` asc$/,
        rows: [
          sendRow({ id: "send-a", ownerId: "owner-a", ownerType: "party" }),
          sendRow({ id: "send-b", ownerId: "owner-a", ownerType: "party" }),
        ],
      },
    ]);

    const record = await readWorkerArrival(fixture.db, arrivalId, "company");

    expect(record.arrival.outputs.map((output) => output.id)).toEqual([
      first,
      second,
      unlinked,
    ]);
    expect(
      record.arrival.outputs.map((output) =>
        output.sourceLinks.map((source) => source.sendId),
      ),
    ).toEqual([["send-a", "send-b"], ["send-a"], []]);
    expect(record.sources.map((source) => source.sendId)).toEqual([
      "send-a",
      "send-b",
    ]);
    expect(record.batches[unlinked]).toBeNull();
    expect(record.revision).toBe(3);
    // Two round trips: the joined snapshot, then the referenced sends.
    expect(fixture.queries).toHaveLength(2);
    fixture.done();
  });

  test("a joined read still distinguishes a missing arrival from a broken one", async () => {
    const missing = database([{ query: joinedRead }]);
    await expect(
      readWorkerArrival(missing.db, crypto.randomUUID(), "company"),
    ).rejects.toMatchObject({ code: "not_found" });
    missing.done();

    // A header without portions is a damaged record, not a missing one.
    const arrivalId = crypto.randomUUID();
    const incomplete = database([
      { query: joinedRead, rows: [header(arrivalId)] },
    ]);
    await expect(
      readWorkerArrival(incomplete.db, arrivalId, "company"),
    ).rejects.toMatchObject({ code: "job_work_conflict" });
    incomplete.done();
  });
});

test("arrival list counts only recorded unchecked portions for each arrival", async () => {
  const mixedId = crypto.randomUUID();
  const checkedId = crypto.randomUUID();
  const header = (id: string, date: string): Row => ({
    id,
    company_id: "company",
    worker_id: "worker",
    date,
    challan_no: null,
    notes: null,
    net_kg: null,
    revision: 1,
  });
  const portion = (arrivalId: string, qcStatus: string): Row => ({
    arrival_id: arrivalId,
    matching_status: "matched",
    recovered: 0,
    qc_status: qcStatus,
    net_kg: null,
  });
  const fixture = database([
    {
      query: /^select .* from `worker_arrivals`/,
      rows: [header(mixedId, "2026-11-03"), header(checkedId, "2026-11-02")],
    },
    {
      query: /^select .* from `worker_return_outputs`/,
      rows: [
        portion(mixedId, "unchecked"),
        portion(mixedId, "good"),
        portion(mixedId, "failed"),
        portion(mixedId, "unchecked"),
        portion(checkedId, "good"),
        portion(checkedId, "good"),
      ],
    },
  ]);

  const page = await listWorkerArrivals(fixture.db, "company");
  expect(page.arrivals).toMatchObject([
    {
      id: mixedId,
      portionCount: 4,
      uncheckedPortionCount: 2,
      failedPortionCount: 1,
    },
    {
      id: checkedId,
      portionCount: 2,
      uncheckedPortionCount: 0,
      failedPortionCount: 0,
    },
  ]);
  fixture.done();
});

describe("worker arrival writes", () => {
  test.each([5, null])(
    "a recovered portion (%s kg) preserves closure and settlements without guessing a weight",
    async (netKg) => {
      const input = arrival([
        output({ recovered: true, measurements: measurements({ netKg }) }),
      ]);
      const steps = arrivalSteps(input, [sendRow()]);
      const read = steps.find((step) =>
        step.query.test("select * from `worker_send_balances` for update"),
      );
      const write = steps.find((step) =>
        step.query.test("insert into `worker_send_balances`"),
      );
      if (!read || !write) throw new Error("Missing balance steps");
      read.rows = [
        {
          send_id: "send-a",
          company_id: "company",
          worker_id: "worker",
          sent_net_kg: 100,
          sent_cones: 100,
          received_known_net_kg: 80,
          unknown_return_count: 0,
          settled_missing_known_net_kg: 20,
          unknown_missing_settlement_count: 0,
          returned_same_cones_known: 0,
          unknown_same_cone_return_count: 0,
          non_comparable_return_count: 1,
          settled_missing_same_cones_known: 0,
          unknown_missing_cone_settlement_count: 0,
          revision: 4,
          physical_complete_at: "2026-11-02T00:00:00.000Z",
          closed_at: "2026-11-02T00:00:00.000Z",
          closed_by: "user",
          updated_at: "2026-11-02T00:00:00.000Z",
        },
      ];
      write.inspect = ({ query }) => {
        expect(insertedRows({ query })).toMatchObject([
          {
            received_known_net_kg: 80 + (netKg ?? 0),
            unknown_return_count: Number(netKg === null),
            settled_missing_known_net_kg: 20,
            revision: 5,
            closed_at: "2026-11-02T00:00:00.000Z",
          },
        ]);
        expect(query).not.toMatch(
          /`settled_missing_known_net_kg` =|`closed_at` =/,
        );
      };
      const data = database(steps);
      const result = await recordWorkerArrival(
        data.db,
        input,
        auth,
        operation(),
      );
      expect(result.record.arrival.outputs[0]?.recovered).toBe(true);
      expect(
        data.queries.some((query) =>
          /worker_missing_cases|worker_responsibility_events/.test(query),
        ),
      ).toBe(false);
      data.done();
    },
  );
  const physicallyCompleteRow: Row = {
    send_id: "send-a",
    company_id: "company",
    worker_id: "worker",
    sent_net_kg: 100,
    sent_cones: 100,
    received_known_net_kg: 80,
    unknown_return_count: 0,
    settled_missing_known_net_kg: 0,
    unknown_missing_settlement_count: 0,
    returned_same_cones_known: 0,
    unknown_same_cone_return_count: 0,
    non_comparable_return_count: 1,
    settled_missing_same_cones_known: 0,
    unknown_missing_cone_settlement_count: 0,
    revision: 4,
    physical_complete_at: "2026-11-02T00:00:00.000Z",
    closed_at: null,
    closed_by: null,
    updated_at: "2026-11-02T00:00:00.000Z",
  };
  test("physical completion with missing cases still open rejects a new ordinary portion", async () => {
    const input = arrival([
      output({ measurements: measurements({ netKg: 40 }) }),
    ]);
    const steps = arrivalSteps(input, [sendRow()]);
    const index = steps.findIndex((step) =>
      step.query.test("select * from `worker_send_balances` for update"),
    );
    const read = steps[index];
    if (!read) throw new Error("Missing balance read");
    read.rows = [physicallyCompleteRow];
    steps.splice(index + 1, Infinity, rollback);
    const data = database(steps);

    await expect(
      recordWorkerArrival(data.db, input, auth, operation()),
    ).rejects.toMatchObject({ code: "worker_send_closed" });
    expect(
      data.queries.some((query) =>
        /^insert into `worker_send_balances`/.test(query),
      ),
    ).toBe(false);
    expect(data.queries.at(-1)).toMatch(/^ROLLBACK$/);
    data.done();
  });
  test("physical completion with missing cases still open accepts a recovered portion", async () => {
    const input = arrival([
      output({ recovered: true, measurements: measurements({ netKg: 5 }) }),
    ]);
    const steps = arrivalSteps(input, [sendRow()]);
    const read = steps.find((step) =>
      step.query.test("select * from `worker_send_balances` for update"),
    );
    const write = steps.find((step) =>
      step.query.test("insert into `worker_send_balances`"),
    );
    if (!read || !write) throw new Error("Missing balance steps");
    read.rows = [physicallyCompleteRow];
    write.inspect = ({ query }) => {
      expect(insertedRows({ query })).toMatchObject([
        {
          received_known_net_kg: 85,
          physical_complete_at: "2026-11-02T00:00:00.000Z",
        },
      ]);
      expect(query).not.toMatch(/`closed_at` =/);
    };
    const data = database(steps);

    const result = await recordWorkerArrival(data.db, input, auth, operation());
    expect(result.record.arrival.outputs[0]?.recovered).toBe(true);
    data.done();
  });
  test("200 portions and sources keep distinct ownership and unknown weights within a bounded HTTP query count", async () => {
    const sends = Array.from({ length: 200 }, (_, index) =>
      sendRow({
        id: `send-${index.toString().padStart(3, "0")}`,
        ownerId: `owner-${index}`,
        ownerType: "party",
      }),
    );
    const portions = sends.map((row, index) =>
      output({
        lotNo: `PORTION-${index}`,
        measurements: measurements({ netKg: index % 2 ? null : 1 }),
        sourceLinks: [sourceLink(String(row.id))],
      }),
    );
    const body = arrival(portions);
    const data = database(arrivalSteps(body, sends));
    const result = await recordWorkerArrival(data.db, body, auth, operation());
    expect(result.record.arrival.outputs).toHaveLength(200);
    expect(new Set(Object.values(result.record.batches)).size).toBe(200);
    expect(data.queries.length).toBeLessThanOrEqual(24);
    for (const table of [
      "batches",
      "worker_return_outputs",
      "worker_return_sources",
      "worker_send_balances",
    ]) {
      const writes = data.queries.filter((query) =>
        query.startsWith(`insert into \`${table}\``),
      );
      expect(writes).toHaveLength(1);
      expect(insertedRows({ query: writes[0] ?? "" })).toHaveLength(200);
    }
    expect(
      result.record.contributions.filter((part) => part.hasUnknownWeight),
    ).toHaveLength(100);
    expect(
      result.record.contributions.reduce(
        (sum, part) => sum + part.knownNetKg,
        0,
      ),
    ).toBe(100);
    data.done();
  });
  test("an unweighed unmatched arrival stores NULL output weight without stock or balance", async () => {
    const unmatched = output({
      matchingStatus: "needs_matching",
      sourceLinks: [],
    });
    const input = arrival([unmatched]);
    const fixture = database(arrivalSteps(input, []));

    const result = await recordWorkerArrival(
      fixture.db,
      input,
      auth,
      operation(),
    );

    expect(result.record.arrival.outputs[0]?.measurements.netKg).toBeNull();
    expect(result.record.batches[unmatched.id]).toBeNull();
    expect(result.record.contributions).toEqual([]);
    expect(
      fixture.queries.some((query) => /^insert into `batches`/.test(query)),
    ).toBe(false);
    expect(
      fixture.queries.some((query) =>
        /^insert into `worker_send_balances`/.test(query),
      ),
    ).toBe(false);
    fixture.done();
  });

  test("a matched unweighed output creates NULL-weight stock and an unknown send contribution", async () => {
    const input = arrival([output()]);
    const fixture = database(arrivalSteps(input, [sendRow()]));

    const result = await recordWorkerArrival(
      fixture.db,
      input,
      auth,
      operation(),
    );

    expect(result.record.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 0, hasUnknownWeight: true },
    ]);
    expect(
      fixture.queries.some((query) => /^insert into `batches`/.test(query)),
    ).toBe(true);
    fixture.done();
  });

  test("101kg returned against a 100kg send stays 101kg without subtracting source tare", async () => {
    const input = arrival(
      [
        output({
          measurements: measurements({ grossKg: 110, tareKg: 9, netKg: 101 }),
        }),
      ],
      { measurements: measurements({ grossKg: 110, tareKg: 9, netKg: 101 }) },
    );
    const fixture = database(
      arrivalSteps(input, [
        sendRow({ tubeTare: { name: "Tube", grams: 1000 } }),
      ]),
    );

    const result = await recordWorkerArrival(
      fixture.db,
      input,
      auth,
      operation(),
    );

    expect(result.record.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 101, hasUnknownWeight: false },
    ]);
    expect(result.record.arrival.outputs[0]?.measurements.netKg).toBe(101);
    fixture.done();
  });

  test("one output can link two same-owner sends without inventing their shares", async () => {
    const input = arrival([
      output({
        measurements: measurements({ netKg: 20 }),
        sourceLinks: [sourceLink("send-a"), sourceLink("send-b")],
      }),
    ]);
    const fixture = database(
      arrivalSteps(input, [
        sendRow({ id: "send-a", ownerId: "owner-a", ownerType: "party" }),
        sendRow({ id: "send-b", ownerId: "owner-a", ownerType: "party" }),
      ]),
    );

    const result = await recordWorkerArrival(
      fixture.db,
      input,
      auth,
      operation(),
    );

    expect(result.record.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 0, hasUnknownWeight: true },
      { sendId: "send-b", knownNetKg: 0, hasUnknownWeight: true },
    ]);
    expect(
      fixture.queries.filter((query) => /^insert into `batches`/.test(query)),
    ).toHaveLength(1);
    expect(
      fixture.queries.filter((query) =>
        /^insert into `worker_return_sources`/.test(query),
      ),
    ).toHaveLength(1);
    fixture.done();
  });

  test("a matched and unmatched arrival releases stock and credits only the matched portion", async () => {
    const matched = output({
      measurements: measurements({ netKg: 40 }),
    });
    const unmatched = output({
      matchingStatus: "needs_matching",
      measurements: measurements({ netKg: 60 }),
      sourceLinks: [],
    });
    const input = arrival([matched, unmatched], {
      measurements: measurements({ netKg: 100 }),
    });
    const fixture = database(arrivalSteps(input, [sendRow()]));

    const result = await recordWorkerArrival(
      fixture.db,
      input,
      auth,
      operation(),
    );

    expect(result.record.batches[matched.id]).toEqual(expect.any(String));
    expect(result.record.batches[unmatched.id]).toBeNull();
    expect(result.record.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 40, hasUnknownWeight: false },
    ]);
    expect(
      fixture.queries.filter((query) => /^insert into `batches`/.test(query)),
    ).toHaveLength(1);
    fixture.done();
  });

  test.each([
    {
      name: "a send belonging to another company",
      sends: [sendRow({ companyId: "another-company" })],
      code: "invalid_job_work",
    },
    {
      name: "a send belonging to another worker",
      sends: [sendRow({ workerId: "another-worker" })],
      code: "invalid_job_work",
    },
    {
      name: "one output combining different owners",
      sends: [
        sendRow({ id: "send-a", ownerId: "owner-a", ownerType: "party" }),
        sendRow({ id: "send-b", ownerId: "owner-b", ownerType: "party" }),
      ],
      code: null,
    },
  ])(
    "rejects $name before arrival, stock, or balance writes",
    async ({ sends, code }) => {
      const links = sends.map((row) => sourceLink(String(row.id)));
      const input = arrival([output({ sourceLinks: links })]);
      const fixture = database([
        ...start(),
        arrivalLock,
        workerLock,
        {
          query: /^select .* from `job_sends`.*for update$/,
          rows: sends,
        },
        rollback,
      ]);

      const attempt = recordWorkerArrival(fixture.db, input, auth, operation());
      if (code) await expect(attempt).rejects.toMatchObject({ code });
      else await expect(attempt).rejects.toThrow();

      expect(
        fixture.queries.some((query) =>
          /^insert into `(?:worker_arrivals|batches|worker_return_outputs|worker_return_sources|worker_send_balances|worker_return_evidence)`/.test(
            query,
          ),
        ),
      ).toBe(false);
      fixture.done();
    },
  );

  test("evidence failure rolls back the arrival, output, stock, links, and balances", async () => {
    const input = arrival([
      output({ measurements: measurements({ netKg: 40 }) }),
    ]);
    const fixture = database(
      arrivalSteps(input, [sendRow()], { failEvidence: true }),
    );

    await expect(
      recordWorkerArrival(fixture.db, input, auth, operation()),
    ).rejects.toThrow();

    expect(
      fixture.queries.some((query) => /^insert into `batches`/.test(query)),
    ).toBe(true);
    expect(
      fixture.queries.some((query) =>
        /^insert into `worker_send_balances`/.test(query),
      ),
    ).toBe(true);
    expect(
      fixture.queries.some((query) =>
        /^insert into `worker_return_evidence`/.test(query),
      ),
    ).toBe(true);
    expect(fixture.queries.at(-1)).toMatch(/^ROLLBACK$/);
    expect(
      fixture.queries.some((query) => /^update `stock_operations`/.test(query)),
    ).toBe(false);
    fixture.done();
  });

  test("an exact operation retry returns saved proof; changed payload conflicts before new writes", async () => {
    const input = arrival([
      output({ measurements: measurements({ netKg: 40 }) }),
    ]);
    const currentOperation = operation();
    const first = database(arrivalSteps(input, [sendRow()]));
    const savedResult = await recordWorkerArrival(
      first.db,
      input,
      auth,
      currentOperation,
    );
    first.done();

    const row = await savedOperationRow(input, currentOperation, savedResult);
    const replay = database([...start(row), commit]);
    expect(
      await recordWorkerArrival(replay.db, input, auth, currentOperation),
    ).toEqual(savedResult);
    replay.done();

    const conflict = database([...start(row), rollback]);
    await expect(
      recordWorkerArrival(
        conflict.db,
        { ...input, notes: "Changed after save" },
        auth,
        currentOperation,
      ),
    ).rejects.toMatchObject({ code: "operation_conflict" });
    conflict.done();
    const recoveryConflict = database([...start(row), rollback]);
    await expect(
      recordWorkerArrival(
        recoveryConflict.db,
        {
          ...input,
          outputs: input.outputs.map((item) => ({ ...item, recovered: true })),
        },
        auth,
        currentOperation,
      ),
    ).rejects.toMatchObject({ code: "operation_conflict" });
    recoveryConflict.done();
  });
});

test("arrival list computes company total vs matching count and paginates backward on worker sort", async () => {
  const firstId = crypto.randomUUID();
  const secondId = crypto.randomUUID();
  const row = (id: string, date: string, workerName: string): Row => ({
    id,
    company_id: "company",
    worker_id: "worker",
    date,
    challan_no: null,
    notes: null,
    net_kg: null,
    revision: 1,
    register_worker_name: workerName.toLowerCase(),
    name: workerName,
  });
  const portion = (arrivalId: string): Row => ({
    arrival_id: arrivalId,
    matching_status: "matched",
    recovered: 0,
    qc_status: "good",
    net_kg: null,
  });
  const fixture = database([
    {
      query: /^select .* from `worker_arrivals`/,
      rows: [
        row(secondId, "2026-11-02", "Beta"),
        row(firstId, "2026-11-03", "Alpha"),
      ],
      inspect: ({ query }) => {
        expect(query).toContain(
          "lower(coalesce(`parties`.`name`, 'Worker unavailable')) < 'gamma'",
        );
        expect(query).toContain(
          "order by lower(coalesce(`parties`.`name`, 'Worker unavailable')) desc",
        );
      },
    },
    {
      query: /^select count\(\*\) from `worker_arrivals`.*left join `parties`/,
      rows: [{ "count(*)": 2 }],
    },
    {
      query: /^select count\(\*\) from `worker_arrivals`/,
      rows: [{ "count(*)": 7 }],
    },
    {
      query:
        /^select .* from `worker_arrivals` left join \(select .* from `worker_return_outputs`/,
      rows: [
        {
          "count(*)": 2,
          received_kg: 80,
          unweighed_count: 0,
          partly_matched_count: 1,
          needs_matching_count: 0,
        },
      ],
    },
    {
      query: /^select .* from `worker_return_outputs`/,
      rows: [portion(firstId), portion(secondId)],
    },
  ]);

  const page = await listWorkerArrivals(
    fixture.db,
    "company",
    {
      date: "2026-11-04",
      id: crypto.randomUUID(),
      worker: "gamma",
      edge: "prev",
    },
    { q: "alpha", sort: "worker", direction: "asc" },
  );
  expect(page.total).toBe(7);
  expect(page.totalMatching).toBe(2);
  expect(page.summary).toEqual({
    totalMatching: 2,
    netKg: 80,
    unweighedCount: 0,
    partlyMatchedCount: 1,
    needsMatchingCount: 0,
  });
  expect(page.arrivals.map((item) => item.id)).toEqual([firstId, secondId]);
  expect(page.arrivals[0]?.workerName).toBe("Alpha");
  expect(page.prevCursor).toBeNull();
  expect(page.nextCursor?.id).toBe(secondId);
  fixture.done();
});
