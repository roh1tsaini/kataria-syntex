import { expect, test } from "bun:test";
import {
  WORKER_SHORTAGE_SETTLEMENT_SCOPE,
  workerMonthlySettlementActionSchema,
  type WorkerMonthlySettlementAction,
  type WorkerMonthlySettlementResult,
} from "@kataria-syntex/shared";
import { configureCore, type PlatformAdapter } from "./adapter";
import {
  WorkerSettlementSaveController,
  type WorkerSettlementSaveContext,
} from "./worker-settlement-save";

type TestTransport = NonNullable<PlatformAdapter["transport"]>;
type TestResponse = Awaited<ReturnType<TestTransport>>;
type SettleInput = Extract<WorkerMonthlySettlementAction, { kind: "settle" }>;
type ReverseInput = Extract<WorkerMonthlySettlementAction, { kind: "reverse" }>;

const USER_ID = "user-1";
const COMPANY_ID = "company-1";
const WORKER_ID = "worker-1";
const SETTLEMENT_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_OPERATION_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_SETTLEMENT_ID = "44444444-4444-4444-8444-444444444444";
const CREATED_AT = "2026-11-07T08:00:00.000Z";

const baseContext: WorkerSettlementSaveContext = {
  userId: USER_ID,
  companyId: COMPANY_ID,
  permissionVersion: 2,
  role: "staff",
  workRoleVersion: 1,
};

function response(status: number, body: unknown): TestResponse {
  return { status, body, headers: {} };
}

function configureTransport(transport: TestTransport): void {
  const storageValues = new Map<string, string>();
  configureCore({
    host: "web",
    apiBaseUrl: "",
    appVersion: "test",
    storage: {
      get: (key) => storageValues.get(key) ?? null,
      set: (key, value) => storageValues.set(key, value),
      delete: (key) => storageValues.delete(key),
    },
    readToken: async () => null,
    writeToken: async () => undefined,
    onNetworkChange: () => () => undefined,
    printDocument: async () => undefined,
    transport,
  });
}

function makeController(
  readCurrentContext: () => WorkerSettlementSaveContext | null = () =>
    baseContext,
): WorkerSettlementSaveController {
  return new WorkerSettlementSaveController({ readCurrentContext });
}

function settleInput(overrides: Partial<SettleInput> = {}): SettleInput {
  return {
    kind: "settle",
    id: SETTLEMENT_ID,
    companyId: COMPANY_ID,
    workerId: WORKER_ID,
    month: "2026-11",
    quality: "300/1",
    colorId: null,
    settlementKind: "shortage",
    kg: 12.5,
    notes: "  monthly variance  ",
    ...overrides,
  };
}

function normalizedSettleInput(
  overrides: Partial<SettleInput> = {},
): SettleInput {
  const parsed = workerMonthlySettlementActionSchema.parse(
    settleInput(overrides),
  );
  if (parsed.kind !== "settle") throw new Error("Expected settle action");
  return parsed;
}

function reverseInput(overrides: Partial<ReverseInput> = {}): ReverseInput {
  return {
    kind: "reverse",
    companyId: COMPANY_ID,
    workerId: WORKER_ID,
    settlementId: SETTLEMENT_ID,
    expectedRevision: 3,
    notes: "Entered wrong kg",
    ...overrides,
  };
}

function settlementResult(
  operationId: string,
  overrides: {
    settlementId?: string;
    companyId?: string;
    workerId?: string;
    revision?: number;
    kind?: "settle" | "reverse";
    status?: "active" | "reversed";
  } = {},
): WorkerMonthlySettlementResult {
  const actionKind = overrides.kind ?? "settle";
  const targetId = overrides.settlementId ?? SETTLEMENT_ID;
  const companyId = overrides.companyId ?? COMPANY_ID;
  const workerId = overrides.workerId ?? WORKER_ID;
  const revision = overrides.revision ?? (actionKind === "settle" ? 1 : 4);
  const status =
    overrides.status ?? (actionKind === "settle" ? "active" : "reversed");
  return {
    operationId,
    settlement: {
      id: targetId,
      companyId,
      workerId,
      month: "2026-11",
      quality: "300/1",
      colorId: null,
      shadeLabel: null,
      kind: "shortage",
      kg: 12.5,
      notes: "monthly variance",
      status,
      revision,
      createdBy: USER_ID,
      updatedBy: USER_ID,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    },
    event: {
      id: EVENT_ID,
      settlementId: targetId,
      month: "2026-11",
      quality: "300/1",
      kind: actionKind,
      settlementKind: "shortage",
      kg: 12.5,
      notes: actionKind === "settle" ? "monthly variance" : "Entered wrong kg",
      userId: USER_ID,
      userName: "Staff",
      at: CREATED_AT,
    },
  };
}

function operationFromHeaders(headers: Record<string, string>) {
  const id = headers["X-Operation-Id"];
  const createdAt = headers["X-Operation-Created-At"];
  if (!id || !createdAt) throw new Error("Operation reference was not sent");
  return { id, createdAt };
}

function deferred<T>() {
  let resolvePromise: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve: (value: T) => resolvePromise(value),
  };
}

test("lost reply leaves state uncertain, keeps the original reference, and check() confirms via lookup only", async () => {
  let postCount = 0;
  let getCount = 0;
  // Set inside the fetch stub, so keep the full type instead of narrowing to null.
  let operation = null as ReturnType<typeof operationFromHeaders> | null;
  configureTransport(async (path, init) => {
    if (init.method === "POST") {
      postCount += 1;
      operation = operationFromHeaders(init.headers);
      expect(path).toBe("/job-work/reconciliation/settlements");
      throw new Error("lost response");
    }
    getCount += 1;
    if (!operation) return response(200, { status: "unknown" });
    expect(init.method).toBe("GET");
    expect(path).toBe(
      `/job-work/reconciliation/settlements/operations/${operation.id}`,
    );
    return response(200, {
      status: "committed",
      scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
      createdAt: operation.createdAt,
      result: settlementResult(operation.id),
    });
  });

  const controller = makeController();
  const submitted = await controller.submit(settleInput());
  expect(submitted).toMatchObject({
    status: "uncertain",
    error: { code: "network_error" },
  });
  expect(postCount).toBe(1);
  expect(getCount).toBe(0);

  const checked = await controller.check();
  expect(checked).toMatchObject({
    status: "committed",
    result: {
      operationId: operation?.id,
      settlement: { id: SETTLEMENT_ID, revision: 1 },
    },
  });
  expect(postCount).toBe(1);
  expect(getCount).toBe(1);
});

test("check() while uncertain keeps uncertain state when lookup reports unknown or fails", async () => {
  let postCount = 0;
  let getCount = 0;
  // Set inside the fetch stub, so keep the full type instead of narrowing to null.
  let operation = null as ReturnType<typeof operationFromHeaders> | null;
  configureTransport(async (path, init) => {
    if (init.method === "POST") {
      postCount += 1;
      operation = operationFromHeaders(init.headers);
      return response(503, { error: "internal_server_error" });
    }
    getCount += 1;
    expect(path).toBe(
      `/job-work/reconciliation/settlements/operations/${operation?.id ?? ""}`,
    );
    if (getCount === 1) return response(200, { status: "unknown" });
    if (getCount === 2) throw new Error("lookup network failure");
    if (!operation) throw new Error("Operation reference missing");
    return response(200, {
      status: "committed",
      scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
      createdAt: operation.createdAt,
      result: settlementResult(operation.id),
    });
  });

  const controller = makeController();
  expect((await controller.submit(settleInput())).status).toBe("uncertain");

  expect(await controller.check()).toMatchObject({
    status: "uncertain",
    error: { code: "receipt_unknown" },
  });
  expect(await controller.check()).toMatchObject({
    status: "uncertain",
    error: { code: "lookup_failed" },
  });
  expect((await controller.check()).status).toBe("committed");
  expect(postCount).toBe(1);
  expect(getCount).toBe(3);
});

test("ambiguous 2xx response leaves state uncertain and preserves the reference for check()", async () => {
  let postCount = 0;
  let getCount = 0;
  // Set inside the fetch stub, so keep the full type instead of narrowing to null.
  let operation = null as ReturnType<typeof operationFromHeaders> | null;
  configureTransport(async (path, init) => {
    if (init.method === "POST") {
      postCount += 1;
      operation = operationFromHeaders(init.headers);
      return response(200, settlementResult(OTHER_OPERATION_ID));
    }
    getCount += 1;
    if (!operation) throw new Error("Operation reference missing");
    expect(path).toBe(
      `/job-work/reconciliation/settlements/operations/${operation.id}`,
    );
    return response(200, {
      status: "committed",
      scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
      createdAt: operation.createdAt,
      result: settlementResult(operation.id),
    });
  });

  const controller = makeController();
  expect(await controller.submit(settleInput())).toMatchObject({
    status: "uncertain",
    error: { code: "invalid_response" },
  });
  expect((await controller.check()).status).toBe("committed");
  expect(postCount).toBe(1);
  expect(getCount).toBe(1);
});

test("concurrent identical submits coalesce and retry() while uncertain re-POSTs with the same settlement id and reference", async () => {
  const pending = deferred<TestResponse>();
  const writes: {
    path: string;
    method: string;
    body: string | undefined;
    headers: Record<string, string>;
  }[] = [];
  configureTransport(async (path, init) => {
    if (init.method !== "POST")
      return response(500, { error: "internal_server_error" });
    writes.push({
      path,
      method: init.method,
      body: init.body,
      headers: { ...init.headers },
    });
    return writes.length === 1
      ? pending.promise
      : response(200, settlementResult(operationFromHeaders(init.headers).id));
  });

  const controller = makeController();
  const input = settleInput();
  const first = controller.submit(input);
  const duplicate = controller.submit(input);
  expect(duplicate).toBe(first);

  pending.resolve(response(503, { error: "internal_server_error" }));
  expect((await first).status).toBe("uncertain");

  expect((await controller.retry()).status).toBe("committed");
  expect(writes).toHaveLength(2);
  expect(writes[0]?.path).toBe("/job-work/reconciliation/settlements");
  expect(writes[1]?.path).toBe(writes[0]?.path);
  expect(writes[1]?.method).toBe("POST");
  expect(writes[1]?.body).toBe(writes[0]?.body);
  expect(writes[1]?.headers).toEqual(writes[0]?.headers);
  expect(JSON.parse(writes[0]?.body ?? "null")).toEqual(
    normalizedSettleInput(),
  );
});

test("operation conflict and expiry block retry and route retry() to status lookup instead of posting", async () => {
  for (const code of ["operation_conflict", "operation_expired"] as const) {
    let postCount = 0;
    const lookupPaths: string[] = [];
    // Set inside the fetch stub, so keep the full type instead of narrowing to null.
    let operation = null as ReturnType<typeof operationFromHeaders> | null;
    let resolveLookup = false;
    configureTransport(async (path, init) => {
      if (init.method === "POST") {
        postCount += 1;
        operation = operationFromHeaders(init.headers);
        return response(409, { error: code });
      }
      lookupPaths.push(path);
      if (resolveLookup && operation) {
        return response(200, {
          status: "committed",
          scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
          createdAt: operation.createdAt,
          result: settlementResult(operation.id),
        });
      }
      return response(200, { status: "unknown" });
    });

    const controller = makeController();
    const initial = await controller.submit(settleInput());
    const expectedBlocked =
      code === "operation_conflict" ? "conflict" : "expired";
    expect(initial).toMatchObject({
      status: "uncertain",
      retryBlocked: expectedBlocked,
      error: { code: "receipt_unknown" },
    });

    expect(await controller.retry()).toMatchObject({
      status: "uncertain",
      retryBlocked: expectedBlocked,
    });
    expect(await controller.submit(settleInput())).toMatchObject({
      status: "uncertain",
      retryBlocked: expectedBlocked,
    });

    resolveLookup = true;
    expect((await controller.retry()).status).toBe("committed");

    expect(postCount).toBe(1);
    expect(lookupPaths).toHaveLength(4);
    expect(new Set(lookupPaths).size).toBe(1);
    expect(lookupPaths[0]).toBe(
      `/job-work/reconciliation/settlements/operations/${operation?.id ?? ""}`,
    );
  }
});

test("check() when not uncertain returns current state without any request", async () => {
  let requests = 0;
  let nextResponse: TestResponse = response(200, settlementResult(""));
  configureTransport(async (_path, init) => {
    requests += 1;
    if (nextResponse.status === 200) {
      return response(
        200,
        settlementResult(operationFromHeaders(init.headers).id),
      );
    }
    return nextResponse;
  });

  const idleController = makeController();
  expect(await idleController.check()).toEqual({ status: "idle" });
  expect(requests).toBe(0);

  expect((await idleController.submit(settleInput())).status).toBe("committed");
  expect(requests).toBe(1);
  expect((await idleController.check()).status).toBe("committed");
  expect(requests).toBe(1);

  nextResponse = response(409, { error: "missing_quantity_exceeds_balance" });
  const rejectedController = makeController();
  const rejected = await rejectedController.submit(settleInput());
  expect(rejected).toMatchObject({
    status: "rejected",
    reason: "rejected",
    error: { code: "missing_quantity_exceeds_balance" },
  });
  expect(requests).toBe(2);
  expect(await rejectedController.check()).toEqual(rejected);
  expect(requests).toBe(2);

  let currentContext: WorkerSettlementSaveContext | null = baseContext;
  configureTransport(async () => {
    requests += 1;
    throw new Error("lost reply");
  });
  const contextController = makeController(() => currentContext);
  expect((await contextController.submit(settleInput())).status).toBe(
    "uncertain",
  );
  expect(requests).toBe(3);
  // A permission bump for the same user and company keeps the intent: the
  // resubmit reposts the original reference and check() still reconciles.
  currentContext = { ...baseContext, permissionVersion: 3 };
  expect((await contextController.submit(settleInput())).status).toBe(
    "uncertain",
  );
  expect(requests).toBe(4);
  expect((await contextController.check()).status).toBe("uncertain");
  expect(requests).toBe(5);
});

test("definite rejection does not reuse the operation reference on the next submit", async () => {
  const references: string[] = [];
  configureTransport(async (_path, init) => {
    const ref = operationFromHeaders(init.headers).id;
    references.push(ref);
    return references.length === 1
      ? response(400, { error: "invalid_request" })
      : response(201, settlementResult(ref));
  });

  const controller = makeController();
  expect(await controller.submit(settleInput())).toMatchObject({
    status: "rejected",
    reason: "validation",
    error: { code: "invalid_request" },
  });
  expect(await controller.submit(settleInput({ kg: 10 }))).toMatchObject({
    status: "committed",
  });
  expect(references).toHaveLength(2);
  expect(references[0]).not.toBe(references[1]);
});

test("after an uncertain POST, a later non-conflict 4xx on retry reconciles via lookup instead of dropping intent", async () => {
  let postCount = 0;
  let getCount = 0;
  // Set inside the fetch stub, so keep the full type instead of narrowing to null.
  let operation = null as ReturnType<typeof operationFromHeaders> | null;
  configureTransport(async (path, init) => {
    if (init.method === "POST") {
      postCount += 1;
      operation = operationFromHeaders(init.headers);
      if (postCount === 1) throw new Error("lost reply");
      return response(409, { error: "missing_quantity_exceeds_balance" });
    }
    getCount += 1;
    if (!operation) throw new Error("Operation reference missing");
    expect(path).toBe(
      `/job-work/reconciliation/settlements/operations/${operation.id}`,
    );
    return response(200, {
      status: "committed",
      scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
      createdAt: operation.createdAt,
      result: settlementResult(operation.id),
    });
  });

  const controller = makeController();
  expect((await controller.submit(settleInput())).status).toBe("uncertain");
  expect((await controller.retry()).status).toBe("committed");
  expect(postCount).toBe(2);
  expect(getCount).toBe(1);
});

test("reverse action verifies expectedRevision + 1 and mismatched proof stays uncertain", async () => {
  const invalidProofs: Array<{
    postResult: (operationId: string) => WorkerMonthlySettlementResult;
    lookupResult: (operationId: string) => WorkerMonthlySettlementResult;
    scope: string;
    createdAt?: string;
  }> = [
    {
      postResult: () =>
        settlementResult(OTHER_OPERATION_ID, { kind: "reverse" }),
      lookupResult: () =>
        settlementResult(OTHER_OPERATION_ID, { kind: "reverse" }),
      scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
    },
    {
      postResult: (id) =>
        settlementResult(id, {
          kind: "reverse",
          settlementId: OTHER_SETTLEMENT_ID,
        }),
      lookupResult: (id) =>
        settlementResult(id, {
          kind: "reverse",
          settlementId: OTHER_SETTLEMENT_ID,
        }),
      scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
    },
    {
      postResult: (id) =>
        settlementResult(id, { kind: "reverse", revision: 3 }),
      lookupResult: (id) =>
        settlementResult(id, { kind: "reverse", revision: 3 }),
      scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
    },
    {
      postResult: (id) =>
        settlementResult(id, { kind: "reverse", companyId: "other-company" }),
      lookupResult: (id) =>
        settlementResult(id, { kind: "reverse", companyId: "other-company" }),
      scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
    },
    {
      postResult: (id) =>
        settlementResult(id, { kind: "reverse", workerId: "other-worker" }),
      lookupResult: (id) =>
        settlementResult(id, { kind: "reverse", workerId: "other-worker" }),
      scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
    },
    {
      postResult: (id) =>
        settlementResult(id, { kind: "reverse", revision: 3 }),
      lookupResult: (id) => settlementResult(id, { kind: "reverse" }),
      scope: "other.scope",
    },
    {
      postResult: (id) =>
        settlementResult(id, { kind: "reverse", revision: 3 }),
      lookupResult: (id) => settlementResult(id, { kind: "reverse" }),
      scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
      createdAt: "2026-11-07T08:00:01.000Z",
    },
  ];

  for (const proof of invalidProofs) {
    // Set inside the fetch stub, so keep the full type instead of narrowing to null.
    let operation = null as ReturnType<typeof operationFromHeaders> | null;
    configureTransport(async (_path, init) => {
      if (init.method === "POST") {
        operation = operationFromHeaders(init.headers);
        return response(200, proof.postResult(operation.id));
      }
      return response(200, {
        status: "committed",
        scope: proof.scope,
        createdAt: proof.createdAt ?? operation?.createdAt,
        result: proof.lookupResult(operation?.id ?? OTHER_OPERATION_ID),
      });
    });

    const controller = makeController();
    expect((await controller.submit(reverseInput())).status).toBe("uncertain");
    expect((await controller.check()).status).toBe("uncertain");
  }

  configureTransport(async (_path, init) =>
    response(
      200,
      settlementResult(operationFromHeaders(init.headers).id, {
        kind: "reverse",
        revision: 4,
      }),
    ),
  );
  expect(await makeController().submit(reverseInput())).toMatchObject({
    status: "committed",
    result: { settlement: { id: SETTLEMENT_ID, revision: 4 } },
  });
});

test("reset() clears intent and ignores stale responses while dispose() blocks later calls", async () => {
  const started = deferred<void>();
  const pending = deferred<TestResponse>();
  const references: string[] = [];
  configureTransport(async (_path, init) => {
    const id = operationFromHeaders(init.headers).id;
    references.push(id);
    if (references.length === 1) {
      started.resolve();
      return pending.promise;
    }
    return response(200, settlementResult(id));
  });

  const controller = makeController();
  const inFlight = controller.submit(settleInput());
  await started.promise;
  controller.reset();
  pending.resolve(response(200, settlementResult(references[0] ?? "")));
  expect(await inFlight).toEqual({ status: "idle" });

  expect((await controller.submit(settleInput())).status).toBe("committed");
  expect(references).toHaveLength(2);
  expect(references[0]).not.toBe(references[1]);

  controller.dispose();
  expect(await controller.submit(settleInput())).toMatchObject({
    status: "committed",
  });
  expect(await controller.check()).toMatchObject({ status: "committed" });
  expect(await controller.retry()).toMatchObject({ status: "committed" });
  expect(references).toHaveLength(2);
});

test("payload mismatch is refused without mutating the uncertain state", async () => {
  let posts = 0;
  let gets = 0;
  // Set inside the fetch stub, so keep the full type instead of narrowing to null.
  let operation = null as ReturnType<typeof operationFromHeaders> | null;
  configureTransport(async (path, init) => {
    if (init.method === "POST") {
      posts += 1;
      operation = operationFromHeaders(init.headers);
      throw new Error("lost reply");
    }
    gets += 1;
    if (!operation) throw new Error("Operation reference missing");
    expect(path).toBe(
      `/job-work/reconciliation/settlements/operations/${operation.id}`,
    );
    return response(200, {
      status: "committed",
      scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
      createdAt: operation.createdAt,
      result: settlementResult(operation.id),
    });
  });

  const controller = makeController();
  expect((await controller.submit(settleInput())).status).toBe("uncertain");
  expect(await controller.submit(settleInput({ kg: 99 }))).toMatchObject({
    status: "rejected",
    reason: "payload_mismatch",
  });
  // The refusal is returned, not stored: check() runs only from uncertain,
  // so a committed check proves the original intent and state survived.
  expect((await controller.check()).status).toBe("committed");
  expect(posts).toBe(1);
  expect(gets).toBe(1);
});

test("a fresh-input rejection refuses reposting the stale intent", async () => {
  let posts = 0;
  configureTransport(async () => {
    posts += 1;
    return response(409, { error: "job_work_conflict" });
  });

  const controller = makeController();
  expect(await controller.submit(settleInput())).toMatchObject({
    status: "rejected",
    reason: "conflict",
    freshInputRequired: true,
  });
  expect(await controller.submit(settleInput())).toMatchObject({
    status: "rejected",
    reason: "conflict",
    freshInputRequired: true,
  });
  expect((await controller.retry()).status).toBe("rejected");
  expect(posts).toBe(1);
});
