import { and, asc, desc, eq, gt, lt, or, isNull } from "drizzle-orm";
import { jobSendRecordSchema } from "@kataria-syntex/shared/job-work";
import type { JobSend } from "@kataria-syntex/shared/job-work";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import type { WorkPermission } from "@kataria-syntex/shared/work-role-core";
import { WORKER_RESPONSIBILITY_SCOPE } from "@kataria-syntex/shared/worker-responsibility-core";
import {
  createMissingCaseState,
  reopenMissingCase,
  settleMissingCase,
} from "@kataria-syntex/shared/worker-missing";
import {
  workerMissingCaseSchema,
  workerResponsibilityActionSchema,
  workerResponsibilityEventSchema,
  workerResponsibilityHistorySchema,
  workerResponsibilityPageSchema,
  workerResponsibilityResultSchema,
} from "@kataria-syntex/shared/worker-responsibility";
import type { WorkerMissingCase } from "@kataria-syntex/shared/worker-responsibility";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { companies, jobSends } from "../db/schema";
import {
  workerMissingCases,
  workerResponsibilityEvents,
  hasOpenMissingCases,
  hasMissingCases,
} from "../db/worker-missing";
import { workerSendBalances } from "../db/worker-returns";
import { changedRows, isDuplicateKey, type Database, type Db } from "../lib/db";
import { executeStockOperation, OperationError } from "../lib/stock-operation";
import { generateId, sha256Hex } from "../lib/token";
import { JobWorkError } from "./job-work-calculations";
import {
  readWorkerSendBalances,
  resolveSendBalance,
} from "./worker-send-balance";

type Projection = typeof workerSendBalances.$inferSelect;
type CaseRow = typeof workerMissingCases.$inferSelect;
function responsibilityCase(row: CaseRow): WorkerMissingCase {
  const record = workerMissingCaseSchema.parse(JSON.parse(row.data));
  if (
    record.id !== row.id ||
    record.companyId !== row.companyId ||
    record.workerId !== row.workerId ||
    record.sendId !== row.sendId ||
    record.revision !== row.revision ||
    row.isOpen !== Number(!record.state.open.empty)
  )
    throw new JobWorkError("job_work_conflict");
  return record;
}
async function sourceSend(
  db: Db,
  companyId: string,
  sendId: string,
  lock = false,
): Promise<JobSend> {
  const query = db
    .select()
    .from(jobSends)
    .where(and(eq(jobSends.id, sendId), eq(jobSends.companyId, companyId)))
    .limit(1);
  const [row] = await (lock ? query.for("update") : query);
  if (!row) throw new JobWorkError("not_found");
  const send = jobSendRecordSchema.parse(JSON.parse(row.data));
  if (
    send.id !== row.id ||
    send.companyId !== companyId ||
    send.workerId !== row.workerId ||
    send.sourceBatchId !== row.sourceBatchId
  )
    throw new JobWorkError("job_work_conflict");
  return send;
}
function freshProjection(send: JobSend, now: string): Projection {
  return {
    sendId: send.id,
    companyId: send.companyId,
    workerId: send.workerId,
    sentNetKg: send.netKg,
    sentCones: send.cones,
    receivedKnownNetKg: 0,
    unknownReturnCount: 0,
    settledMissingKnownNetKg: 0,
    unknownMissingSettlementCount: 0,
    returnedSameConesKnown: 0,
    unknownSameConeReturnCount: 0,
    nonComparableReturnCount: 0,
    settledMissingSameConesKnown: 0,
    unknownMissingConeSettlementCount: 0,
    revision: 0,
    physicalCompleteAt: null,
    closedAt: null,
    closedBy: null,
    updatedAt: now,
  };
}
function settledStats(record: WorkerMissingCase | null) {
  const portion = record?.state.settled;
  const empty = !portion || portion.empty;
  return {
    grams: empty ? 0 : Math.round((portion.netKg ?? 0) * 1000),
    unknownKg: Number(!empty && portion.netKg === null),
    cones: empty || record?.coneRelation !== "same" ? 0 : (portion.cones ?? 0),
    unknownCones: Number(
      !empty && (record?.coneRelation !== "same" || portion.cones === null),
    ),
  };
}
function replaceTotal(total: number, before: number, after: number): number {
  const next = total - before + after;
  if (
    ![total, before, after, next].every(
      (value) => Number.isSafeInteger(value) && value >= 0,
    ) ||
    total < before
  )
    throw new JobWorkError("job_work_conflict");
  return next;
}

export function changeWorkerResponsibility(
  db: Database,
  rawInput: unknown,
  auth: AuthContext,
  operation: StockOperationReference,
) {
  const input = workerResponsibilityActionSchema.parse(rawInput);
  const required: WorkPermission =
    input.kind === "settle" ||
    input.kind === "reopen" ||
    input.kind === "reopen_send"
      ? "job_work.settle"
      : "job_work.manage";
  return businessTransaction(db, auth, required, async (tx) => {
    const [company] = await tx
      .select({ id: companies.id })
      .from(companies)
      .where(
        and(eq(companies.id, input.companyId), isNull(companies.deletedAt)),
      )
      .for("update");
    if (!company) throw new JobWorkError("not_found");
    return executeStockOperation(
      tx,
      {
        userId: auth.userId,
        ...operation,
        scope: WORKER_RESPONSIBILITY_SCOPE,
        payload: input,
      },
      workerResponsibilityResultSchema,
      async () => {
        const send = await sourceSend(tx, input.companyId, input.sendId, true);
        const [stored] = await tx
          .select()
          .from(workerSendBalances)
          .where(eq(workerSendBalances.sendId, send.id))
          .for("update");
        const beforeBalance = resolveSendBalance(send, stored ?? null);
        if (beforeBalance.revision !== input.expectedBalanceRevision)
          throw new JobWorkError("job_work_conflict");
        const now = new Date().toISOString();
        const current = stored ?? freshProjection(send, now);
        if (current.revision >= Number.MAX_SAFE_INTEGER)
          throw new JobWorkError("job_work_conflict");
        let before: WorkerMissingCase | null = null;
        let after: WorkerMissingCase | null = null;
        if (
          input.kind === "declare" ||
          input.kind === "settle" ||
          input.kind === "reopen"
        ) {
          const [row] = await tx
            .select()
            .from(workerMissingCases)
            .where(eq(workerMissingCases.id, input.caseId))
            .for("update");
          if (input.kind === "declare") {
            if (row || current.closedAt !== null || input.date < send.date)
              throw new JobWorkError("job_work_conflict");
            // A declaration cannot claim more than is still unaccounted on
            // the send: sent minus what is known received, already settled
            // as missing, or already open under another case.
            const existingCases = await tx
              .select({ data: workerMissingCases.data })
              .from(workerMissingCases)
              .where(
                and(
                  eq(workerMissingCases.companyId, send.companyId),
                  eq(workerMissingCases.sendId, send.id),
                ),
              )
              .for("update");
            const toGrams = (value: number) => Math.round(value * 1000);
            const existingRecords = existingCases.map((caseRow) =>
              workerMissingCaseSchema.parse(JSON.parse(caseRow.data)),
            );
            // A known missing weight needs every return and settlement on the
            // send to be weighed, and no open case still holding an unknown
            // weight: claiming kg beside an unweighed portion would count the
            // same loss twice. The cone branch below makes the same check.
            const weightComparable =
              current.unknownReturnCount === 0 &&
              current.unknownMissingSettlementCount === 0 &&
              !existingRecords.some(
                (record) =>
                  !record.state.open.empty && record.state.open.netKg === null,
              );
            if (input.quantity.netKg !== null && !weightComparable)
              throw new JobWorkError("job_work_conflict");
            const openKnownGrams = existingRecords.reduce<number>(
              (sum, record) => sum + toGrams(record.state.open.netKg ?? 0),
              0,
            );
            const unaccountedGrams = Math.max(
              0,
              toGrams(send.netKg) -
                toGrams(current.receivedKnownNetKg) -
                toGrams(current.settledMissingKnownNetKg) -
                openKnownGrams,
            );
            if (
              input.quantity.netKg !== null &&
              toGrams(input.quantity.netKg) > unaccountedGrams
            )
              throw new JobWorkError("job_work_conflict");
            const conesComparable =
              input.quantity.cones !== null &&
              send.cones !== null &&
              current.sentCones !== null &&
              input.coneRelation === "same" &&
              current.unknownSameConeReturnCount === 0 &&
              current.unknownMissingConeSettlementCount === 0 &&
              current.nonComparableReturnCount === 0;
            if (conesComparable) {
              const openKnownCones = existingRecords.reduce<number>(
                (sum, record) => sum + (record.state.open.cones ?? 0),
                0,
              );
              const unaccountedCones = Math.max(
                0,
                (send.cones ?? 0) -
                  current.returnedSameConesKnown -
                  current.settledMissingSameConesKnown -
                  openKnownCones,
              );
              if ((input.quantity.cones ?? 0) > unaccountedCones)
                throw new JobWorkError("job_work_conflict");
            }
            after = workerMissingCaseSchema.parse({
              id: input.caseId,
              companyId: send.companyId,
              sendId: send.id,
              workerId: send.workerId,
              ownerId: send.ownerId,
              ownerType: send.ownerType,
              date: input.date,
              coneRelation: input.coneRelation,
              notes: input.notes,
              state: createMissingCaseState(input.quantity),
              revision: 1,
              createdBy: auth.userId,
              updatedBy: auth.userId,
              createdAt: now,
              updatedAt: now,
            });
          } else {
            if (
              !row ||
              row.companyId !== send.companyId ||
              row.sendId !== send.id
            )
              throw new JobWorkError("not_found");
            before = responsibilityCase(row);
            if (
              before.revision !== input.expectedCaseRevision ||
              before.revision >= Number.MAX_SAFE_INTEGER ||
              before.ownerId !== send.ownerId ||
              before.ownerType !== send.ownerType
            )
              throw new JobWorkError("job_work_conflict");
            after = workerMissingCaseSchema.parse({
              ...before,
              state:
                input.kind === "settle"
                  ? settleMissingCase(before.state, input.quantity)
                  : reopenMissingCase(before.state, input.quantity),
              revision: before.revision + 1,
              updatedBy: auth.userId,
              updatedAt: now,
            });
          }
          const values = {
            companyId: send.companyId,
            workerId: send.workerId,
            sendId: send.id,
            isOpen: Number(!after.state.open.empty),
            revision: after.revision,
            data: JSON.stringify(after),
          };
          if (before) {
            const changed = await tx
              .update(workerMissingCases)
              .set(values)
              .where(
                and(
                  eq(workerMissingCases.id, after.id),
                  eq(workerMissingCases.revision, before.revision),
                ),
              );
            if (changedRows(changed) !== 1)
              throw new JobWorkError("job_work_conflict");
          } else
            await tx
              .insert(workerMissingCases)
              .values({ id: after.id, ...values });
        }
        const oldStats = settledStats(before),
          newStats = settledStats(after);
        if (
          input.kind === "physical_complete" &&
          !(await hasMissingCases(tx, send.companyId, send.id, { lock: true }))
        )
          throw new JobWorkError("job_work_conflict");
        const physicalCompleteAt =
          input.kind === "physical_complete"
            ? now
            : input.kind === "reopen_send"
              ? null
              : current.physicalCompleteAt;
        const open = await hasOpenMissingCases(
          tx,
          send.companyId,
          send.id,
          true,
        );
        const closed = physicalCompleteAt !== null && !open;
        const next: Projection = {
          ...current,
          settledMissingKnownNetKg:
            replaceTotal(
              Math.round(current.settledMissingKnownNetKg * 1000),
              oldStats.grams,
              newStats.grams,
            ) / 1000,
          unknownMissingSettlementCount: replaceTotal(
            current.unknownMissingSettlementCount,
            oldStats.unknownKg,
            newStats.unknownKg,
          ),
          settledMissingSameConesKnown: replaceTotal(
            current.settledMissingSameConesKnown,
            oldStats.cones,
            newStats.cones,
          ),
          unknownMissingConeSettlementCount: replaceTotal(
            current.unknownMissingConeSettlementCount,
            oldStats.unknownCones,
            newStats.unknownCones,
          ),
          revision: current.revision + 1,
          physicalCompleteAt,
          closedAt: closed ? (current.closedAt ?? now) : null,
          closedBy: closed ? (current.closedBy ?? auth.userId) : null,
          updatedAt: now,
        };
        if (stored) {
          const changed = await tx
            .update(workerSendBalances)
            .set(next)
            .where(
              and(
                eq(workerSendBalances.sendId, send.id),
                eq(workerSendBalances.revision, current.revision),
              ),
            );
          if (changedRows(changed) !== 1)
            throw new JobWorkError("job_work_conflict");
        } else await tx.insert(workerSendBalances).values(next);
        const balance = resolveSendBalance(send, next);
        const eventId = generateId();
        try {
          await tx.insert(workerResponsibilityEvents).values({
            id: eventId,
            companyId: send.companyId,
            sendId: send.id,
            caseId: after?.id ?? null,
            userId: auth.userId,
            operationId: operation.id,
            at: now,
            data: JSON.stringify({
              kind: input.kind,
              action: input,
              payloadHash: await sha256Hex(JSON.stringify(input)),
              reference: operation,
              notes: input.notes,
              before,
              after,
              beforeBalance,
              balance,
            }),
          });
        } catch (error) {
          if (isDuplicateKey(error))
            throw new OperationError("operation_conflict");
          throw error;
        }
        return {
          operationId: operation.id,
          eventId,
          action: input,
          case: after,
          balance,
        };
      },
    );
  });
}

/** Read-only: the source check and the retained events start together. */
export async function listWorkerResponsibilityHistory(
  db: Database,
  companyId: string,
  sendId: string,
  before?: { at: string; id: string },
) {
  const [, rows] = await Promise.all([
    sourceSend(db, companyId, sendId),
    db
      .select()
      .from(workerResponsibilityEvents)
      .where(
        and(
          eq(workerResponsibilityEvents.companyId, companyId),
          eq(workerResponsibilityEvents.sendId, sendId),
          before
            ? or(
                lt(workerResponsibilityEvents.at, before.at),
                and(
                  eq(workerResponsibilityEvents.at, before.at),
                  lt(workerResponsibilityEvents.id, before.id),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(
        desc(workerResponsibilityEvents.at),
        desc(workerResponsibilityEvents.id),
      )
      .limit(51),
  ]);
  const events = rows.slice(0, 50).map(({ data, operationId, ...row }) => {
    const event = workerResponsibilityEventSchema.parse({
      ...row,
      data: JSON.parse(data),
    });
    if (
      event.data.reference.id !== operationId ||
      event.data.action.companyId !== companyId ||
      event.data.action.sendId !== sendId
    )
      throw new JobWorkError("job_work_conflict");
    return event;
  });
  const last = events.at(-1);
  return workerResponsibilityHistorySchema.parse({
    events,
    next: rows.length > 50 && last ? { at: last.at, id: last.id } : null,
  });
}

/** Read-only: cases, the open-case flag and the balance need no shared snapshot. */
export async function listWorkerResponsibility(
  db: Database,
  companyId: string,
  sendId: string,
  beforeId?: string,
) {
  const [balances, rows, hasOpenCases] = await Promise.all([
    readWorkerSendBalances(db, companyId, [sendId]),
    db
      .select()
      .from(workerMissingCases)
      .where(
        and(
          eq(workerMissingCases.companyId, companyId),
          eq(workerMissingCases.sendId, sendId),
          beforeId ? gt(workerMissingCases.id, beforeId) : undefined,
        ),
      )
      .orderBy(asc(workerMissingCases.id))
      .limit(51),
    hasOpenMissingCases(db, companyId, sendId),
  ]);
  const balance = balances[sendId];
  if (!balance) throw new JobWorkError("not_found");
  const cases = rows.slice(0, 50).map(responsibilityCase);
  return workerResponsibilityPageSchema.parse({
    cases,
    nextId: rows.length > 50 ? (cases.at(-1)?.id ?? null) : null,
    hasOpenCases,
    balance,
  });
}
