import { Hono } from "hono";
import { z } from "zod";
import {
  MissingCaseError,
  WORKER_RESPONSIBILITY_SCOPE,
  createMissingCaseState,
  settleMissingCase,
  reopenMissingCase,
  stockOperationReferenceSchema,
  workerMissingCaseSchema,
  workerResponsibilityActionSchema,
  workerResponsibilityResultSchema,
  workerResponsibilityPageSchema,
  workerResponsibilityEventSchema,
  workerResponsibilityHistorySchema,
  type JobSend,
  type WorkerMissingCase,
  type WorkerSendBalanceRecord,
  type WorkerResponsibilityResult,
  type WorkerResponsibilityEvent,
} from "@kataria-syntex/shared";
import type { createDemoRecords } from "./content/records.ts";
import type { DemoBalance } from "./worker-arrivals.ts";
import { sha256Hex } from "../../src/server/lib/token.ts";

export function demoWorkerResponsibilityApi(
  data: ReturnType<typeof createDemoRecords>,
  getSends: () => JobSend[],
  projection: {
    read: (id: string) => DemoBalance | undefined;
    write: (id: string, value: DemoBalance) => void;
    record: (id: string, value?: DemoBalance) => WorkerSendBalanceRecord | null;
  },
) {
  const app = new Hono();
  const cases = new Map<string, WorkerMissingCase>();
  const events: WorkerResponsibilityEvent[] = [];
  const operations = new Map<
    string,
    { createdAt: string; payload: string; result: WorkerResponsibilityResult }
  >();
  const hasOpenCases = (sendId: string) =>
    [...cases.values()].some(
      (row) => row.sendId === sendId && !row.state.open.empty,
    );
  const ref = z.string().trim().min(1).max(36).toLowerCase();
  const readQuery = z.strictObject({
    company: ref,
    sendId: ref,
    afterId: z.uuid().optional(),
  });
  const sendFor = (company: string, id: string) =>
    getSends().find((row) => row.id === id && row.companyId === company);
  app.onError((error, c) => {
    if (error instanceof MissingCaseError)
      return c.json({ error: error.code }, 409);
    throw error;
  });
  app.get("/", (c) => {
    const query = readQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const { company, sendId, afterId } = query.data;
    if (!sendFor(company, sendId)) return c.json({ error: "not_found" }, 404);
    const all = [...cases.values()]
      .filter((row) => row.sendId === sendId && (!afterId || row.id > afterId))
      .sort((a, b) => a.id.localeCompare(b.id));
    const visible = all.slice(0, 50);
    return c.json(
      workerResponsibilityPageSchema.parse({
        cases: visible,
        nextId: all.length > 50 ? visible.at(-1)?.id : null,
        hasOpenCases: hasOpenCases(sendId),
        balance: projection.record(sendId),
      }),
    );
  });
  app.get("/history", (c) => {
    const query = z
      .strictObject({
        company: ref,
        sendId: ref,
        beforeAt: z.iso.datetime().optional(),
        beforeId: z.uuid().optional(),
      })
      .refine((value) => Boolean(value.beforeAt) === Boolean(value.beforeId))
      .safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const { company, sendId, beforeAt, beforeId } = query.data;
    if (!sendFor(company, sendId)) return c.json({ error: "not_found" }, 404);
    const all = events
      .filter(
        (event) =>
          event.sendId === sendId &&
          (!beforeAt ||
            event.at < beforeAt ||
            (event.at === beforeAt && event.id < (beforeId ?? ""))),
      )
      .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
    const visible = all.slice(0, 50),
      last = visible.at(-1);
    return c.json(
      workerResponsibilityHistorySchema.parse({
        events: visible,
        next: all.length > 50 && last ? { at: last.at, id: last.id } : null,
      }),
    );
  });
  app.get("/operations/:id", (c) => {
    const found = operations.get(`${data.user.id}:${c.req.param("id")}`);
    return c.json(
      found
        ? {
            status: "committed",
            scope: WORKER_RESPONSIBILITY_SCOPE,
            createdAt: found.createdAt,
            result: found.result,
          }
        : { status: "unknown" },
    );
  });
  app.post("/", async (c) => {
    const parsed = workerResponsibilityActionSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    const reference = stockOperationReferenceSchema.safeParse({
      id: c.req.header("x-operation-id"),
      createdAt: c.req.header("x-operation-created-at"),
    });
    if (!parsed.success || !reference.success)
      return c.json({ error: "invalid_request" }, 400);
    const input = parsed.data,
      operation = reference.data,
      key = `${data.user.id}:${operation.id}`;
    const time = Date.parse(operation.createdAt);
    if (time < Date.now() - 86_400_000 || time > Date.now() + 60_000)
      return c.json({ error: "operation_expired" }, 409);
    const payload = JSON.stringify(input),
      saved = operations.get(key);
    if (saved)
      return saved.payload === payload &&
        saved.createdAt === operation.createdAt
        ? c.json(saved.result)
        : c.json({ error: "operation_conflict" }, 409);
    const send = sendFor(input.companyId, input.sendId),
      beforeBalance = projection.record(input.sendId);
    if (!send || !beforeBalance) return c.json({ error: "not_found" }, 404);
    if (beforeBalance.revision !== input.expectedBalanceRevision)
      return c.json({ error: "job_work_conflict" }, 409);
    let before: WorkerMissingCase | null = null,
      after: WorkerMissingCase | null = null;
    const now = new Date().toISOString();
    if (input.kind === "declare") {
      if (
        cases.has(input.caseId) ||
        beforeBalance.quantities.closed ||
        input.date < send.date
      )
        return c.json({ error: "job_work_conflict" }, 409);
      after = workerMissingCaseSchema.parse({
        id: input.caseId,
        companyId: send.companyId,
        workerId: send.workerId,
        sendId: send.id,
        date: input.date,
        ownerId: send.ownerId,
        ownerType: send.ownerType,
        coneRelation: input.coneRelation,
        state: createMissingCaseState(input.quantity),
        notes: input.notes,
        revision: 1,
        createdBy: data.user.id,
        updatedBy: data.user.id,
        createdAt: now,
        updatedAt: now,
      });
    } else if (input.kind === "settle" || input.kind === "reopen") {
      before = cases.get(input.caseId) ?? null;
      if (!before || before.sendId !== send.id)
        return c.json({ error: "not_found" }, 404);
      if (before.revision !== input.expectedCaseRevision)
        return c.json({ error: "job_work_conflict" }, 409);
      after = workerMissingCaseSchema.parse({
        ...before,
        state:
          input.kind === "settle"
            ? settleMissingCase(before.state, input.quantity)
            : reopenMissingCase(before.state, input.quantity),
        revision: before.revision + 1,
        updatedBy: data.user.id,
        updatedAt: now,
      });
    }
    const nextCases = new Map(cases);
    if (after) nextCases.set(after.id, after);
    const relevant = [...nextCases.values()].filter(
      (row) => row.sendId === send.id,
    );
    if (input.kind === "physical_complete" && relevant.length === 0)
      return c.json({ error: "job_work_conflict" }, 409);
    const settled = relevant.filter((row) => !row.state.settled.empty);
    const current = projection.read(send.id);
    const physicalCompleteAt =
      input.kind === "physical_complete"
        ? now
        : input.kind === "reopen_send"
          ? null
          : (current?.physicalCompleteAt ?? null);
    const closed =
      physicalCompleteAt !== null &&
      !relevant.some((row) => !row.state.open.empty);
    const next: DemoBalance = {
      sentNetKg: send.netKg,
      receivedKnownNetKg: 0,
      unknownReturnCount: 0,
      returnedSameConesKnown: 0,
      unknownSameConeReturnCount: 0,
      nonComparableReturnCount: 0,
      ...current,
      settledMissingKnownNetKg:
        settled.reduce(
          (sum, row) => sum + Math.round((row.state.settled.netKg ?? 0) * 1000),
          0,
        ) / 1000,
      unknownMissingSettlementCount: settled.filter(
        (row) => row.state.settled.netKg === null,
      ).length,
      settledMissingSameConesKnown: settled.reduce(
        (sum, row) =>
          sum +
          (row.coneRelation === "same" ? (row.state.settled.cones ?? 0) : 0),
        0,
      ),
      unknownMissingConeSettlementCount: settled.filter(
        (row) =>
          row.coneRelation !== "same" || row.state.settled.cones === null,
      ).length,
      revision: beforeBalance.revision + 1,
      physicalCompleteAt,
      closedAt: closed ? (current?.closedAt ?? now) : null,
      closedBy: closed ? (current?.closedBy ?? data.user.id) : null,
    };
    const balance = projection.record(send.id, next);
    const eventId = crypto.randomUUID();
    const result = workerResponsibilityResultSchema.parse({
      operationId: operation.id,
      eventId,
      action: input,
      case: after,
      balance,
    });
    const event = workerResponsibilityEventSchema.parse({
      id: eventId,
      companyId: send.companyId,
      sendId: send.id,
      caseId: after?.id ?? null,
      userId: data.user.id,
      at: now,
      data: {
        kind: input.kind,
        action: input,
        payloadHash: await sha256Hex(payload),
        reference: operation,
        notes: input.notes,
        before,
        after,
        beforeBalance,
        balance,
      },
    });
    if (after) cases.set(after.id, after);
    projection.write(send.id, next);
    events.push(event);
    operations.set(key, { createdAt: operation.createdAt, payload, result });
    return c.json(result);
  });
  return { app, hasOpenCases };
}
