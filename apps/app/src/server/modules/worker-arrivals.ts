import { and, eq, inArray, isNull } from "drizzle-orm";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { WORKER_ARRIVAL_CREATE_SCOPE } from "@kataria-syntex/shared/worker-arrival-core";
import {
  workerArrivalCreateSchema,
  workerArrivalRecordSchema,
  workerArrivalSaveResultSchema,
} from "@kataria-syntex/shared/worker-arrival";
import type { WorkerArrivalInput } from "@kataria-syntex/shared/worker-arrival";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { batches, colors, companies, parties } from "../db/schema";
import {
  workerArrivals,
  workerReturnOutputs,
  workerReturnSources,
  workerReturnEvidence,
} from "../db/worker-returns";
import type { Database } from "../lib/db";
import { executeStockOperation } from "../lib/stock-operation";
import { generateId } from "../lib/token";
import { loadWorkerSends, resolveArrival } from "./worker-arrival-data";
import { JobWorkError } from "./job-work-calculations";
import { applyWorkerArrivalBalances } from "./worker-arrival-balances";

/** Each call records one real arrival. Unknown weights never become stock estimates. */
export function recordWorkerArrival(
  db: Database,
  rawInput: WorkerArrivalInput,
  auth: AuthContext,
  operation: StockOperationReference,
) {
  const input = workerArrivalCreateSchema.parse(rawInput);
  return businessTransaction(db, auth, "job_work.manage", async (tx) => {
    // The same company lock is used by issuing sends; lock individual sends in ID order next.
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
        scope: WORKER_ARRIVAL_CREATE_SCOPE,
        payload: input,
      },
      workerArrivalSaveResultSchema,
      async () => {
        const [existing] = await tx
          .select({ id: workerArrivals.id })
          .from(workerArrivals)
          .where(eq(workerArrivals.id, input.id))
          .for("update");
        if (existing) throw new JobWorkError("job_work_conflict");
        // An archived worker can still return yarn already held by them.
        const [worker] = await tx
          .select({ id: parties.id })
          .from(parties)
          .where(eq(parties.id, input.workerId))
          .for("update");
        if (!worker) throw new JobWorkError("invalid_job_work");
        const sourceIds = input.outputs.flatMap((output) =>
          output.sourceLinks.map((link) => link.sendId),
        );
        const sends = await loadWorkerSends(
          tx,
          sourceIds,
          input.companyId,
          input.workerId,
          true,
        );
        if (sends.some((send) => input.date < send.date))
          throw new JobWorkError("invalid_job_work");
        const resolution = resolveArrival(input, sends);
        const colorIds = [
          ...new Set(
            input.outputs.flatMap((output) =>
              output.colorId === null ? [] : [output.colorId],
            ),
          ),
        ];
        if (colorIds.length) {
          const knownColors = await tx
            .select({ id: colors.id })
            .from(colors)
            .where(and(inArray(colors.id, colorIds), isNull(colors.deletedAt)));
          if (knownColors.length !== colorIds.length)
            throw new JobWorkError("invalid_job_work");
        }
        const now = new Date().toISOString();
        const outputBatches: Record<string, string | null> = {};
        const stockRows: (typeof batches.$inferInsert)[] = [];
        const outputRows: (typeof workerReturnOutputs.$inferInsert)[] = [];
        const sourceRows: (typeof workerReturnSources.$inferInsert)[] = [];
        await tx.insert(workerArrivals).values({
          id: input.id,
          companyId: input.companyId,
          workerId: input.workerId,
          date: input.date,
          challanNo: input.challanNo,
          workerInvoiceNo: input.workerInvoiceNo ?? null,
          notes: input.notes,
          ...input.measurements,
          revision: 1,
          createdBy: auth.userId,
          updatedBy: auth.userId,
          createdAt: now,
          updatedAt: now,
        });
        for (const [position, output] of input.outputs.entries()) {
          const firstSendId = output.sourceLinks[0]?.sendId;
          const ownerSend = sends.find((send) => send.id === firstSendId);
          const batchId =
            output.matchingStatus === "matched" ? generateId() : null;
          if (batchId !== null) {
            if (!ownerSend) throw new JobWorkError("invalid_job_work");
            stockRows.push({
              id: batchId,
              companyId: input.companyId,
              ownerId: ownerSend.ownerId,
              ownerType: ownerSend.ownerType,
              holderId: input.companyId,
              holderType: "factory",
              stage: "returned",
              lotNo: output.lotNo,
              denier: output.denier,
              colorId: output.colorId,
              cones: output.cones,
              kg: output.measurements.netKg,
              weightSupplied: Number(output.measurements.netKg !== null),
              createdAt: now,
              updatedAt: now,
            });
          }
          outputBatches[output.id] = batchId;
          outputRows.push({
            id: output.id,
            arrivalId: input.id,
            position,
            batchId,
            matchingStatus: output.matchingStatus,
            recovered: Number(output.recovered),
            qcStatus: output.qcStatus,
            lotNo: output.lotNo,
            denier: output.denier,
            colorId: output.colorId,
            bags: output.bags,
            cones: output.cones,
            ...output.measurements,
            gainKg: output.gainKg ?? null,
          });
          for (const link of output.sourceLinks) {
            const sourceSend = sends.find((send) => send.id === link.sendId);
            if (!sourceSend) throw new JobWorkError("invalid_job_work");
            sourceRows.push({
              outputId: output.id,
              ...link,
              sourceBatchId: sourceSend.sourceBatchId,
            });
          }
        }
        if (stockRows.length) await tx.insert(batches).values(stockRows);
        await tx.insert(workerReturnOutputs).values(outputRows);
        if (sourceRows.length)
          await tx.insert(workerReturnSources).values(sourceRows);
        await applyWorkerArrivalBalances(
          tx,
          sends,
          null,
          { arrival: input, contributions: resolution.contributions },
          now,
        );
        const record = workerArrivalRecordSchema.parse({
          arrival: input,
          revision: 1,
          createdBy: auth.userId,
          updatedBy: auth.userId,
          createdAt: now,
          updatedAt: now,
          sources: sends.map((send) => ({
            sendId: send.id,
            sourceBatchId: send.sourceBatchId,
            ownerId: send.ownerId,
            ownerType: send.ownerType,
          })),
          batches: outputBatches,
          matchingStatus: resolution.matchingStatus,
          contributions: resolution.contributions,
        });
        await tx.insert(workerReturnEvidence).values({
          id: generateId(),
          companyId: input.companyId,
          arrivalId: input.id,
          revision: 1,
          kind: "create",
          userId: auth.userId,
          at: now,
          data: JSON.stringify({ before: null, after: record, reason: null }),
        });
        return { operationId: operation.id, record };
      },
    );
  });
}
