import { expect, test } from "bun:test";
import type { RawStockActionResult } from "@kataria-syntex/shared";
import { configureCore, type PlatformAdapter } from "./adapter";
import {
  RawStockSaveController,
  type RawStockSaveContext,
} from "./raw-stock-save";

type TestTransport = NonNullable<PlatformAdapter["transport"]>;
type TestResponse = Awaited<ReturnType<TestTransport>>;

const USER_ID = "user-1";
const ENTRY_ID = "entry-1";
const RECORD_AT = "2026-11-07T08:00:00.000Z";
const context: RawStockSaveContext = {
  userId: USER_ID,
  companyId: "company-1",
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
  readCurrentContext: () => RawStockSaveContext | null = () => context,
  entryId = ENTRY_ID,
): RawStockSaveController {
  return new RawStockSaveController({ entryId, readCurrentContext });
}

function physicalResult(remainingKg = 25): RawStockActionResult {
  const latestCheck = {
    id: "evidence-1",
    remainingKg,
    allocatedKgAtCheck: 5,
    stockRevision: 2,
    userId: USER_ID,
    at: RECORD_AT,
  };
  return {
    entryId: ENTRY_ID,
    stock: {
      stockRevision: 2,
      receiptKg: 100,
      allocatedKg: 5,
      receiptRemainingKg: 95,
      availableKg: remainingKg,
      requiresCheck: false,
      allMaterialMoved: false,
      latestCheck,
      differenceKg: remainingKg - 95,
    },
    record: {
      id: "evidence-1",
      batchId: "batch-1",
      kind: "physical_check",
      stockRevision: 2,
      userId: USER_ID,
      at: RECORD_AT,
      evidence: {
        kind: "physical_check",
        remainingKg,
        allocatedKgAtCheck: 5,
      },
    },
  };
}

function correctionResult(): RawStockActionResult {
  return {
    entryId: ENTRY_ID,
    stock: {
      stockRevision: 3,
      receiptKg: 12,
      allocatedKg: 2,
      receiptRemainingKg: 10,
      availableKg: 10,
      requiresCheck: false,
      allMaterialMoved: false,
      latestCheck: null,
      differenceKg: null,
    },
    record: {
      id: "evidence-2",
      batchId: "batch-1",
      kind: "weight_correction",
      stockRevision: 3,
      userId: USER_ID,
      at: RECORD_AT,
      evidence: {
        kind: "weight_correction",
        before: { netKg: 10, grossKg: 10.5, tareKg: 0.5 },
        after: { netKg: 12, grossKg: 12.5, tareKg: 0.5 },
        reason: "adjusted receipt weight",
      },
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

test("lost reply is confirmed by a read-only check without another POST", async () => {
  let postCount = 0;
  let getCount = 0;
  let operation: ReturnType<typeof operationFromHeaders> | null = null;
  configureTransport(async (path, init) => {
    if (init.method === "POST") {
      postCount += 1;
      operation = operationFromHeaders(init.headers);
      throw new Error("lost response");
    }
    getCount += 1;
    if (!operation || path !== `/raw-material/operations/${operation.id}`)
      return response(200, { status: "unknown" });
    return response(200, {
      status: "committed",
      scope: "raw-material.physical-check",
      createdAt: operation.createdAt,
      result: physicalResult(),
    });
  });

  const controller = makeController();
  const first = await controller.submit("physical-check", {
    remainingKg: 25,
    expectedRevision: 1,
  });
  expect(first.status).toBe("uncertain");

  const checked = await controller.check();
  expect(checked).toMatchObject({
    status: "committed",
    kind: "physical-check",
  });
  expect(postCount).toBe(1);
  expect(getCount).toBe(1);
});

test.each([199, 204, 307, 503])(
  "an unverified HTTP %i response retains the exact body and operation reference",
  async (status) => {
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
        ? response(status, { error: "stock_revision_conflict" })
        : response(200, physicalResult());
    });

    const controller = makeController();
    expect(
      (
        await controller.submit("physical-check", {
          remainingKg: 25,
          expectedRevision: 1,
        })
      ).status,
    ).toBe("uncertain");
    expect((await controller.retry()).status).toBe("committed");

    expect(writes).toHaveLength(2);
    expect(writes[0]?.path).toBe(
      `/raw-material/${ENTRY_ID}/physical-check?company=${context.companyId}`,
    );
    expect(writes[1]?.path).toBe(writes[0]?.path);
    expect(writes[1]?.body).toBe(writes[0]?.body);
    expect(writes[1]?.headers).toEqual(writes[0]?.headers);
  },
);

test("malformed or mismatched result proof remains uncertain", async () => {
  let operation: ReturnType<typeof operationFromHeaders> | null = null;
  configureTransport(async (_path, init) => {
    if (init.method === "POST") {
      operation = operationFromHeaders(init.headers);
      return response(200, { entryId: ENTRY_ID });
    }
    return response(200, {
      status: "committed",
      scope: "raw-material.physical-check",
      createdAt: operation?.createdAt,
      result: {
        ...physicalResult(),
        record: {
          ...physicalResult().record,
          evidence: {
            kind: "physical_check",
            remainingKg: 24,
            allocatedKgAtCheck: 5,
          },
        },
      },
    });
  });

  const controller = makeController();
  expect(
    (
      await controller.submit("physical-check", {
        remainingKg: 25,
        expectedRevision: 1,
      })
    ).status,
  ).toBe("uncertain");
  expect((await controller.check()).status).toBe("uncertain");
  expect(controller.getState()).toMatchObject({ status: "uncertain" });
});

test("correction normalizes its body and verifies after-measurements and reason", async () => {
  let path = "";
  let sentBody: string | undefined;
  configureTransport(async (requestPath, init) => {
    path = requestPath;
    sentBody = init.body;
    return response(200, correctionResult());
  });

  const controller = makeController();
  const state = await controller.submit("weight-correction", {
    netKg: null,
    grossKg: 12.5,
    tareKg: 0.5,
    reason: "  adjusted receipt weight  ",
    expectedRevision: 2,
  });

  expect(state).toMatchObject({
    status: "committed",
    kind: "weight-correction",
  });
  expect(path).toBe(
    `/raw-material/${ENTRY_ID}/weight-correction?company=${context.companyId}`,
  );
  expect(JSON.parse(sentBody ?? "null")).toEqual({
    netKg: 12,
    grossKg: 12.5,
    tareKg: 0.5,
    reason: "adjusted receipt weight",
    expectedRevision: 2,
  });
});

test("stale check blocks reuse of its old physical weight and changed payload", async () => {
  let postCount = 0;
  configureTransport(async () => {
    postCount += 1;
    return response(409, { error: "stock_revision_conflict" });
  });

  const controller = makeController();
  const input = { remainingKg: 25, expectedRevision: 1 };
  expect(await controller.submit("physical-check", input)).toMatchObject({
    status: "rejected",
    reason: "stale",
    freshInputRequired: true,
  });
  expect(await controller.retry()).toMatchObject({
    status: "rejected",
    reason: "stale",
  });
  expect(
    await controller.submit("physical-check", {
      remainingKg: 30,
      expectedRevision: 2,
    }),
  ).toMatchObject({ status: "rejected", reason: "payload_mismatch" });
  expect(postCount).toBe(1);
});

test("operation conflict requires lookup and permanently blocks POST retry", async () => {
  let postCount = 0;
  let getCount = 0;
  configureTransport(async (_path, init) => {
    if (init.method === "POST") {
      postCount += 1;
      return response(409, { error: "operation_conflict" });
    }
    getCount += 1;
    return response(200, { status: "unknown" });
  });

  const controller = makeController();
  expect(
    await controller.submit("physical-check", {
      remainingKg: 25,
      expectedRevision: 1,
    }),
  ).toMatchObject({ status: "uncertain", retryBlocked: "conflict" });
  expect(await controller.retry()).toMatchObject({
    status: "uncertain",
    retryBlocked: "conflict",
  });
  expect(await controller.check()).toMatchObject({
    status: "uncertain",
    error: { code: "receipt_unknown" },
    retryBlocked: "conflict",
  });
  expect(postCount).toBe(1);
  expect(getCount).toBe(1);
});

test("a permission bump while POST is pending does not suppress its successful result", async () => {
  const pending = deferred<TestResponse>();
  let currentContext: RawStockSaveContext | null = context;
  configureTransport(async () => pending.promise);
  const controller = makeController(() => currentContext);
  const submitted = controller.submit("physical-check", {
    remainingKg: 25,
    expectedRevision: 1,
  });

  currentContext = { ...context, permissionVersion: 3, workRoleVersion: 2 };
  pending.resolve(response(200, physicalResult()));
  expect((await submitted).status).toBe("committed");
  expect(controller.getState().status).toBe("committed");
});

test("a company change while POST is pending suppresses its successful result", async () => {
  const pending = deferred<TestResponse>();
  let currentContext: RawStockSaveContext | null = context;
  configureTransport(async () => pending.promise);
  const controller = makeController(() => currentContext);
  const submitted = controller.submit("physical-check", {
    remainingKg: 25,
    expectedRevision: 1,
  });

  currentContext = { ...context, companyId: "company-2" };
  pending.resolve(response(200, physicalResult()));
  expect(await submitted).toEqual({ status: "invalidated" });
  expect(controller.getState()).toEqual({ status: "invalidated" });
});

test("disposing a pending intent suppresses its completion", async () => {
  const pending = deferred<TestResponse>();
  configureTransport(async () => pending.promise);
  const controller = makeController();
  const submitted = controller.submit("physical-check", {
    remainingKg: 25,
    expectedRevision: 1,
  });

  controller.dispose();
  pending.resolve(response(200, physicalResult()));
  expect(await submitted).toEqual({ status: "invalidated" });
  expect(controller.getState()).toEqual({ status: "invalidated" });
});

test("concurrent identical submissions share one write", async () => {
  const pending = deferred<TestResponse>();
  let postCount = 0;
  configureTransport(async (_path, init) => {
    if (init.method === "POST") postCount += 1;
    return pending.promise;
  });

  const controller = makeController();
  const input = { remainingKg: 25, expectedRevision: 1 };
  const first = controller.submit("physical-check", input);
  const second = controller.submit("physical-check", input);
  expect(second).toBe(first);
  pending.resolve(response(200, physicalResult()));
  expect((await first).status).toBe("committed");
  expect(postCount).toBe(1);
});

test("invalid local input or missing context never reaches transport", async () => {
  let requestCount = 0;
  configureTransport(async () => {
    requestCount += 1;
    return response(200, physicalResult());
  });

  const noContext = makeController(() => null);
  expect(
    await noContext.submit("physical-check", {
      remainingKg: 25,
      expectedRevision: 1,
    }),
  ).toMatchObject({ status: "rejected", reason: "invalid_context" });

  const invalidInput = makeController();
  expect(
    await invalidInput.submit("physical-check", {
      remainingKg: 0.0001,
      expectedRevision: 1,
    }),
  ).toMatchObject({ status: "rejected", reason: "invalid_input" });
  expect(requestCount).toBe(0);
});
