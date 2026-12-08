import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { jobSendRecordSchema } from "@kataria-syntex/shared/job-work";
import { workerArrivalUpdateSchema } from "@kataria-syntex/shared/worker-arrival";
import { fixtureAuth, writeAuthority } from "../db/auth-fixture";
import { updateWorkerArrival } from "./worker-arrival-update";
import { insertedRows } from "../db/sql-fixture";

type Row = Record<string, string | number | null>;
const auth = fixtureAuth("user");
const arrivalId = "f2b723e8-0863-4cff-9453-56e22718d395";
const outputId = "785347c1-c878-44aa-a31c-f4e718ff38e6";
const secondId = "080c243d-2d25-4ec8-987b-d34c7950a77d";
const at = "2026-11-01T00:00:00.000Z";
const empty = { grossKg: null, tareKg: null, netKg: null };
const send = jobSendRecordSchema.parse({
  id: "send",
  companyId: "company",
  number: "JW-1",
  date: "2026-11-01",
  workerId: "worker",
  workerName: "Worker",
  workerAddress: null,
  workerGstin: null,
  companyName: "Company",
  companyAddress: null,
  companyGstin: null,
  companyPan: null,
  companyMobile: null,
  companyTerms: null,
  ownerId: "company",
  ownerType: "company",
  ownerName: "Company",
  sourceBatchId: "original",
  lotNo: null,
  denier: null,
  material: "raw",
  grossKg: 100,
  lessKg: 0,
  netKg: 100,
  allMaterialMoved: false,
  bags: 0,
  cones: null,
  capacityCones: null,
  alertDays: null,
  tubeTare: null,
  bagTare: null,
  manualLess: true,
  remarks: null,
  byName: "User",
  createdAt: at,
  rows: [],
});
const output = (
  id = outputId,
  netKg: number | null = null,
  matched = true,
  qcStatus: "unchecked" | "good" | "failed" = "failed",
) => ({
  id,
  matchingStatus: matched ? ("matched" as const) : ("needs_matching" as const),
  measurements: { ...empty, netKg },
  recovered: false,
  qcStatus,
  lotNo: null,
  denier: null,
  colorId: null,
  bags: null,
  cones: null,
  sourceLinks: matched
    ? [
        {
          sendId: "send",
          netKg: null,
          coneRelation: "unknown" as const,
          cones: null,
        },
      ]
    : [],
});
const input = (
  outputs = [output(outputId, 98)],
  reason: string | null = null,
) =>
  workerArrivalUpdateSchema.parse({
    arrival: {
      id: arrivalId,
      companyId: "company",
      workerId: "worker",
      date: "2026-11-02",
      challanNo: null,
      notes: null,
      measurements: empty,
      outputs,
    },
    expectedRevision: 1,
    reason,
  });

function fixture(
  options: {
    oldNet?: number | null;
    matched?: boolean;
    allocated?: number;
    second?: boolean;
    headerNet?: number | null;
    received?: number;
    closed?: boolean;
    physicalComplete?: boolean;
    qc?: "unchecked" | "good" | "failed";
    recovered?: boolean;
    failEvidence?: boolean;
    portions?: number;
    replaceSources?: boolean;
  } = {},
) {
  const matched = options.matched ?? true;
  const queries: string[] = [];
  const batchId = "returned-stock";
  const rows: Record<string, Row[]> = {
    users: [
      {
        id: auth.userId,
        role: "super_admin",
        status: "active",
        permission_version: auth.permissionVersion,
        work_role_id: null,
      },
    ],
    devices: [
      {
        id: auth.deviceId,
        revoked_at: null,
        last_seen_at: new Date().toISOString(),
      },
    ],
    sessions: [
      {
        id: auth.sessionId,
        revoked_at: null,
        expires_at: new Date(Date.now() + 86400000).toISOString(),
      },
    ],
    app_settings: [{ key: "owner_id", value: auth.userId }],
    companies: [{ id: "company" }],
    stock_operations: [],
    worker_arrivals: [
      {
        id: arrivalId,
        company_id: "company",
        worker_id: "worker",
        date: "2026-11-02",
        challan_no: null,
        notes: null,
        gross_kg: null,
        tare_kg: null,
        net_kg: options.headerNet ?? null,
        revision: 1,
        created_by: "user",
        updated_by: "user",
        created_at: at,
        updated_at: at,
      },
    ],
    worker_return_outputs: [
      {
        id: outputId,
        position: 0,
        arrival_id: arrivalId,
        batch_id: matched ? batchId : null,
        matching_status: matched ? "matched" : "needs_matching",
        recovered: Number(options.recovered ?? false),
        qc_status: options.qc ?? "failed",
        gross_kg: null,
        tare_kg: null,
        net_kg: options.oldNet ?? null,
        lot_no: null,
        color_id: null,
        denier: null,
        cones: null,
        bags: null,
      },
      ...(options.second
        ? [
            {
              id: secondId,
              position: 1,
              arrival_id: arrivalId,
              batch_id: null,
              matching_status: "needs_matching",
              recovered: 0,
              qc_status: options.qc ?? "failed",
              gross_kg: null,
              tare_kg: null,
              net_kg: 60,
              lot_no: null,
              color_id: null,
              denier: null,
              cones: null,
              bags: null,
            },
          ]
        : []),
    ],
    worker_return_sources: matched
      ? [
          {
            output_id: outputId,
            send_id: "send",
            source_batch_id: "original",
            net_kg: null,
            cone_relation: "unknown",
            cones: null,
          },
        ]
      : [],
    job_sends: [
      {
        id: "send",
        company_id: "company",
        worker_id: "worker",
        source_batch_id: "original",
        data: JSON.stringify(send),
      },
    ],
    batches: [
      {
        id: batchId,
        company_id: "company",
        owner_id: "company",
        owner_type: "company",
        holder_id: "company",
        holder_type: "factory",
        stage: "returned",
        kg: options.oldNet ?? null,
        allocated_kg: options.allocated ?? 0,
        stock_revision: 1,
        quantity_review_required: 0,
        all_material_moved: 1,
        weight_supplied: Number(
          options.oldNet !== undefined && options.oldNet !== null,
        ),
        deleted_at: null,
        lot_no: null,
        denier: null,
        color_id: null,
        cones: null,
        created_at: at,
        updated_at: at,
      },
    ],
    worker_send_balances: matched
      ? [
          {
            send_id: "send",
            company_id: "company",
            worker_id: "worker",
            sent_net_kg: 100,
            received_known_net_kg: options.received ?? options.oldNet ?? 0,
            unknown_return_count: options.oldNet == null ? 1 : 0,
            settled_missing_known_net_kg: 0,
            unknown_missing_settlement_count: 0,
            sent_cones: null,
            returned_same_cones_known: 0,
            unknown_same_cone_return_count: 0,
            non_comparable_return_count: 1,
            settled_missing_same_cones_known: 0,
            unknown_missing_cone_settlement_count: 0,
            revision: 1,
            physical_complete_at:
              options.closed || options.physicalComplete ? at : null,
            closed_at: options.closed ? at : null,
            closed_by: options.closed ? "user" : null,
            updated_at: at,
          },
        ]
      : [],
  };
  for (const step of writeAuthority(auth.userId)) {
    const table = /from `([^`]+)`/.exec(step.query.source)?.[1];
    if (table) rows[table] = [step.row];
  }
  if (options.portions) {
    const baseOutput = rows.worker_return_outputs?.[0];
    const baseStock = rows.batches?.[0];
    const baseBalance = rows.worker_send_balances?.[0];
    if (!baseOutput || !baseStock || !baseBalance)
      throw new Error("Missing measured fixture baseline");
    rows.worker_return_outputs = Array.from(
      { length: options.portions },
      (_, index) => ({
        ...baseOutput,
        id: largeOutputId(index),
        position: index,
        batch_id: `returned-${index}`,
      }),
    );
    rows.batches = rows.worker_return_outputs.map((row) => ({
      ...baseStock,
      id: row.batch_id ?? "",
    }));
    rows.worker_return_sources = rows.worker_return_outputs.map(
      (row, index) => ({
        output_id: row.id ?? "",
        send_id: `send-${index}`,
        source_batch_id: `source-${index}`,
        net_kg: null,
        cone_relation: "unknown",
        cones: null,
      }),
    );
    rows.job_sends = rows.worker_return_outputs.map((_, index) => ({
      id: `send-${index}`,
      company_id: "company",
      worker_id: "worker",
      source_batch_id: `source-${index}`,
      data: JSON.stringify({
        ...send,
        id: `send-${index}`,
        sourceBatchId: `source-${index}`,
      }),
    }));
    if (options.replaceSources)
      rows.job_sends.push(
        ...rows.worker_return_outputs.map((_, index) => ({
          id: `new-send-${index}`,
          company_id: "company",
          worker_id: "worker",
          source_batch_id: `new-source-${index}`,
          data: JSON.stringify({
            ...send,
            id: `new-send-${index}`,
            sourceBatchId: `new-source-${index}`,
          }),
        })),
      );
    rows.worker_send_balances = rows.worker_return_outputs.map((_, index) => ({
      ...baseBalance,
      send_id: `send-${index}`,
    }));
  }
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
        throw new Error("bad_request");
      const query = body.query;
      queries.push(query);
      const table = /\bfrom `([^`]+)`/i.exec(query)?.[1];
      if (table && !Object.hasOwn(rows, table))
        throw new Error(`Unexpected table: ${table}`);
      const selected = table
        ? (rows[table] ?? []).filter(
            (row) =>
              table !== "job_sends" ||
              !options.replaceSources ||
              query.includes(`'${String(row.id)}'`),
          )
        : [];
      const fields =
        /^select (.+?) from /i
          .exec(query)?.[1]
          ?.split(", ")
          .map(
            (part) => [...part.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? part,
          ) ?? [];
      const fail =
        options.failEvidence &&
        query.startsWith("insert into `worker_return_evidence`");
      return Response.json(
        fail
          ? { code: "1105", message: "Synthetic evidence failure" }
          : {
              rows: selected.map((row) =>
                fields.map((field) =>
                  row[field] == null ? null : String(row[field]),
                ),
              ),
              types: fields.map((name) => ({
                name,
                type:
                  typeof selected[0]?.[name] === "number"
                    ? "DOUBLE"
                    : "VARCHAR",
              })),
              rowsAffected: 1,
            },
        {
          status: fail ? 400 : 200,
          headers: { "TiDB-Session": "update-test-session" },
        },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}
const operation = () => ({
  id: crypto.randomUUID(),
  createdAt: new Date().toISOString(),
});
const largeOutputId = (index: number) =>
  `${index.toString(16).padStart(8, "0")}-1234-4567-89ab-0123456789ab`;

describe("revising an existing worker arrival", () => {
  test("replacing 200 original source links updates all 400 balances without extra per-source queries", async () => {
    const data = fixture({ oldNet: 1, portions: 200, replaceSources: true });
    const body = input(
      Array.from({ length: 200 }, (_, index) => ({
        ...output(largeOutputId(index), 2),
        sourceLinks: [
          {
            sendId: `new-send-${index}`,
            netKg: null,
            coneRelation: "unknown" as const,
            cones: null,
          },
        ],
      })),
      "Corrected the original send references",
    );
    const result = await updateWorkerArrival(data.db, body, auth, operation());
    expect(data.queries.length).toBeLessThanOrEqual(30);
    expect(Object.values(result.record.batches)).toEqual(
      Array.from({ length: 200 }, (_, index) => `returned-${index}`),
    );
    const balanceWrite = data.queries.find((query) =>
      query.startsWith("insert into `worker_send_balances`"),
    );
    if (!balanceWrite) throw new Error("Missing balance update");
    const projections = insertedRows({ query: balanceWrite });
    expect(projections).toHaveLength(400);
    expect(
      projections
        .filter((row) => String(row.send_id).startsWith("new-send-"))
        .every((row) => row.received_known_net_kg === 2 && row.revision === 1),
    ).toBe(true);
    expect(
      projections
        .filter((row) => !String(row.send_id).startsWith("new-send-"))
        .every((row) => row.received_known_net_kg === 0 && row.revision === 2),
    ).toBe(true);
    expect(result.record.contributions).toHaveLength(200);
  });
  test("200 measured portions update once each with bounded locked reads and writes", async () => {
    const data = fixture({ oldNet: 1, portions: 200 });
    const body = input(
      Array.from({ length: 200 }, (_, index) => ({
        ...output(largeOutputId(index), index + 2),
        sourceLinks: [
          {
            sendId: `send-${index}`,
            netKg: null,
            coneRelation: "unknown" as const,
            cones: null,
          },
        ],
      })),
      "Measured the returned portions again",
    );
    const result = await updateWorkerArrival(data.db, body, auth, operation());
    expect(data.queries.length).toBeLessThanOrEqual(30);
    expect(result.record.arrival.outputs).toHaveLength(200);
    expect(Object.values(result.record.batches)).toEqual(
      Array.from({ length: 200 }, (_, index) => `returned-${index}`),
    );
    const stockReads = data.queries.filter((query) =>
      query.includes("from `batches`"),
    );
    expect(stockReads).toHaveLength(1);
    expect(stockReads[0]).toMatch(/order by .*`id` asc.*for update$/);
    for (const table of ["batches", "worker_return_outputs"]) {
      expect(
        data.queries.filter((query) => query.startsWith(`update \`${table}\``)),
      ).toHaveLength(1);
    }
    const balanceWrite = data.queries.find((query) =>
      query.startsWith("insert into `worker_send_balances`"),
    );
    if (!balanceWrite) throw new Error("Missing balance write");
    const projections = insertedRows({ query: balanceWrite });
    expect(projections).toHaveLength(200);
    const stockWrite = data.queries.find((query) =>
      query.startsWith("update `batches`"),
    );
    const kgCases = stockWrite?.match(/`kg` = case (.*?) end/)?.[1];
    if (!kgCases) throw new Error("Missing per-stock weight update");
    for (const row of projections) {
      if (typeof row.send_id !== "string")
        throw new Error("Missing send identity");
      const index = Number(row.send_id.slice("send-".length));
      expect(row).toMatchObject({
        received_known_net_kg: index + 2,
        unknown_return_count: 0,
        revision: 2,
      });
      expect(kgCases).toContain(`when 'returned-${index}' then ${index + 2} `);
      expect(
        result.record.contributions.find((part) => part.sendId === row.send_id),
      ).toMatchObject({ knownNetKg: index + 2, hasUnknownWeight: false });
    }
    expect(data.queries.at(-1)).toBe("COMMIT");
  });
  test("weighing an unweighed return updates its existing stock and removes the unknown contribution once", async () => {
    const data = fixture();
    const result = await updateWorkerArrival(
      data.db,
      input(),
      auth,
      operation(),
    );
    expect(result.record.batches[outputId]).toBe("returned-stock");
    expect(
      data.queries.find((query) =>
        query.includes("from `worker_return_outputs`"),
      ),
    ).toMatch(/order by .*`position`.*`id`.*for update$/);
    expect(result.record.revision).toBe(2);
    expect(result.record.arrival.outputs[0]?.qcStatus).toBe("failed");
    expect(result.record.contributions).toEqual([
      { sendId: "send", knownNetKg: 98, hasUnknownWeight: false },
    ]);
    expect(
      data.queries.filter((query) => query.startsWith("insert into `batches`")),
    ).toHaveLength(0);
    const projectionWrite = data.queries.find((query) =>
      query.startsWith("insert into `worker_send_balances`"),
    );
    if (!projectionWrite) throw new Error("Missing balance write");
    expect(insertedRows({ query: projectionWrite })).toMatchObject([
      { send_id: "send", received_known_net_kg: 98, unknown_return_count: 0 },
    ]);
    expect(data.queries.at(-1)).toBe("COMMIT");
  });
  test("matching an arrival creates one stock batch on the same physical output", async () => {
    const data = fixture({ matched: false });
    const result = await updateWorkerArrival(
      data.db,
      input([output(outputId, 40)]),
      auth,
      operation(),
    );
    expect(result.record.arrival.id).toBe(arrivalId);
    expect(result.record.arrival.outputs[0]?.id).toBe(outputId);
    expect(result.record.batches[outputId]).toBeTruthy();
    expect(
      data.queries.filter((query) => query.startsWith("insert into `batches`")),
    ).toHaveLength(1);
    expect(
      data.queries.some((query) =>
        query.startsWith("insert into `worker_arrivals`"),
      ),
    ).toBe(false);
  });
  test("matching the second portion credits only its additional 60kg", async () => {
    const data = fixture({
      oldNet: 40,
      received: 40,
      headerNet: 100,
      second: true,
    });
    const next = input([output(outputId, 40), output(secondId, 60)]);
    next.arrival.measurements.netKg = 100;
    const result = await updateWorkerArrival(data.db, next, auth, operation());
    expect(result.record.batches[outputId]).toBe("returned-stock");
    expect(result.record.contributions[0]?.knownNetKg).toBe(100);
    expect(
      data.queries.find((query) =>
        query.startsWith("insert into `worker_send_balances`"),
      ),
    ).toContain("100, 0");
    expect(
      data.queries.filter((query) => query.startsWith("insert into `batches`")),
    ).toHaveLength(1);
  });
  test("stale revisions roll back before changing stock", async () => {
    const data = fixture();
    const next = input();
    next.expectedRevision = 2;
    await expect(
      updateWorkerArrival(data.db, next, auth, operation()),
    ).rejects.toMatchObject({ code: "job_work_conflict" });
    expect(
      data.queries.some((query) => query.startsWith("update `batches`")),
    ).toBe(false);
    expect(data.queries.at(-1)).toBe("ROLLBACK");
  });
  test("replacing a known return weight requires a correction reason", async () => {
    const data = fixture({ oldNet: 40 });
    await expect(
      updateWorkerArrival(
        data.db,
        input([output(outputId, 35)]),
        auth,
        operation(),
      ),
    ).rejects.toMatchObject({ code: "return_correction_required" });
    expect(
      data.queries.some((query) => query.startsWith("update `batches`")),
    ).toBe(false);
    expect(data.queries.at(-1)).toBe("ROLLBACK");
  });
  test.each([false, true])(
    "a used-stock correction (recovered %s) retains closure and places its quantity mismatch on hold",
    async (recovered) => {
      const data = fixture({
        oldNet: 40,
        allocated: 30,
        closed: true,
        recovered,
      });
      const result = await updateWorkerArrival(
        data.db,
        input(
          [{ ...output(outputId, 20), recovered }],
          "Corrected the original return weighing",
        ),
        auth,
        operation(),
      );
      expect(result.record.batches[outputId]).toBe("returned-stock");
      expect(result.record.arrival.outputs[0]?.recovered).toBe(recovered);
      const stockWrite = data.queries.find((query) =>
        query.startsWith("update `batches`"),
      );
      expect(stockWrite).toMatch(
        /\x60kg\x60 = case .*when 'returned-stock' then 20 /,
      );
      expect(stockWrite).toMatch(
        /\x60quantity_review_required\x60 = case .*when 'returned-stock' then 1 /,
      );
      expect(stockWrite).not.toMatch(/`all_material_moved` =/);
      expect(
        data.queries.find((query) =>
          query.startsWith("insert into `worker_send_balances`"),
        ),
      ).not.toMatch(/`closed_at` =/);
    },
  );
  test("another portion cannot bypass a closed send merely because one portion was already matched", async () => {
    for (const recovered of [false, true]) {
      const data = fixture({ oldNet: 40, second: true, closed: true });
      const next = input(
        [output(outputId, 40), { ...output(secondId, 5), recovered }],
        "Identified another physical portion",
      );
      if (!recovered) {
        await expect(
          updateWorkerArrival(data.db, next, auth, operation()),
        ).rejects.toMatchObject({ code: "worker_send_closed" });
        expect(data.queries.at(-1)).toBe("ROLLBACK");
      } else {
        const result = await updateWorkerArrival(
          data.db,
          next,
          auth,
          operation(),
        );
        expect(result.record.arrival.outputs[1]?.recovered).toBe(true);
        const written = data.queries.find((query) =>
          query.startsWith("insert into `worker_send_balances`"),
        );
        if (!written) throw new Error("Missing balance update");
        expect(insertedRows({ query: written })[0]?.received_known_net_kg).toBe(
          45,
        );
        expect(written).not.toMatch(/`closed_at` =/);
      }
    }
  });
  test("evidence failure rolls back stock and projection changes together", async () => {
    const data = fixture({ failEvidence: true });
    await expect(
      updateWorkerArrival(data.db, input(), auth, operation()),
    ).rejects.toThrow();
    expect(
      data.queries.some((query) => query.startsWith("update `batches`")),
    ).toBe(true);
    expect(
      data.queries.some((query) =>
        query.startsWith("insert into `worker_send_balances`"),
      ),
    ).toBe(true);
    expect(data.queries.at(-1)).toBe("ROLLBACK");
    expect(
      data.queries.some((query) =>
        query.startsWith("update `stock_operations`"),
      ),
    ).toBe(false);
  });
  test("unmatching a portion whose yarn has not moved retires its returned batch", async () => {
    const data = fixture({ oldNet: 40, qc: "good" });
    const result = await updateWorkerArrival(
      data.db,
      input([output(outputId, null, false)], "Unmatched the wrong portion"),
      auth,
      operation(),
    );
    expect(result.record.arrival.outputs[0]?.matchingStatus).toBe(
      "needs_matching",
    );
    expect(result.record.batches[outputId]).toBeNull();
    const stockWrite = data.queries.find((query) =>
      query.startsWith("update `batches`"),
    );
    expect(stockWrite).toMatch(
      /`deleted_at` = case .*when 'returned-stock' then '[\d-]+T[\d:.]+Z'/,
    );
    expect(stockWrite).toMatch(
      /`stock_revision` = case .*when 'returned-stock' then 2 /,
    );
    expect(
      data.queries.find((query) =>
        query.startsWith("update `worker_return_outputs`"),
      ),
    ).toMatch(/`batch_id` = case .*then null /);
    expect(data.queries.at(-1)).toBe("COMMIT");
  });
  test("unmatching a portion already moved into packing is rejected", async () => {
    const data = fixture({ oldNet: 40, allocated: 30, qc: "good" });
    await expect(
      updateWorkerArrival(
        data.db,
        input([output(outputId, null, false)], "Unmatched the wrong portion"),
        auth,
        operation(),
      ),
    ).rejects.toMatchObject({ code: "stock_already_moved" });
    expect(
      data.queries.some((query) => query.startsWith("update `batches`")),
    ).toBe(false);
    expect(data.queries.at(-1)).toBe("ROLLBACK");
  });
  test("rematching after an unmatch creates a fresh batch instead of reusing a retired one", async () => {
    const data = fixture({ matched: false, oldNet: 40, qc: "good" });
    const result = await updateWorkerArrival(
      data.db,
      input([output(outputId, 40)]),
      auth,
      operation(),
    );
    expect(result.record.batches[outputId]).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.record.batches[outputId]).not.toBe("returned-stock");
    expect(
      data.queries.filter((query) => query.startsWith("insert into `batches`")),
    ).toHaveLength(1);
    expect(
      data.queries.some((query) => query.startsWith("update `batches`")),
    ).toBe(false);
  });
  test("failing the quality check of a returned batch already moved into packing is rejected", async () => {
    const data = fixture({ oldNet: 40, allocated: 30, qc: "good" });
    await expect(
      updateWorkerArrival(
        data.db,
        input([{ ...output(outputId, 40), qcStatus: "failed" }]),
        auth,
        operation(),
      ),
    ).rejects.toMatchObject({ code: "stock_already_moved" });
    expect(
      data.queries.some((query) => query.startsWith("update `batches`")),
    ).toBe(false);
    expect(data.queries.at(-1)).toBe("ROLLBACK");
  });
  test("failing the quality check of an unmoved returned batch is recorded", async () => {
    const data = fixture({ oldNet: 40, qc: "good" });
    const result = await updateWorkerArrival(
      data.db,
      input([{ ...output(outputId, 40), qcStatus: "failed" }]),
      auth,
      operation(),
    );
    expect(result.record.arrival.outputs[0]?.qcStatus).toBe("failed");
    expect(result.record.batches[outputId]).toBe("returned-stock");
    expect(
      data.queries.find((query) => query.startsWith("update `batches`")),
    ).not.toMatch(/`deleted_at` = case .*then '[\d-]+T/);
    expect(data.queries.at(-1)).toBe("COMMIT");
  });
  test("physical completion without a closed send still blocks a newly matched portion", async () => {
    const data = fixture({
      oldNet: 40,
      second: true,
      physicalComplete: true,
    });
    await expect(
      updateWorkerArrival(
        data.db,
        input(
          [output(outputId, 40), output(secondId, 5)],
          "Identified another physical portion",
        ),
        auth,
        operation(),
      ),
    ).rejects.toMatchObject({ code: "worker_send_closed" });
    expect(
      data.queries.some((query) =>
        query.startsWith("insert into `worker_send_balances`"),
      ),
    ).toBe(false);
    expect(data.queries.at(-1)).toBe("ROLLBACK");
  });
  test("physical completion without a closed send still accepts recovered yarn and corrections", async () => {
    const recoveredFixture = fixture({
      oldNet: 40,
      second: true,
      physicalComplete: true,
    });
    const recovered = await updateWorkerArrival(
      recoveredFixture.db,
      input(
        [output(outputId, 40), { ...output(secondId, 5), recovered: true }],
        "Identified another recovered portion",
      ),
      auth,
      operation(),
    );
    expect(recovered.record.arrival.outputs[1]?.recovered).toBe(true);

    const correctedFixture = fixture({ oldNet: 40, physicalComplete: true });
    const corrected = await updateWorkerArrival(
      correctedFixture.db,
      input([output(outputId, 45)], "Corrected the return weighing"),
      auth,
      operation(),
    );
    expect(corrected.record.arrival.outputs[0]?.measurements.netKg).toBe(45);
    expect(correctedFixture.queries.at(-1)).toBe("COMMIT");
  });
});
