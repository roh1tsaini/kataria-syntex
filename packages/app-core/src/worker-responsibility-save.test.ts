import { expect, test } from "bun:test";
import {
  WORKER_RESPONSIBILITY_SCOPE,
  createMissingCaseState,
  workerResponsibilityResultSchema,
  type WorkerResponsibilityAction,
  type WorkerResponsibilityResult,
} from "@kataria-syntex/shared";
import { configureCore, type PlatformAdapter } from "./adapter";
import { WorkerResponsibilitySaveController } from "./worker-responsibility-save";
import type { RawCreateSaveContext } from "./raw-create-save";
type Transport = NonNullable<PlatformAdapter["transport"]>;
const context: RawCreateSaveContext = {
  userId: "user",
  companyId: "company",
  permissionVersion: 1,
  role: "staff",
  workRoleVersion: 1,
};
const input: Extract<WorkerResponsibilityAction, { kind: "declare" }> = {
  kind: "declare",
  companyId: "company",
  sendId: "send",
  expectedBalanceRevision: 1,
  caseId: "e786d494-5bee-4a61-b99e-b17a9d9b0e27",
  date: "2026-11-02",
  quantity: { netKg: 20, cones: null },
  coneRelation: "unknown",
  notes: null,
};
const respond = (body: unknown, status = 200) => ({
  status,
  body,
  headers: {},
});
function transport(send: Transport) {
  const values = new Map<string, string>();
  configureCore({
    host: "web",
    apiBaseUrl: "",
    appVersion: "test",
    storage: {
      get: (key) => values.get(key) ?? null,
      set: (key, value) => {
        values.set(key, value);
      },
      delete: (key) => {
        values.delete(key);
      },
    },
    readToken: async () => null,
    writeToken: async () => undefined,
    onNetworkChange: () => () => undefined,
    printDocument: async () => undefined,
    transport: send,
  });
}
function proof(id: string): WorkerResponsibilityResult {
  const at = new Date().toISOString();
  return workerResponsibilityResultSchema.parse({
    operationId: id,
    eventId: "11111111-1111-4111-8111-111111111111",
    action: input,
    case: {
      id: input.caseId,
      companyId: "company",
      workerId: "worker",
      sendId: "send",
      date: input.date,
      ownerId: "company",
      ownerType: "company",
      coneRelation: "unknown",
      notes: null,
      state: createMissingCaseState(input.quantity),
      revision: 1,
      createdBy: "user",
      updatedBy: "user",
      createdAt: at,
      updatedAt: at,
    },
    balance: {
      sendId: "send",
      revision: 2,
      quantities: {
        sentNetKg: 100,
        receivedKnownNetKg: 80,
        unknownReturnCount: 0,
        settledMissingKnownNetKg: 0,
        unknownMissingSettlementCount: 0,
        closed: false,
        receivedKg: 80,
        pendingKg: 20,
        varianceKg: null,
      },
      coneBalance: { comparable: false, pendingCones: null },
      closedAt: null,
      physicalCompleteAt: null,
    },
  });
}
test("lost missing-case reply is checked with its original scope, action and reference", async () => {
  let operation = { id: "", createdAt: "" },
    writes = 0;
  transport(async (path, init) => {
    if (init.method === "POST") {
      writes++;
      operation = {
        id: init.headers["X-Operation-Id"] ?? "",
        createdAt: init.headers["X-Operation-Created-At"] ?? "",
      };
      throw new Error("Reply lost");
    }
    expect(path).toBe(`/job-work/responsibility/operations/${operation.id}`);
    return respond({
      status: "committed",
      scope: WORKER_RESPONSIBILITY_SCOPE,
      createdAt: operation.createdAt,
      result: proof(operation.id),
    });
  });
  const controller = new WorkerResponsibilitySaveController({
    readCurrentContext: () => context,
  });
  expect((await controller.submit(input)).status).toBe("uncertain");
  expect((await controller.check()).status).toBe("committed");
  expect(writes).toBe(1);
});
test("simultaneous submissions collapse and retry retains the exact declaration", async () => {
  let release: (value: Awaited<ReturnType<Transport>>) => void = () =>
    undefined;
  const delayed = new Promise<Awaited<ReturnType<Transport>>>((resolve) => {
    release = resolve;
  });
  const writes: {
    body: string | undefined;
    headers: Record<string, string>;
  }[] = [];
  transport(async (_path, init) => {
    writes.push({ body: init.body, headers: { ...init.headers } });
    return writes.length === 1
      ? delayed
      : respond(proof(init.headers["X-Operation-Id"] ?? ""));
  });
  const controller = new WorkerResponsibilitySaveController({
    readCurrentContext: () => context,
  });
  const first = controller.submit(input);
  expect(controller.submit(input)).toBe(first);
  release(respond({ error: "internal_server_error" }, 503));
  expect((await first).status).toBe("uncertain");
  expect(await controller.submit({ ...input, notes: "changed" })).toMatchObject(
    { status: "rejected", reason: "payload_mismatch" },
  );
  expect((await controller.retry()).status).toBe("committed");
  expect(writes).toHaveLength(2);
  expect(writes[0]).toEqual(writes[1]);
});
test("wrong action, case, revision or send never confirms a different saved action", async () => {
  for (const change of [
    (value: WorkerResponsibilityResult) => {
      value.action.notes = "Different action";
    },
    (value: WorkerResponsibilityResult) => {
      if (value.case) value.case.id = crypto.randomUUID();
    },
    (value: WorkerResponsibilityResult) => {
      if (value.case) value.case.revision++;
    },
    (value: WorkerResponsibilityResult) => {
      value.balance.sendId = "other";
    },
    (value: WorkerResponsibilityResult) => {
      value.case = null;
    },
  ]) {
    transport(async (_path, init) => {
      const result = proof(init.headers["X-Operation-Id"] ?? "");
      change(result);
      return respond(result);
    });
    const controller = new WorkerResponsibilitySaveController({
      readCurrentContext: () => context,
    });
    expect((await controller.submit(input)).status).toBe("uncertain");
  }
});
test("a different active company or a lost context invalidate an unresolved case without resending", async () => {
  for (const changed of [{ ...context, companyId: "other" }, null]) {
    let current: RawCreateSaveContext | null = context,
      writes = 0;
    transport(async () => {
      writes++;
      throw new Error("Reply lost");
    });
    const controller = new WorkerResponsibilitySaveController({
      readCurrentContext: () => current,
    });
    await controller.submit(input);
    current = changed;
    expect((await controller.retry()).status).toBe("invalidated");
    expect(writes).toBe(1);
  }
});
test("stale balance rejection requires fresh input; expiry never triggers a new write", async () => {
  for (const code of ["job_work_conflict", "operation_expired"]) {
    let writes = 0;
    transport(async (_path, init) => {
      if (init.method === "POST") {
        writes++;
        return respond({ error: code }, 409);
      }
      return respond({ status: "unknown" });
    });
    const controller = new WorkerResponsibilitySaveController({
      readCurrentContext: () => context,
    });
    const result = await controller.submit(input);
    expect(result).toMatchObject(
      code === "job_work_conflict"
        ? { status: "rejected", freshInputRequired: true }
        : { status: "uncertain", retryBlocked: "expired" },
    );
    await controller.retry();
    expect(writes).toBe(1);
  }
});

test("a definitively rejected quantity can be corrected using a new reference", async () => {
  const references: string[] = [];
  transport(async (_path, init) => {
    references.push(init.headers["X-Operation-Id"] ?? "");
    return respond({ error: "missing_quantity_exceeds_balance" }, 409);
  });
  const controller = new WorkerResponsibilitySaveController({
    readCurrentContext: () => context,
  });
  expect((await controller.submit(input)).status).toBe("rejected");
  expect(
    (
      await controller.submit({
        ...input,
        quantity: { netKg: 10, cones: null },
      })
    ).status,
  ).toBe("rejected");
  expect(references).toHaveLength(2);
  expect(references[0]).not.toBe(references[1]);
});

test("an uncertain save survives permission and work-role bumps and can still check", async () => {
  let current: RawCreateSaveContext | null = context;
  let operation = { id: "", createdAt: "" };
  transport(async (_path, init) => {
    if (init.method === "POST") {
      operation = {
        id: init.headers["X-Operation-Id"] ?? "",
        createdAt: init.headers["X-Operation-Created-At"] ?? "",
      };
      throw new Error("Reply lost");
    }
    return respond({
      status: "committed",
      scope: WORKER_RESPONSIBILITY_SCOPE,
      createdAt: operation.createdAt,
      result: proof(operation.id),
    });
  });
  const controller = new WorkerResponsibilitySaveController({
    readCurrentContext: () => current,
  });
  expect((await controller.submit(input)).status).toBe("uncertain");
  current = { ...context, permissionVersion: 2, workRoleVersion: 2 };
  expect((await controller.check()).status).toBe("committed");
});

test("a definitive rejection after an uncertain post reconciles instead of clearing uncertainty", async () => {
  let operation = { id: "", createdAt: "" };
  let posts = 0;
  let gets = 0;
  transport(async (path, init) => {
    if (init.method === "POST") {
      posts += 1;
      operation = {
        id: init.headers["X-Operation-Id"] ?? "",
        createdAt: init.headers["X-Operation-Created-At"] ?? "",
      };
      if (posts === 1) throw new Error("Reply lost");
      return respond({ error: "missing_quantity_exceeds_balance" }, 409);
    }
    gets += 1;
    expect(path).toBe(`/job-work/responsibility/operations/${operation.id}`);
    return respond({
      status: "committed",
      scope: WORKER_RESPONSIBILITY_SCOPE,
      createdAt: operation.createdAt,
      result: proof(operation.id),
    });
  });
  const controller = new WorkerResponsibilitySaveController({
    readCurrentContext: () => context,
  });
  expect((await controller.submit(input)).status).toBe("uncertain");
  expect((await controller.retry()).status).toBe("committed");
  expect(posts).toBe(2);
  expect(gets).toBe(1);
});
