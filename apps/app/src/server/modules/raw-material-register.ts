import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { buildRawQualityStockGroups } from "@kataria-syntex/shared/raw-stock";
import type {
  RawQualityStockSourceInput,
  RawStockCheckSnapshot,
} from "@kataria-syntex/shared/raw-stock";
import type {
  RawRegisterCriteria,
  RegisterCursor,
} from "@kataria-syntex/shared/register-page";
import { batches, parties, rawEntries } from "../db/schema";
import type { Database } from "../lib/db";
import {
  containsWord,
  oppositeDirection,
  REGISTER_BATCH,
  registerAfter,
  registerBefore,
  registerOrder,
  registerWords,
} from "../lib/register-read";
import {
  entryOwner,
  joinedWithOwner,
  ownerCompany,
  ownerParty,
  toEntry,
} from "./raw-material-data";
import { summarizeRawEntries } from "./raw-stock-actions";
import {
  loadLatestRawStockChecks,
  resolveBatchRawStockSummary,
} from "./raw-stock";

function receiptRows(
  db: Database,
  sortField = sql<string | number | null>`${rawEntries.date}`,
) {
  return db
    .select({ ...joinedWithOwner, cursorValue: sortField })
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
    .leftJoin(ownerCompany, eq(ownerCompany.id, batches.ownerId))
    .leftJoin(ownerParty, eq(ownerParty.id, batches.ownerId));
}

function companyReceipts(companyId: string) {
  return and(
    eq(batches.companyId, companyId),
    isNull(rawEntries.deletedAt),
    or(isNotNull(ownerCompany.id), isNotNull(ownerParty.id)),
  );
}

export async function receiptById(db: Database, companyId: string, id: string) {
  const [row] = await receiptRows(db)
    .where(and(companyReceipts(companyId), eq(rawEntries.id, id)))
    .limit(1);
  if (!row) return null;
  const owner = entryOwner(row);
  if (!owner) return null;
  return {
    entry: toEntry(row, owner),
    stock: (await summarizeRawEntries(db, [row]))[id],
  };
}

/**
 * Quality-stock report over every live receipt of one company. Only the
 * columns the grouping and the stock summary read are transferred; the
 * summaries themselves stay in the shared resolver (one batched latest-check
 * load per chunk) rather than a second SQL copy of the same rules.
 */
export async function listQualityStock(db: Database, companyId: string) {
  const rows = await db
    .select({
      id: rawEntries.id,
      entryKind: rawEntries.entryKind,
      date: rawEntries.date,
      supplierName: parties.name,
      challanNo: rawEntries.supplierChallanNo,
      doNo: rawEntries.doNo,
      invoiceNo: rawEntries.invoiceNo,
      batchId: rawEntries.batchId,
      lotNo: batches.lotNo,
      denier: batches.denier,
      ownerId: batches.ownerId,
      netKg: batches.kg,
      allocatedKg: batches.allocatedKg,
      stockRevision: batches.stockRevision,
      quantityReviewRequired: batches.quantityReviewRequired,
      allMaterialMoved: batches.allMaterialMoved,
      ownerCompanyId: ownerCompany.id,
      ownerCompanyName: ownerCompany.name,
      ownerPartyId: ownerParty.id,
      ownerPartyName: ownerParty.name,
    })
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
    .leftJoin(ownerCompany, eq(ownerCompany.id, batches.ownerId))
    .leftJoin(ownerParty, eq(ownerParty.id, batches.ownerId))
    .where(companyReceipts(companyId))
    .orderBy(desc(rawEntries.date), desc(rawEntries.createdAt));
  // Each chunk stays within one evidence-query batch; this is a top-level
  // read, so the independent chunk loads run concurrently and merge by
  // batch id (the same snapshot for any batch split across chunks).
  const checks = new Map<string, RawStockCheckSnapshot>();
  const chunks: (typeof rows)[] = [];
  for (let start = 0; start < rows.length; start += 200)
    chunks.push(rows.slice(start, start + 200));
  await Promise.all(
    chunks.map(async (chunk) => {
      const loaded = await loadLatestRawStockChecks(
        db,
        chunk.map((row) => row.batchId),
      );
      for (const [batchId, snapshot] of loaded) checks.set(batchId, snapshot);
    }),
  );
  const sources: RawQualityStockSourceInput[] = [];
  for (const row of rows) {
    const owner = entryOwner(row);
    if (!owner) continue;
    const stock = resolveBatchRawStockSummary(
      {
        kg: row.netKg,
        allocatedKg: row.allocatedKg,
        stockRevision: row.stockRevision,
        quantityReviewRequired: row.quantityReviewRequired,
        allMaterialMoved: row.allMaterialMoved,
      },
      checks.get(row.batchId) ?? null,
    );
    sources.push({
      entryId: row.id,
      entryKind:
        row.entryKind === "opening_stock" ? "opening_stock" : "receipt",
      date: row.date,
      lotNo: row.lotNo,
      supplierName: row.supplierName,
      challanNo: row.challanNo,
      doNo: row.doNo,
      invoiceNo: row.invoiceNo,
      denier: row.denier,
      ownerId: row.ownerId,
      ownerType: owner.type,
      ownerName: owner.name,
      stock,
    });
  }
  return { groups: buildRawQualityStockGroups(sources) };
}

export async function listReceiptRegister(
  db: Database,
  criteria: RawRegisterCriteria,
  scope: string,
  cursor?: RegisterCursor,
) {
  const { company, q, supplier, owner, denier, first, last, sort, direction } =
    criteria;
  const companyFilter = companyReceipts(company);
  const ownerName = sql<string>`coalesce(${ownerCompany.name}, ${ownerParty.name})`;
  const kindLabel = sql<string>`concat(case when ${rawEntries.entryKind} = 'opening_stock' then 'opening stock ' else '' end, case when ${rawEntries.creditNoteWithStock} = 1 then 'credit note' else '' end)`;
  const matching = and(
    companyFilter,
    supplier ? eq(rawEntries.supplierId, supplier) : undefined,
    owner ? eq(batches.ownerId, owner) : undefined,
    denier ? eq(batches.denier, denier) : undefined,
    first ? gte(rawEntries.date, first) : undefined,
    last ? lte(rawEntries.date, last) : undefined,
    ...registerWords(q).map((word) =>
      containsWord(
        word,
        parties.name,
        ownerName,
        batches.lotNo,
        batches.denier,
        rawEntries.doNo,
        rawEntries.supplierChallanNo,
        rawEntries.invoiceNo,
        rawEntries.notes,
        kindLabel,
      ),
    ),
  );
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const sortField = {
    date: rawEntries.date,
    lotNo: sql<string | null>`nullif(lower(${batches.lotNo}), '')`,
    netKg: batches.kg,
    ownerName: sql<string | null>`nullif(lower(${ownerName}), '')`,
    supplierName: sql<string | null>`nullif(lower(${parties.name}), '')`,
  }[sort];
  // The total counts the whole company register; every other figure counts
  // only matching rows, so the matching predicate belongs in WHERE, where
  // the equality and date filters can shrink the scan before the word
  // search runs. Both queries keep the original joins and aggregates.
  const [found, totals, matches, suppliers, owners, deniers] =
    await Promise.all([
      receiptRows(db, sql<string | number | null>`${sortField}`)
        .where(
          and(
            matching,
            cursor
              ? (reverse ? receiptBefore : receiptAfter)(
                  sortField,
                  direction,
                  sort,
                  cursor,
                )
              : undefined,
          ),
        )
        .orderBy(
          ...(reverse
            ? [
                ...(sort !== "date" ? [desc(isNull(sortField))] : []),
                ...registerOrder(sortField, oppositeDirection(direction)),
                ...(sort === "date" ? [] : [asc(rawEntries.date)]),
                asc(rawEntries.createdAt),
                desc(rawEntries.id),
              ]
            : [
                ...registerOrder(sortField, direction, sort !== "date"),
                ...(sort === "date" ? [] : [desc(rawEntries.date)]),
                desc(rawEntries.createdAt),
                asc(rawEntries.id),
              ]),
        )
        .limit(REGISTER_BATCH + 1),
      db
        .select({ total: count() })
        .from(rawEntries)
        .innerJoin(batches, eq(batches.id, rawEntries.batchId))
        .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
        .leftJoin(ownerCompany, eq(ownerCompany.id, batches.ownerId))
        .leftJoin(ownerParty, eq(ownerParty.id, batches.ownerId))
        .where(companyFilter),
      db
        .select({
          count: count(),
          knownKg:
            sql<number>`round(coalesce(sum(${batches.kg}), 0), 3)`.mapWith(
              Number,
            ),
          unweighedCount:
            sql<number>`count(case when ${batches.kg} is null then 1 end)`.mapWith(
              Number,
            ),
          supplierCount:
            sql<number>`count(distinct ${rawEntries.supplierId})`.mapWith(
              Number,
            ),
        })
        .from(rawEntries)
        .innerJoin(batches, eq(batches.id, rawEntries.batchId))
        .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
        .leftJoin(ownerCompany, eq(ownerCompany.id, batches.ownerId))
        .leftJoin(ownerParty, eq(ownerParty.id, batches.ownerId))
        .where(matching),
      cursor
        ? []
        : db
            .selectDistinct({ id: parties.id, name: parties.name })
            .from(rawEntries)
            .innerJoin(batches, eq(batches.id, rawEntries.batchId))
            .innerJoin(parties, eq(parties.id, rawEntries.supplierId))
            .where(
              and(eq(batches.companyId, company), isNull(rawEntries.deletedAt)),
            ),
      cursor
        ? []
        : db
            .selectDistinct({ id: batches.ownerId, name: ownerName })
            .from(rawEntries)
            .innerJoin(batches, eq(batches.id, rawEntries.batchId))
            .leftJoin(ownerCompany, eq(ownerCompany.id, batches.ownerId))
            .leftJoin(ownerParty, eq(ownerParty.id, batches.ownerId))
            .where(companyFilter),
      cursor
        ? []
        : db
            .selectDistinct({ value: batches.denier })
            .from(rawEntries)
            .innerJoin(batches, eq(batches.id, rawEntries.batchId))
            .where(
              and(
                eq(batches.companyId, company),
                isNull(rawEntries.deletedAt),
                isNotNull(batches.denier),
              ),
            ),
    ]);
  const hasMore = found.length > REGISTER_BATCH;
  const rows = reverse
    ? found.slice(0, REGISTER_BATCH).reverse()
    : found.slice(0, REGISTER_BATCH);
  const entries = rows.flatMap((row) => {
    const owner = entryOwner(row);
    return owner ? [toEntry(row, owner)] : [];
  });
  const summary = {
    total: totals[0]?.total ?? 0,
    count: matches[0]?.count ?? 0,
    knownKg: matches[0]?.knownKg ?? 0,
    unweighedCount: matches[0]?.unweighedCount ?? 0,
    supplierCount: matches[0]?.supplierCount ?? 0,
  };
  const firstRow = rows[0];
  const lastRow = rows.at(-1);
  return {
    entries,
    stock: await summarizeRawEntries(db, rows),
    summary,
    facets: cursor
      ? undefined
      : {
          suppliers: suppliers.flatMap(({ id, name }) =>
            id && name ? [{ id, name }] : [],
          ),
          owners,
          deniers: deniers.flatMap(({ value }) => (value ? [value] : [])),
        },
    nextCursor:
      (reverse ? Boolean(lastRow) : hasMore && Boolean(lastRow)) && lastRow
        ? {
            scope,
            id: lastRow.id,
            date: lastRow.date,
            createdAt: lastRow.createdAt,
            value: lastRow.cursorValue,
          }
        : null,
    prevCursor:
      (reverse
        ? hasMore && Boolean(firstRow)
        : Boolean(cursor) && Boolean(firstRow)) && firstRow
        ? {
            scope,
            id: firstRow.id,
            date: firstRow.date,
            createdAt: firstRow.createdAt,
            value: firstRow.cursorValue,
            edge: "prev" as const,
          }
        : null,
  };
}

function receiptAfter(
  field: Parameters<typeof registerOrder>[0],
  direction: RawRegisterCriteria["direction"],
  sort: RawRegisterCriteria["sort"],
  cursor: RegisterCursor,
) {
  const sameDate = or(
    sql`${rawEntries.createdAt} < ${cursor.createdAt}`,
    and(
      eq(rawEntries.createdAt, cursor.createdAt),
      sql`${rawEntries.id} > ${cursor.id}`,
    ),
  );
  const tie =
    sort === "date"
      ? sameDate
      : or(
          sql`${rawEntries.date} < ${cursor.date}`,
          and(eq(rawEntries.date, cursor.date), sameDate),
        );
  return registerAfter(field, direction, cursor.value, tie, sort !== "date");
}

function receiptBefore(
  field: Parameters<typeof registerOrder>[0],
  direction: RawRegisterCriteria["direction"],
  sort: RawRegisterCriteria["sort"],
  cursor: RegisterCursor,
) {
  const sameDate = or(
    sql`${rawEntries.createdAt} > ${cursor.createdAt}`,
    and(
      eq(rawEntries.createdAt, cursor.createdAt),
      sql`${rawEntries.id} < ${cursor.id}`,
    ),
  );
  const tie =
    sort === "date"
      ? sameDate
      : or(
          sql`${rawEntries.date} > ${cursor.date}`,
          and(eq(rawEntries.date, cursor.date), sameDate),
        );
  return registerBefore(field, direction, cursor.value, tie, sort !== "date");
}
