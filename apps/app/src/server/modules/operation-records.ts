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
} from "drizzle-orm";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { challanRowWeights } from "@kataria-syntex/shared/challan-core";
import {
  challanRecordSchema,
  operationRequestResultSchema,
  type ChallanRecord,
} from "@kataria-syntex/shared/challan";
import { DC_BOX_COUNTER, LOT_COUNTER } from "@kataria-syntex/shared/flow-core";
import { jobWorkRecordSchema } from "@kataria-syntex/shared/job-work-flow";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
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
  colors,
  companies,
  challanDrafts,
  deliveryLines,
  jobWorkLots,
  operationRecords,
  orderLines,
  orders,
  parties,
} from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import {
  containsWord,
  REGISTER_BATCH,
  registerAfter,
  registerOrder,
  registerWords,
} from "../lib/register-read";
import { executeStockOperation, OperationError } from "../lib/stock-operation";
import { validateDeliveryLocation, validateJobWorker } from "./job-work";
import {
  assertCustomChallanStandalone,
  buildChallanRecord,
  RegisterError,
} from "./operation-register-rules";
import type { OperationRecord } from "./operation-register-rules";
import { challanChanges, challanHistory } from "./challan-history";
import { lockDraftForConversion } from "./challan-drafts";
import { takeChallanNumber } from "./challan-types";
import { bumpReservedCounterPast, takeReservedCounter } from "./flow-counters";
import { historyActor, recordHistory, type HistoryRecord } from "./history";
import { jobWorkHistory, jobWorkTitle } from "./job-work-history";
import {
  assertJobWorkRecordDeletable,
  recalculateOrderLineProgress,
  reopenLinesFinishedBy,
  syncChallanFinishedLines,
  syncDeliveryLinesDeletion,
  syncJobWorkLotsDeletion,
} from "./job-work-flow";

type Row = typeof operationRecords.$inferSelect;

const RECYCLE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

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
  const netKgExpr = sql<number>`cast(coalesce(nullif(${jsonText("$.totalNetKg")}, 'null'), 0) as double)`;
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
        base,
        sql`json_type(json_extract(${operationRecords.data}, '$.typeId')) = 'STRING'`,
      ),
    )
    .as("series_rows");
  const newestTypeName = sql<string>`coalesce(max(case when ${seriesRows.rn} = 1 then ${seriesRows.typeName} end), '')`;

  const [rows, totals, matched, typeCounts] = await Promise.all([
    db
      .select({
        row: operationRecords,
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
    db.select({ total: count() }).from(operationRecords).where(base),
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

  const page = rows.slice(0, REGISTER_BATCH);
  const last = page.at(-1);
  const summary: ChallanSummary = {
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

async function getOperationRecord<K extends OperationKind>(
  db: Db,
  kind: K,
  company: string,
  id: string,
) {
  const [row] = await db
    .select()
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.id, id),
        eq(operationRecords.kind, kind),
        eq(operationRecords.companyId, company),
        isNull(operationRecords.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new RegisterError("not_found", 404);
  return decode(kind, row);
}

export async function getOperationRecordDetail<K extends OperationKind>(
  db: Database,
  kind: K,
  company: string,
  id: string,
) {
  const record: OperationRecord = await getOperationRecord(
    db,
    kind,
    company,
    id,
  );
  return {
    record: record as OperationRecords[K],
  };
}

type ReferenceOptions = {
  allowDeletedParty?: boolean;
  allowDeletedColors?: boolean;
  allowedDeletedColorIds?: ReadonlySet<string>;
};

async function validateReferenceColors(
  tx: Transaction,
  colorIds: readonly (string | null)[],
  options: ReferenceOptions = {},
) {
  const ids = [...new Set(colorIds.flatMap((id) => (id ? [id] : [])))].sort();
  if (!ids.length) return;
  const rows = await tx
    .select({ id: colors.id, deletedAt: colors.deletedAt })
    .from(colors)
    .where(inArray(colors.id, ids))
    .orderBy(asc(colors.id))
    .for("update");
  const deletedAtById = new Map(rows.map((row) => [row.id, row.deletedAt]));
  if (
    ids.some((id) => {
      if (!deletedAtById.has(id)) return true;
      const deletedAt = deletedAtById.get(id);
      if (deletedAt == null) return false;
      if (options.allowDeletedColors) return false;
      return !options.allowedDeletedColorIds?.has(id);
    })
  ) {
    throw new RegisterError("invalid_request", 400);
  }
}

/**
 * Reference locks follow one order on every save and restore path, matching
 * reference validation: colors first (sorted by id inside the helper), then
 * every party sorted by id, then locations.
 */
async function validateChallanReferences(
  tx: Transaction,
  fields: Pick<
    ChallanSave["fields"],
    "partyId" | "deliveryLocationId" | "rows"
  >,
  options: ReferenceOptions & {
    allowMissingLocation?: boolean;
    fallbackLocationLabel?: string;
  } = {},
) {
  const colorIds = fields.rows.flatMap((row) =>
    row.colorId ? [row.colorId] : [],
  );
  await validateReferenceColors(tx, colorIds, options);

  const partyIds = [fields.partyId];
  const partyRows = await tx
    .select({
      id: parties.id,
      name: parties.name,
    })
    .from(parties)
    .where(
      options.allowDeletedParty
        ? inArray(parties.id, partyIds)
        : and(inArray(parties.id, partyIds), isNull(parties.deletedAt)),
    )
    .orderBy(asc(parties.id))
    .for("update");
  if (partyRows.length !== partyIds.length) {
    throw new RegisterError("invalid_request", 400);
  }
  const partyById = new Map(partyRows.map((row) => [row.id, row]));
  const party = partyById.get(fields.partyId);
  if (!party) throw new RegisterError("invalid_request", 400);

  const location = await validateDeliveryLocation(
    tx,
    fields.partyId,
    fields.deliveryLocationId,
    {
      allowMissing: options.allowMissingLocation,
      fallbackLabel: options.fallbackLocationLabel,
    },
  );

  return {
    partyName: party.name,
    deliveryLocationLabel: location.address,
  };
}

type Save = { kind: "challan"; input: ChallanSave };

/** Names for order links the edit removed, which the save did not read. */
async function addMissingOrderNames(
  tx: Transaction,
  rows: ChallanRecord["rows"],
  names: Map<string, string>,
): Promise<void> {
  const lineIds = [
    ...new Set(
      rows.flatMap((row) =>
        row.orderLineId && !names.has(row.orderLineId) ? [row.orderLineId] : [],
      ),
    ),
  ];
  if (lineIds.length) {
    const found = await tx
      .select({
        id: orderLines.id,
        position: orderLines.position,
        number: orders.number,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .where(inArray(orderLines.id, lineIds));
    for (const line of found) names.set(line.id, orderRowName(line));
  }
  const orderIds = [
    ...new Set(
      rows.flatMap((row) =>
        !row.orderLineId && row.orderId && !names.has(row.orderId)
          ? [row.orderId]
          : [],
      ),
    ),
  ];
  if (orderIds.length) {
    const found = await tx
      .select({ id: orders.id, number: orders.number })
      .from(orders)
      .where(inArray(orders.id, orderIds));
    for (const order of found)
      names.set(order.id, formatOrderNumber(order.number));
  }
}

const orderRowName = (line: { number: number; position: number }) =>
  `${formatOrderNumber(line.number)} row ${line.position + 1}`;

async function lockOperationCompany(tx: Transaction, company: string) {
  const [knownCompany] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, company), isNull(companies.deletedAt)))
    .limit(1)
    .for("update");
  if (!knownCompany) throw new RegisterError("not_found", 404);
}

export function saveOperationRecord(
  db: Database,
  auth: Actor,
  save: Save,
  id: string | null,
  operation: StockOperationReference,
) {
  const { kind, input } = save;
  return businessTransaction(db, auth, (tx) =>
    executeStockOperation(
      tx,
      {
        ...operation,
        userId: auth.userId,
        scope: `${kind}.save`,
        payload: { id, input },
      },
      operationRequestResultSchema,
      async () => {
        if ((id === null) !== (input.revision === null)) {
          throw new RegisterError("invalid_request", 400);
        }
        const company = input.fields.companyId;
        await lockOperationCompany(tx, company);
        const draftId = save.input.draftId ?? null;
        if (draftId && id !== null) {
          throw new RegisterError("invalid_request", 400);
        }
        const draft = draftId
          ? await lockDraftForConversion(tx, company, draftId, kind)
          : null;
        const current = id ? await lockRecord(tx, kind, id, company) : null;
        const previous = current ? decode(kind, current) : null;
        if (current?.deletedAt) throw new RegisterError("not_found", 404);
        if (previous && previous.revision !== input.revision) {
          throw new RegisterError("operation_revision_changed");
        }
        const recordId = id ?? crypto.randomUUID();
        const now = new Date().toISOString();
        let record: OperationRecord;
        let pendingDeliveryRows: (typeof deliveryLines.$inferInsert)[] | null =
          null;
        let pendingFinishLineIds: string[] | null = null;
        const history: HistoryRecord[] = [];
        const old = previous;
        const fields = save.input.fields;
        assertCustomChallanStandalone(fields);
        const resolved = await validateChallanReferences(tx, fields, {
          allowDeletedParty: old?.partyId === fields.partyId,
          allowMissingLocation:
            old !== null &&
            old.partyId === fields.partyId &&
            fields.deliveryLocationId !== null &&
            old.deliveryLocationId === fields.deliveryLocationId,
          fallbackLocationLabel: old?.deliveryLocationLabel,
          allowedDeletedColorIds: old
            ? new Set(
                old.rows.flatMap((row) => (row.colorId ? [row.colorId] : [])),
              )
            : new Set(),
        });

        const rowOrderIds = [
          ...new Set(
            fields.rows.flatMap((row) => (row.orderId ? [row.orderId] : [])),
          ),
        ];
        const rowLineIds = [
          ...new Set(
            fields.rows.flatMap((row) =>
              row.orderLineId ? [row.orderLineId] : [],
            ),
          ),
        ];
        const rowLotIds = [
          ...new Set(
            fields.rows.flatMap((row) => (row.lotId ? [row.lotId] : [])),
          ),
        ];
        const orderPartyMap = new Map<string, string>();
        const orderNames = new Map<string, string>();
        if (rowOrderIds.length) {
          const orderRows = await tx
            .select({
              id: orders.id,
              partyId: orders.partyId,
              number: orders.number,
            })
            .from(orders)
            .where(
              and(
                inArray(orders.id, rowOrderIds),
                eq(orders.companyId, company),
                isNull(orders.deletedAt),
              ),
            );
          if (orderRows.length !== rowOrderIds.length) {
            throw new RegisterError("invalid_request", 400);
          }
          for (const o of orderRows) {
            if (o.partyId !== fields.partyId) {
              throw new RegisterError("invalid_request", 400);
            }
            orderPartyMap.set(o.id, o.partyId);
            orderNames.set(o.id, formatOrderNumber(o.number));
          }
        }
        const lineToOrderMap = new Map<string, string>();
        if (rowLineIds.length) {
          const lineRows = await tx
            .select({
              id: orderLines.id,
              orderId: orderLines.orderId,
              partyId: orders.partyId,
              position: orderLines.position,
              number: orders.number,
            })
            .from(orderLines)
            .innerJoin(orders, eq(orders.id, orderLines.orderId))
            .where(
              and(
                inArray(orderLines.id, rowLineIds),
                eq(orders.companyId, company),
                isNull(orders.deletedAt),
              ),
            );
          if (lineRows.length !== rowLineIds.length) {
            throw new RegisterError("invalid_request", 400);
          }
          for (const l of lineRows) {
            if (l.partyId !== fields.partyId) {
              throw new RegisterError("invalid_request", 400);
            }
            lineToOrderMap.set(l.id, l.orderId);
            orderNames.set(l.id, orderRowName(l));
          }
        }
        const lotNoMap = new Map<string, string>();
        if (rowLotIds.length) {
          const lotRows = await tx
            .select({ id: jobWorkLots.id, lotNo: jobWorkLots.lotNo })
            .from(jobWorkLots)
            .where(
              and(
                inArray(jobWorkLots.id, rowLotIds),
                eq(jobWorkLots.companyId, company),
                isNull(jobWorkLots.deletedAt),
              ),
            );
          if (lotRows.length !== rowLotIds.length) {
            throw new RegisterError("invalid_request", 400);
          }
          for (const l of lotRows) lotNoMap.set(l.id, l.lotNo);
        }

        const numberedRows = [];
        const autoLotByKey = new Map<string, string>();
        for (const row of fields.rows) {
          let orderId = row.orderId ?? null;
          const orderLineId = row.orderLineId ?? null;
          const lotId = row.lotId ?? null;
          if (orderLineId) {
            const ownerOrderId = lineToOrderMap.get(orderLineId);
            if (!ownerOrderId) throw new RegisterError("invalid_request", 400);
            if (orderId && orderId !== ownerOrderId) {
              throw new RegisterError("invalid_request", 400);
            }
            orderId = ownerOrderId;
          }
          if (orderId && !orderPartyMap.has(orderId) && !orderLineId) {
            throw new RegisterError("invalid_request", 400);
          }
          let lotNo = row.lotNo.trim();
          if (!lotNo) {
            if (lotId && lotNoMap.has(lotId)) {
              lotNo = lotNoMap.get(lotId) ?? "";
            } else {
              const lotKey = row.lotKey?.trim() || null;
              const shared = lotKey ? autoLotByKey.get(lotKey) : undefined;
              if (shared) {
                lotNo = shared;
              } else {
                lotNo = String(
                  await takeReservedCounter(tx, company, LOT_COUNTER, 1),
                );
                if (lotKey) autoLotByKey.set(lotKey, lotNo);
              }
            }
          } else {
            await bumpReservedCounterPast(tx, company, LOT_COUNTER, lotNo);
          }
          let boxNo = row.boxNo.trim();
          if (!boxNo) {
            boxNo = String(
              await takeReservedCounter(tx, company, DC_BOX_COUNTER, 1),
            );
          } else {
            await bumpReservedCounterPast(tx, company, DC_BOX_COUNTER, boxNo);
          }
          numberedRows.push({
            ...row,
            boxNo,
            lotNo,
            orderId,
            orderLineId,
            lotId,
            lotKey: null,
          });
        }

        const numbered =
          old ??
          (await takeChallanNumber(
            tx,
            company,
            fields.typeId,
            fields.challanType,
            fields.date,
          ));
        record = buildChallanRecord(
          {
            ...save.input,
            fields: {
              ...fields,
              ...resolved,
              rows: numberedRows,
            },
          },
          old,
          recordId,
          now,
          numbered,
        );
        if (old) await addMissingOrderNames(tx, old.rows, orderNames);
        history.push(
          challanHistory(
            old ? "edited" : "added",
            record,
            old ? challanChanges(old, record, orderNames) : undefined,
          ),
        );
        if (fields.challanType === "delivery") {
          const computedWeights = numberedRows.map((row) =>
            challanRowWeights(row, fields.tareItems),
          );
          pendingDeliveryRows = numberedRows.map((row, idx) => ({
            id: crypto.randomUUID(),
            recordId,
            companyId: company,
            orderId: row.orderId,
            orderLineId: row.orderLineId,
            lotId: row.lotId,
            cones: row.cones ? Number(row.cones) : null,
            netKg: computedWeights[idx]?.netKg ?? 0,
            deletedAt: null,
          }));
          pendingFinishLineIds = save.input.finishLineIds ?? [];
        }
        const values = {
          date: record.date,
          data: JSON.stringify(record),
          updatedAt: now,
        };
        if (id) {
          await tx
            .update(operationRecords)
            .set(values)
            .where(eq(operationRecords.id, id));
        } else {
          await tx
            .insert(operationRecords)
            .values({ ...values, id: recordId, companyId: company, kind });
        }
        if (pendingDeliveryRows !== null) {
          const prevDeliveryRows = id
            ? await tx
                .select({ orderLineId: deliveryLines.orderLineId })
                .from(deliveryLines)
                .where(eq(deliveryLines.recordId, recordId))
            : [];
          await tx
            .delete(deliveryLines)
            .where(eq(deliveryLines.recordId, recordId));
          if (pendingDeliveryRows.length) {
            await tx.insert(deliveryLines).values(pendingDeliveryRows);
          }
          const deliveryLineIds = [
            ...new Set([
              ...prevDeliveryRows.flatMap((row) =>
                row.orderLineId ? [row.orderLineId] : [],
              ),
              ...pendingDeliveryRows.flatMap((row) =>
                row.orderLineId ? [row.orderLineId] : [],
              ),
            ]),
          ];
          if (deliveryLineIds.length) {
            await recalculateOrderLineProgress(
              tx,
              company,
              deliveryLineIds,
              now,
            );
          }
        }
        if (pendingFinishLineIds !== null) {
          history.push(
            ...(await syncChallanFinishedLines(
              tx,
              company,
              recordId,
              pendingFinishLineIds,
              now,
            )),
          );
        }
        if (draft) {
          await tx
            .delete(challanDrafts)
            .where(
              and(
                eq(challanDrafts.id, draft.id),
                eq(challanDrafts.companyId, company),
              ),
            );
        }
        await recordHistory(tx, historyActor(auth), history);
        return { id: recordId };
      },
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

export function changeOperationDeletion(
  db: Database,
  auth: Actor,
  kind: OperationKind,
  id: string,
  edit: { revision: number; company: string } | null,
  restoreCompany?: string,
) {
  return businessTransaction(db, auth, async (tx) => {
    const company = edit?.company ?? restoreCompany;
    if (!company) throw new RegisterError("not_found", 404);
    await lockOperationCompany(tx, company);
    const row = await lockRecord(tx, kind, id, company);
    const previous = decode(kind, row);
    if (
      edit
        ? Boolean(row.deletedAt)
        : !row.deletedAt ||
          row.deletedAt <=
            new Date(Date.now() - RECYCLE_RETENTION_MS).toISOString()
    ) {
      throw new RegisterError("not_found", 404);
    }
    if (edit && previous.revision !== edit.revision) {
      throw new RegisterError("operation_revision_changed");
    }
    const now = new Date().toISOString();
    if (edit && kind === "job_work") {
      await assertJobWorkRecordDeletable(tx, id, company);
    }
    let record: OperationRecord;
    if (edit) {
      record = {
        ...previous,
        revision: previous.revision + 1,
        updatedAt: now,
      };
    } else if ("challanType" in previous) {
      assertCustomChallanStandalone(previous);
      const resolved = await validateChallanReferences(tx, previous, {
        allowDeletedParty: true,
        allowDeletedColors: true,
        allowMissingLocation: true,
        fallbackLocationLabel: previous.deliveryLocationLabel,
      });
      record = {
        ...previous,
        ...resolved,
        revision: previous.revision + 1,
        updatedAt: now,
      };
    } else {
      const jobWorkerName = await validateJobWorker(tx, previous.jobWorkerId, {
        allowDeleted: true,
      });
      const location = await validateDeliveryLocation(
        tx,
        previous.jobWorkerId,
        previous.deliveryLocationId,
        {
          allowMissing: true,
          fallbackLabel: previous.deliveryLocationLabel,
        },
      );
      record = {
        ...previous,
        jobWorkerName,
        deliveryLocationLabel: location.address,
        revision: previous.revision + 1,
        updatedAt: now,
      };
    }
    await tx
      .update(operationRecords)
      .set({
        deletedAt: edit ? now : null,
        updatedAt: now,
        data: JSON.stringify(record),
      })
      .where(eq(operationRecords.id, id));
    const action = edit ? "deleted" : "restored";
    const history: HistoryRecord[] = [
      "challanType" in record
        ? challanHistory(action, record)
        : jobWorkHistory(action, {
            id,
            companyId: company,
            title: jobWorkTitle(record),
          }),
    ];
    if (kind === "job_work") {
      await syncJobWorkLotsDeletion(tx, id, company, edit ? now : null, now);
    } else if (kind === "challan") {
      await syncDeliveryLinesDeletion(tx, id, company, edit ? now : null, now);
      if (edit) {
        history.push(...(await reopenLinesFinishedBy(tx, company, id, now)));
      }
    }
    await recordHistory(tx, historyActor(auth), history);
  });
}

export function operationBinItem(
  row: Pick<Row, "id" | "kind" | "data" | "deletedAt"> & {
    companyName: string | null;
  },
): RecycleItem | null {
  // The recycle bin reads job-work rows through its own jobWorkBinItem, so
  // only challan rows reach this helper.
  if (!row.deletedAt || row.kind !== "challan") {
    return null;
  }
  let record: OperationRecord;
  try {
    record = decode(row.kind, row);
  } catch {
    // Skip unreadable rows so they never block the recycle bin list.
    return null;
  }
  return {
    entity: row.kind,
    id: row.id,
    title: `${record.challanNo} · ${record.partyName}`,
    description: `${fmtDay(record.date)} · ${fmtKg(record.totalNetKg)} kg`,
    companyName: row.companyName,
    deletedAt: row.deletedAt,
    purgeAt: new Date(
      Date.parse(row.deletedAt) + RECYCLE_RETENTION_MS,
    ).toISOString(),
  };
}
