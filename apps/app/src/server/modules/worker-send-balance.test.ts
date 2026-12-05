import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { jobSendRecordSchema } from "@kataria-syntex/shared/job-work";
import { fixtureAuth, writeAuthority } from "../db/auth-fixture";
import {
  completeWorkerSend,
  readWorkerSendBalances,
} from "./worker-send-balance";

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
      // Transaction fixtures keep one session; independent reads run concurrently.
      if (cursor > 1 && steps[0]?.query.test("BEGIN"))
        expect(init?.headers["TiDB-Session"]).toBe(
          "worker-send-balance-test-session",
        );
      queries.push(query);
      step.inspect?.(request);

      if (step.fail)
        return Response.json(
          { code: "1105", message: "Simulated write failure" },
          {
            status: 400,
            headers: { "TiDB-Session": "worker-send-balance-test-session" },
          },
        );

      const rows = step.rows ?? (step.row ? [step.row] : []);
      const fields =
        /^select (.+?) from /i
          .exec(query)?.[1]
          ?.split(", ")
          .map(
            (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
          ) ?? [];
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((field) =>
              row[field] === undefined || row[field] === null
                ? null
                : String(row[field]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type: typeof rows[0]?.[name] === "number" ? "DOUBLE" : "VARCHAR",
          })),
          rowsAffected: step.changed ?? 1,
        },
        { headers: { "TiDB-Session": "worker-send-balance-test-session" } },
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

function operation() {
  return {
    id: "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b4",
    createdAt: new Date().toISOString(),
  };
}

function sendRow(): Row {
  const send = jobSendRecordSchema.parse({
    id: "send-a",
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
    sourceBatchId: "batch-a",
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
    tubeTare: null,
    bagTare: null,
    manualLess: false,
    remarks: null,
    byName: "User",
    createdAt: "2026-11-01T00:00:00.000Z",
    rows: [],
  });
  return {
    id: send.id,
    company_id: send.companyId,
    worker_id: send.workerId,
    source_batch_id: send.sourceBatchId,
    data: JSON.stringify(send),
  };
}

function projectionRow(overrides: Partial<Row> = {}): Row {
  return {
    send_id: "send-a",
    company_id: "company",
    worker_id: "worker",
    sent_net_kg: 100,
    received_known_net_kg: 0,
    unknown_return_count: 0,
    settled_missing_known_net_kg: 0,
    unknown_missing_settlement_count: 0,
    sent_cones: 100,
    returned_same_cones_known: 0,
    unknown_same_cone_return_count: 0,
    non_comparable_return_count: 0,
    settled_missing_same_cones_known: 0,
    unknown_missing_cone_settlement_count: 0,
    revision: 1,
    physical_complete_at: null,
    closed_at: null,
    closed_by: null,
    updated_at: "2026-11-08T12:00:00.000Z",
    ...overrides,
  };
}

function readSteps(send: Row, projection?: Row): Step[] {
  return [
    {
      query: /^select .* from `job_sends`/,
      rows: [send],
    },
    {
      query: /^select .* from `worker_send_balances`/,
      rows: projection ? [projection] : [],
    },
  ];
}

function completeSteps(
  send: Row,
  projection: Row | undefined,
  tail: Step[],
): Step[] {
  return [
    begin,
    ...writeAuthority(auth.userId),
    companyLock,
    { query: /^select .* from `stock_operations`.*for update$/ },
    { query: /^insert into `stock_operations`/ },
    {
      query: /^select .* from `job_sends`.*for update$/,
      row: send,
    },
    {
      query: /^select .* from `worker_send_balances`.*for update$/,
      ...(projection ? { row: projection } : {}),
    },
    ...(tail.some((step) => step.query.test("update `worker_send_balances`"))
      ? [{ query: /^select .* from `worker_missing_cases`.*for update$/ }]
      : []),
    ...tail,
  ];
}

async function operationHash(): Promise<string> {
  const input = JSON.stringify({
    payload: {
      companyId: "company",
      expectedRevision: 1,
      sendId: "send-a",
    },
    scope: "worker.send.complete",
  });
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return Array.from(new Uint8Array(digest), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
}

describe("worker send balances", () => {
  test("all-returned completion cannot close an unresolved missing case", async () => {
    const steps = completeSteps(sendRow(), projectionRow(), [
      {
        query: /^select .* from `worker_missing_cases`.*for update$/,
        row: { id: "missing-case" },
      },
      rollback,
    ]);
    const fixture = database(steps);
    await expect(
      completeWorkerSend(
        fixture.db,
        { companyId: "company", sendId: "send-a", expectedRevision: 1 },
        auth,
        operation(),
      ),
    ).rejects.toMatchObject({ code: "missing_responsibility_open" });
    expect(
      fixture.queries.some((query) =>
        query.startsWith("update `worker_send_balances`"),
      ),
    ).toBe(false);
    fixture.done();
  });
  test("a fresh send has zero recorded returns and stays open without a projection", async () => {
    const steps = readSteps(sendRow(), undefined);
    const { db, queries, done } = database(steps);
    const balances = await readWorkerSendBalances(db, "company", ["send-a"]);

    expect(balances["send-a"]).toMatchObject({
      revision: 0,
      quantities: {
        sentNetKg: 100,
        receivedKg: 0,
        pendingKg: 100,
        varianceKg: null,
        closed: false,
      },
      coneBalance: { comparable: true, pendingCones: 100 },
      physicalCompleteAt: null,
      closedAt: null,
    });
    expect(queries.some((query) => query.includes("worker_arrivals"))).toBe(
      false,
    );
    done();
  });

  test("resolves known returns and same-cone settlements without auto-closing", async () => {
    const steps = readSteps(
      sendRow(),
      projectionRow({
        received_known_net_kg: 98,
        returned_same_cones_known: 98,
        settled_missing_known_net_kg: 1,
        settled_missing_same_cones_known: 2,
      }),
    );
    const { db, done } = database(steps);
    const [balance] = Object.values(
      await readWorkerSendBalances(db, "company", ["send-a"]),
    );

    expect(balance).toMatchObject({
      quantities: {
        receivedKg: 98,
        pendingKg: 1,
        varianceKg: null,
        closed: false,
      },
      coneBalance: { comparable: true, pendingCones: 0 },
    });
    done();
  });

  test("keeps unknown return weights and cone counts unknown", async () => {
    const steps = readSteps(
      sendRow(),
      projectionRow({
        received_known_net_kg: 40,
        unknown_return_count: 1,
        unknown_same_cone_return_count: 1,
      }),
    );
    const { db, done } = database(steps);
    const [balance] = Object.values(
      await readWorkerSendBalances(db, "company", ["send-a"]),
    );

    expect(balance).toMatchObject({
      quantities: {
        receivedKnownNetKg: 40,
        receivedKg: null,
        pendingKg: null,
        varianceKg: null,
        closed: false,
      },
      coneBalance: { comparable: false, pendingCones: null },
    });
    done();
  });

  test("marks a changed cone relation as non-comparable", async () => {
    const steps = readSteps(
      sendRow(),
      projectionRow({
        received_known_net_kg: 40,
        returned_same_cones_known: 40,
        non_comparable_return_count: 1,
      }),
    );
    const { db, done } = database(steps);
    const [balance] = Object.values(
      await readWorkerSendBalances(db, "company", ["send-a"]),
    );

    expect(balance?.coneBalance).toEqual({
      comparable: false,
      pendingCones: null,
    });
    done();
  });

  test("allows a measured gain while keeping an open balance open", async () => {
    const steps = readSteps(
      sendRow(),
      projectionRow({
        received_known_net_kg: 101,
        returned_same_cones_known: 101,
      }),
    );
    const { db, done } = database(steps);
    const [balance] = Object.values(
      await readWorkerSendBalances(db, "company", ["send-a"]),
    );

    expect(balance).toMatchObject({
      quantities: {
        sentNetKg: 100,
        receivedKg: 101,
        pendingKg: 0,
        varianceKg: null,
        closed: false,
      },
      coneBalance: { comparable: true, pendingCones: 0 },
    });
    done();
  });

  test("completion closes explicitly, preserves unknown variance, and increments revision", async () => {
    const op = operation();
    const steps = completeSteps(
      sendRow(),
      projectionRow({
        revision: 4,
        received_known_net_kg: 40,
        unknown_return_count: 1,
        unknown_same_cone_return_count: 1,
      }),
      [
        {
          query: /^update `worker_send_balances`/,
          inspect: ({ query }) => {
            expect(query).toContain("`physical_complete_at` =");
            expect(query).toContain("`closed_at` =");
            expect(query).toContain("`closed_by` =");
          },
        },
        { query: /^update `stock_operations`/ },
        commit,
      ],
    );
    const { db, done } = database(steps);
    const result = await completeWorkerSend(
      db,
      { companyId: "company", sendId: "send-a", expectedRevision: 4 },
      auth,
      op,
    );

    expect(result).toMatchObject({
      operationId: op.id,
      balance: {
        revision: 5,
        quantities: {
          receivedKnownNetKg: 40,
          receivedKg: null,
          pendingKg: 0,
          varianceKg: null,
          closed: true,
        },
        coneBalance: { comparable: false, pendingCones: null },
      },
    });
    expect(result.balance.physicalCompleteAt).toBe(result.balance.closedAt);
    done();
  });

  test("completion records a negative or positive measured variance", async () => {
    for (const { receivedKg, varianceKg } of [
      { receivedKg: 98, varianceKg: -2 },
      { receivedKg: 101, varianceKg: 1 },
    ]) {
      const op = operation();
      const steps = completeSteps(
        sendRow(),
        projectionRow({
          received_known_net_kg: receivedKg,
          returned_same_cones_known: receivedKg,
        }),
        [
          { query: /^update `worker_send_balances`/ },
          { query: /^update `stock_operations`/ },
          commit,
        ],
      );
      const { db, done } = database(steps);
      const result = await completeWorkerSend(
        db,
        { companyId: "company", sendId: "send-a", expectedRevision: 1 },
        auth,
        op,
      );

      expect(result.balance.quantities).toMatchObject({
        receivedKg,
        pendingKg: 0,
        varianceKg,
        closed: true,
      });
      done();
    }
  });

  test("rejects a stale revision before writing the projection", async () => {
    const op = operation();
    const steps = completeSteps(sendRow(), projectionRow({ revision: 4 }), [
      rollback,
    ]);
    const { db, done } = database(steps);

    await expect(
      completeWorkerSend(
        db,
        { companyId: "company", sendId: "send-a", expectedRevision: 3 },
        auth,
        op,
      ),
    ).rejects.toMatchObject({ code: "job_work_conflict" });
    done();
  });

  test("rejects completion when the fresh-send projection is missing", async () => {
    const op = operation();
    const steps = completeSteps(sendRow(), undefined, [rollback]);
    const { db, done } = database(steps);

    await expect(
      completeWorkerSend(
        db,
        { companyId: "company", sendId: "send-a", expectedRevision: 1 },
        auth,
        op,
      ),
    ).rejects.toMatchObject({ code: "job_work_conflict" });
    done();
  });

  test("replays the committed result without reading or reclosing the send", async () => {
    const op = operation();
    const savedResult = {
      operationId: op.id,
      balance: {
        sendId: "send-a",
        revision: 2,
        quantities: {
          sentNetKg: 100,
          receivedKnownNetKg: 98,
          unknownReturnCount: 0,
          settledMissingKnownNetKg: 0,
          unknownMissingSettlementCount: 0,
          closed: true,
          receivedKg: 98,
          pendingKg: 0,
          varianceKg: -2,
        },
        coneBalance: { comparable: true, pendingCones: 0 },
        physicalCompleteAt: "2026-11-08T12:00:00.000Z",
        closedAt: "2026-11-08T12:00:00.000Z",
      },
    };
    const hash = await operationHash();
    const steps: Step[] = [
      begin,
      ...writeAuthority(auth.userId),
      companyLock,
      {
        query: /^select .* from `stock_operations`.*for update$/,
        row: {
          user_id: auth.userId,
          id: op.id,
          created_at: op.createdAt,
          scope: "worker.send.complete",
          request_hash: hash,
          state: "committed",
          result_version: 1,
          result: JSON.stringify(savedResult),
        },
      },
      commit,
    ];
    const { db, queries, done } = database(steps);
    const result = await completeWorkerSend(
      db,
      { companyId: "company", sendId: "send-a", expectedRevision: 1 },
      auth,
      op,
    );

    expect(result).toEqual(savedResult);
    expect(queries.some((query) => query.includes("job_sends"))).toBe(false);
    expect(
      queries.some((query) => query.includes("worker_send_balances")),
    ).toBe(false);
    done();
  });

  test("rolls back the completion when its projection write fails", async () => {
    const op = operation();
    const steps = completeSteps(sendRow(), projectionRow({ revision: 1 }), [
      { query: /^update `worker_send_balances`/, fail: true },
      rollback,
    ]);
    const { db, done } = database(steps);

    await expect(
      completeWorkerSend(
        db,
        { companyId: "company", sendId: "send-a", expectedRevision: 1 },
        auth,
        op,
      ),
    ).rejects.toBeDefined();
    done();
  });

  test("rejects requests above the 200-send batch limit before SQL", () => {
    const { db, done } = database([]);
    expect(() =>
      readWorkerSendBalances(
        db,
        "company",
        Array.from({ length: 201 }, (_, index) => `send-${index}`),
      ),
    ).toThrow("invalid_job_work");
    done();
  });
});
