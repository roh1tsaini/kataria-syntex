import { Hono, type ErrorHandler } from "hono";
import { z } from "zod";
import {
  resolveWorkerBalance,
  introducesOrdinaryWorkerReturn,
  resolveWorkerConeBalance,
  resolveWorkerReturn,
  requiresWorkerArrivalCorrectionReason,
  fmtDay,
  WORKER_ARRIVAL_CREATE_SCOPE,
  WORKER_ARRIVAL_UPDATE_SCOPE,
  workerArrivalCreateSchema,
  workerArrivalCursorSchema,
  workerArrivalPageSchema,
  workerArrivalRegisterQuerySchema,
  workerArrivalRecordSchema,
  workerArrivalSaveResultSchema,
  workerArrivalUpdateSchema,
  workerSendBalanceRecordSchema,
  workerSendCompleteSchema,
  workerSendCompleteResultSchema,
  WORKER_SEND_COMPLETE_SCOPE,
  workerArrivalDisplayNetKg,
  type WorkerSendCompleteResult,
  type WorkerArrivalInput,
  type WorkerArrivalRecord,
  type WorkerArrivalSaveResult,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import {
  jobSendRecordSchema,
  type JobSend,
} from "@kataria-syntex/shared/job-work";
import { JobWorkError } from "../../src/server/modules/job-work-calculations.ts";
import { demoWorkerResponsibilityApi } from "./worker-responsibility.ts";
import type { createDemoRecords } from "./content/records.ts";

const DAY = 86_400_000;
const OPERATION_RETENTION = 30 * DAY;
const referenceSchema = z.string().trim().min(1).max(36);
const idSchema = z.uuid();

type DemoData = ReturnType<typeof createDemoRecords>;
type OperationReference = { id: string; createdAt: string };
type DemoBatchStock = {
  id: string;
  outputId: string;
  companyId: string;
  ownerId: string;
  ownerType: "company" | "party";
  holderId: string;
  holderType: "factory";
  stage: "returned";
  lotNo: string | null;
  denier: string | null;
  colorId: string | null;
  cones: number | null;
  kg: number | null;
  weightSupplied: boolean;
  createdAt: string;
  updatedAt: string;
};
export type DemoBalance = {
  closedAt: string | null;
  physicalCompleteAt: string | null;
  closedBy: string | null;
  revision: number;
  sentNetKg: number;
  receivedKnownNetKg: number;
  unknownReturnCount: number;
  returnedSameConesKnown: number;
  unknownSameConeReturnCount: number;
  nonComparableReturnCount: number;
  settledMissingKnownNetKg?: number;
  unknownMissingSettlementCount?: number;
  settledMissingSameConesKnown?: number;
  unknownMissingConeSettlementCount?: number;
};
type DemoEvidence = {
  kind: "create" | "update";
  userId: string;
  at: string;
  before: WorkerArrivalRecord | null;
  after: WorkerArrivalRecord;
  reason: string | null;
};
type DemoOperation = {
  createdAt: string;
  expiresAt: number;
  scope: string;
  payload: string;
  result: WorkerArrivalSaveResult | WorkerSendCompleteResult;
};

class DemoWorkerArrivalOperationError extends Error {
  constructor(
    public readonly code:
      "operation_invalid" | "operation_conflict" | "operation_expired",
    public readonly status: 400 | 409,
  ) {
    super(code);
  }
}

function canonicalTimestamp(value: string): boolean {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value))
    return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  throw new DemoWorkerArrivalOperationError("operation_invalid", 400);
}

function readOperation(headers: Headers): OperationReference {
  const id = headers.get("x-operation-id");
  const createdAt = headers.get("x-operation-created-at");
  if (
    id === null ||
    createdAt === null ||
    !idSchema.safeParse(id).success ||
    id !== id.toLowerCase() ||
    !canonicalTimestamp(createdAt)
  )
    throw new DemoWorkerArrivalOperationError("operation_invalid", 400);

  const time = Date.parse(createdAt);
  const now = Date.now();
  if (time < now - DAY || time > now + 60_000)
    throw new DemoWorkerArrivalOperationError("operation_expired", 409);
  return { id, createdAt };
}

function operationKey(actorId: string, operationId: string): string {
  return `${actorId}:${operationId}`;
}

function sourceIds(input: WorkerArrivalInput): string[] {
  return [
    ...new Set(
      input.outputs.flatMap((output) =>
        output.sourceLinks.map((link) => link.sendId),
      ),
    ),
  ].sort();
}

function resolveArrival(input: WorkerArrivalInput, sends: JobSend[]) {
  return resolveWorkerReturn({
    measurements: input.measurements,
    sources: sends.map((send) => ({
      sendId: send.id,
      ownerId: send.ownerId,
      ownerType: send.ownerType,
    })),
    outputs: input.outputs.map((output) => ({
      id: output.id,
      matchingStatus: output.matchingStatus,
      measurements: output.measurements,
      sourceLinks: output.sourceLinks.map((link) => ({
        sendId: link.sendId,
        netKg: link.netKg,
      })),
    })),
  });
}

function contributionMap(record: WorkerArrivalRecord | null) {
  return new Map(
    (record?.contributions ?? []).map((contribution) => [
      contribution.sendId,
      contribution,
    ]),
  );
}

function coneContribution(record: WorkerArrivalRecord | null, sendId: string) {
  let known = 0;
  let unknown = 0;
  let nonComparable = 0;
  for (const output of record?.arrival.outputs ?? []) {
    if (output.matchingStatus !== "matched") continue;
    for (const link of output.sourceLinks) {
      if (link.sendId !== sendId) continue;
      if (link.coneRelation !== "same") {
        nonComparable++;
        continue;
      }
      const count =
        link.cones ?? (output.sourceLinks.length === 1 ? output.cones : null);
      if (count === null) unknown++;
      else known += count;
    }
  }
  return { known, unknown, nonComparable };
}

function adjustCount(current: number, removed: number, added: number): number {
  if (
    ![current, removed, added].every(
      (count) => Number.isSafeInteger(count) && count >= 0,
    ) ||
    current < removed
  )
    throw new JobWorkError("job_work_conflict");
  const next = current - removed + added;
  if (!Number.isSafeInteger(next)) throw new JobWorkError("job_work_conflict");
  return next;
}

function reviseBalances(
  balances: Map<string, DemoBalance>,
  before: WorkerArrivalRecord | null,
  after: WorkerArrivalRecord,
  sends: JobSend[],
): Map<string, DemoBalance> {
  const nextBalances = new Map(balances);
  const removedBySend = contributionMap(before);
  const addedBySend = new Map(
    after.contributions.map((contribution) => [
      contribution.sendId,
      contribution,
    ]),
  );
  const changedSendIds = [
    ...new Set([...removedBySend.keys(), ...addedBySend.keys()]),
  ].sort();

  for (const sendId of changedSendIds) {
    const send = sends.find((item) => item.id === sendId);
    if (!send) throw new JobWorkError("invalid_job_work");
    const current = nextBalances.get(sendId) ?? {
      closedAt: null,
      physicalCompleteAt: null,
      closedBy: null,
      revision: 0,
      sentNetKg: send.netKg,
      receivedKnownNetKg: 0,
      unknownReturnCount: 0,
      returnedSameConesKnown: 0,
      unknownSameConeReturnCount: 0,
      nonComparableReturnCount: 0,
    };
    if (current.sentNetKg !== send.netKg)
      throw new JobWorkError("job_work_conflict");
    if (
      (current.closedAt !== null || current.physicalCompleteAt !== null) &&
      (!addedBySend.has(sendId) ||
        introducesOrdinaryWorkerReturn(
          before?.arrival ?? null,
          after.arrival,
          sendId,
        ))
    )
      throw new JobWorkError("worker_send_closed");

    const knownGrams =
      Math.round(current.receivedKnownNetKg * 1000) -
      Math.round((removedBySend.get(sendId)?.knownNetKg ?? 0) * 1000) +
      Math.round((addedBySend.get(sendId)?.knownNetKg ?? 0) * 1000);
    const unknownReturnCount =
      current.unknownReturnCount -
      Number(removedBySend.get(sendId)?.hasUnknownWeight ?? false) +
      Number(addedBySend.get(sendId)?.hasUnknownWeight ?? false);
    if (
      knownGrams < 0 ||
      !Number.isSafeInteger(knownGrams) ||
      unknownReturnCount < 0
    )
      throw new JobWorkError("job_work_conflict");

    const removedCones = coneContribution(before, sendId);
    const addedCones = coneContribution(after, sendId);
    const revision = adjustCount(current.revision, 0, 1);

    const resolved = resolveWorkerBalance({
      sentNetKg: send.netKg,
      receivedKnownNetKg: knownGrams / 1000,
      unknownReturnCount,
      settledMissingKnownNetKg: current?.settledMissingKnownNetKg ?? 0,
      unknownMissingSettlementCount:
        current?.unknownMissingSettlementCount ?? 0,
      closed: false,
    });
    nextBalances.set(sendId, {
      ...current,
      revision,
      sentNetKg: resolved.sentNetKg,
      receivedKnownNetKg: resolved.receivedKnownNetKg,
      unknownReturnCount: resolved.unknownReturnCount,
      returnedSameConesKnown: adjustCount(
        current.returnedSameConesKnown,
        removedCones.known,
        addedCones.known,
      ),
      unknownSameConeReturnCount: adjustCount(
        current.unknownSameConeReturnCount,
        removedCones.unknown,
        addedCones.unknown,
      ),
      nonComparableReturnCount: adjustCount(
        current.nonComparableReturnCount,
        removedCones.nonComparable,
        addedCones.nonComparable,
      ),
    });
  }
  return nextBalances;
}

/** In-memory arrival API for the local demo. It never changes its source sends. */
export function demoWorkerArrivalsApi(
  data: DemoData,
  getSends: () => JobSend[],
) {
  const app = new Hono();
  const sendApp = new Hono();
  let arrivals = new Map<string, WorkerArrivalRecord>();
  let outputStock = new Map<string, DemoBatchStock>();
  let balances = new Map<string, DemoBalance>();
  let evidence = new Map<string, DemoEvidence[]>();
  let operations = new Map<string, DemoOperation>();

  const pruneOperations = () => {
    const now = Date.now();
    for (const [key, operation] of operations)
      if (operation.expiresAt <= now) operations.delete(key);
  };

  const findSends = (
    ids: readonly string[],
    companyId: string,
    workerId: string,
  ): JobSend[] => {
    if (ids.length > 200) throw new JobWorkError("invalid_job_work");
    const available = getSends();
    return [...new Set(ids)].sort().map((id) => {
      const candidate = available.find((send) => send.id === id);
      if (!candidate) throw new JobWorkError("invalid_job_work");
      const send = jobSendRecordSchema.parse(candidate);
      if (
        send.id !== id ||
        send.companyId !== companyId ||
        send.workerId !== workerId
      )
        throw new JobWorkError("invalid_job_work");
      return send;
    });
  };

  const requireCompanyAndWorker = (companyId: string, workerId: string) => {
    const company = data.companies.find((item) => item.id === companyId);
    const worker = data.masters.find(
      (item) => item.kind === "party" && item.id === workerId,
    );
    if (!company || worker?.kind !== "party")
      throw new JobWorkError("invalid_job_work");
  };

  const nextStockForCreate = (
    input: WorkerArrivalInput,
    sends: JobSend[],
    now: string,
  ) => {
    const nextStock = new Map(outputStock);
    const batches: Record<string, string | null> = {};
    for (const output of input.outputs) {
      if (output.matchingStatus !== "matched") {
        batches[output.id] = null;
        continue;
      }
      const firstSend = sends.find(
        (send) => send.id === output.sourceLinks[0]?.sendId,
      );
      if (!firstSend) throw new JobWorkError("invalid_job_work");
      const batchId = crypto.randomUUID();
      if (nextStock.has(batchId)) throw new JobWorkError("job_work_conflict");
      nextStock.set(batchId, {
        id: batchId,
        outputId: output.id,
        companyId: input.companyId,
        ownerId: firstSend.ownerId,
        ownerType: firstSend.ownerType,
        holderId: input.companyId,
        holderType: "factory",
        stage: "returned",
        lotNo: output.lotNo,
        denier: output.denier,
        colorId: output.colorId,
        cones: output.cones,
        kg: output.measurements.netKg,
        weightSupplied: output.measurements.netKg !== null,
        createdAt: now,
        updatedAt: now,
      });
      batches[output.id] = batchId;
    }
    return { nextStock, batches };
  };

  const nextStockForUpdate = (
    before: WorkerArrivalRecord,
    input: WorkerArrivalInput,
    sends: JobSend[],
    now: string,
  ) => {
    const nextStock = new Map(outputStock);
    const batches: Record<string, string | null> = {};
    for (const output of input.outputs) {
      const existingBatchId = before.batches[output.id] ?? null;
      const firstSend = sends.find(
        (send) => send.id === output.sourceLinks[0]?.sendId,
      );
      if (output.matchingStatus === "matched" && !firstSend)
        throw new JobWorkError("invalid_job_work");

      if (existingBatchId === null && output.matchingStatus !== "matched") {
        batches[output.id] = null;
        continue;
      }

      const batchId = existingBatchId ?? crypto.randomUUID();
      const current = existingBatchId
        ? nextStock.get(existingBatchId)
        : undefined;
      if (existingBatchId !== null && !current)
        throw new JobWorkError("job_work_conflict");
      if (
        current &&
        (current.companyId !== input.companyId ||
          current.outputId !== output.id)
      )
        throw new JobWorkError("job_work_conflict");
      if (existingBatchId === null && nextStock.has(batchId))
        throw new JobWorkError("job_work_conflict");
      const owner = output.matchingStatus === "matched" ? firstSend : current;
      if (!owner) throw new JobWorkError("invalid_job_work");

      nextStock.set(batchId, {
        id: batchId,
        outputId: output.id,
        companyId: input.companyId,
        ownerId: owner.ownerId,
        ownerType: owner.ownerType,
        holderId: current?.holderId ?? input.companyId,
        holderType: "factory",
        stage: "returned",
        lotNo: output.lotNo,
        denier: output.denier,
        colorId: output.colorId,
        cones: output.cones,
        kg: output.measurements.netKg,
        weightSupplied: output.measurements.netKg !== null,
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
      });
      batches[output.id] = batchId;
    }
    return { nextStock, batches };
  };

  const withSavedOperation = (
    currentOperations: Map<string, DemoOperation>,
    operation: OperationReference,
    scope: string,
    payload: unknown,
    result: WorkerArrivalSaveResult | WorkerSendCompleteResult,
  ): Map<string, DemoOperation> => {
    const now = Date.now();
    const key = operationKey(data.user.id, operation.id);
    const nextOperations = new Map(currentOperations);
    nextOperations.set(key, {
      createdAt: operation.createdAt,
      expiresAt:
        Math.max(now, Date.parse(operation.createdAt)) + OPERATION_RETENTION,
      scope,
      payload: canonicalJson({ scope, payload }),
      result,
    });
    return nextOperations;
  };

  const validateColors = (input: WorkerArrivalInput) => {
    const knownColors = new Set(
      data.masters
        .filter((master) => master.kind === "color")
        .map((master) => master.id),
    );
    if (
      input.outputs.some(
        (output) => output.colorId !== null && !knownColors.has(output.colorId),
      )
    )
      throw new JobWorkError("invalid_job_work");
  };

  const previousOperation = (
    operation: OperationReference,
    scope: string,
    payload: unknown,
  ): WorkerArrivalSaveResult | null => {
    pruneOperations();
    const existing = operations.get(operationKey(data.user.id, operation.id));
    if (!existing) return null;
    if (
      existing.createdAt !== operation.createdAt ||
      existing.scope !== scope ||
      existing.payload !== canonicalJson({ scope, payload })
    )
      throw new DemoWorkerArrivalOperationError("operation_conflict", 409);
    return workerArrivalSaveResultSchema.parse(existing.result);
  };

  const handleError: ErrorHandler = (error, c) => {
    if (error instanceof DemoWorkerArrivalOperationError)
      return c.json({ error: error.code }, error.status);
    if (error instanceof JobWorkError) {
      const status =
        error.code === "not_found"
          ? 404
          : error.code === "job_work_conflict" ||
              error.code === "worker_send_closed" ||
              error.code === "stock_already_moved"
            ? 409
            : 400;
      return c.json({ error: error.code }, status);
    }
    return c.json({ error: "invalid_job_work" }, 400);
  };
  app.onError(handleError);
  sendApp.onError(handleError);

  app.get("/", (c) => {
    const query = workerArrivalRegisterQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const {
      company,
      beforeDate,
      beforeId,
      beforeWorker,
      edge,
      q,
      sort,
      direction,
    } = query.data;
    const cursor =
      beforeDate && beforeId
        ? workerArrivalCursorSchema.parse({
            date: beforeDate,
            id: beforeId,
            worker: beforeWorker,
            edge,
          })
        : null;
    const words = (q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const workerDisplay = (record: WorkerArrivalRecord) =>
      data.parties.find((party) => party.id === record.arrival.workerId)
        ?.name ?? "Worker unavailable";
    const worker = (record: WorkerArrivalRecord) =>
      workerDisplay(record).toLowerCase();
    const displayKg = (record: WorkerArrivalRecord) =>
      workerArrivalDisplayNetKg(
        record.arrival.measurements.netKg,
        record.arrival.outputs.map((output) => output.measurements.netKg),
      );
    const compare = (
      record: WorkerArrivalRecord,
      other: { date: string; id: string; worker?: string },
    ) => {
      const value =
        sort === "worker"
          ? worker(record).localeCompare(other.worker ?? "")
          : record.arrival.date.localeCompare(other.date);
      return (
        (direction === "asc" ? value : -value) ||
        other.date.localeCompare(record.arrival.date) ||
        other.id.localeCompare(record.arrival.id)
      );
    };
    const allInCompany = [...arrivals.values()].filter(
      (record) => record.arrival.companyId === company,
    );
    const qcWord = (record: WorkerArrivalRecord, status: string) =>
      record.arrival.outputs.some((output) => output.qcStatus === status)
        ? status === "unchecked"
          ? "awaiting qc"
          : "failed portion"
        : "";
    const rows = allInCompany
      .filter((record) =>
        words.every((word) =>
          [
            worker(record),
            record.arrival.challanNo,
            record.arrival.workerInvoiceNo,
            record.arrival.notes,
            record.arrival.id,
            {
              matched: "matched",
              partially_matched: "partly matched",
              needs_matching: "needs matching",
            }[record.matchingStatus],
            qcWord(record, "unchecked"),
            qcWord(record, "failed"),
            `${record.arrival.date} ${fmtDay(record.arrival.date)}`,
          ].some((field) => field?.toLowerCase().includes(word)),
        ),
      )
      .sort((left, right) =>
        compare(left, { ...right.arrival, worker: worker(right) }),
      );
    const reverse = Boolean(cursor && edge === "prev");
    const remaining = cursor
      ? rows.filter((row) => {
          const diff = compare(row, cursor);
          return reverse ? diff < 0 : diff > 0;
        })
      : rows;
    if (reverse) remaining.reverse();
    const page = reverse
      ? remaining.slice(0, 50).reverse()
      : remaining.slice(0, 50);
    const makeCursor = (row: WorkerArrivalRecord, cursorEdge?: "prev") => ({
      date: row.arrival.date,
      id: row.arrival.id,
      ...(sort === "worker" ? { worker: worker(row) } : {}),
      ...(cursorEdge ? { edge: cursorEdge } : {}),
    });
    const first = page[0];
    const last = page.at(-1);
    const matchingKg = rows.reduce(
      (total, row) => total + (displayKg(row) ?? 0),
      0,
    );
    return c.json(
      workerArrivalPageSchema.parse({
        arrivals: page.map((record) => ({
          id: record.arrival.id,
          companyId: record.arrival.companyId,
          workerId: record.arrival.workerId,
          workerName: workerDisplay(record),
          date: record.arrival.date,
          challanNo: record.arrival.challanNo,
          ...(record.arrival.workerInvoiceNo
            ? { workerInvoiceNo: record.arrival.workerInvoiceNo }
            : {}),
          notes: record.arrival.notes,
          netKg: displayKg(record),
          revision: record.revision,
          matchingStatus: record.matchingStatus,
          portionCount: record.arrival.outputs.length,
          pendingRecoveryPortionCount: record.arrival.outputs.filter(
            (output) => output.recovered,
          ).length,
          uncheckedPortionCount: record.arrival.outputs.filter(
            (output) => output.qcStatus === "unchecked",
          ).length,
          failedPortionCount: record.arrival.outputs.filter(
            (output) => output.qcStatus === "failed",
          ).length,
        })),
        total: allInCompany.length,
        totalMatching: rows.length,
        summary: {
          totalMatching: rows.length,
          netKg: Math.round(matchingKg * 1000) / 1000,
          unweighedCount: rows.filter((row) => displayKg(row) === null).length,
          partlyMatchedCount: rows.filter(
            (row) => row.matchingStatus === "partially_matched",
          ).length,
          needsMatchingCount: rows.filter(
            (row) => row.matchingStatus === "needs_matching",
          ).length,
        },
        nextCursor:
          (reverse ? Boolean(last) : remaining.length > 50 && Boolean(last)) &&
          last
            ? makeCursor(last)
            : null,
        prevCursor:
          (reverse
            ? remaining.length > 50 && Boolean(first)
            : Boolean(cursor && first)) && first
            ? makeCursor(first, "prev")
            : null,
      }),
    );
  });

  app.post("/", async (c) => {
    const parsed = workerArrivalCreateSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_job_work" }, 400);
    const input = parsed.data;
    const operation = readOperation(c.req.raw.headers);
    const existing = previousOperation(
      operation,
      WORKER_ARRIVAL_CREATE_SCOPE,
      input,
    );
    if (existing) return c.json(existing, 201);
    if (arrivals.has(input.id)) throw new JobWorkError("job_work_conflict");

    requireCompanyAndWorker(input.companyId, input.workerId);
    validateColors(input);
    const sends = findSends(sourceIds(input), input.companyId, input.workerId);
    if (sends.some((send) => input.date < send.date))
      throw new JobWorkError("invalid_job_work");
    const resolution = resolveArrival(input, sends);
    const now = new Date().toISOString();
    const { nextStock, batches } = nextStockForCreate(input, sends, now);
    const record = workerArrivalRecordSchema.parse({
      arrival: input,
      revision: 1,
      createdBy: data.user.id,
      updatedBy: data.user.id,
      createdAt: now,
      updatedAt: now,
      sources: sends.map((send) => ({
        sendId: send.id,
        sourceBatchId: send.sourceBatchId,
        ownerId: send.ownerId,
        ownerType: send.ownerType,
      })),
      batches,
      matchingStatus: resolution.matchingStatus,
      contributions: resolution.contributions,
    });
    const result = workerArrivalSaveResultSchema.parse({
      operationId: operation.id,
      record,
    });
    const nextBalances = reviseBalances(balances, null, record, sends);
    const nextArrivals = new Map(arrivals);
    nextArrivals.set(input.id, record);
    const nextEvidence = new Map(evidence);
    nextEvidence.set(input.id, [
      ...(evidence.get(input.id) ?? []),
      {
        kind: "create",
        userId: data.user.id,
        at: now,
        before: null,
        after: record,
        reason: null,
      },
    ]);
    const nextOperations = withSavedOperation(
      operations,
      operation,
      WORKER_ARRIVAL_CREATE_SCOPE,
      input,
      result,
    );

    arrivals = nextArrivals;
    outputStock = nextStock;
    balances = nextBalances;
    evidence = nextEvidence;
    operations = nextOperations;
    return c.json(result, 201);
  });

  app.get("/operations/:id", (c) => {
    const id = idSchema.safeParse(c.req.param("id"));
    if (!id.success || id.data !== id.data.toLowerCase())
      return c.json({ error: "invalid_request" }, 400);
    pruneOperations();
    const operation = operations.get(operationKey(data.user.id, id.data));
    if (!operation) return c.json({ status: "unknown" });
    if (
      operation.scope !== WORKER_ARRIVAL_CREATE_SCOPE &&
      operation.scope !== WORKER_ARRIVAL_UPDATE_SCOPE
    )
      return c.json({ status: "unknown" });
    return c.json({
      status: "committed",
      scope: operation.scope,
      createdAt: operation.createdAt,
      result: workerArrivalSaveResultSchema.parse(operation.result),
    });
  });

  app.get("/:id", (c) => {
    const id = idSchema.safeParse(c.req.param("id"));
    const query = z
      .strictObject({ company: referenceSchema })
      .safeParse(c.req.query());
    if (!id.success || !query.success)
      return c.json({ error: "invalid_request" }, 400);
    const record = arrivals.get(id.data);
    if (!record || record.arrival.companyId !== query.data.company)
      throw new JobWorkError("not_found");
    return c.json({ record: workerArrivalRecordSchema.parse(record) });
  });

  app.put("/:id", async (c) => {
    const parsed = workerArrivalUpdateSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    const id = idSchema.safeParse(c.req.param("id"));
    if (!parsed.success || !id.success || parsed.data.arrival.id !== id.data)
      return c.json({ error: "invalid_job_work" }, 400);
    const input = parsed.data;
    const next = input.arrival;
    const operation = readOperation(c.req.raw.headers);
    const existing = previousOperation(
      operation,
      WORKER_ARRIVAL_UPDATE_SCOPE,
      input,
    );
    if (existing) return c.json(existing);

    const current = arrivals.get(next.id);
    if (!current || current.arrival.companyId !== next.companyId)
      throw new JobWorkError("not_found");
    if (
      current.revision !== input.expectedRevision ||
      current.arrival.workerId !== next.workerId ||
      current.arrival.outputs.length !== next.outputs.length ||
      current.arrival.outputs.some(
        (output) => !next.outputs.some((item) => item.id === output.id),
      ) ||
      !Number.isSafeInteger(current.revision) ||
      current.revision >= Number.MAX_SAFE_INTEGER
    )
      throw new JobWorkError("job_work_conflict");
    if (
      requiresWorkerArrivalCorrectionReason(current.arrival, next) &&
      !input.reason?.trim()
    )
      throw new JobWorkError("return_correction_required");

    requireCompanyAndWorker(next.companyId, next.workerId);
    validateColors(next);
    const sends = findSends(
      [
        ...new Set([
          ...current.sources.map((source) => source.sendId),
          ...sourceIds(next),
        ]),
      ],
      next.companyId,
      next.workerId,
    );
    const nextSendIds = new Set(sourceIds(next));
    const nextSends = sends.filter((send) => nextSendIds.has(send.id));
    if (nextSends.some((send) => next.date < send.date))
      throw new JobWorkError("invalid_job_work");
    const resolution = resolveArrival(next, nextSends);
    const now = new Date().toISOString();
    const { nextStock, batches } = nextStockForUpdate(
      current,
      next,
      nextSends,
      now,
    );
    const record = workerArrivalRecordSchema.parse({
      arrival: next,
      revision: current.revision + 1,
      createdBy: current.createdBy,
      updatedBy: data.user.id,
      createdAt: current.createdAt,
      updatedAt: now,
      sources: nextSends.map((send) => ({
        sendId: send.id,
        sourceBatchId: send.sourceBatchId,
        ownerId: send.ownerId,
        ownerType: send.ownerType,
      })),
      batches,
      matchingStatus: resolution.matchingStatus,
      contributions: resolution.contributions,
    });
    const result = workerArrivalSaveResultSchema.parse({
      operationId: operation.id,
      record,
    });
    const nextBalances = reviseBalances(balances, current, record, sends);
    const nextArrivals = new Map(arrivals);
    nextArrivals.set(next.id, record);
    const nextEvidence = new Map(evidence);
    nextEvidence.set(next.id, [
      ...(evidence.get(next.id) ?? []),
      {
        kind: "update",
        userId: data.user.id,
        at: now,
        before: current,
        after: record,
        reason: input.reason,
      },
    ]);
    const nextOperations = withSavedOperation(
      operations,
      operation,
      WORKER_ARRIVAL_UPDATE_SCOPE,
      input,
      result,
    );

    arrivals = nextArrivals;
    outputStock = nextStock;
    balances = nextBalances;
    evidence = nextEvidence;
    operations = nextOperations;
    return c.json(result);
  });

  const balanceForSend = (
    sendId: string,
    projection: DemoBalance | undefined = balances.get(sendId),
  ): WorkerSendBalanceRecord | null => {
    const send = getSends().find((item) => item.id === sendId);
    if (!send) return null;
    const current = projection;
    const quantities = resolveWorkerBalance({
      sentNetKg: send.netKg,
      receivedKnownNetKg: current?.receivedKnownNetKg ?? 0,
      unknownReturnCount: current?.unknownReturnCount ?? 0,
      settledMissingKnownNetKg: current?.settledMissingKnownNetKg ?? 0,
      unknownMissingSettlementCount:
        current?.unknownMissingSettlementCount ?? 0,
      closed: current?.closedAt != null,
    });
    return workerSendBalanceRecordSchema.parse({
      sendId,
      revision: current?.revision ?? 0,
      quantities,
      coneBalance: resolveWorkerConeBalance({
        sentCones: send.cones,
        returnedCones:
          (current?.unknownSameConeReturnCount ?? 0) > 0
            ? null
            : (current?.returnedSameConesKnown ?? 0),
        settledMissingCones:
          (current?.unknownMissingConeSettlementCount ?? 0) > 0
            ? null
            : (current?.settledMissingSameConesKnown ?? 0),
        relation:
          (current?.nonComparableReturnCount ?? 0) > 0 ? "changed" : "same",
        closed: quantities.closed,
      }),
      physicalCompleteAt: current?.physicalCompleteAt ?? null,
      closedAt: current?.closedAt ?? null,
    });
  };

  sendApp.get("/balances", (c) => {
    const query = z
      .strictObject({
        company: referenceSchema,
        sendIds: z.array(referenceSchema).max(200),
      })
      .safeParse({
        company: c.req.query("company"),
        sendIds: c.req.queries("sendId") ?? [],
      });
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const result: Record<string, WorkerSendBalanceRecord> = {};
    for (const id of [...new Set(query.data.sendIds)]) {
      const send = getSends().find(
        (item) => item.id === id && item.companyId === query.data.company,
      );
      const record = send ? balanceForSend(id) : null;
      if (!record) throw new JobWorkError("invalid_job_work");
      result[id] = record;
    }
    return c.json({ balances: result });
  });
  const responsibility = demoWorkerResponsibilityApi(data, getSends, {
    read: (id) => balances.get(id),
    write: (id, projection) => {
      balances = new Map(balances).set(id, projection);
    },
    record: balanceForSend,
  });
  sendApp.route("/responsibility", responsibility.app);
  sendApp.post("/complete", async (c) => {
    const parsed = workerSendCompleteSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_job_work" }, 400);
    const input = parsed.data;
    const operation = readOperation(c.req.raw.headers);
    pruneOperations();
    const existing = operations.get(operationKey(data.user.id, operation.id));
    if (existing) {
      if (
        existing.createdAt !== operation.createdAt ||
        existing.scope !== WORKER_SEND_COMPLETE_SCOPE ||
        existing.payload !==
          canonicalJson({ scope: WORKER_SEND_COMPLETE_SCOPE, payload: input })
      )
        throw new DemoWorkerArrivalOperationError("operation_conflict", 409);
      return c.json(workerSendCompleteResultSchema.parse(existing.result));
    }
    const send = getSends().find(
      (item) => item.id === input.sendId && item.companyId === input.companyId,
    );
    if (!send) throw new JobWorkError("not_found");
    if (responsibility.hasOpenCases(send.id))
      return c.json({ error: "missing_responsibility_open" }, 409);
    const current = balances.get(input.sendId);
    if (
      !current ||
      current.revision !== input.expectedRevision ||
      current.closedAt !== null ||
      current.revision >= Number.MAX_SAFE_INTEGER
    )
      throw new JobWorkError("job_work_conflict");
    const now = new Date().toISOString();
    const next = {
      ...current,
      revision: current.revision + 1,
      closedAt: now,
      physicalCompleteAt: now,
      closedBy: data.user.id,
    };
    const result = workerSendCompleteResultSchema.parse({
      operationId: operation.id,
      balance: balanceForSend(input.sendId, next),
    });
    const nextOperations = withSavedOperation(
      operations,
      operation,
      WORKER_SEND_COMPLETE_SCOPE,
      input,
      result,
    );
    balances = new Map(balances).set(input.sendId, next);
    operations = nextOperations;
    return c.json(result);
  });
  sendApp.get("/operations/:id", (c) => {
    const id = idSchema.safeParse(c.req.param("id"));
    if (!id.success || id.data !== id.data.toLowerCase())
      return c.json({ error: "invalid_request" }, 400);
    pruneOperations();
    const operation = operations.get(operationKey(data.user.id, id.data));
    if (!operation || operation.scope !== WORKER_SEND_COMPLETE_SCOPE)
      return c.json({ status: "unknown" });
    return c.json({
      status: "committed",
      scope: operation.scope,
      createdAt: operation.createdAt,
      result: workerSendCompleteResultSchema.parse(operation.result),
    });
  });
  return {
    app,
    sendApp,
    listArrivals: (companyId: string) =>
      [...arrivals.values()]
        .filter((row) => row.arrival.companyId === companyId)
        .map((row) => structuredClone(row)),
    balanceForSend,
    evidenceForArrival: (arrivalId: string) =>
      structuredClone(evidence.get(arrivalId) ?? []),
    outputStockForBatch: (batchId: string) => {
      const stock = outputStock.get(batchId);
      return stock ? structuredClone(stock) : null;
    },
    stockBatchIds: () => [...outputStock.keys()],
  };
}
