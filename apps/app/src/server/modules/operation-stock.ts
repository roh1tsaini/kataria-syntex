import { and, eq, exists, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  challanRowWeights,
  packingBoxWeights,
  roundKg3,
} from "@kataria-syntex/shared/packing-challan-core";
import type {
  BoxAllocationStatus,
  StockChoice,
} from "@kataria-syntex/shared/packing-challan-core";
import type { PackingRecord } from "@kataria-syntex/shared/packing-challan";
import {
  batches,
  colors,
  operationBatchAllocations,
  operationRecords,
  packingBoxLinks,
} from "../db/schema";
import { caseRowValues } from "../lib/case-row-values";
import type { Database, Db, Transaction } from "../lib/db";
import { containsWord, registerWords } from "../lib/register-read";
import {
  isStandaloneCustomChallan,
  RegisterError,
  stockAllocation,
  stockNeeds,
  stockNeedsForRelease,
} from "./operation-register-rules";
import type { OperationRecord } from "./operation-register-rules";

type Batch = typeof batches.$inferSelect;

/**
 * One source-record link field read in SQL. The json_valid gate keeps a
 * malformed stored record from raising a JSON error, and the json_type gate
 * keeps JSON null, true, false, numbers, objects and arrays from unquoting
 * into the text "null", "true" or "42": only a real JSON string passes, which
 * matches the string types these fields carry in the record schema and the
 * typeof checks the pool mapping applies on the way out. A missing key or any
 * other JSON type reads as NULL.
 */
function sourceLinkField(path: string, alias: string) {
  const extracted = sql`json_extract(${operationRecords.data}, ${`$.${path}`})`;
  return sql<
    string | null
  >`case when json_valid(${operationRecords.data}) and json_type(${extracted}) = 'STRING' then json_unquote(${extracted}) else null end`.as(
    alias,
  );
}

/** Custom challans are standalone and never hold packed stock. */
function notCustomChallanSql() {
  return sql`(${operationRecords.kind} <> 'challan' or case when json_valid(${operationRecords.data}) then coalesce(json_unquote(json_extract(${operationRecords.data}, '$.challanType')), '') else '' end <> 'custom')`;
}

/** Allocation rows of binned records stay inert until restore. */
function liveRecordHolding(db: Db) {
  return exists(
    db
      .select({ one: sql`1` })
      .from(operationRecords)
      .where(
        and(
          eq(operationRecords.id, operationBatchAllocations.recordId),
          isNull(operationRecords.deletedAt),
          notCustomChallanSql(),
        ),
      ),
  );
}

type BoxOutput = {
  batchId: string;
  boxNo: string;
  isReject: boolean;
  grossKg: number;
  lessKg: number;
  netKg: number;
  cones: number;
  lotNo: string;
  denier: string;
  colorId: string | null;
  key: string;
};

/**
 * Packed boxes a record owns: Packing cartons and cartons received already
 * packed from a job worker. Both live in `batches`, and their box facts live in
 * `packing_box_links` keyed by the owning record id, so the unified pool reads
 * one table.
 */
function recordBoxes(record: OperationRecord | null): BoxOutput[] {
  if (!record) return [];
  if ("boxes" in record) {
    return record.boxes.map((box) => ({
      ...packingBoxWeights(box, record.tubeGrams, record.boxGrams),
      batchId: box.batchId,
      boxNo: box.boxNo,
      isReject: box.isReject,
      lotNo: record.lotNo,
      denier: record.denier,
      colorId: record.colorId,
      key: box.key,
    }));
  }
  if ("receiveNo" in record && record.alreadyPacked) {
    return record.rows.flatMap((row) => {
      if (!row.batchId) return [];
      return [
        {
          ...packingBoxWeights(row, record.tubeGrams, record.boxGrams),
          batchId: row.batchId,
          boxNo: row.boxNo,
          isReject: row.isReject,
          lotNo: row.lotNo,
          denier: row.denier,
          colorId: row.colorId,
          key: row.key,
        },
      ];
    });
  }
  return [];
}

function sourceBatch(
  row: Batch | undefined,
  company: string,
  consuming: boolean,
): Batch {
  if (
    !row ||
    (consuming && row.deletedAt) ||
    row.companyId !== company ||
    row.holderType !== "factory" ||
    row.holderId !== company ||
    (consuming && row.stage !== "packed") ||
    row.ownerId !== company ||
    row.ownerType !== "company"
  ) {
    throw new RegisterError("operation_stock_unavailable");
  }
  return row;
}

function sameBoxWeights(oldBox: BoxOutput, nextBox: BoxOutput) {
  return (
    oldBox.grossKg === nextBox.grossKg &&
    oldBox.lessKg === nextBox.lessKg &&
    oldBox.netKg === nextBox.netKg &&
    oldBox.cones === nextBox.cones
  );
}

function sameReceiveBox(oldBox: BoxOutput, nextBox: BoxOutput) {
  return (
    sameBoxWeights(oldBox, nextBox) &&
    oldBox.boxNo === nextBox.boxNo &&
    oldBox.isReject === nextBox.isReject &&
    oldBox.lotNo === nextBox.lotNo &&
    oldBox.denier === nextBox.denier &&
    oldBox.colorId === nextBox.colorId
  );
}

/**
 * The unified Packing pool offered to Job Work Challan and delivery challans.
 * Custom challans are standalone and never take packed boxes. Only non-deleted
 * Packing entries and already-packed job-work receives count,
 * and a box held by another live send or challan is left out. Boxes on the
 * record being edited stay in the list so an edit can keep them. An optional
 * search narrows the pool by box number, lot, denier or color name.
 */
export async function operationStock(
  db: Db,
  company: string,
  currentRecordId?: string,
  q?: string,
): Promise<StockChoice[]> {
  const words = registerWords(q);
  // The color name lives on the color master, so the label match reads it
  // through a correlated subquery instead of widening the join shape.
  const colorLabel = sql`(select ${colors.name} from ${colors} where ${colors.id} = ${batches.colorId})`;
  const rows = await db
    .select({
      id: batches.id,
      lotNo: batches.lotNo,
      denier: batches.denier,
      colorId: batches.colorId,
      kg: batches.kg,
      allocatedKg: batches.allocatedKg,
      box: {
        boxNo: packingBoxLinks.boxNo,
        grossKg: packingBoxLinks.grossKg,
        lessKg: packingBoxLinks.lessKg,
        cones: packingBoxLinks.cones,
      },
      sourceRecordId: sql<string>`${operationRecords.id}`.as(
        "source_record_id",
      ),
      sourceKind: operationRecords.kind,
      // Only the three link fields the pool offers, extracted in SQL, instead
      // of the whole source record JSON.
      orderId: sourceLinkField("orderId", "order_id"),
      orderNo: sourceLinkField("orderNo", "order_no"),
      customerId: sourceLinkField("customerId", "customer_id"),
    })
    .from(batches)
    .innerJoin(packingBoxLinks, eq(packingBoxLinks.batchId, batches.id))
    .innerJoin(
      operationRecords,
      eq(operationRecords.id, packingBoxLinks.packingId),
    )
    .where(
      and(
        eq(batches.companyId, company),
        eq(batches.holderId, company),
        eq(batches.holderType, "factory"),
        eq(batches.ownerId, company),
        eq(batches.ownerType, "company"),
        eq(batches.stage, "packed"),
        isNull(batches.deletedAt),
        eq(batches.quantityReviewRequired, 0),
        eq(batches.allMaterialMoved, 0),
        gt(batches.kg, 0),
        isNull(operationRecords.deletedAt),
        inArray(operationRecords.kind, ["packing", "job_work_receive"]),
        // The already-packed gate reads a JSON boolean only: the json_valid
        // guard keeps a malformed record from raising a JSON error, and the
        // type gate keeps any other JSON value, including the string "true",
        // from matching, exactly like the schema's boolean type.
        sql`case when ${operationRecords.kind} = 'job_work_receive'
          then case when json_valid(${operationRecords.data}) and json_type(json_extract(${operationRecords.data}, '$.alreadyPacked')) = 'BOOLEAN'
            then json_unquote(json_extract(${operationRecords.data}, '$.alreadyPacked')) = 'true'
            else false end
          else true end`,
        ...words.map((word) =>
          containsWord(
            word,
            packingBoxLinks.boxNo,
            batches.lotNo,
            batches.denier,
            colorLabel,
          ),
        ),
      ),
    )
    .orderBy(batches.lotNo, batches.id);
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const held = await db
    .select({
      batchId: operationBatchAllocations.batchId,
      recordId: operationRecords.id,
    })
    .from(operationBatchAllocations)
    .innerJoin(
      operationRecords,
      eq(operationRecords.id, operationBatchAllocations.recordId),
    )
    .where(
      and(
        inArray(operationBatchAllocations.batchId, ids),
        isNull(operationRecords.deletedAt),
        inArray(operationRecords.kind, ["job_work_send", "challan"]),
        notCustomChallanSql(),
      ),
    );
  const elsewhere = new Set(
    held
      .filter((row) => row.recordId !== currentRecordId)
      .map((row) => row.batchId),
  );
  const current = new Set(
    held
      .filter((row) => row.recordId === currentRecordId)
      .map((row) => row.batchId),
  );
  return rows.flatMap((row) => {
    if (elsewhere.has(row.id)) return [];
    // A non-zero allocation without a live holder is stale stock: never offer
    // it, but a box the current document already holds stays editable.
    if (row.allocatedKg !== 0 && !current.has(row.id)) return [];
    const availableKg = roundKg3(row.kg ?? 0);
    if (availableKg <= 0) return [];
    const { id, lotNo, denier, colorId, box } = row;
    return [
      {
        id,
        lotNo,
        denier,
        colorId,
        box,
        availableKg,
        orderId: typeof row.orderId === "string" ? row.orderId : null,
        orderNo: typeof row.orderNo === "string" ? row.orderNo : "",
        customerId: typeof row.customerId === "string" ? row.customerId : null,
        sourceKind:
          row.sourceKind === "job_work_receive"
            ? ("job_work_receive" as const)
            : ("packing" as const),
        sourceRecordId: row.sourceRecordId,
      },
    ];
  });
}

/**
 * Locks for one Packing entry's cartons. A carton is locked when stock is
 * allocated against it or a live Job Work Challan or delivery challan holds
 * it. The two reads keep their original SQL shape: the packing detail route is
 * tested against them.
 */
export async function lockedPackingBoxes(
  db: Database,
  record: PackingRecord,
): Promise<string[]> {
  const boxIds = record.boxes.map((box) => box.batchId);
  if (!boxIds.length) return [];
  const [allocatedRows, allocRows] = await Promise.all([
    db
      .select({ id: batches.id })
      .from(batches)
      .where(and(inArray(batches.id, boxIds), ne(batches.allocatedKg, 0))),
    db
      .select({ id: operationBatchAllocations.batchId })
      .from(operationBatchAllocations)
      .where(
        and(
          inArray(operationBatchAllocations.batchId, boxIds),
          liveRecordHolding(db),
        ),
      ),
  ]);
  return [
    ...new Set([
      ...allocatedRows.map((row) => row.id),
      ...allocRows.map((row) => row.id),
    ]),
  ];
}

/**
 * Locks for arbitrary packed cartons (an already-packed receive): allocated
 * stock plus any live allocation row.
 */
export async function lockedBatchIds(
  db: Db,
  batchIds: readonly string[],
): Promise<string[]> {
  const ids = [...new Set(batchIds)];
  if (!ids.length) return [];
  const [allocatedRows, allocRows] = await Promise.all([
    db
      .select({ id: batches.id })
      .from(batches)
      .where(and(inArray(batches.id, ids), ne(batches.allocatedKg, 0))),
    db
      .select({ id: operationBatchAllocations.batchId })
      .from(operationBatchAllocations)
      .where(
        and(
          inArray(operationBatchAllocations.batchId, ids),
          liveRecordHolding(db),
        ),
      ),
  ]);
  return [
    ...new Set([
      ...allocatedRows.map((row) => row.id),
      ...allocRows.map((row) => row.id),
    ]),
  ];
}

/**
 * Box statuses for Packing registers and the detail view without changing the
 * lock read above: one joined read names the live send or challan holding each
 * carton, and `allocatedKg` alone still counts as a lock.
 */
export async function packingBoxStatuses(
  db: Db,
  records: PackingRecord[],
): Promise<Map<string, Map<string, BoxAllocationStatus>>> {
  const boxIds = [
    ...new Set(records.flatMap((record) => record.boxes.map((b) => b.batchId))),
  ];
  const result = new Map<string, Map<string, BoxAllocationStatus>>();
  if (!boxIds.length) return result;
  const [allocatedRows, held] = await Promise.all([
    db
      .select({ id: batches.id })
      .from(batches)
      .where(and(inArray(batches.id, boxIds), ne(batches.allocatedKg, 0))),
    db
      .select({
        batchId: operationBatchAllocations.batchId,
        recordId: operationRecords.id,
        kind: operationRecords.kind,
        data: operationRecords.data,
      })
      .from(operationBatchAllocations)
      .innerJoin(
        operationRecords,
        eq(operationRecords.id, operationBatchAllocations.recordId),
      )
      .where(
        and(
          inArray(operationBatchAllocations.batchId, boxIds),
          isNull(operationRecords.deletedAt),
          inArray(operationRecords.kind, ["job_work_send", "challan"]),
          notCustomChallanSql(),
        ),
      ),
  ]);
  const byBatch = new Map<string, BoxAllocationStatus>();
  for (const row of held) {
    const ref = readRecordNumber(row.kind, row.data);
    byBatch.set(row.batchId, {
      status: row.kind === "job_work_send" ? "sent_to_jw" : "on_challan",
      refId: row.recordId,
      refNo: ref,
      refKind: row.kind === "job_work_send" ? "job_work_send" : "challan",
    });
  }
  const allocated = new Set(allocatedRows.map((row) => row.id));
  for (const record of records) {
    const statuses = new Map<string, BoxAllocationStatus>();
    for (const box of record.boxes) {
      const heldStatus = byBatch.get(box.batchId);
      statuses.set(
        box.batchId,
        heldStatus ?? {
          status: box.isReject
            ? "reject"
            : allocated.has(box.batchId)
              ? "on_challan"
              : "available",
          refId: null,
          refNo: null,
          refKind: null,
        },
      );
    }
    result.set(record.id, statuses);
  }
  return result;
}

function readRecordNumber(kind: string, data: string | null): string | null {
  if (!data) return null;
  try {
    const parsed = JSON.parse(data) as {
      sendNo?: unknown;
      challanNo?: unknown;
    };
    const value = kind === "job_work_send" ? parsed.sendNo : parsed.challanNo;
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

/** A Packing record read with its pool statuses attached. */
export type PackingRecordWithStatus = PackingRecord & {
  boxStatuses?: BoxAllocationStatus[];
};

/** Aggregate a Packing record's pool figures from its box statuses. */
export function packingAvailability(record: PackingRecordWithStatus) {
  const statuses = record.boxStatuses ?? [];
  let availableBoxes = 0;
  let availableNetKg = 0;
  record.boxes.forEach((box, index) => {
    if (statuses[index]?.status !== "available") return;
    availableBoxes += 1;
    availableNetKg = roundKg3(
      availableNetKg +
        packingBoxWeights(box, record.tubeGrams, record.boxGrams).netKg,
    );
  });
  return { availableBoxes, availableNetKg };
}

/**
 * Adjust stock and carton ownership for one operation save, delete or
 * restore, in the caller's transaction. Imported packed boxes are allocated to
 * the document, loose rows move nothing, custom challans stay standalone, and
 * Packing or already-packed receive cartons become traceable batches.
 */
export async function applyOperationStock(
  tx: Transaction,
  before: OperationRecord | null,
  after: OperationRecord | null,
  now: string,
) {
  const recordId = (after ?? before)?.id;
  const company = (after ?? before)?.companyId;
  if (!company) return;
  const oldNeeds = stockNeeds(before);
  const nextNeeds = stockNeeds(after);
  const oldBoxes = recordBoxes(before);
  const nextBoxes = recordBoxes(after);
  const sourceIds = new Set([...oldNeeds.keys(), ...nextNeeds.keys()]);
  const boxIds = new Set([
    ...oldBoxes.map((box) => box.batchId),
    ...nextBoxes.map((box) => box.batchId),
  ]);
  let releaseNeeds = oldNeeds;
  let fallbackRelease = false;
  let staleAllocations: { batchId: string }[] = [];
  let staleLinks: { batchId: string }[] = [];
  if (!sourceIds.size && !boxIds.size && recordId) {
    fallbackRelease = true;
    staleAllocations = await tx
      .select({ batchId: operationBatchAllocations.batchId })
      .from(operationBatchAllocations)
      .where(eq(operationBatchAllocations.recordId, recordId))
      .for("update");
    staleLinks = await tx
      .select({ batchId: packingBoxLinks.batchId })
      .from(packingBoxLinks)
      .where(eq(packingBoxLinks.packingId, recordId))
      .for("update");
    if (before && isStandaloneCustomChallan(before)) {
      releaseNeeds = stockNeedsForRelease(before);
      for (const id of releaseNeeds.keys()) sourceIds.add(id);
    }
    for (const row of staleAllocations) sourceIds.add(row.batchId);
  }
  const ids = [...new Set([...sourceIds, ...boxIds])].sort();
  if (!ids.length) {
    if (staleLinks.length && recordId) {
      await tx
        .delete(packingBoxLinks)
        .where(eq(packingBoxLinks.packingId, recordId));
    }
    return;
  }
  const rows = await tx
    .select()
    .from(batches)
    .where(inArray(batches.id, ids))
    .orderBy(batches.id)
    .for("update");
  const byId = new Map(rows.map((row) => [row.id, row]));

  const nextTare =
    after && "challanType" in after && !isStandaloneCustomChallan(after)
      ? after
      : undefined;
  const nextRows =
    after &&
    !isStandaloneCustomChallan(after) &&
    ("challanType" in after || "sendNo" in after)
      ? after.rows
      : [];
  if (nextRows.some((row) => row.sourceBatchId)) {
    const packedIds = [
      ...new Set(
        nextRows.flatMap((row) =>
          row.sourceBatchId ? [row.sourceBatchId] : [],
        ),
      ),
    ];
    const links = packedIds.length
      ? await tx
          .select()
          .from(packingBoxLinks)
          .where(inArray(packingBoxLinks.batchId, packedIds))
          .for("update")
      : [];
    const packed = new Map(links.map((row) => [row.batchId, row]));
    for (const item of nextRows) {
      if (!item.sourceBatchId) continue;
      const batch = sourceBatch(byId.get(item.sourceBatchId), company, true);
      if (
        item.lotNo !== (batch.lotNo ?? "") ||
        item.denier !== (batch.denier ?? "") ||
        item.colorId !== batch.colorId
      ) {
        throw new RegisterError("operation_stock_changed");
      }
      const box = packed.get(batch.id);
      const weight = challanRowWeights(item, nextTare);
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

  const updates = [...sourceIds].flatMap((id) => {
    if (fallbackRelease) {
      const source = byId.get(id);
      if (!source || source.companyId !== company) return [];
      const previous = releaseNeeds.get(id) ?? 0;
      const next = nextNeeds.get(id) ?? 0;
      const allocated =
        previous === 0 && next === 0
          ? 0
          : roundKg3(Math.max(0, source.allocatedKg - previous + next));
      return allocated === source.allocatedKg
        ? []
        : [{ id, allocated, revision: source.stockRevision + 1 }];
    }
    const source = sourceBatch(byId.get(id), company, nextNeeds.has(id));
    const previous = oldNeeds.get(id) ?? 0;
    const next = nextNeeds.get(id) ?? 0;
    const allocated = stockAllocation(source, previous, next);
    return allocated === source.allocatedKg
      ? []
      : [{ id, allocated, revision: source.stockRevision + 1 }];
  });

  const lockedIds = new Set<string>();
  if (oldBoxes.length) {
    const previousIds = oldBoxes.map((box) => box.batchId);
    const allocRows = await tx
      .select({ batchId: operationBatchAllocations.batchId })
      .from(operationBatchAllocations)
      .where(inArray(operationBatchAllocations.batchId, previousIds))
      .for("update");
    const allocUsed = new Set(allocRows.map((row) => row.batchId));
    for (const id of previousIds) {
      if (byId.get(id)?.allocatedKg !== 0 || allocUsed.has(id)) {
        lockedIds.add(id);
      }
    }
    if (lockedIds.size > 0) {
      // A locked Packing box carries its record's lot, shade and denier, so
      // the header cannot change under it while a send or challan holds it.
      if (before !== null && "boxes" in before) {
        if (
          !after ||
          !("boxes" in after) ||
          after.lotNo !== before.lotNo ||
          after.colorId !== before.colorId ||
          after.denier !== before.denier
        ) {
          throw new RegisterError("operation_stock_in_use");
        }
      }
      const nextByKey = new Map(nextBoxes.map((box) => [box.key, box]));
      const receive = before !== null && "receiveNo" in before;
      for (const oldBox of oldBoxes) {
        if (!lockedIds.has(oldBox.batchId)) continue;
        const nextBox = nextByKey.get(oldBox.key);
        const kept =
          nextBox !== undefined &&
          nextBox.batchId === oldBox.batchId &&
          (receive
            ? sameReceiveBox(oldBox, nextBox)
            : sameBoxWeights(oldBox, nextBox));
        if (!kept) {
          throw new RegisterError(
            receive
              ? "operation_job_work_unavailable"
              : "operation_stock_in_use",
          );
        }
      }
    }
    const keptIds = new Set(nextBoxes.map((box) => box.batchId));
    const retired = previousIds.filter((id) => !keptIds.has(id));
    if (retired.length) {
      if (retired.some((id) => lockedIds.has(id))) {
        throw new RegisterError(
          before !== null && "receiveNo" in before
            ? "operation_job_work_unavailable"
            : "operation_stock_in_use",
        );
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

  if (staleLinks.length && recordId) {
    await tx
      .delete(packingBoxLinks)
      .where(eq(packingBoxLinks.packingId, recordId));
  }

  if (recordId) {
    if (oldNeeds.size || staleAllocations.length) {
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

  if (!nextBoxes.length) return;
  const editableBoxes = nextBoxes.filter((box) => !lockedIds.has(box.batchId));
  if (!editableBoxes.length) return;
  const outputs = editableBoxes.map((box) => ({
    id: box.batchId,
    stage: box.isReject ? "reject" : "packed",
    companyId: company,
    ownerId: company,
    ownerType: "company",
    holderId: company,
    holderType: "factory",
    kg: box.netKg,
    cones: box.cones,
    lotNo: box.lotNo || null,
    colorId: box.colorId,
    denier: box.denier || null,
    createdAt: byId.get(box.batchId)?.createdAt ?? now,
    updatedAt: now,
    stockRevision: (byId.get(box.batchId)?.stockRevision ?? 0) + 1,
  }));
  const prior = outputs.filter((row) => byId.has(row.id));
  const fresh = outputs.filter((row) => !byId.has(row.id));
  if (prior.length) {
    await tx
      .update(batches)
      .set({
        stage: caseRowValues(prior, "stage", batches.id, batches.stage),
        kg: caseRowValues(prior, "kg", batches.id, batches.kg),
        cones: caseRowValues(prior, "cones", batches.id, batches.cones),
        lotNo: caseRowValues(prior, "lotNo", batches.id, batches.lotNo),
        colorId: caseRowValues(prior, "colorId", batches.id, batches.colorId),
        denier: caseRowValues(prior, "denier", batches.id, batches.denier),
        stockRevision: caseRowValues(
          prior,
          "stockRevision",
          batches.id,
          batches.stockRevision,
        ),
        ownerId: company,
        ownerType: "company",
        holderId: company,
        holderType: "factory",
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
  const links = editableBoxes.map((box) => ({
    batchId: box.batchId,
    packingId: (after ?? before)?.id ?? "",
    boxNo: box.boxNo,
    grossKg: box.grossKg,
    lessKg: box.lessKg,
    cones: box.cones,
  }));
  // A box number names one physical carton within the firm's pool, for
  // Packing cartons and hand-typed already-packed receive cartons alike, so
  // check it against every live record of the same firm. Links whose owning
  // record is binned stay out of the check, and the record's own links are
  // excluded because they are replaced here.
  const boxNos = [...new Set(links.map((link) => link.boxNo).filter(Boolean))];
  if (boxNos.length) {
    const [taken] = await tx
      .select({ id: operationRecords.id })
      .from(packingBoxLinks)
      .innerJoin(
        operationRecords,
        eq(operationRecords.id, packingBoxLinks.packingId),
      )
      .where(
        and(
          inArray(packingBoxLinks.boxNo, boxNos),
          ne(packingBoxLinks.packingId, recordId ?? ""),
          eq(operationRecords.companyId, company),
          isNull(operationRecords.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    // A conflict names the live record holding the box number.
    if (taken?.id) throw new RegisterError("operation_conflict");
  }
  await tx.delete(packingBoxLinks).where(
    inArray(
      packingBoxLinks.batchId,
      links.map((link) => link.batchId),
    ),
  );
  await tx.insert(packingBoxLinks).values(links);
}
