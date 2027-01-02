import { newRecordId } from "@kataria-syntex/shared/record-id";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { RECYCLE_RETENTION_MS } from "@kataria-syntex/shared/recycle-bin";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { challanRowWeights } from "@kataria-syntex/shared/challan-core";
import {
  challanRecordSchema,
  operationRequestResultSchema,
  type ChallanRecord,
} from "@kataria-syntex/shared/challan";
import { DC_BOX_COUNTER, LOT_COUNTER } from "@kataria-syntex/shared/flow-core";
import { jobWorkRecordSchema } from "@kataria-syntex/shared/job-work-flow";
import type {
  ChallanRegisterRecord,
  ChallanSave,
  OperationRecords,
} from "@kataria-syntex/shared/challan";
import type {
  ChallanRegisterCriteria,
  OperationCursor,
  OperationKind,
  ChallanSummary,
} from "@kataria-syntex/shared/challan-core";
import { businessTransaction } from "../auth/permissions";
import type { Actor } from "../auth/session";
import {
  challanDrafts,
  deliveryLines,
  jobWorkLots,
  operationRecords,
  orders,
} from "../db/schema";
import type { Database, Transaction } from "../lib/db";
import {
  containsWord,
  REGISTER_BATCH,
  registerAfter,
  registerOrder,
  registerWords,
} from "../lib/register-read";
import { executeStockOperation, OperationError } from "../lib/stock-operation";
import {
  lockCompany,
  validateColors,
  validateDeliveryLocation,
  validateJobWorker,
} from "./job-work";
import {
  assertCustomChallanStandalone,
  buildChallanRecord,
  RegisterError,
} from "./operation-register-rules";
import type { OperationRecord } from "./operation-register-rules";
import { challanChanges, challanHistory } from "./challan-history";
import { lockDraftForConversion } from "./challan-drafts";
import { claimChallanNumber } from "./challan-numbers";
import { fillReservedNumbers } from "./flow-counters";
import { historyActor, recordHistory, type HistoryRecord } from "./history";
import { jobWorkHistory, jobWorkTitle } from "./job-work-history";
import { syncJobWorkLotsDeletion } from "./job-work-flow";
import {
  syncChallanFinishedOrders,
  syncDeliveryLinesDeletion,
} from "./order-progress";

type Row = typeof operationRecords.$inferSelect;

const recordSchemas = {
  challan: challanRecordSchema,
  job_work: jobWorkRecordSchema,
} as const;

function decode<K extends OperationKind>(
  kind: K,
  row: Pick<Row, "data">,
): OperationRecords[K];
function decode(kind: OperationKind, row: Pick<Row, "data">): OperationRecord {
  const schema = recordSchemas[kind];
  try {
    return schema.parse(JSON.parse(row.data)) as OperationRecord;
  } catch {
    // Stored record JSON is written only from validated records, so a row
    // that fails schema validation is corrupt data, not a client error.
    throw new OperationError("operation_corrupt", 500);
  }
}

function safeDecodeOperationRecord<K extends OperationKind>(
  kind: K,
  row: Pick<Row, "data">,
): OperationRecords[K] | null {
  try {
    const parsed = recordSchemas[kind].safeParse(JSON.parse(row.data));
    return parsed.success ? (parsed.data as OperationRecords[K]) : null;
  } catch {
    return null;
  }
}

const jsonText = (path: string) =>
  sql`json_unquote(json_extract(${operationRecords.data}, ${sql.raw(`'${path}'`)}))`;
const jsonList = (path: string) =>
  sql`cast(json_extract(${operationRecords.data}, ${sql.raw(`'${path}'`)}) as char)`;

/** Fields a register search reads. A path the record lacks never matches. */
const challanSearchFields = [
  operationRecords.date,
  ...[
    "$.challanNo",
    "$.typeName",
    "$.financialYear",
    "$.partyName",
    "$.jobWorkerName",
    "$.deliveryLocationLabel",
    "$.remarks",
  ].map(jsonText),
  ...[
    "$.rows[*].lotNo",
    "$.rows[*].boxNo",
    "$.rows[*].denier",
    "$.rows[*].colorLabel",
    "$.lots[*].lotNo",
    "$.lots[*].denier",
    "$.lots[*].colorLabel",
    "$.lots[*].boxes[*].boxNo",
    "$.lots[*].allocations[*].orderNo",
    "$.lots[*].allocations[*].partyName",
  ].map(jsonList),
];

const netKgExpr = sql<number>`cast(coalesce(nullif(${jsonText("$.totalNetKg")}, 'null'), 0) as double)`;

/** The chips count the whole register; the totals only what matches. */
async function countChallans(
  db: Database,
  all: SQL | undefined,
  matching: SQL | undefined,
): Promise<ChallanSummary> {
  const typeIdExpr = jsonText("$.typeId");
  const typeNameExpr = sql<string>`case when json_type(json_extract(${operationRecords.data}, '$.typeName')) = 'STRING' then ${jsonText("$.typeName")} else '' end`;
  const seriesRows = db
    .select({
      typeId: sql<string>`${typeIdExpr}`.as("type_id"),
      typeName: typeNameExpr.as("type_name"),
      rn: sql<number>`row_number() over (partition by ${typeIdExpr} order by ${operationRecords.date} desc, ${operationRecords.id} desc)`.as(
        "rn",
      ),
    })
    .from(operationRecords)
    .where(
      and(
        all,
        sql`json_type(json_extract(${operationRecords.data}, '$.typeId')) = 'STRING'`,
      ),
    )
    .as("series_rows");
  const newestTypeName = sql<string>`coalesce(max(case when ${seriesRows.rn} = 1 then ${seriesRows.typeName} end), '')`;

  const [totals, matched, typeCounts] = await Promise.all([
    db.select({ total: count() }).from(operationRecords).where(all),
    db
      .select({
        count: count(),
        totalRows:
          sql<number>`coalesce(sum(cast(coalesce(json_extract(${operationRecords.data}, '$.totalRows'), json_extract(${operationRecords.data}, '$.totalBoxes'), 0) as signed)), 0)`.mapWith(
            Number,
          ),
        totalNetKg:
          sql<number>`round(coalesce(sum(${netKgExpr}), 0), 3)`.mapWith(Number),
      })
      .from(operationRecords)
      .where(matching),
    db
      .select({
        typeId: seriesRows.typeId,
        typeName: newestTypeName,
        count: count(),
      })
      .from(seriesRows)
      .groupBy(seriesRows.typeId)
      .orderBy(asc(newestTypeName), asc(seriesRows.typeId)),
  ]);
  return {
    total: totals[0]?.total ?? 0,
    count: matched[0]?.count ?? 0,
    totalRows: matched[0]?.totalRows ?? 0,
    totalNetKg: matched[0]?.totalNetKg ?? 0,
    types: typeCounts.map((entry) => ({
      typeId: entry.typeId,
      typeName: entry.typeName,
      count: entry.count,
    })),
  };
}

/**
 * The one list of every challan. `kinds` holds the record kinds the person may
 * see. Yarn sent without a challan stays on the Job work page.
 */
export async function listChallans(
  db: Database,
  kinds: readonly OperationKind[],
  criteria: ChallanRegisterCriteria,
  scope: string,
  cursor?: OperationCursor,
) {
  const base = and(
    inArray(operationRecords.kind, [...kinds]),
    eq(operationRecords.companyId, criteria.company),
    isNull(operationRecords.deletedAt),
    sql`json_type(json_extract(${operationRecords.data}, '$.challanNo')) = 'STRING'`,
  );
  const matching = and(
    base,
    criteria.first ? gte(operationRecords.date, criteria.first) : undefined,
    criteria.last ? lte(operationRecords.date, criteria.last) : undefined,
    criteria.typeId
      ? sql`${jsonText("$.typeId")} = ${criteria.typeId}`
      : undefined,
    criteria.challanType === "job_work"
      ? eq(operationRecords.kind, "job_work")
      : criteria.challanType
        ? sql`${jsonText("$.challanType")} = ${criteria.challanType}`
        : undefined,
    ...registerWords(criteria.q).map((word) =>
      containsWord(word, ...challanSearchFields),
    ),
  );
  const sortField =
    criteria.sort === "netKg"
      ? netKgExpr
      : criteria.sort === "challanNo"
        ? sql<string | null>`nullif(lower(${jsonText("$.challanNo")}), '')`
        : criteria.sort === "partyName"
          ? sql<
              string | null
            >`nullif(lower(coalesce(${jsonText("$.partyName")}, ${jsonText("$.jobWorkerName")})), '')`
          : operationRecords.date;
  const nullable = criteria.sort !== "date" && criteria.sort !== "netKg";
  const sameDateTie = sql`${operationRecords.id} < ${cursor?.id ?? ""}`;
  const otherDateTie = or(
    sql`${operationRecords.date} < ${cursor?.date ?? ""}`,
    and(
      eq(operationRecords.date, cursor?.date ?? ""),
      sql`${operationRecords.id} < ${cursor?.id ?? ""}`,
    ),
  );
  const cursorPredicate = cursor
    ? registerAfter(
        sortField,
        criteria.direction,
        criteria.sort === "date" ? cursor.date : (cursor.value ?? null),
        criteria.sort === "date" ? sameDateTie : otherDateTie,
        nullable,
      )
    : undefined;

  const [rows, summary] = await Promise.all([
    db
      .select({
        row: {
          id: operationRecords.id,
          kind: operationRecords.kind,
          date: operationRecords.date,
          data: operationRecords.data,
        },
        cursorValue: sql<string | number | null>`${sortField}`,
      })
      .from(operationRecords)
      .where(and(matching, cursorPredicate))
      .orderBy(
        ...registerOrder(sortField, criteria.direction, nullable),
        ...(criteria.sort === "date" ? [] : [desc(operationRecords.date)]),
        desc(operationRecords.id),
      )
      .limit(REGISTER_BATCH + 1),
    cursor ? null : countChallans(db, base, matching),
  ]);

  const page = rows.slice(0, REGISTER_BATCH);
  const last = page.at(-1);
  return {
    records: page.flatMap((item): ChallanRegisterRecord[] => {
      if (item.row.kind === "job_work") {
        const record = safeDecodeOperationRecord("job_work", item.row);
        return record ? [{ kind: "job_work", ...record }] : [];
      }
      const record = safeDecodeOperationRecord("challan", item.row);
      return record ? [{ kind: "challan", ...record }] : [];
    }),
    summary,
    next:
      last && rows.length > REGISTER_BATCH
        ? {
            scope,
            id: last.row.id,
            date: last.row.date,
            value: last.cursorValue,
          }
        : null,
  };
}

export async function getChallanDetail(
  db: Database,
  company: string,
  id: string,
): Promise<{ record: ChallanRecord }> {
  const [row] = await db
    .select({ data: operationRecords.data })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.id, id),
        eq(operationRecords.kind, "challan"),
        eq(operationRecords.companyId, company),
        isNull(operationRecords.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new RegisterError("not_found", 404);
  return { record: decode("challan", row) };
}

/**
 * Reference locks follow one order on every save and restore: colors, then the
 * party, then its address.
 */
async function validateChallanReferences(
  tx: Transaction,
  fields: Pick<
    ChallanSave["fields"],
    "partyId" | "deliveryLocationId" | "rows"
  >,
  options: {
    allowDeletedParty: boolean;
    allowedDeletedColors: ReadonlySet<string> | "any";
    allowMissingLocation: boolean;
    fallbackLocationLabel?: string;
  },
) {
  await validateColors(
    tx,
    fields.rows.map((row) => row.colorId),
    options.allowedDeletedColors,
  );
  const partyName = await validateJobWorker(tx, fields.partyId, {
    allowDeleted: options.allowDeletedParty,
  });
  const location = await validateDeliveryLocation(
    tx,
    fields.partyId,
    fields.deliveryLocationId,
    {
      allowMissing: options.allowMissingLocation,
      fallbackLabel: options.fallbackLocationLabel,
    },
  );
  return { partyName, deliveryLocationLabel: location.address };
}

/** Numbers for the lines left blank, and the orders and lots lines name. */
async function settleRows(
  tx: Transaction,
  fields: ChallanSave["fields"],
  orderNames: Map<string, string>,
  old: ChallanRecord | null,
) {
  const company = fields.companyId;
  const unique = (ids: (string | null | undefined)[]) => [
    ...new Set(ids.flatMap((id) => id ?? [])),
  ];
  // An order or lot deleted or changed since may stay where it already was.
  const kept = (link: "orderId" | "lotId") =>
    old?.partyId === fields.partyId
      ? old.rows.flatMap((row) => row[link] ?? [])
      : [];
  const orderIds = unique(fields.rows.map((row) => row.orderId));
  if (orderIds.length) {
    const found = await tx
      .select({ id: orders.id, orderNo: orders.orderNo })
      .from(orders)
      .where(
        and(
          inArray(orders.id, orderIds),
          eq(orders.companyId, company),
          or(
            and(eq(orders.partyId, fields.partyId), isNull(orders.deletedAt)),
            inArray(orders.id, kept("orderId")),
          ),
        ),
      );
    if (found.length !== orderIds.length)
      throw new RegisterError("invalid_request", 400);
    for (const order of found) orderNames.set(order.id, order.orderNo);
  }
  const lotIds = unique(fields.rows.map((row) => row.lotId));
  const lotNos = new Map<string, string>();
  if (lotIds.length) {
    const found = await tx
      .select({ id: jobWorkLots.id, lotNo: jobWorkLots.lotNo })
      .from(jobWorkLots)
      .where(
        and(
          inArray(jobWorkLots.id, lotIds),
          eq(jobWorkLots.companyId, company),
          isNull(jobWorkLots.deletedAt),
        ),
      );
    const usable = new Set([...found.map((lot) => lot.id), ...kept("lotId")]);
    if (lotIds.some((id) => !usable.has(id)))
      throw new RegisterError("invalid_request", 400);
    for (const lot of found) lotNos.set(lot.id, lot.lotNo);
  }
  // A line of a tracked lot carries that lot's number. Blank lines sharing a
  // lot key share one new number.
  const wanted: string[] = [];
  const shared = new Map<string, number>();
  const slots = fields.rows.map((row) => {
    const typed = row.lotNo.trim();
    const own = typed ? undefined : lotNos.get(row.lotId ?? "");
    if (own !== undefined) return own;
    const key = typed ? undefined : row.lotKey?.trim() || undefined;
    const slot =
      (key === undefined ? undefined : shared.get(key)) ??
      wanted.push(typed) - 1;
    if (key !== undefined) shared.set(key, slot);
    return slot;
  });
  const newLotNos = await fillReservedNumbers(tx, company, LOT_COUNTER, wanted);
  const boxNos = await fillReservedNumbers(
    tx,
    company,
    DC_BOX_COUNTER,
    fields.rows.map((row) => row.boxNo),
  );
  return fields.rows.map((row, index) => {
    const slot = slots[index];
    return {
      ...row,
      boxNo: boxNos[index],
      lotNo: typeof slot === "number" ? newLotNos[slot] : slot,
      orderId: row.orderId ?? null,
      lotId: row.lotId ?? null,
      lotKey: null,
    };
  });
}

/** Names for order links the edit removed, which the save did not read. */
async function addMissingOrderNames(
  tx: Transaction,
  rows: ChallanRecord["rows"],
  names: Map<string, string>,
): Promise<void> {
  const orderIds = [
    ...new Set(
      rows.flatMap((row) =>
        row.orderId && !names.has(row.orderId) ? [row.orderId] : [],
      ),
    ),
  ];
  if (orderIds.length) {
    const found = await tx
      .select({ id: orders.id, orderNo: orders.orderNo })
      .from(orders)
      .where(inArray(orders.id, orderIds));
    for (const order of found) names.set(order.id, order.orderNo);
  }
}

/** Saves a Delivery Challan or a custom one. */
export function saveChallan(
  db: Database,
  auth: Actor,
  input: ChallanSave,
  id: string | null,
  operation: StockOperationReference,
) {
  const save = async (tx: Transaction) => {
    const { fields, typedNumber } = input;
    const company = fields.companyId;
    const draftId = input.draftId ?? null;
    // A draft has no number of its own, so it always takes the next one.
    if (
      (id === null) !== (input.revision === null) ||
      (draftId && (id !== null || typedNumber))
    )
      throw new RegisterError("invalid_request", 400);
    await lockCompany(tx, company);
    if (draftId) await lockDraftForConversion(tx, company, draftId, "challan");
    const current = id ? await lockRecord(tx, "challan", id, company) : null;
    if (current?.deletedAt) throw new RegisterError("not_found", 404);
    const old = current ? decode("challan", current) : null;
    if (old && old.revision !== input.revision)
      throw new RegisterError("operation_revision_changed");
    const recordId = id ?? newRecordId();
    const now = new Date().toISOString();
    assertCustomChallanStandalone(fields);
    const sameParty = old?.partyId === fields.partyId;
    const resolved = await validateChallanReferences(tx, fields, {
      allowDeletedParty: sameParty,
      allowMissingLocation:
        sameParty && old?.deliveryLocationId === fields.deliveryLocationId,
      fallbackLocationLabel: old?.deliveryLocationLabel,
      allowedDeletedColors: new Set(
        old?.rows.flatMap((row) => row.colorId ?? []),
      ),
    });
    const orderNames = new Map<string, string>();
    const rows = await settleRows(tx, fields, orderNames, old);
    // What a saved challan does and which type it is stay fixed.
    if (old && old.typeId !== fields.typeId)
      throw new RegisterError("challan_type_fixed", 400);
    const numbered = await claimChallanNumber(tx, {
      company,
      recordId,
      typeId: fields.typeId,
      challanType: fields.challanType,
      date: fields.date,
      typed: typedNumber,
      previous: old,
    });
    const record = buildChallanRecord(
      { ...input, fields: { ...fields, ...resolved, rows } },
      old,
      recordId,
      now,
      numbered,
    );
    if (old) await addMissingOrderNames(tx, old.rows, orderNames);
    const history: HistoryRecord[] = [
      challanHistory(
        old ? "edited" : "added",
        record,
        old ? challanChanges(old, record, orderNames) : undefined,
      ),
    ];
    const values = {
      date: record.date,
      data: JSON.stringify(record),
      updatedAt: now,
    };
    if (old)
      await tx
        .update(operationRecords)
        .set(values)
        .where(eq(operationRecords.id, recordId));
    else
      await tx.insert(operationRecords).values({
        ...values,
        id: recordId,
        companyId: company,
        kind: "challan",
      });
    if (fields.challanType === "delivery") {
      if (old)
        await tx
          .delete(deliveryLines)
          .where(eq(deliveryLines.recordId, recordId));
      await tx.insert(deliveryLines).values(
        rows.map((row) => ({
          id: crypto.randomUUID(),
          recordId,
          companyId: company,
          orderId: row.orderId,
          lotId: row.lotId,
          cones: row.cones ? Number(row.cones) : null,
          netKg: challanRowWeights(row, fields.tareItems).netKg,
        })),
      );
      history.push(
        ...(await syncChallanFinishedOrders(
          tx,
          company,
          recordId,
          input.finishOrderIds ?? [],
          old?.finishOrderIds ?? [],
          [...(old?.rows ?? []), ...rows].map((row) => row.orderId ?? null),
          now,
        )),
      );
    }
    if (draftId)
      await tx.delete(challanDrafts).where(eq(challanDrafts.id, draftId));
    await recordHistory(tx, historyActor(auth), history);
    return { id: recordId };
  };
  return businessTransaction(db, auth, (tx) =>
    executeStockOperation(
      tx,
      {
        ...operation,
        userId: auth.userId,
        scope: "challan.save",
        payload: { id, input },
      },
      operationRequestResultSchema,
      () => save(tx),
    ),
  );
}

async function lockRecord(
  tx: Transaction,
  kind: OperationKind,
  id: string,
  company: string,
) {
  const [row] = await tx
    .select()
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.id, id),
        eq(operationRecords.kind, kind),
        eq(operationRecords.companyId, company),
      ),
    )
    .limit(1)
    .for("update");
  if (!row) throw new RegisterError("not_found", 404);
  return row;
}

/** The restored record, with the names its party and address have now. */
async function restoredRecord(
  tx: Transaction,
  record: OperationRecord,
): Promise<OperationRecord> {
  if ("challanType" in record) {
    assertCustomChallanStandalone(record);
    return {
      ...record,
      ...(await validateChallanReferences(tx, record, {
        allowDeletedParty: true,
        allowedDeletedColors: "any",
        allowMissingLocation: true,
        fallbackLocationLabel: record.deliveryLocationLabel,
      })),
    };
  }
  const jobWorkerName = await validateJobWorker(tx, record.jobWorkerId, {
    allowDeleted: true,
  });
  const location = await validateDeliveryLocation(
    tx,
    record.jobWorkerId,
    record.deliveryLocationId,
    { allowMissing: true, fallbackLabel: record.deliveryLocationLabel },
  );
  return { ...record, jobWorkerName, deliveryLocationLabel: location.address };
}

/** Deletes a record at the revision seen, or restores one when it is null. */
export function changeOperationDeletion(
  db: Database,
  auth: Actor,
  kind: OperationKind,
  company: string,
  id: string,
  revision: number | null,
) {
  return businessTransaction(db, auth, async (tx) => {
    await lockCompany(tx, company);
    const row = await lockRecord(tx, kind, id, company);
    const previous: OperationRecord = decode(kind, row);
    const deleting = revision !== null;
    const now = new Date().toISOString();
    if (
      deleting
        ? row.deletedAt
        : !row.deletedAt ||
          Date.parse(row.deletedAt) + RECYCLE_RETENTION_MS <= Date.parse(now)
    )
      throw new RegisterError("not_found", 404);
    if (deleting && previous.revision !== revision)
      throw new RegisterError("operation_revision_changed");
    const record = {
      ...(deleting ? previous : await restoredRecord(tx, previous)),
      revision: previous.revision + 1,
      updatedAt: now,
    };
    const deletedAt = deleting ? now : null;
    await tx
      .update(operationRecords)
      .set({ deletedAt, updatedAt: now, data: JSON.stringify(record) })
      .where(eq(operationRecords.id, id));
    const action = deleting ? "deleted" : "restored";
    const history: HistoryRecord[] = [];
    if ("challanType" in record) {
      history.push(
        challanHistory(action, record),
        ...(await syncDeliveryLinesDeletion(tx, id, company, deletedAt, now)),
      );
    } else {
      history.push(
        jobWorkHistory(action, {
          id,
          companyId: company,
          title: jobWorkTitle(record),
        }),
      );
      await syncJobWorkLotsDeletion(tx, id, company, deletedAt, now);
    }
    await recordHistory(tx, historyActor(auth), history);
  });
}
