import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { z } from "zod";
import { jobSendRecordSchema } from "@kataria-syntex/shared/job-work";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { MissingCaseError } from "@kataria-syntex/shared/worker-missing";
import { WORKER_SEND_COMPLETE_SCOPE } from "@kataria-syntex/shared/worker-send-balance-core";
import {
  resolveWorkerBalance,
  resolveWorkerConeBalance,
  workerBalanceInputSchema,
} from "@kataria-syntex/shared/worker-balance";
import {
  workerSendBalanceRecordSchema,
  workerSendCompleteResultSchema,
  workerSendCompleteSchema,
} from "@kataria-syntex/shared/worker-send-balance";
import type { WorkerSendBalanceRecord } from "@kataria-syntex/shared/worker-send-balance";
import { array, number, string } from "zod";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { companies, jobSends } from "../db/schema";
import { workerSendBalances } from "../db/worker-returns";
import { hasOpenMissingCases } from "../db/worker-missing";
import type { Database, Db } from "../lib/db";
import { changedRows } from "../lib/db";
import { executeStockOperation } from "../lib/stock-operation";
import { JobWorkError } from "./job-work-calculations";

const idSchema = string().trim().min(1).max(36).toLowerCase();
const safeCount = number().int().safe().min(0);
type WorkerSendBalanceRow = typeof workerSendBalances.$inferSelect;
// Issued send facts remain separate from current return and responsibility totals.
const canonicalSendDataSchema = jobSendRecordSchema.pick({
  id: true,
  companyId: true,
  workerId: true,
  ownerId: true,
  ownerType: true,
  sourceBatchId: true,
  netKg: true,
  cones: true,
});
type CanonicalWorkerSend = z.output<typeof canonicalSendDataSchema>;

function isCanonicalTimestamp(value: string): boolean {
  const date = new Date(value);
  const time = date.getTime();
  return Number.isSafeInteger(time) && date.toISOString() === value;
}

function conflict(): never {
  throw new JobWorkError("job_work_conflict");
}

function canonicalSend(row: typeof jobSends.$inferSelect, companyId: string) {
  let data: unknown;
  try {
    data = JSON.parse(row.data);
  } catch {
    throw new JobWorkError("invalid_job_work");
  }
  const parsed = canonicalSendDataSchema.safeParse(data);
  if (!parsed.success) throw new JobWorkError("invalid_job_work");
  const send = parsed.data;
  if (
    row.companyId !== companyId ||
    row.id !== send.id ||
    row.workerId !== send.workerId ||
    row.sourceBatchId !== send.sourceBatchId ||
    send.companyId !== companyId
  )
    throw new JobWorkError("invalid_job_work");
  if (
    !workerBalanceInputSchema.safeParse({
      sentNetKg: send.netKg,
      receivedKnownNetKg: 0,
      unknownReturnCount: 0,
      settledMissingKnownNetKg: 0,
      unknownMissingSettlementCount: 0,
      closed: false,
    }).success
  )
    throw new JobWorkError("invalid_job_work");
  return send;
}

function assertProjectionMetadata(
  send: CanonicalWorkerSend,
  projection: WorkerSendBalanceRow,
): void {
  if (
    projection.sendId !== send.id ||
    projection.companyId !== send.companyId ||
    projection.workerId !== send.workerId ||
    projection.sentNetKg !== send.netKg ||
    projection.sentCones !== send.cones ||
    !Number.isSafeInteger(projection.revision) ||
    projection.revision < 1 ||
    !isCanonicalTimestamp(projection.updatedAt) ||
    (projection.physicalCompleteAt !== null &&
      !isCanonicalTimestamp(projection.physicalCompleteAt)) ||
    (projection.closedAt !== null &&
      !isCanonicalTimestamp(projection.closedAt)) ||
    (projection.closedBy !== null &&
      !idSchema.safeParse(projection.closedBy).success) ||
    (projection.closedAt === null) !== (projection.closedBy === null) ||
    (projection.sentCones !== null &&
      !safeCount.safeParse(projection.sentCones).success) ||
    !safeCount.safeParse(projection.unknownReturnCount).success ||
    !safeCount.safeParse(projection.unknownMissingSettlementCount).success ||
    !safeCount.safeParse(projection.returnedSameConesKnown).success ||
    !safeCount.safeParse(projection.unknownSameConeReturnCount).success ||
    !safeCount.safeParse(projection.nonComparableReturnCount).success ||
    !safeCount.safeParse(projection.settledMissingSameConesKnown).success ||
    !safeCount.safeParse(projection.unknownMissingConeSettlementCount).success
  )
    conflict();

  const quantities = workerBalanceInputSchema.safeParse({
    sentNetKg: send.netKg,
    receivedKnownNetKg: projection.receivedKnownNetKg,
    unknownReturnCount: projection.unknownReturnCount,
    settledMissingKnownNetKg: projection.settledMissingKnownNetKg,
    unknownMissingSettlementCount: projection.unknownMissingSettlementCount,
    closed: projection.closedAt !== null,
  });
  if (!quantities.success) conflict();
}

export function resolveSendBalance(
  send: CanonicalWorkerSend,
  projection: WorkerSendBalanceRow | null,
) {
  if (projection) assertProjectionMetadata(send, projection);

  // A missing projection is a fresh send with no recorded actual returns.
  const quantities = resolveWorkerBalance({
    sentNetKg: send.netKg,
    receivedKnownNetKg: projection?.receivedKnownNetKg ?? 0,
    unknownReturnCount: projection?.unknownReturnCount ?? 0,
    settledMissingKnownNetKg: projection?.settledMissingKnownNetKg ?? 0,
    unknownMissingSettlementCount:
      projection?.unknownMissingSettlementCount ?? 0,
    closed: projection !== null && projection.closedAt !== null,
  });

  const nonComparableReturns = projection?.nonComparableReturnCount ?? 0;
  const unknownSameConeReturns = projection?.unknownSameConeReturnCount ?? 0;
  const unknownConeSettlements =
    projection?.unknownMissingConeSettlementCount ?? 0;
  const coneBalance = resolveWorkerConeBalance({
    sentCones: send.cones,
    returnedCones:
      unknownSameConeReturns > 0
        ? null
        : (projection?.returnedSameConesKnown ?? 0),
    settledMissingCones:
      unknownConeSettlements > 0
        ? null
        : (projection?.settledMissingSameConesKnown ?? 0),
    relation: nonComparableReturns > 0 ? "changed" : "same",
    closed: quantities.closed,
  });

  return workerSendBalanceRecordSchema.parse({
    sendId: send.id,
    revision: projection?.revision ?? 0,
    quantities,
    coneBalance,
    physicalCompleteAt: projection?.physicalCompleteAt ?? null,
    closedAt: projection?.closedAt ?? null,
  });
}

function normalizeSendIds(sendIds: string[]): string[] {
  const parsed = array(idSchema).safeParse(sendIds);
  if (!parsed.success) throw new JobWorkError("invalid_job_work");
  const ids = [...new Set(parsed.data)].sort();
  if (ids.length > 200) throw new JobWorkError("invalid_job_work");
  return ids;
}

export async function readWorkerSendBalancesInTransaction(
  tx: Db,
  companyId: string,
  sendIds: string[],
): Promise<Record<string, WorkerSendBalanceRecord>> {
  if (sendIds.length === 0) return {};

  const sendRows = await tx
    .select()
    .from(jobSends)
    .where(
      and(eq(jobSends.companyId, companyId), inArray(jobSends.id, sendIds)),
    )
    .orderBy(asc(jobSends.id));
  if (sendRows.length !== sendIds.length)
    throw new JobWorkError("invalid_job_work");

  const sends = sendRows.map((row) => canonicalSend(row, companyId));
  const projections = await tx
    .select()
    .from(workerSendBalances)
    .where(inArray(workerSendBalances.sendId, sendIds))
    .orderBy(asc(workerSendBalances.sendId));
  const projectionById = new Map(
    projections.map((projection) => [projection.sendId, projection]),
  );
  return Object.fromEntries(
    sends.map((send) => [
      send.id,
      resolveSendBalance(send, projectionById.get(send.id) ?? null),
    ]),
  );
}

/** Read-only: canonical sends and their projection start together, no transaction. */
export async function readWorkerSendBalances(
  db: Database,
  companyId: string,
  sendIds: string[],
): Promise<Record<string, WorkerSendBalanceRecord>> {
  const parsedCompanyId = idSchema.safeParse(companyId);
  if (!parsedCompanyId.success) throw new JobWorkError("invalid_job_work");
  const ids = normalizeSendIds(sendIds);
  if (ids.length === 0) return {};
  const [sendRows, projections] = await Promise.all([
    db
      .select()
      .from(jobSends)
      .where(
        and(
          eq(jobSends.companyId, parsedCompanyId.data),
          inArray(jobSends.id, ids),
        ),
      )
      .orderBy(asc(jobSends.id)),
    db
      .select()
      .from(workerSendBalances)
      .where(inArray(workerSendBalances.sendId, ids))
      .orderBy(asc(workerSendBalances.sendId)),
  ]);
  if (sendRows.length !== ids.length)
    throw new JobWorkError("invalid_job_work");
  const projectionById = new Map(
    projections.map((projection) => [projection.sendId, projection]),
  );
  return Object.fromEntries(
    sendRows.map((row) => {
      const send = canonicalSend(row, parsedCompanyId.data);
      return [
        send.id,
        resolveSendBalance(send, projectionById.get(send.id) ?? null),
      ];
    }),
  );
}

export function completeWorkerSend(
  db: Database,
  rawInput: unknown,
  auth: AuthContext,
  operation: StockOperationReference,
) {
  const input = workerSendCompleteSchema.parse(rawInput);
  return businessTransaction(db, auth, "job_work.manage", async (tx) => {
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
        scope: WORKER_SEND_COMPLETE_SCOPE,
        payload: input,
      },
      workerSendCompleteResultSchema,
      async () => {
        const [sendRow] = await tx
          .select()
          .from(jobSends)
          .where(
            and(
              eq(jobSends.id, input.sendId),
              eq(jobSends.companyId, input.companyId),
            ),
          )
          .limit(1)
          .for("update");
        if (!sendRow) throw new JobWorkError("not_found");
        const send = canonicalSend(sendRow, input.companyId);

        const [projection] = await tx
          .select()
          .from(workerSendBalances)
          .where(eq(workerSendBalances.sendId, input.sendId))
          .limit(1)
          .for("update");
        if (!projection) conflict();
        assertProjectionMetadata(send, projection);
        if (
          projection.revision !== input.expectedRevision ||
          projection.revision >= Number.MAX_SAFE_INTEGER ||
          projection.closedAt !== null
        )
          conflict();

        if (await hasOpenMissingCases(tx, send.companyId, send.id, true))
          throw new MissingCaseError("missing_responsibility_open");
        const now = new Date().toISOString();
        const nextProjection = {
          ...projection,
          revision: projection.revision + 1,
          physicalCompleteAt: now,
          closedAt: now,
          closedBy: auth.userId,
          updatedAt: now,
        };
        const updated = await tx
          .update(workerSendBalances)
          .set({
            revision: nextProjection.revision,
            physicalCompleteAt: nextProjection.physicalCompleteAt,
            closedAt: nextProjection.closedAt,
            closedBy: nextProjection.closedBy,
            updatedAt: nextProjection.updatedAt,
          })
          .where(eq(workerSendBalances.sendId, input.sendId));
        if (changedRows(updated) !== 1) conflict();

        return {
          operationId: operation.id,
          balance: resolveSendBalance(send, nextProjection),
        };
      },
    );
  });
}
