import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import type {
  RecycleBinCriteria,
  RecycleBinCursor,
  RecycleBinPage,
} from "@kataria-syntex/shared/recycle-bin";
import {
  batches,
  companies,
  jobSends,
  operationRecords,
  orderLines,
  orders,
  parties,
  rawEntries,
  rawStockEvidence,
} from "../db/schema";
import type { Database } from "../lib/db";
import { toIso } from "../lib/datetime";
import {
  containsWord,
  oppositeDirection,
  REGISTER_BATCH,
  registerAfter,
  registerBefore,
  registerOrder,
  registerWords,
} from "../lib/register-read";
import { recipeBinItem } from "./color-recipes";
import { operationBinItem } from "./operation-records";

export const RECYCLE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const RECYCLE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Code-unit comparison, mirroring the SQL side: titles order by
 * `lower(title)` and cursors compare that same lowered value, so the JS merge
 * of the three table batches must not use locale-aware ordering, which would
 * disagree with SQL at page boundaries.
 */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareRecycleItems(
  a: RecycleItem,
  b: RecycleItem,
  sort: RecycleBinCriteria["sort"],
  direction: RecycleBinCriteria["direction"],
): number {
  const dir = direction === "asc" ? 1 : -1;
  let compared = 0;
  if (sort === "purgeAt") {
    if (a.purgeAt !== b.purgeAt && (a.purgeAt === null || b.purgeAt === null)) {
      return a.purgeAt === null ? 1 : -1;
    }
    compared = compareText(a.purgeAt ?? "", b.purgeAt ?? "");
  } else if (sort === "title") {
    compared = compareText(a.title.toLowerCase(), b.title.toLowerCase());
  } else {
    compared = compareText(a.deletedAt, b.deletedAt);
  }
  return (
    dir * compared ||
    compareText(b.deletedAt, a.deletedAt) ||
    compareText(a.id, b.id)
  );
}

function tableOrder(
  sort: RecycleBinCriteria["sort"],
  direction: RecycleBinCriteria["direction"],
  reverse: boolean,
  titleField: SQL<string>,
  deletedAtCol:
    | typeof rawEntries.deletedAt
    | typeof orders.deletedAt
    | typeof operationRecords.deletedAt,
  idCol: typeof rawEntries.id | typeof orders.id | typeof operationRecords.id,
  protectedExpr?: SQL,
) {
  if (sort === "deletedAt") {
    return reverse
      ? [
          ...registerOrder(deletedAtCol, oppositeDirection(direction)),
          desc(idCol),
        ]
      : [...registerOrder(deletedAtCol, direction), asc(idCol)];
  }
  if (sort === "title") {
    return reverse
      ? [
          ...registerOrder(titleField, oppositeDirection(direction)),
          asc(deletedAtCol),
          desc(idCol),
        ]
      : [
          ...registerOrder(titleField, direction),
          desc(deletedAtCol),
          asc(idCol),
        ];
  }
  if (protectedExpr) {
    const unprotectedDate = sql<
      string | null
    >`case when ${protectedExpr} then null else ${deletedAtCol} end`;
    return reverse
      ? [
          desc(protectedExpr),
          ...registerOrder(unprotectedDate, oppositeDirection(direction)),
          asc(deletedAtCol),
          desc(idCol),
        ]
      : [
          asc(protectedExpr),
          ...registerOrder(unprotectedDate, direction),
          desc(deletedAtCol),
          asc(idCol),
        ];
  }
  return reverse
    ? [
        ...registerOrder(deletedAtCol, oppositeDirection(direction)),
        desc(idCol),
      ]
    : [...registerOrder(deletedAtCol, direction), asc(idCol)];
}

function tableCursorCondition(
  sort: RecycleBinCriteria["sort"],
  direction: RecycleBinCriteria["direction"],
  cursor: RecycleBinCursor | undefined,
  titleField: SQL<string>,
  deletedAtCol:
    | typeof rawEntries.deletedAt
    | typeof orders.deletedAt
    | typeof operationRecords.deletedAt,
  idCol: typeof rawEntries.id | typeof orders.id | typeof operationRecords.id,
  protectedExpr?: SQL,
): SQL | undefined {
  if (!cursor) return undefined;
  const reverse = cursor.edge === "prev";
  const sameDeletedAt = reverse ? lt(idCol, cursor.id) : gt(idCol, cursor.id);
  const titleTie = reverse
    ? or(
        gt(deletedAtCol, cursor.deletedAt),
        and(eq(deletedAtCol, cursor.deletedAt), lt(idCol, cursor.id)),
      )
    : or(
        lt(deletedAtCol, cursor.deletedAt),
        and(eq(deletedAtCol, cursor.deletedAt), gt(idCol, cursor.id)),
      );

  if (sort === "deletedAt") {
    return reverse
      ? registerBefore(deletedAtCol, direction, cursor.deletedAt, sameDeletedAt)
      : registerAfter(deletedAtCol, direction, cursor.deletedAt, sameDeletedAt);
  }
  if (sort === "title") {
    const value = (cursor.value ?? "").toLowerCase();
    return reverse
      ? registerBefore(titleField, direction, value, titleTie)
      : registerAfter(titleField, direction, value, titleTie);
  }
  // sort === "purgeAt": purgeAt IS NULL iff protectedExpr (raw entries with evidence/sends).
  if (!protectedExpr) {
    if (cursor.value === null) {
      return reverse ? undefined : sql`false`;
    }
    return reverse
      ? registerBefore(deletedAtCol, direction, cursor.deletedAt, sameDeletedAt)
      : registerAfter(deletedAtCol, direction, cursor.deletedAt, sameDeletedAt);
  }
  if (cursor.value === null) {
    return reverse
      ? or(sql`not (${protectedExpr})`, and(protectedExpr, titleTie))
      : and(protectedExpr, titleTie);
  }
  return reverse
    ? and(
        sql`not (${protectedExpr})`,
        registerBefore(
          deletedAtCol,
          direction,
          cursor.deletedAt,
          sameDeletedAt,
        ),
      )
    : or(
        and(
          sql`not (${protectedExpr})`,
          registerAfter(
            deletedAtCol,
            direction,
            cursor.deletedAt,
            sameDeletedAt,
          ),
        ),
        protectedExpr,
      );
}

export async function listRecycleBinPage(
  db: Database,
  criteria: RecycleBinCriteria,
  scope: string,
  cursor?: RecycleBinCursor,
  now = new Date(),
): Promise<RecycleBinPage> {
  const nowMs = now.getTime();
  const cutoffIso = toIso(new Date(nowMs - RECYCLE_RETENTION_MS));
  const weekUpperIso = toIso(
    new Date(nowMs - (RECYCLE_RETENTION_MS - RECYCLE_WEEK_MS)),
  );
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const words = registerWords(criteria.q);

  const retained = exists(
    db
      .select({ id: rawStockEvidence.id })
      .from(rawStockEvidence)
      .where(eq(rawStockEvidence.batchId, rawEntries.batchId)),
  );
  const referenced = exists(
    db
      .select({ id: jobSends.id })
      .from(jobSends)
      .where(eq(jobSends.sourceBatchId, rawEntries.batchId)),
  );
  const rawProtected = or(retained, referenced);
  const rawTitleExpr = sql<string>`case
    when ${rawEntries.entryKind} = 'opening_stock' then
      case when nullif(${batches.lotNo}, '') is not null then concat('Opening stock · Lot ', ${batches.lotNo}) else 'Opening stock' end
    when ${parties.name} is not null then
      case when nullif(${batches.lotNo}, '') is not null then concat(${parties.name}, ' · Lot ', ${batches.lotNo}) else ${parties.name} end
    when nullif(${batches.lotNo}, '') is not null then concat('No sender recorded · Lot ', ${batches.lotNo})
    else 'Raw material receipt'
  end`;
  const rawTitleLower = sql<string>`lower(${rawTitleExpr})`;
  const rawDescExpr = sql<string>`concat(
    case when ${batches.kg} is null then 'kg unknown' else concat(cast(${batches.kg} as char), ' ', trim(trailing '.' from trim(trailing '0' from format(${batches.kg}, 3))), ' kg') end,
    ' · entered ',
    ${rawEntries.date},
    ' ',
    date_format(${rawEntries.date}, '%e %b %Y')
  )`;
  const rawBase = and(
    isNotNull(rawEntries.deletedAt),
    or(gt(rawEntries.deletedAt, cutoffIso), rawProtected),
  );
  const rawCriteria = and(
    criteria.deletedAfter
      ? gte(rawEntries.deletedAt, criteria.deletedAfter)
      : undefined,
    criteria.deletedBefore
      ? lte(rawEntries.deletedAt, criteria.deletedBefore)
      : undefined,
    criteria.deadline === "week"
      ? and(
          sql`not (${rawProtected})`,
          gt(rawEntries.deletedAt, cutoffIso),
          lte(rawEntries.deletedAt, weekUpperIso),
        )
      : undefined,
    ...words.map((word) => containsWord(word, rawTitleExpr, rawDescExpr)),
  );

  const orderLineCountExpr = sql<number>`(select count(*) from ${orderLines} where ${orderLines.orderId} = ${orders.id})`;
  const orderTitleExpr = sql<string>`concat('ORD-', ${orders.number}, ' · ', coalesce(${parties.name}, ''))`;
  const orderTitleLower = sql<string>`lower(${orderTitleExpr})`;
  const orderDescExpr = sql<string>`concat(
    ${orderLineCountExpr},
    ' ',
    case when ${orderLineCountExpr} = 1 then 'line' else 'lines' end,
    ' · ordered ',
    ${orders.date},
    ' ',
    date_format(${orders.date}, '%e %b %Y')
  )`;
  const ordersBase = and(
    isNotNull(orders.deletedAt),
    gt(orders.deletedAt, cutoffIso),
  );
  const ordersCriteria = and(
    criteria.deletedAfter
      ? gte(orders.deletedAt, criteria.deletedAfter)
      : undefined,
    criteria.deletedBefore
      ? lte(orders.deletedAt, criteria.deletedBefore)
      : undefined,
    criteria.deadline === "week"
      ? lte(orders.deletedAt, weekUpperIso)
      : undefined,
    ...words.map((word) => containsWord(word, orderTitleExpr, orderDescExpr)),
  );

  const opTitleExpr = sql<string>`case
    when ${operationRecords.kind} = 'packing' then coalesce(nullif(json_unquote(json_extract(${operationRecords.data}, '$.lotNo')), ''), 'Packing entry')
    when ${operationRecords.kind} = 'challan' then concat(coalesce(json_unquote(json_extract(${operationRecords.data}, '$.challanNo')), ''), ' · ', coalesce(json_unquote(json_extract(${operationRecords.data}, '$.partyName')), ''))
    else concat(coalesce(json_unquote(json_extract(${operationRecords.data}, '$.shadeName')), ''), ' · ', coalesce(json_unquote(json_extract(${operationRecords.data}, '$.recipe.yarnName')), ''))
  end`;
  const opTitleLower = sql<string>`lower(${opTitleExpr})`;
  const opDescExpr = sql<string>`case
    when ${operationRecords.kind} = 'color_recipe' then concat('Removed ', left(${operationRecords.deletedAt}, 10), ' ', coalesce(date_format(left(${operationRecords.deletedAt}, 10), '%e %b %Y'), ''))
    else concat(coalesce(json_unquote(json_extract(${operationRecords.data}, '$.date')), ''), ' ', coalesce(date_format(json_unquote(json_extract(${operationRecords.data}, '$.date')), '%e %b %Y'), ''), ' · ', coalesce(json_extract(${operationRecords.data}, '$.totalNetKg'), ''), ' kg')
  end`;
  const opsBase = and(
    isNotNull(operationRecords.deletedAt),
    gt(operationRecords.deletedAt, cutoffIso),
    inArray(operationRecords.kind, ["packing", "challan", "color_recipe"]),
  );
  const opsCriteria = and(
    criteria.deletedAfter
      ? gte(operationRecords.deletedAt, criteria.deletedAfter)
      : undefined,
    criteria.deletedBefore
      ? lte(operationRecords.deletedAt, criteria.deletedBefore)
      : undefined,
    criteria.deadline === "week"
      ? lte(operationRecords.deletedAt, weekUpperIso)
      : undefined,
    ...words.map((word) => containsWord(word, opTitleExpr, opDescExpr)),
  );

  const rawCursor = tableCursorCondition(
    criteria.sort,
    criteria.direction,
    cursor,
    rawTitleLower,
    rawEntries.deletedAt,
    rawEntries.id,
    rawProtected,
  );
  const ordersCursor = tableCursorCondition(
    criteria.sort,
    criteria.direction,
    cursor,
    orderTitleLower,
    orders.deletedAt,
    orders.id,
  );
  const opsCursor = tableCursorCondition(
    criteria.sort,
    criteria.direction,
    cursor,
    opTitleLower,
    operationRecords.deletedAt,
    operationRecords.id,
  );

  const [rawRows, rawCounts, orderRows, orderCounts, opRows, opCounts] =
    await Promise.all([
      db
        .select({
          id: rawEntries.id,
          entryKind: rawEntries.entryKind,
          supplierName: parties.name,
          lotNo: batches.lotNo,
          netKg: batches.kg,
          date: rawEntries.date,
          deletedAt: rawEntries.deletedAt,
          retained: retained.mapWith(Number),
          referenced: referenced.mapWith(Number),
          // The firm whose register holds the batch; the bin spans companies.
          companyName: companies.name,
        })
        .from(rawEntries)
        .innerJoin(batches, eq(batches.id, rawEntries.batchId))
        .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
        .leftJoin(companies, eq(companies.id, batches.companyId))
        .where(and(rawBase, rawCriteria, rawCursor))
        .orderBy(
          ...tableOrder(
            criteria.sort,
            criteria.direction,
            reverse,
            rawTitleLower,
            rawEntries.deletedAt,
            rawEntries.id,
            rawProtected,
          ),
        )
        .limit(REGISTER_BATCH + 1),
      db
        .select({
          total: count(),
          count: rawCriteria
            ? sql<number>`count(case when ${rawCriteria} then 1 end)`.mapWith(
                Number,
              )
            : count(),
        })
        .from(rawEntries)
        .innerJoin(batches, eq(batches.id, rawEntries.batchId))
        .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
        .where(rawBase),
      db
        .select({
          id: orders.id,
          number: orders.number,
          partyName: parties.name,
          date: orders.date,
          deletedAt: orders.deletedAt,
          lineCount: orderLineCountExpr.mapWith(Number),
          companyName: companies.name,
        })
        .from(orders)
        .innerJoin(parties, eq(parties.id, orders.partyId))
        .leftJoin(companies, eq(companies.id, orders.companyId))
        .where(and(ordersBase, ordersCriteria, ordersCursor))
        .orderBy(
          ...tableOrder(
            criteria.sort,
            criteria.direction,
            reverse,
            orderTitleLower,
            orders.deletedAt,
            orders.id,
          ),
        )
        .limit(REGISTER_BATCH + 1),
      db
        .select({
          total: count(),
          count: ordersCriteria
            ? sql<number>`count(case when ${ordersCriteria} then 1 end)`.mapWith(
                Number,
              )
            : count(),
        })
        .from(orders)
        .innerJoin(parties, eq(parties.id, orders.partyId))
        .where(ordersBase),
      // The bin only renders a title and a removal date, so the register
      // payload and the timestamps it does not read stay in the table.
      db
        .select({
          id: operationRecords.id,
          kind: operationRecords.kind,
          data: operationRecords.data,
          deletedAt: operationRecords.deletedAt,
          companyName: companies.name,
        })
        .from(operationRecords)
        .leftJoin(companies, eq(companies.id, operationRecords.companyId))
        .where(and(opsBase, opsCriteria, opsCursor))
        .orderBy(
          ...tableOrder(
            criteria.sort,
            criteria.direction,
            reverse,
            opTitleLower,
            operationRecords.deletedAt,
            operationRecords.id,
          ),
        )
        .limit(REGISTER_BATCH + 1),
      db
        .select({
          total: count(),
          count: opsCriteria
            ? sql<number>`count(case when ${opsCriteria} then 1 end)`.mapWith(
                Number,
              )
            : count(),
        })
        .from(operationRecords)
        .where(opsBase),
    ]);

  const candidates: RecycleItem[] = [];
  for (const row of rawRows) {
    const deletedAt = row.deletedAt ?? toIso(now);
    candidates.push({
      entity: "raw_entry",
      id: row.id,
      title:
        row.entryKind === "opening_stock"
          ? row.lotNo
            ? `Opening stock · Lot ${row.lotNo}`
            : "Opening stock"
          : row.supplierName
            ? row.lotNo
              ? `${row.supplierName} · Lot ${row.lotNo}`
              : row.supplierName
            : row.lotNo
              ? `No sender recorded · Lot ${row.lotNo}`
              : "Raw material receipt",
      description: `${row.netKg === null ? "kg unknown" : `${fmtKg(row.netKg)} kg`} · entered ${fmtDay(row.date)}`,
      companyName: row.companyName,
      deletedAt,
      purgeAt:
        row.retained > 0 || row.referenced > 0
          ? null
          : toIso(new Date(Date.parse(deletedAt) + RECYCLE_RETENTION_MS)),
    });
  }
  for (const row of orderRows) {
    if (!row.deletedAt) continue;
    candidates.push({
      entity: "order",
      id: row.id,
      title: `${formatOrderNumber(row.number)} · ${row.partyName}`,
      description: `${row.lineCount} ${row.lineCount === 1 ? "line" : "lines"} · ordered ${fmtDay(row.date)}`,
      companyName: row.companyName,
      deletedAt: row.deletedAt,
      purgeAt: toIso(
        new Date(Date.parse(row.deletedAt) + RECYCLE_RETENTION_MS),
      ),
    });
  }
  for (const row of opRows) {
    const item =
      row.kind === "color_recipe" ? recipeBinItem(row) : operationBinItem(row);
    if (item) candidates.push(item);
  }

  candidates.sort((a, b) =>
    compareRecycleItems(a, b, criteria.sort, criteria.direction),
  );
  const hasMore = candidates.length > REGISTER_BATCH;
  const items = reverse
    ? candidates.slice(-REGISTER_BATCH)
    : candidates.slice(0, REGISTER_BATCH);
  const first = items[0];
  const last = items.at(-1);
  const cursorValue = (item: RecycleItem): string | null | undefined => {
    if (criteria.sort === "deletedAt") return undefined;
    if (criteria.sort === "title") return item.title.toLowerCase();
    return item.purgeAt;
  };
  const makeCursor = (item: RecycleItem, edge?: "prev"): RecycleBinCursor => ({
    scope,
    entity: item.entity,
    id: item.id,
    deletedAt: item.deletedAt,
    ...(criteria.sort === "deletedAt" ? {} : { value: cursorValue(item) }),
    ...(edge ? { edge } : {}),
  });
  const sum = (key: "count" | "total") =>
    (rawCounts[0]?.[key] ?? 0) +
    (orderCounts[0]?.[key] ?? 0) +
    (opCounts[0]?.[key] ?? 0);

  return {
    items,
    summary: {
      count: sum("count"),
      total: sum("total"),
    },
    nextCursor:
      (reverse ? Boolean(last) : hasMore && Boolean(last)) && last
        ? makeCursor(last)
        : null,
    prevCursor:
      (reverse
        ? hasMore && Boolean(first)
        : Boolean(cursor) && Boolean(first)) && first
        ? makeCursor(first, "prev")
        : null,
  };
}
