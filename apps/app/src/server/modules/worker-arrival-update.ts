import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { WORKER_ARRIVAL_UPDATE_SCOPE } from "@kataria-syntex/shared/worker-arrival-core";
import {
  requiresWorkerArrivalCorrectionReason,
  workerArrivalRecordSchema,
  workerArrivalSaveResultSchema,
  workerArrivalUpdateSchema,
} from "@kataria-syntex/shared/worker-arrival";
import type { WorkerArrivalUpdateInput } from "@kataria-syntex/shared/worker-arrival";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { batches, colors, companies } from "../db/schema";
import {
  workerArrivals,
  workerReturnOutputs,
  workerReturnSources,
  workerReturnEvidence,
} from "../db/worker-returns";
import type { Database } from "../lib/db";
import { executeStockOperation } from "../lib/stock-operation";
import { generateId } from "../lib/token";
import { caseRowValues } from "../lib/case-row-values";
import {
  loadWorkerArrivalState,
  loadWorkerSends,
  resolveArrival,
  workerArrivalRecord,
} from "./worker-arrival-data";
import { applyWorkerArrivalBalances } from "./worker-arrival-balances";
import { JobWorkError } from "./job-work-calculations";

/** Matching and recording a return's own weight revise the same arrival and output IDs. */
export function updateWorkerArrival(
  db: Database,
  rawInput: WorkerArrivalUpdateInput,
  auth: AuthContext,
  operation: StockOperationReference,
) {
  const input = workerArrivalUpdateSchema.parse(rawInput);
  const next = input.arrival;
  return businessTransaction(db, auth, "job_work.manage", async (tx) => {
    const [company] = await tx
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.id, next.companyId), isNull(companies.deletedAt)))
      .for("update");
    if (!company) throw new JobWorkError("not_found");
    return executeStockOperation(
      tx,
      {
        userId: auth.userId,
        ...operation,
        scope: WORKER_ARRIVAL_UPDATE_SCOPE,
        payload: input,
      },
      workerArrivalSaveResultSchema,
      async () => {
        const state = await loadWorkerArrivalState(
          tx,
          next.id,
          next.companyId,
          true,
        );
        const before = workerArrivalRecord(state);
        if (
          state.header.revision !== input.expectedRevision ||
          state.header.workerId !== next.workerId ||
          state.outputs.length !== next.outputs.length ||
          state.outputs.some(
            (output) => !next.outputs.some((item) => item.id === output.id),
          ) ||
          !Number.isSafeInteger(state.header.revision) ||
          state.header.revision >= Number.MAX_SAFE_INTEGER
        )
          throw new JobWorkError("job_work_conflict");
        if (
          requiresWorkerArrivalCorrectionReason(before.arrival, next) &&
          !input.reason?.trim()
        )
          throw new JobWorkError("return_correction_required");
        const sends = await loadWorkerSends(
          tx,
          next.outputs.flatMap((output) =>
            output.sourceLinks.map((link) => link.sendId),
          ),
          next.companyId,
          next.workerId,
          true,
        );
        if (sends.some((send) => next.date < send.date))
          throw new JobWorkError("invalid_job_work");
        const resolution = resolveArrival(next, sends);
        const colorIds = [
          ...new Set(
            next.outputs.flatMap((output) =>
              output.colorId === null ? [] : [output.colorId],
            ),
          ),
        ];
        if (colorIds.length) {
          const valid = await tx
            .select({ id: colors.id })
            .from(colors)
            .where(and(inArray(colors.id, colorIds), isNull(colors.deletedAt)));
          if (valid.length !== colorIds.length)
            throw new JobWorkError("invalid_job_work");
        }
        const now = new Date().toISOString();
        const outputBatches: Record<string, string | null> = {};
        type StockChange = Pick<
          typeof batches.$inferSelect,
          | "id"
          | "ownerId"
          | "ownerType"
          | "lotNo"
          | "denier"
          | "colorId"
          | "cones"
          | "kg"
          | "weightSupplied"
          | "quantityReviewRequired"
          | "stockRevision"
          | "deletedAt"
          | "updatedAt"
        >;
        const stockChanges: StockChange[] = [];
        const createdStock: (typeof batches.$inferInsert)[] = [];
        const outputRows: (typeof workerReturnOutputs.$inferInsert)[] = [];
        const sourceRows: (typeof workerReturnSources.$inferInsert)[] = [];
        const batchIds = state.outputs
          .flatMap((output) =>
            output.batchId === null ? [] : [output.batchId],
          )
          .sort();
        const lockedStock = batchIds.length
          ? await tx
              .select()
              .from(batches)
              .where(inArray(batches.id, batchIds))
              .orderBy(asc(batches.id))
              .for("update")
          : [];
        const stockById = new Map(
          lockedStock.map((batch) => [batch.id, batch]),
        );
        for (const output of [...next.outputs].sort((a, b) =>
          a.id.localeCompare(b.id),
        )) {
          const previous = state.outputs.find((item) => item.id === output.id);
          if (!previous) throw new JobWorkError("job_work_conflict");
          const owner = sends.find(
            (send) => send.id === output.sourceLinks[0]?.sendId,
          );
          const matched = output.matchingStatus === "matched";
          let batchId = previous.batchId;
          if (batchId !== null) {
            const batch = stockById.get(batchId);
            if (
              !batch ||
              batch.companyId !== next.companyId ||
              batch.deletedAt !== null ||
              !Number.isSafeInteger(batch.stockRevision) ||
              batch.stockRevision < 1 ||
              batch.stockRevision >= Number.MAX_SAFE_INTEGER
            )
              throw new JobWorkError("job_work_conflict");
            if (matched && !owner) throw new JobWorkError("invalid_job_work");
            // Yarn already moved from this batch cannot be pulled back: neither
            // by unmatching the portion nor by failing its quality check.
            if (
              batch.allocatedKg > 0 &&
              (!matched ||
                (owner !== undefined &&
                  (batch.ownerId !== owner.ownerId ||
                    batch.ownerType !== owner.ownerType)) ||
                batch.denier !== output.denier ||
                (output.qcStatus === "failed" &&
                  previous.qcStatus !== "failed"))
            )
              throw new JobWorkError("stock_already_moved");
            if (!matched) {
              // An unmatched portion holds no usable stock batch, so the returned
              // batch retires here exactly as it would never have been created.
              stockChanges.push({
                id: batchId,
                ownerId: batch.ownerId,
                ownerType: batch.ownerType,
                lotNo: batch.lotNo,
                denier: batch.denier,
                colorId: batch.colorId,
                cones: batch.cones,
                kg: batch.kg,
                weightSupplied: batch.weightSupplied,
                quantityReviewRequired: batch.quantityReviewRequired,
                stockRevision: batch.stockRevision + 1,
                deletedAt: now,
                updatedAt: now,
              });
              batchId = null;
            } else {
              const holdQuantity =
                batch.quantityReviewRequired === 1 ||
                (output.measurements.netKg !== null &&
                  Math.round(output.measurements.netKg * 1000) <
                    Math.round(batch.allocatedKg * 1000)) ||
                (batch.allocatedKg > 0 &&
                  ((batch.kg !== null && output.measurements.netKg === null) ||
                    batch.cones !== output.cones));
              stockChanges.push({
                id: batchId,
                ownerId: owner ? owner.ownerId : batch.ownerId,
                ownerType: owner ? owner.ownerType : batch.ownerType,
                lotNo: output.lotNo,
                denier: output.denier,
                colorId: output.colorId,
                cones: output.cones,
                kg: output.measurements.netKg,
                weightSupplied: Number(output.measurements.netKg !== null),
                quantityReviewRequired: Number(holdQuantity),
                stockRevision: batch.stockRevision + 1,
                deletedAt: null,
                updatedAt: now,
              });
            }
          } else if (matched) {
            if (!owner) throw new JobWorkError("invalid_job_work");
            batchId = generateId();
            createdStock.push({
              id: batchId,
              companyId: next.companyId,
              ownerId: owner.ownerId,
              ownerType: owner.ownerType,
              holderId: next.companyId,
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
            arrivalId: next.id,
            batchId,
            position: next.outputs.findIndex((item) => item.id === output.id),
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
            const send = sends.find((item) => item.id === link.sendId);
            if (!send) throw new JobWorkError("invalid_job_work");
            sourceRows.push({
              outputId: output.id,
              ...link,
              sourceBatchId: send.sourceBatchId,
            });
          }
        }
        if (stockChanges.length) {
          const field = (key: keyof StockChange) =>
            caseRowValues(stockChanges, key, batches.id, batches[key]);
          await tx
            .update(batches)
            .set({
              ownerId: field("ownerId"),
              ownerType: field("ownerType"),
              lotNo: field("lotNo"),
              denier: field("denier"),
              colorId: field("colorId"),
              cones: field("cones"),
              kg: field("kg"),
              weightSupplied: field("weightSupplied"),
              quantityReviewRequired: field("quantityReviewRequired"),
              stockRevision: field("stockRevision"),
              deletedAt: field("deletedAt"),
              updatedAt: field("updatedAt"),
            })
            .where(
              and(
                eq(batches.companyId, next.companyId),
                inArray(
                  batches.id,
                  stockChanges.map((row) => row.id),
                ),
              ),
            );
        }
        if (createdStock.length) await tx.insert(batches).values(createdStock);
        const outputField = (
          key: keyof typeof workerReturnOutputs.$inferInsert,
        ) =>
          caseRowValues(
            outputRows,
            key,
            workerReturnOutputs.id,
            workerReturnOutputs[key],
          );
        await tx
          .update(workerReturnOutputs)
          .set({
            batchId: outputField("batchId"),
            position: outputField("position"),
            matchingStatus: outputField("matchingStatus"),
            recovered: outputField("recovered"),
            qcStatus: outputField("qcStatus"),
            lotNo: outputField("lotNo"),
            denier: outputField("denier"),
            colorId: outputField("colorId"),
            bags: outputField("bags"),
            cones: outputField("cones"),
            grossKg: outputField("grossKg"),
            tareKg: outputField("tareKg"),
            netKg: outputField("netKg"),
            gainKg: outputField("gainKg"),
          })
          .where(
            and(
              eq(workerReturnOutputs.arrivalId, next.id),
              inArray(
                workerReturnOutputs.id,
                next.outputs.map((output) => output.id),
              ),
            ),
          );
        await tx.delete(workerReturnSources).where(
          inArray(
            workerReturnSources.outputId,
            next.outputs.map((output) => output.id),
          ),
        );
        if (sourceRows.length)
          await tx.insert(workerReturnSources).values(sourceRows);
        const allSends = [
          ...new Map(
            [...state.sends, ...sends].map((send) => [send.id, send]),
          ).values(),
        ];
        await applyWorkerArrivalBalances(
          tx,
          allSends,
          before,
          { arrival: next, contributions: resolution.contributions },
          now,
        );
        const revision = state.header.revision + 1;
        await tx
          .update(workerArrivals)
          .set({
            date: next.date,
            challanNo: next.challanNo,
            workerInvoiceNo: next.workerInvoiceNo ?? null,
            notes: next.notes,
            ...next.measurements,
            revision,
            updatedBy: auth.userId,
            updatedAt: now,
          })
          .where(eq(workerArrivals.id, next.id));
        const record = workerArrivalRecordSchema.parse({
          arrival: next,
          revision,
          createdBy: before.createdBy,
          updatedBy: auth.userId,
          createdAt: before.createdAt,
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
          companyId: next.companyId,
          arrivalId: next.id,
          revision,
          kind: "update",
          userId: auth.userId,
          at: now,
          data: JSON.stringify({
            before,
            after: record,
            reason: input.reason,
          }),
        });
        return { operationId: operation.id, record };
      },
    );
  });
}
