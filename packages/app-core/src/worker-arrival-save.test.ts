import { expect, test } from "bun:test";
import {
  WORKER_ARRIVAL_CREATE_SCOPE,
  WORKER_ARRIVAL_UPDATE_SCOPE,
  workerArrivalCreateSchema,
  type WorkerArrivalInput,
  type WorkerArrivalSaveResult,
  type WorkerArrivalUpdateInput,
} from "@kataria-syntex/shared";
import { configureCore, type PlatformAdapter } from "./adapter";
import {
  WorkerArrivalSaveController,
  type WorkerArrivalSaveContext,
} from "./worker-arrival-save";

type TestTransport = NonNullable<PlatformAdapter["transport"]>;
type TestResponse = Awaited<ReturnType<TestTransport>>;

const USER_ID = "user-1";
const COMPANY_ID = "company-1";
const ARRIVAL_ID = "11111111-1111-4111-8111-111111111111";
const OUTPUT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_OPERATION_ID = "33333333-3333-4333-8333-333333333333";
const CREATED_AT = "2026-11-07T08:00:00.000Z";
const context: WorkerArrivalSaveContext = {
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
  readCurrentContext: () => WorkerArrivalSaveContext | null = () => context,
): WorkerArrivalSaveController {
  return new WorkerArrivalSaveController({ readCurrentContext });
}

function createInput(): WorkerArrivalInput {
  return {
    id: ARRIVAL_ID,
    companyId: COMPANY_ID,
    workerId: "worker-1",
    date: "2026-11-07",
    challanNo: "  CH-7  ",
    notes: "  recorded at gate  ",
    measurements: { grossKg: null, tareKg: null, netKg: null },
    outputs: [
      {
        id: OUTPUT_ID,
        matchingStatus: "needs_matching",
        measurements: { grossKg: null, tareKg: null, netKg: null },
        recovered: false,
        qcStatus: "unchecked",
        lotNo: "  lot 7  ",
        denier: null,
        colorId: null,
        bags: null,
        cones: null,
        sourceLinks: [],
      },
    ],
  };
}

function normalizedArrival(): WorkerArrivalInput {
  return workerArrivalCreateSchema.parse(createInput());
}

function updateInput(expectedRevision = 4): WorkerArrivalUpdateInput {
  return {
    arrival: normalizedArrival(),
    expectedRevision,
    reason: null,
  };
}

function saveResult(
  operationId: string,
  overrides: {
    arrival?: WorkerArrivalInput;
    revision?: number;
    createdBy?: string;
    updatedBy?: string;
  } = {},
): WorkerArrivalSaveResult {
  return {
    operationId,
    record: {
      arrival: overrides.arrival ?? normalizedArrival(),
      revision: overrides.revision ?? 1,
      createdBy: overrides.createdBy ?? USER_ID,
      updatedBy: overrides.updatedBy ?? USER_ID,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      sources: [],
      batches: { [OUTPUT_ID]: null },
      matchingStatus: "needs_matching",
      contributions: [],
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

test("lost create reply is confirmed by a scoped lookup with the same reference", async () => {
  let postCount = 0;
  let getCount = 0;
  let operation: ReturnType<typeof operationFromHeaders> | null = null;
  configureTransport(async (path, init) => {
    if (init.method === "POST") {
      postCount += 1;
      operation = operationFromHeaders(init.headers);
      expect(path).toBe("/job-work/arrivals");
      throw new Error("lost response");
    }
    getCount += 1;
    if (!operation) return response(200, { status: "unknown" });
    expect(path).toBe(`/job-work/arrivals/operations/${operation.id}`);
    return response(200, {
      status: "committed",
      scope: WORKER_ARRIVAL_CREATE_SCOPE,
      createdAt: operation.createdAt,
      result: saveResult(operation.id),
    });
  });

  const controller = makeController();
  expect((await controller.submit("create", createInput())).status).toBe(
    "uncertain",
  );
  expect((await controller.check()).status).toBe("committed");
  expect(postCount).toBe(1);
  expect(getCount).toBe(1);
});

test("duplicate submits coalesce and explicit retry reuses normalized body and reference", async () => {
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
      : response(200, saveResult(operationFromHeaders(init.headers).id));
  });

  const controller = makeController();
  const input = createInput();
  const first = controller.submit("create", input);
  const duplicate = controller.submit("create", input);
  expect(duplicate).toBe(first);
  pending.resolve(response(503, { error: "internal_server_error" }));
  expect((await first).status).toBe("uncertain");
  expect(
    await controller.submit("create", {
      ...input,
      notes: "different captured details",
    }),
  ).toMatchObject({ status: "rejected", reason: "payload_mismatch" });

  expect((await controller.retry()).status).toBe("committed");
  expect(writes).toHaveLength(2);
  expect(writes[0]?.path).toBe("/job-work/arrivals");
  expect(writes[1]?.path).toBe(writes[0]?.path);
  expect(writes[1]?.body).toBe(writes[0]?.body);
  expect(writes[1]?.headers).toEqual(writes[0]?.headers);
  expect(JSON.parse(writes[0]?.body ?? "null")).toEqual(normalizedArrival());
});

test("update uses PUT and verifies the next revision and updating actor", async () => {
  let requestPath = "";
  let requestMethod = "";
  let sentBody: string | undefined;
  configureTransport(async (path, init) => {
    requestPath = path;
    requestMethod = init.method;
    sentBody = init.body;
    return response(
      200,
      saveResult(operationFromHeaders(init.headers).id, {
        revision: 5,
        createdBy: "original-creator",
      }),
    );
  });

  const state = await makeController().submit("update", updateInput());
  expect(state).toMatchObject({ status: "committed", kind: "update" });
  expect(requestMethod).toBe("PUT");
  expect(requestPath).toBe(`/job-work/arrivals/${ARRIVAL_ID}`);
  expect(JSON.parse(sentBody ?? "null")).toEqual(updateInput());
});

test("incorrect actor, arrival, revision or lookup scope never proves a save", async () => {
  const invalidProofs: Array<{
    name: string;
    postResult: (operationId: string) => WorkerArrivalSaveResult;
    lookupResult: (operationId: string) => WorkerArrivalSaveResult;
    scope: string;
    createdAt?: string;
  }> = [
    {
      name: "create actor",
      postResult: (operationId) =>
        saveResult(operationId, { createdBy: "someone-else" }),
      lookupResult: (operationId) =>
        saveResult(operationId, { createdBy: "someone-else" }),
      scope: WORKER_ARRIVAL_CREATE_SCOPE,
    },
    {
      name: "arrival fields",
      postResult: (operationId) =>
        saveResult(operationId, {
          arrival: { ...normalizedArrival(), date: "2026-11-08" },
        }),
      lookupResult: (operationId) =>
        saveResult(operationId, {
          arrival: { ...normalizedArrival(), date: "2026-11-08" },
        }),
      scope: WORKER_ARRIVAL_CREATE_SCOPE,
    },
    {
      name: "create revision",
      postResult: (operationId) => saveResult(operationId, { revision: 2 }),
      lookupResult: (operationId) => saveResult(operationId, { revision: 2 }),
      scope: WORKER_ARRIVAL_CREATE_SCOPE,
    },
    {
      name: "lookup scope",
      postResult: (operationId) =>
        saveResult(operationId, { createdBy: "someone-else" }),
      lookupResult: (operationId) => saveResult(operationId),
      scope: WORKER_ARRIVAL_UPDATE_SCOPE,
    },
    {
      name: "operation ID",
      postResult: () => saveResult(OTHER_OPERATION_ID),
      lookupResult: () => saveResult(OTHER_OPERATION_ID),
      scope: WORKER_ARRIVAL_CREATE_SCOPE,
    },
    {
      name: "lookup creation time",
      postResult: (operationId) =>
        saveResult(operationId, { createdBy: "someone-else" }),
      lookupResult: (operationId) => saveResult(operationId),
      scope: WORKER_ARRIVAL_CREATE_SCOPE,
      createdAt: "2026-11-07T08:00:01.000Z",
    },
  ];

  for (const proof of invalidProofs) {
    let operation: ReturnType<typeof operationFromHeaders> | null = null;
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
    expect((await controller.submit("create", createInput())).status).toBe(
      "uncertain",
    );
    expect((await controller.check()).status).toBe("uncertain");
    expect(controller.getState()).toMatchObject({ status: "uncertain" });
    expect(proof.name).toBeTruthy();
  }
});

test("update proof rejects the wrong updating actor and expected revision", async () => {
  for (const proof of [
    { revision: 5, updatedBy: "someone-else" },
    { revision: 6, updatedBy: USER_ID },
  ]) {
    configureTransport(async (_path, init) =>
      response(
        200,
        saveResult(operationFromHeaders(init.headers).id, {
          revision: proof.revision,
          updatedBy: proof.updatedBy,
          createdBy: "original-creator",
        }),
      ),
    );

    const state = await makeController().submit("update", updateInput());
    expect(state.status).toBe("uncertain");
  }
});

test("operation conflict and expiry keep the reference and permanently block retry", async () => {
  for (const code of ["operation_conflict", "operation_expired"] as const) {
    let postCount = 0;
    const lookupPaths: string[] = [];
    configureTransport(async (path, init) => {
      if (init.method === "POST") {
        postCount += 1;
        return response(409, { error: code });
      }
      lookupPaths.push(path);
      return response(200, { status: "unknown" });
    });

    const controller = makeController();
    const initial = await controller.submit("create", createInput());
    expect(initial).toMatchObject({
      status: "uncertain",
      retryBlocked: code === "operation_conflict" ? "conflict" : "expired",
    });
    expect((await controller.retry()).status).toBe("uncertain");
    expect((await controller.check()).status).toBe("uncertain");
    expect(postCount).toBe(1);
    expect(lookupPaths).toHaveLength(2);
    expect(lookupPaths[0]).toBe(lookupPaths[1]);
  }
});

test("job_work_conflict requires reloading and a fresh form", async () => {
  let postCount = 0;
  let lookupCount = 0;
  configureTransport(async (_path, init) => {
    if (init.method === "POST") {
      postCount += 1;
      return response(409, { error: "job_work_conflict" });
    }
    lookupCount += 1;
    return response(200, { status: "unknown" });
  });

  const controller = makeController();
  expect(await controller.submit("create", createInput())).toMatchObject({
    status: "rejected",
    reason: "conflict",
    freshInputRequired: true,
  });
  expect((await controller.retry()).status).toBe("rejected");
  expect(postCount).toBe(1);
  expect(lookupCount).toBe(0);
});

test("company mismatch is refused locally and a permission bump does not suppress a pending update", async () => {
  let requestCount = 0;
  configureTransport(async () => {
    requestCount += 1;
    return response(200, saveResult(OTHER_OPERATION_ID));
  });

  const wrongCompany = makeController();
  expect(
    await wrongCompany.submit("create", {
      ...createInput(),
      companyId: "another-company",
    }),
  ).toMatchObject({ status: "rejected", reason: "invalid_context" });
  expect(requestCount).toBe(0);

  const pending = deferred<TestResponse>();
  const started = deferred<void>();
  let currentContext: WorkerArrivalSaveContext | null = context;
  const operationRef: {
    current: ReturnType<typeof operationFromHeaders> | null;
  } = { current: null };
  configureTransport(async (_path, init) => {
    operationRef.current = operationFromHeaders(init.headers);
    started.resolve();
    return pending.promise;
  });
  const controller = makeController(() => currentContext);
  const submitted = controller.submit("update", updateInput());
  await started.promise;
  currentContext = { ...context, permissionVersion: 3 };
  const capturedOperation = operationRef.current;
  if (!capturedOperation) throw new Error("expected operation");
  pending.resolve(
    response(200, saveResult(capturedOperation.id, { revision: 5 })),
  );
  expect((await submitted).status).toBe("committed");
  expect(controller.getState().status).toBe("committed");
});

test("disposing during a pending update lookup suppresses its stale proof", async () => {
  const pendingLookup = deferred<TestResponse>();
  const operationRef: {
    current: ReturnType<typeof operationFromHeaders> | null;
  } = { current: null };
  configureTransport(async (_path, init) => {
    if (init.method === "PUT") {
      operationRef.current = operationFromHeaders(init.headers);
      throw new Error("lost update reply");
    }
    return pendingLookup.promise;
  });

  const controller = makeController();
  expect((await controller.submit("update", updateInput())).status).toBe(
    "uncertain",
  );
  const checking = controller.check();
  controller.dispose();
  const capturedOperation = operationRef.current;
  if (!capturedOperation) throw new Error("Update reference was not captured");
  pendingLookup.resolve(
    response(200, {
      status: "committed",
      scope: WORKER_ARRIVAL_UPDATE_SCOPE,
      createdAt: capturedOperation.createdAt,
      result: saveResult(capturedOperation.id, {
        revision: 5,
        createdBy: "original-creator",
      }),
    }),
  );
  expect(await checking).toEqual({ status: "invalidated" });
  expect(controller.getState()).toEqual({ status: "invalidated" });
});

test("a definitive closed-send rejection allows correcting the recovery marker with a new reference", async () => {
  const references: string[] = [];
  const recovered = {
    ...normalizedArrival(),
    outputs: normalizedArrival().outputs.map((part) => ({
      ...part,
      recovered: true,
    })),
  };
  configureTransport(async (_path, init) => {
    references.push(operationFromHeaders(init.headers).id);
    return references.length === 1
      ? response(409, { error: "worker_send_closed" })
      : response(
          201,
          saveResult(operationFromHeaders(init.headers).id, {
            arrival: recovered,
          }),
        );
  });
  const controller = makeController();
  expect((await controller.submit("create", createInput())).status).toBe(
    "rejected",
  );
  expect((await controller.submit("create", recovered)).status).toBe(
    "committed",
  );
  expect(references).toHaveLength(2);
  expect(references[0]).not.toBe(references[1]);
});
test("a recovery-marker mismatch cannot verify a saved arrival", async () => {
  configureTransport(async (_path, init) =>
    response(
      201,
      saveResult(operationFromHeaders(init.headers).id, {
        arrival: {
          ...normalizedArrival(),
          outputs: normalizedArrival().outputs.map((part) => ({
            ...part,
            recovered: true,
          })),
        },
      }),
    ),
  );
  expect((await makeController().submit("create", createInput())).status).toBe(
    "uncertain",
  );
});

test("a later closed-send rejection cannot discard an earlier uncertain arrival", async () => {
  let posts = 0,
    lookups = 0;
  configureTransport(async (_path, init) => {
    if (init.method === "POST") {
      posts++;
      if (posts === 1) throw new Error("Lost first reply");
      return response(409, { error: "worker_send_closed" });
    }
    lookups++;
    return response(200, { status: "unknown" });
  });
  const controller = makeController();
  await controller.submit("create", createInput());
  expect((await controller.retry()).status).toBe("uncertain");
  const changed = {
    ...normalizedArrival(),
    outputs: normalizedArrival().outputs.map((part) => ({
      ...part,
      recovered: true,
    })),
  };
  expect(await controller.submit("create", changed)).toMatchObject({
    status: "rejected",
    reason: "payload_mismatch",
  });
  expect(posts).toBe(2);
  expect(lookups).toBe(1);
});
