import { and, eq, gt, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import {
  challanRowWeights,
  packingBoxWeights,
  roundKg3,
} from "@kataria-syntex/shared/packing-challan-core";
import type {
  ChallanRecord,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import type { StockChoice } from "@kataria-syntex/shared/packing-challan-core";
import {
  batches,
  jobSends,
  operationBatchAllocations,
  packingBoxLinks,
  workerReturnOutputs,
} from "../db/schema";
import { loadLockedRawStockChecks } from "../db/raw-stock-evidence";
import { caseRowValues } from "../lib/case-row-values";
import type { Database, Db, Transaction } from "../lib/db";
import {
  loadLatestRawStockChecks,
  resolveBatchRawStockSummary,
} from "./raw-stock";
import {
  RegisterError,
  stockAllocation,
  stockNeeds,
} from "./operation-register-rules";

type OperationRecord = PackingRecord | ChallanRecord;
type Batch = typeof batches.$inferSelect;

const stages = (packing: boolean) =>
  packing ? ["raw", "returned"] : ["raw", "returned", "packed"];

export async function operationStock(
  db: Db,
  company: string,
  packing: boolean,
): Promise<StockChoice[]> {
  const rows = await db
    .select({
      id: batches.id,
      lotNo: batches.lotNo,
      denier: batches.denier,
      colorId: batches.colorId,
      kg: batches.kg,
      allocatedKg: batches.allocatedKg,
      stage: batches.stage,
      stockRevision: batches.stockRevision,
      quantityReviewRequired: batches.quantityReviewRequired,
      allMaterialMoved: batches.allMaterialMoved,
      box: {
        boxNo: packingBoxLinks.boxNo,
        grossKg: packingBoxLinks.grossKg,
        lessKg: packingBoxLinks.lessKg,
        cones: packingBoxLinks.cones,
      },
    })
    .from(batches)
    .leftJoin(packingBoxLinks, eq(packingBoxLinks.batchId, batches.id))
    .leftJoin(workerReturnOutputs, eq(workerReturnOutputs.batchId, batches.id))
    .where(
      and(
        eq(batches.companyId, company),
        eq(batches.holderId, company),
        eq(batches.holderType, "factory"),
        isNull(batches.deletedAt),
        eq(batches.quantityReviewRequired, 0),
        eq(batches.allMaterialMoved, 0),
        inArray(batches.stage, stages(packing)),
        or(eq(batches.stage, "raw"), gt(batches.kg, 0)),
        or(
          ne(batches.stage, "returned"),
          and(
            eq(workerReturnOutputs.matchingStatus, "matched"),
            inArray(workerReturnOutputs.qcStatus, ["good", "unchecked"]),
          ),
        ),
        or(ne(batches.stage, "packed"), isNotNull(packingBoxLinks.batchId)),
        packing
          ? undefined
          : and(eq(batches.ownerId, company), eq(batches.ownerType, "company")),
      ),
    )
    .orderBy(batches.lotNo, batches.id);
  const checks = await loadLatestRawStockChecks(
    db,
    rows.filter((row) => row.stage === "raw").map((row) => row.id),
  );
  return rows.flatMap((row) => {
    const { id, lotNo, denier, colorId, box } = row;
    const availableKg =
      row.stage === "raw"
        ? resolveBatchRawStockSummary(row, checks.get(id) ?? null).availableKg
        : roundKg3((row.kg ?? 0) - row.allocatedKg);
    return availableKg && availableKg > 0
      ? [{ id, lotNo, denier, colorId, box, availableKg }]
      : [];
  });
}

export async function lockedPackingBoxes(
  db: Database,
  record: PackingRecord,
): Promise<string[]> {
  const boxIds = record.boxes.map((box) => box.batchId);
  if (!boxIds.length) return [];
  const [allocatedRows, sendRows, allocRows] = await Promise.all([
    db
      .select({ id: batches.id })
      .from(batches)
      .where(and(inArray(batches.id, boxIds), ne(batches.allocatedKg, 0))),
    db
      .select({ id: jobSends.sourceBatchId })
      .from(jobSends)
      .where(inArray(jobSends.sourceBatchId, boxIds)),
    db
      .select({ id: operationBatchAllocations.batchId })
      .from(operationBatchAllocations)
      .where(inArray(operationBatchAllocations.batchId, boxIds)),
  ]);
  return [
    ...new Set([
      ...allocatedRows.map((row) => row.id),
      ...sendRows.map((row) => row.id),
      ...allocRows.map((row) => row.id),
    ]),
  ];
}

function sourceBatch(
  row: Batch | undefined,
  company: string,
  packing: boolean,
  consuming: boolean,
): Batch {
  if (
    !row ||
    // Releasing a portion never needs a live batch: a returned batch retired
    // after the portion was zeroed must still free its allocation on edit or bin.
    (consuming && row.deletedAt) ||
    row.companyId !== company ||
    row.holderType !== "factory" ||
    row.holderId !== company ||
    (consuming && !stages(packing).includes(row.stage)) ||
    (!packing && (row.ownerId !== company || row.ownerType !== "company"))
  ) {
    throw new RegisterError("operation_stock_unavailable");
  }
  return row;
}

function sameBoxWeights(
  oldBox: PackingRecord["boxes"][number],
  nextBox: PackingRecord["boxes"][number],
  oldTubeGrams: number,
  oldBoxGrams: number,
  nextTubeGrams: number,
  nextBoxGrams: number,
) {
  const before = packingBoxWeights(oldBox, oldTubeGrams, oldBoxGrams);
  const after = packingBoxWeights(nextBox, nextTubeGrams, nextBoxGrams);
  return (
    before.grossKg === after.grossKg &&
    before.lessKg === after.lessKg &&
    before.netKg === after.netKg &&
    before.cones === after.cones
  );
}

export async function applyOperationStock(
  tx: Transaction,
  before: OperationRecord | null,
  after: OperationRecord | null,
  now: string,
) {
  const oldNeeds = stockNeeds(before);
  const nextNeeds = stockNeeds(after);
  const oldBoxes = before && "boxes" in before ? before.boxes : [];
  const nextPacking = after && "boxes" in after ? after : null;
  const nextBoxes = nextPacking?.boxes ?? [];
  const sourceIds = [...new Set([...oldNeeds.keys(), ...nextNeeds.keys()])];
  const ids = [
    ...new Set([
      ...sourceIds,
      ...oldBoxes.map((box) => box.batchId),
      ...nextBoxes.map((box) => box.batchId),
    ]),
  ].sort();
  const company = (after ?? before)?.companyId;
  if (!company || !ids.length) return;
  const rows = await tx
    .select()
    .from(batches)
    .where(inArray(batches.id, ids))
    .orderBy(batches.id)
    .for("update");
  const byId = new Map(rows.map((row) => [row.id, row]));
  const packing = Boolean(oldBoxes.length || nextPacking);
  if (after && "rows" in after && after.challanType === "delivery") {
    const packedIds = sourceIds.filter(
      (id) => byId.get(id)?.stage === "packed",
    );
    const links = packedIds.length
      ? await tx
          .select()
          .from(packingBoxLinks)
          .where(inArray(packingBoxLinks.batchId, packedIds))
          .for("update")
      : [];
    const packed = new Map(links.map((row) => [row.batchId, row]));
    for (const item of after.rows) {
      const batch = sourceBatch(
        byId.get(item.sourceBatchId ?? ""),
        company,
        false,
        true,
      );
      if (
        item.lotNo !== (batch.lotNo ?? "") ||
        item.denier !== (batch.denier ?? "") ||
        item.colorId !== batch.colorId
      ) {
        throw new RegisterError("operation_stock_changed");
      }
      if (batch.stage !== "packed") {
        if (item.boxNo) throw new RegisterError("operation_stock_changed");
        continue;
      }
      const box = packed.get(batch.id);
      const weight = challanRowWeights(item);
      if (
        !box ||
        box.boxNo !== item.boxNo ||
        box.grossKg !== weight.grossKg ||
        box.lessKg !== weight.lessKg ||
        box.cones !== Number(item.cones) ||
        batch.kg !== weight.netKg
      ) {
        throw new RegisterError("operation_stock_changed");
      }
      packed.delete(batch.id);
    }
  }
  const increasing = sourceIds.filter(
    (id) => (nextNeeds.get(id) ?? 0) > (oldNeeds.get(id) ?? 0),
  );
  // A saved record holds its quantity on every save, so every returned batch it
  // keeps must still be matched and pass QC, not only the ones that grow.
  const returned = sourceIds.filter(
    (id) => (nextNeeds.get(id) ?? 0) > 0 && byId.get(id)?.stage === "returned",
  );
  if (returned.length) {
    const outputs = await tx
      .select({
        batchId: workerReturnOutputs.batchId,
        qc: workerReturnOutputs.qcStatus,
      })
      .from(workerReturnOutputs)
      .where(
        and(
          inArray(workerReturnOutputs.batchId, returned),
          eq(workerReturnOutputs.matchingStatus, "matched"),
        ),
      )
      .for("update");
    const allowed = new Set(
      outputs
        .filter((row) => row.qc === "good" || row.qc === "unchecked")
        .map((row) => row.batchId),
    );
    if (returned.some((id) => !allowed.has(id))) {
      throw new RegisterError("operation_stock_unavailable");
    }
  }
  const raw = increasing.filter((id) => byId.get(id)?.stage === "raw");
  const checks = await loadLockedRawStockChecks(tx, raw);
  const updates = sourceIds.flatMap((id) => {
    const source = sourceBatch(
      byId.get(id),
      company,
      packing,
      nextNeeds.has(id),
    );
    const previous = oldNeeds.get(id) ?? 0;
    const next = nextNeeds.get(id) ?? 0;
    const summary =
      source.stage === "raw" && next > previous
        ? resolveBatchRawStockSummary(source, checks.get(id) ?? null)
        : null;
    if (
      summary &&
      (summary.requiresCheck ||
        summary.availableKg === null ||
        roundKg3(next - previous) > summary.availableKg)
    ) {
      throw new RegisterError("operation_stock_unavailable");
    }
    const basis = summary
      ? {
          ...source,
          kg: roundKg3(source.allocatedKg + (summary.availableKg ?? 0)),
        }
      : source;
    const allocated = stockAllocation(basis, previous, next);
    return allocated === source.allocatedKg
      ? []
      : [{ id, allocated, revision: source.stockRevision + 1 }];
  });

  const lockedIds = new Set<string>();
  if (oldBoxes.length) {
    const previousIds = oldBoxes.map((box) => box.batchId);
    const sendRows = await tx
      .select({ sourceBatchId: jobSends.sourceBatchId })
      .from(jobSends)
      .where(inArray(jobSends.sourceBatchId, previousIds))
      .for("update");
    const allocRows = await tx
      .select({ batchId: operationBatchAllocations.batchId })
      .from(operationBatchAllocations)
      .where(inArray(operationBatchAllocations.batchId, previousIds))
      .for("update");
    const sendUsed = new Set(sendRows.map((row) => row.sourceBatchId));
    const allocUsed = new Set(allocRows.map((row) => row.batchId));
    for (const id of previousIds) {
      if (
        byId.get(id)?.allocatedKg !== 0 ||
        sendUsed.has(id) ||
        allocUsed.has(id)
      ) {
        lockedIds.add(id);
      }
    }
    if (lockedIds.size > 0) {
      if (!nextPacking || !before || !("boxes" in before)) {
        throw new RegisterError("operation_stock_in_use");
      }
      if (
        nextPacking.sourceBatchId !== before.sourceBatchId ||
        nextPacking.lotNo !== before.lotNo ||
        nextPacking.colorId !== before.colorId ||
        nextPacking.denier !== before.denier
      ) {
        throw new RegisterError("operation_stock_in_use");
      }
      const nextByKey = new Map(nextBoxes.map((box) => [box.key, box]));
      for (const oldBox of oldBoxes) {
        if (!lockedIds.has(oldBox.batchId)) continue;
        const nextBox = nextByKey.get(oldBox.key);
        if (
          !nextBox ||
          nextBox.batchId !== oldBox.batchId ||
          nextBox.boxNo !== oldBox.boxNo ||
          nextBox.isReject !== oldBox.isReject ||
          !sameBoxWeights(
            oldBox,
            nextBox,
            before.tubeGrams,
            before.boxGrams,
            nextPacking.tubeGrams,
            nextPacking.boxGrams,
          )
        ) {
          throw new RegisterError("operation_stock_in_use");
        }
      }
    }
    const keptIds = new Set(nextBoxes.map((box) => box.batchId));
    const retired = previousIds.filter((id) => !keptIds.has(id));
    if (retired.length) {
      if (retired.some((id) => lockedIds.has(id))) {
        throw new RegisterError("operation_stock_in_use");
      }
      await tx
        .delete(packingBoxLinks)
        .where(inArray(packingBoxLinks.batchId, retired));
      const retiredRevisions = retired.map((id) => ({
        id,
        revision: (byId.get(id)?.stockRevision ?? 0) + 1,
      }));
      await tx
        .update(batches)
        .set({
          deletedAt: now,
          updatedAt: now,
          stockRevision: caseRowValues(
            retiredRevisions,
            "revision",
            batches.id,
            batches.stockRevision,
          ),
        })
        .where(inArray(batches.id, retired));
    }
  }

  if (updates.length) {
    await tx
      .update(batches)
      .set({
        allocatedKg: caseRowValues(
          updates,
          "allocated",
          batches.id,
          batches.allocatedKg,
        ),
        stockRevision: caseRowValues(
          updates,
          "revision",
          batches.id,
          batches.stockRevision,
        ),
        updatedAt: now,
      })
      .where(
        inArray(
          batches.id,
          updates.map((row) => row.id),
        ),
      );
  }

  const recordId = (after ?? before)?.id;
  if (recordId) {
    if (oldNeeds.size) {
      await tx
        .delete(operationBatchAllocations)
        .where(eq(operationBatchAllocations.recordId, recordId));
    }
    if (nextNeeds.size) {
      await tx
        .insert(operationBatchAllocations)
        .values(
          [...nextNeeds.keys()].map((batchId) => ({ recordId, batchId })),
        );
    }
  }

  if (!nextPacking) return;
  const source = sourceBatch(
    byId.get(nextPacking.sourceBatchId),
    company,
    true,
    true,
  );
  const editableBoxes = nextBoxes.filter((box) => !lockedIds.has(box.batchId));
  if (!editableBoxes.length) return;
  const outputs = editableBoxes.map((box) => {
    const weight = packingBoxWeights(
      box,
      nextPacking.tubeGrams,
      nextPacking.boxGrams,
    );
    return {
      id: box.batchId,
      stage: box.isReject ? "reject" : "packed",
      companyId: company,
      ownerId: source.ownerId,
      ownerType: source.ownerType,
      holderId: company,
      holderType: "factory",
      kg: weight.netKg,
      cones: weight.cones,
      lotNo: nextPacking.lotNo || null,
      colorId: nextPacking.colorId,
      denier: nextPacking.denier || null,
      createdAt: byId.get(box.batchId)?.createdAt ?? now,
      updatedAt: now,
      stockRevision: (byId.get(box.batchId)?.stockRevision ?? 0) + 1,
    };
  });
  const prior = outputs.filter((row) => byId.has(row.id));
  const fresh = outputs.filter((row) => !byId.has(row.id));
  if (prior.length) {
    await tx
      .update(batches)
      .set({
        stage: caseRowValues(prior, "stage", batches.id, batches.stage),
        kg: caseRowValues(prior, "kg", batches.id, batches.kg),
        cones: caseRowValues(prior, "cones", batches.id, batches.cones),
        stockRevision: caseRowValues(
          prior,
          "stockRevision",
          batches.id,
          batches.stockRevision,
        ),
        ownerId: source.ownerId,
        ownerType: source.ownerType,
        lotNo: nextPacking.lotNo || null,
        colorId: nextPacking.colorId,
        denier: nextPacking.denier || null,
        deletedAt: null,
        updatedAt: now,
      })
      .where(
        inArray(
          batches.id,
          prior.map((row) => row.id),
        ),
      );
  }
  if (fresh.length) await tx.insert(batches).values(fresh);
  const links = editableBoxes.map((box) => {
    const weight = packingBoxWeights(
      box,
      nextPacking.tubeGrams,
      nextPacking.boxGrams,
    );
    return {
      batchId: box.batchId,
      packingId: nextPacking.id,
      boxNo: box.boxNo,
      grossKg: weight.grossKg,
      lessKg: weight.lessKg,
      cones: weight.cones,
    };
  });
  await tx.delete(packingBoxLinks).where(
    inArray(
      packingBoxLinks.batchId,
      links.map((link) => link.batchId),
    ),
  );
  await tx.insert(packingBoxLinks).values(links);
}
