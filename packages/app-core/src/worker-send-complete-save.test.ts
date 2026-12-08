import { expect, test } from "bun:test";
import {
  WORKER_SEND_COMPLETE_SCOPE,
  type WorkerSendCompleteInput,
  type WorkerSendCompleteResult,
} from "@kataria-syntex/shared";
import { configureCore, type PlatformAdapter } from "./adapter";
import {
  WorkerSendCompleteSaveController,
  type WorkerSendCompleteContext,
} from "./worker-send-complete-save";

type TestTransport = NonNullable<PlatformAdapter["transport"]>;
type TestResponse = Awaited<ReturnType<TestTransport>>;

const USER_ID = "user-1";
const COMPANY_ID = "company-1";
const SEND_ID = "send-1";
const OTHER_SEND_ID = "send-2";
const OPERATION_ID = "11111111-1111-4111-8111-111111111111";
const CREATED_AT = "2026-11-07T08:00:00.000Z";
const context: WorkerSendCompleteContext = {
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
    transport,
    printDocument: async () => undefined,
  });
}

function makeController(
  readCurrentContext: () => WorkerSendCompleteContext | null = () => context,
): WorkerSendCompleteSaveController {
  return new WorkerSendCompleteSaveController({ readCurrentContext });
}

function input(
  overrides: Partial<WorkerSendCompleteInput> = {},
): WorkerSendCompleteInput {
  return {
    companyId: COMPANY_ID,
    sendId: SEND_ID,
    expectedRevision: 2,
    ...overrides,
  };
}

function completeResult(
  operationId: string,
  overrides: {
    sendId?: string;
    revision?: number;
    quantities?: WorkerSendCompleteResult["balance"]["quantities"];
    closedAt?: string | null;
    physicalCompleteAt?: string | null;
  } = {},
): WorkerSendCompleteResult {
  return {
    operationId,
    balance: {
      sendId: overrides.sendId ?? SEND_ID,
      revision: overrides.revision ?? 3,
      quantities: overrides.quantities ?? {
        sentNetKg: 8,
        receivedKnownNetKg: 8,
        unknownReturnCount: 0,
        settledMissingKnownNetKg: 0,
        unknownMissingSettlementCount: 0,
        closed: true,
        receivedKg: 8,
        pendingKg: 0,
        varianceKg: 0,
      },
      coneBalance: { comparable: false, pendingCones: null },
      physicalCompleteAt:
        overrides.physicalCompleteAt === undefined
          ? CREATED_AT
          : overrides.physicalCompleteAt,
      closedAt:
        overrides.closedAt === undefined ? CREATED_AT : overrides.closedAt,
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

test("lost POST reply is confirmed by a scoped lookup using its reference", async () => {
  let postCount = 0;
  let getCount = 0;
  let operation: ReturnType<typeof operationFromHeaders> | null = null;
  configureTransport(async (path, init) => {
    if (init.method === "POST") {
      postCount += 1;
      operation = operationFromHeaders(init.headers);
      expect(path).toBe("/job-work/complete");
      throw new Error("lost response");
    }
    getCount += 1;
    if (!operation) return response(200, { status: "unknown" });
    expect(path).toBe(`/job-work/operations/${operation.id}`);
    return response(200, {
      status: "committed",
      scope: WORKER_SEND_COMPLETE_SCOPE,
      createdAt: operation.createdAt,
      result: completeResult(operation.id),
    });
  });

  const controller = makeController();
  expect((await controller.submit(input())).status).toBe("uncertain");
  expect(await controller.check()).toMatchObject({
    status: "committed",
    result: { balance: { sendId: SEND_ID, revision: 3 } },
  });
  expect(postCount).toBe(1);
  expect(getCount).toBe(1);
});

test("duplicate submits coalesce and explicit retry reuses body and reference", async () => {
  const pending = deferred<TestResponse>();
  const writes: {
    path: string;
    body: string | undefined;
    headers: Record<string, string>;
  }[] = [];
  configureTransport(async (path, init) => {
    if (init.method !== "POST")
      return response(500, { error: "internal_server_error" });
    writes.push({ path, body: init.body, headers: { ...init.headers } });
    return writes.length === 1
      ? pending.promise
      : response(200, completeResult(operationFromHeaders(init.headers).id));
  });

  const controller = makeController();
  const first = controller.submit(input());
  const duplicate = controller.submit(input());
  expect(duplicate).toBe(first);
  pending.resolve(response(503, { error: "internal_server_error" }));
  expect((await first).status).toBe("uncertain");
  expect(await controller.submit(input({ expectedRevision: 3 }))).toMatchObject(
    { status: "rejected", reason: "payload_mismatch" },
  );
  expect((await controller.submit(input())).status).toBe("uncertain");
  expect(writes).toHaveLength(1);

  expect((await controller.retry()).status).toBe("committed");
  expect(writes).toHaveLength(2);
  expect(writes[0]?.path).toBe("/job-work/complete");
  expect(writes[1]?.path).toBe(writes[0]?.path);
  expect(writes[1]?.body).toBe(writes[0]?.body);
  expect(writes[1]?.headers).toEqual(writes[0]?.headers);
  expect(JSON.parse(writes[0]?.body ?? "null")).toEqual(input());
});

test("wrong send, revision, or open completion proof stays uncertain", async () => {
  const openQuantities: WorkerSendCompleteResult["balance"]["quantities"] = {
    sentNetKg: 8,
    receivedKnownNetKg: 8,
    unknownReturnCount: 0,
    settledMissingKnownNetKg: 0,
    unknownMissingSettlementCount: 0,
    closed: false,
    receivedKg: 8,
    pendingKg: 0,
    varianceKg: 0,
  };
  const invalidProofs = [
    (id: string) => completeResult(id, { sendId: OTHER_SEND_ID }),
    (id: string) => completeResult(id, { revision: 2 }),
    (id: string) => completeResult(id, { quantities: openQuantities }),
    (id: string) => completeResult(id, { closedAt: null }),
    (id: string) => completeResult(id, { physicalCompleteAt: null }),
    (id: string) =>
      completeResult(id, { closedAt: "2026-11-07T08:00:00+00:00" }),
  ];

  for (const makeProof of invalidProofs) {
    configureTransport(async (_path, init) =>
      response(200, makeProof(operationFromHeaders(init.headers).id)),
    );
    const state = await makeController().submit(input());
    expect(state.status).toBe("uncertain");
  }
});

test("lookup scope and operation creation time must match the captured reference", async () => {
  for (const mismatch of ["scope", "createdAt"] as const) {
    let operation: ReturnType<typeof operationFromHeaders> | null = null;
    configureTransport(async (_path, init) => {
      if (init.method === "POST") {
        operation = operationFromHeaders(init.headers);
        throw new Error("lost response");
      }
      return response(200, {
        status: "committed",
        scope:
          mismatch === "scope"
            ? "worker.send.receive"
            : WORKER_SEND_COMPLETE_SCOPE,
        createdAt:
          mismatch === "createdAt"
            ? "2026-11-07T08:00:01.000Z"
            : operation?.createdAt,
        result: completeResult(operation?.id ?? OPERATION_ID),
      });
    });

    const controller = makeController();
    expect((await controller.submit(input())).status).toBe("uncertain");
    expect((await controller.check()).status).toBe("uncertain");
  }
});

test("a user or company change suppresses a pending completion proof", async () => {
  const changedContexts: WorkerSendCompleteContext[] = [
    { ...context, userId: "user-2" },
    { ...context, companyId: "company-2" },
  ];

  for (const changedContext of changedContexts) {
    const pending = deferred<TestResponse>();
    let currentContext: WorkerSendCompleteContext | null = context;
    configureTransport(async (_path, init) => {
      const operation = operationFromHeaders(init.headers);
      return pending.promise.then(() =>
        response(200, completeResult(operation.id)),
      );
    });
    const controller = makeController(() => currentContext);
    const submitted = controller.submit(input());
    currentContext = changedContext;
    pending.resolve(response(200, {}));
    expect(await submitted).toEqual({ status: "invalidated" });
    expect(controller.getState()).toEqual({ status: "invalidated" });
  }
});

test("permission and work-role bumps do not suppress a pending completion proof", async () => {
  const bumpedContexts: WorkerSendCompleteContext[] = [
    { ...context, role: "super_admin", workRoleVersion: 0 },
    { ...context, workRoleVersion: 2 },
    { ...context, permissionVersion: 3 },
    { ...context, permissionVersion: 3, workRoleVersion: 2 },
  ];

  for (const bumpedContext of bumpedContexts) {
    const pending = deferred<TestResponse>();
    let currentContext: WorkerSendCompleteContext | null = context;
    configureTransport(async (_path, init) => {
      const operation = operationFromHeaders(init.headers);
      return pending.promise.then(() =>
        response(200, completeResult(operation.id)),
      );
    });
    const controller = makeController(() => currentContext);
    const submitted = controller.submit(input());
    currentContext = bumpedContext;
    pending.resolve(response(200, {}));
    expect((await submitted).status).toBe("committed");
  }
});

test("an uncertain save survives a permission bump and can still check", async () => {
  let currentContext: WorkerSendCompleteContext | null = context;
  let operation: ReturnType<typeof operationFromHeaders> | null = null;
  let postCount = 0;
  configureTransport(async (path, init) => {
    if (init.method === "POST") {
      postCount += 1;
      operation = operationFromHeaders(init.headers);
      throw new Error("lost response");
    }
    if (!operation) return response(200, { status: "unknown" });
    expect(path).toBe(`/job-work/operations/${operation.id}`);
    return response(200, {
      status: "committed",
      scope: WORKER_SEND_COMPLETE_SCOPE,
      createdAt: operation.createdAt,
      result: completeResult(operation.id),
    });
  });

  const controller = makeController(() => currentContext);
  expect((await controller.submit(input())).status).toBe("uncertain");
  currentContext = { ...context, permissionVersion: 3, workRoleVersion: 2 };
  expect((await controller.check()).status).toBe("committed");
  expect(postCount).toBe(1);
});

test("a definitive rejection clears the intent so a corrected save can post again", async () => {
  for (const status of [400, 403, 429] as const) {
    const references: string[] = [];
    let posts = 0;
    configureTransport(async (_path, init) => {
      posts += 1;
      const operation = operationFromHeaders(init.headers);
      references.push(operation.id);
      return posts === 1
        ? response(status, {
            error:
              status === 400
                ? "invalid_job_work"
                : status === 403
                  ? "forbidden"
                  : "rate_limited",
          })
        : response(200, completeResult(operation.id, { revision: 4 }));
    });

    const controller = makeController();
    expect((await controller.submit(input())).status).toBe("rejected");
    expect(
      await controller.submit(input({ expectedRevision: 3 })),
    ).toMatchObject({ status: "committed" });
    expect(posts).toBe(2);
    expect(references[0]).not.toBe(references[1]);
  }
});

test("a definitive rejection after an uncertain post reconciles instead of clearing uncertainty", async () => {
  let posts = 0;
  let gets = 0;
  let operation: ReturnType<typeof operationFromHeaders> | null = null;
  configureTransport(async (path, init) => {
    if (init.method === "POST") {
      posts += 1;
      operation = operationFromHeaders(init.headers);
      if (posts === 1) throw new Error("lost response");
      return response(400, { error: "invalid_job_work" });
    }
    gets += 1;
    if (!operation) throw new Error("Operation reference missing");
    expect(path).toBe(`/job-work/operations/${operation.id}`);
    return response(200, {
      status: "committed",
      scope: WORKER_SEND_COMPLETE_SCOPE,
      createdAt: operation.createdAt,
      result: completeResult(operation.id),
    });
  });

  const controller = makeController();
  expect((await controller.submit(input())).status).toBe("uncertain");
  expect((await controller.retry()).status).toBe("committed");
  expect(posts).toBe(2);
  expect(gets).toBe(1);
});

test("stale job-work conflict requires fresh input and never checks or retries", async () => {
  let postCount = 0;
  let getCount = 0;
  configureTransport(async (_path, init) => {
    if (init.method === "POST") {
      postCount += 1;
      return response(409, { error: "job_work_conflict" });
    }
    getCount += 1;
    return response(200, { status: "unknown" });
  });

  const controller = makeController();
  expect(await controller.submit(input())).toMatchObject({
    status: "rejected",
    reason: "conflict",
    freshInputRequired: true,
  });
  expect((await controller.retry()).status).toBe("rejected");
  expect((await controller.check()).status).toBe("rejected");
  expect(postCount).toBe(1);
  expect(getCount).toBe(0);
});

test("a definitive validation response is rejected instead of left uncertain", async () => {
  configureTransport(async () => response(400, { error: "invalid_job_work" }));

  expect(await makeController().submit(input())).toMatchObject({
    status: "rejected",
    reason: "validation",
  });
});

test("operation replay conflict and expiry preserve the reference and block retry", async () => {
  for (const code of ["operation_conflict", "operation_expired"] as const) {
    let postCount = 0;
    const writes: ReturnType<typeof operationFromHeaders>[] = [];
    const lookupPaths: string[] = [];
    configureTransport(async (path, init) => {
      if (init.method === "POST") {
        postCount += 1;
        writes.push(operationFromHeaders(init.headers));
        return response(409, { error: code });
      }
      lookupPaths.push(path);
      return response(200, { status: "unknown" });
    });

    const controller = makeController();
    const state = await controller.submit(input());
    expect(state).toMatchObject({
      status: "uncertain",
      retryBlocked: code === "operation_conflict" ? "conflict" : "expired",
    });
    expect((await controller.retry()).status).toBe("uncertain");
    expect((await controller.check()).status).toBe("uncertain");
    expect(postCount).toBe(1);
    expect(writes).toHaveLength(1);
    expect(lookupPaths).toHaveLength(2);
    expect(lookupPaths[0]).toBe(
      `/job-work/operations/${writes[0]?.id ?? OPERATION_ID}`,
    );
    expect(lookupPaths[1]).toBe(lookupPaths[0]);
  }
});

test("invalid initial revision and company mismatch are refused locally", async () => {
  let requestCount = 0;
  configureTransport(async () => {
    requestCount += 1;
    return response(200, {});
  });

  expect(
    await makeController().submit(input({ expectedRevision: 0 })),
  ).toMatchObject({ status: "rejected", reason: "invalid_input" });
  expect(
    await makeController().submit(input({ companyId: "company-2" })),
  ).toMatchObject({ status: "rejected", reason: "invalid_context" });
  expect(requestCount).toBe(0);
});
