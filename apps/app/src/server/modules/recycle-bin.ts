import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import { formatPhone } from "@kataria-syntex/shared/phone";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
import { jobWorkRecordSchema } from "@kataria-syntex/shared/job-work-flow";
import {
  RECYCLE_RETENTION_MS,
  RECYCLE_BIN_ENTITIES,
  type RecycleBinCriteria,
  type RecycleBinCursor,
  type RecycleBinPage,
} from "@kataria-syntex/shared/recycle-bin";
import {
  canDelete,
  isManager,
  type AccessArea,
  type AccessHolder,
} from "@kataria-syntex/shared/access";
import {
  colorRecipes,
  colors,
  companies,
  operationRecords,
  orders,
  parties,
  qualities,
  tareItems,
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
import { operationBinItem } from "./operation-records";

const RECYCLE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export type RecycleEntity = (typeof RECYCLE_BIN_ENTITIES)[number];

/** Null marks firms, which only managers delete and restore. */
const ENTITY_AREAS: Record<RecycleEntity, AccessArea | null> = {
  order: "orders",
  challan: "challans",
  job_work: "job_work",
  color_recipe: "color_recipes",
  company: null,
  party: "masters",
  quality: "masters",
  color: "masters",
  tare_item: "masters",
};

/** Seeing a deleted record and restoring it need the right that deletes it. */
export function canRestoreEntity(
  user: AccessHolder,
  entity: RecycleEntity,
): boolean {
  const area = ENTITY_AREAS[entity];
  return area ? canDelete(user, area) : isManager(user);
}

export function restorableEntities(user: AccessHolder): RecycleEntity[] {
  return RECYCLE_BIN_ENTITIES.filter((entity) =>
    canRestoreEntity(user, entity),
  );
}

/**
 * Code-unit comparison, mirroring the SQL side: titles order by
 * `lower(title)` and cursors compare that same lowered value, so the JS merge
 * of the table pages must not use locale-aware ordering, which would disagree
 * with SQL at page boundaries.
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
    compared = compareText(a.purgeAt, b.purgeAt);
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
  deletedAtCol: SQLWrapper,
  idCol: SQLWrapper,
) {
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
  deletedAtCol: SQLWrapper,
  idCol: SQLWrapper,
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
  if (cursor.value === null) {
    return reverse ? undefined : sql`false`;
  }
  return reverse
    ? registerBefore(deletedAtCol, direction, cursor.deletedAt, sameDeletedAt)
    : registerAfter(deletedAtCol, direction, cursor.deletedAt, sameDeletedAt);
}

type OperationBinRow = {
  id: string;
  kind: string;
  data: string;
  deletedAt: string | null;
  companyName: string | null;
};

function jobWorkBinItem(row: OperationBinRow): RecycleItem | null {
  if (!row.deletedAt) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.data);
  } catch {
    return null;
  }
  if (row.kind === "job_work") {
    const record = jobWorkRecordSchema.safeParse(parsed);
    if (!record.success) return null;
    const doc = record.data;
    const titleNo = doc.challanNo ?? NO_CHALLAN_LABEL;
    const kgText =
      doc.totalNetKg !== null ? ` · ${fmtKg(doc.totalNetKg)} kg` : "";
    return {
      entity: "job_work",
      id: row.id,
      title: `${titleNo} · ${doc.jobWorkerName}`,
      description: `${fmtDay(doc.date)}${kgText}`,
      companyName: row.companyName,
      deletedAt: row.deletedAt,
      purgeAt: new Date(
        Date.parse(row.deletedAt) + RECYCLE_RETENTION_MS,
      ).toISOString(),
    };
  }
  return null;
}

/** Reads only the listed kinds, so items and totals never cover others. */
export async function listRecycleBinPage(
  db: Database,
  entities: readonly RecycleEntity[],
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
  const listed = new Set(entities);
  const operationKinds = (["challan", "job_work"] as const).filter((kind) =>
    listed.has(kind),
  );

  const orderTitleExpr = sql<string>`concat(${orders.orderNo}, ' · ', coalesce(${parties.name}, ''))`;
  const orderTitleLower = sql<string>`lower(${orderTitleExpr})`;
  const orderDescExpr = sql<string>`concat(
    trim(concat(${orders.denier}, ' ', coalesce(${colors.name}, ''))),
    ' · ordered ',
    ${orders.date},
    ' ',
    date_format(${orders.date}, '%d/%m/%Y %d %b %Y')
  )`;
  const ordersBase = and(
    isNotNull(orders.deletedAt),
    gt(orders.deletedAt, cutoffIso),
    eq(orders.companyId, criteria.company),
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
    when ${operationRecords.kind} = 'challan' then concat(coalesce(json_unquote(json_extract(${operationRecords.data}, '$.challanNo')), ''), ' · ', coalesce(json_unquote(json_extract(${operationRecords.data}, '$.partyName')), ''))
    when ${operationRecords.kind} = 'job_work' then concat(coalesce(nullif(json_unquote(json_extract(${operationRecords.data}, '$.challanNo')), 'null'), 'No challan'), ' · ', coalesce(json_unquote(json_extract(${operationRecords.data}, '$.jobWorkerName')), ''))
  end`;
  const opTitleLower = sql<string>`lower(${opTitleExpr})`;
  const opNetKgExpr = sql`json_extract(${operationRecords.data}, '$.totalNetKg')`;
  const opDescExpr = sql<string>`concat(coalesce(json_unquote(json_extract(${operationRecords.data}, '$.date')), ''), ' ', coalesce(date_format(json_unquote(json_extract(${operationRecords.data}, '$.date')), '%d/%m/%Y %d %b %Y'), ''), ' · ', coalesce(${opNetKgExpr}, ''), ' kg')`;
  const opsBase = and(
    isNotNull(operationRecords.deletedAt),
    gt(operationRecords.deletedAt, cutoffIso),
    eq(operationRecords.companyId, criteria.company),
    inArray(operationRecords.kind, operationKinds),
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

  const recipeTitleExpr = sql<string>`concat(coalesce(${qualities.name}, ''), ' · ', coalesce(${colors.name}, ''))`;
  const recipeTitleLower = sql<string>`lower(${recipeTitleExpr})`;
  const recipeDescExpr = sql<string>`coalesce(nullif(${colorRecipes.note}, ''), 'No note')`;
  const recipesBase = and(
    isNotNull(colorRecipes.deletedAt),
    gt(colorRecipes.deletedAt, cutoffIso),
  );
  const recipesCriteria = and(
    criteria.deletedAfter
      ? gte(colorRecipes.deletedAt, criteria.deletedAfter)
      : undefined,
    criteria.deletedBefore
      ? lte(colorRecipes.deletedAt, criteria.deletedBefore)
      : undefined,
    criteria.deadline === "week"
      ? lte(colorRecipes.deletedAt, weekUpperIso)
      : undefined,
    ...words.map((word) => containsWord(word, recipeTitleExpr, recipeDescExpr)),
  );
  const recipesCursor = tableCursorCondition(
    criteria.sort,
    criteria.direction,
    cursor,
    recipeTitleLower,
    colorRecipes.deletedAt,
    colorRecipes.id,
  );

  const masterTables = {
    company: companies,
    party: parties,
    quality: qualities,
    color: colors,
    tare_item: tareItems,
  } as const;
  type MasterBinKind = keyof typeof masterTables;
  const masterBinKinds = (
    ["company", "party", "quality", "color", "tare_item"] as const
  ).filter((kind) => listed.has(kind));
  const masterDescription = (kind: MasterBinKind): SQL<string> => {
    switch (kind) {
      case "company":
        return sql<string>`coalesce(nullif(trim(${companies.address}), ''), 'No details filled in')`;
      case "party":
        return sql<string>`coalesce(nullif(trim(${parties.mobile}), ''), nullif(trim(${parties.gstin}), ''), 'No details filled in')`;
      case "quality":
        return sql<string>`'Master record'`;
      case "color":
        return sql<string>`'Master record'`;
      case "tare_item":
        return sql<string>`concat(coalesce(${tareItems.weightKg}, 0), ' kg · ', case when ${tareItems.appliesTo} = 'row' then 'Per row' else 'Per cone' end)`;
    }
  };
  const masterResultsPromise = Promise.all(
    masterBinKinds.map(async (kind) => {
      const table = masterTables[kind];
      const titleExpr = sql<string>`${table.name}`;
      const titleLower = sql<string>`lower(${titleExpr})`;
      const descExpr = masterDescription(kind);
      const descSelect = sql<string>`${descExpr}`.as("description");
      const base = and(
        isNotNull(table.deletedAt),
        gt(table.deletedAt, cutoffIso),
      );
      const masterCriteria = and(
        criteria.deletedAfter
          ? gte(table.deletedAt, criteria.deletedAfter)
          : undefined,
        criteria.deletedBefore
          ? lte(table.deletedAt, criteria.deletedBefore)
          : undefined,
        criteria.deadline === "week"
          ? lte(table.deletedAt, weekUpperIso)
          : undefined,
        ...words.map((word) => containsWord(word, titleExpr, descExpr)),
      );
      const masterCursor = tableCursorCondition(
        criteria.sort,
        criteria.direction,
        cursor,
        titleLower,
        table.deletedAt,
        table.id,
      );
      const counts = db
        .select({
          total: sql<number>`count(*)`.mapWith(Number).as("total"),
          count:
            sql<number>`count(case when ${masterCriteria ?? sql`1 = 1`} then 1 end)`
              .mapWith(Number)
              .as("count"),
        })
        .from(table)
        .where(base)
        .as("counts");
      const page = db
        .select({
          id: table.id,
          name: table.name,
          description: descSelect,
          deletedAt: table.deletedAt,
        })
        .from(table)
        .where(and(base, masterCriteria, masterCursor))
        .orderBy(
          ...tableOrder(
            criteria.sort,
            criteria.direction,
            reverse,
            titleLower,
            table.deletedAt,
            table.id,
          ),
        )
        .limit(REGISTER_BATCH + 1)
        .as("page");
      const combined = await db
        .select({
          total: counts.total,
          count: counts.count,
          id: page.id,
          name: page.name,
          description: page.description,
          deletedAt: page.deletedAt,
        })
        .from(counts)
        .leftJoin(page, sql`true`);
      const rows = combined.flatMap((row) =>
        row.id === null
          ? []
          : [
              {
                id: row.id,
                name: row.name!,
                description: row.description,
                deletedAt: row.deletedAt,
              },
            ],
      );
      const countsRows = combined[0]
        ? [{ total: combined[0].total, count: combined[0].count }]
        : [{ total: 0, count: 0 }];
      return { kind, rows, counts: countsRows };
    }),
  );

  const orderCountsQuery = db
    .select({
      total: sql<number>`count(*)`.mapWith(Number).as("total"),
      count:
        sql<number>`count(case when ${ordersCriteria ?? sql`1 = 1`} then 1 end)`
          .mapWith(Number)
          .as("count"),
    })
    .from(orders)
    .innerJoin(parties, eq(parties.id, orders.partyId))
    .leftJoin(colors, eq(colors.id, orders.colorId))
    .where(ordersBase)
    .as("counts");
  const orderPageQuery = db
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      denier: orders.denier,
      colorName: sql<string | null>`${colors.name}`.as("color_name"),
      partyName: sql<string>`${parties.name}`.as("party_name"),
      date: orders.date,
      deletedAt: orders.deletedAt,
      companyName: sql<string>`${companies.name}`.as("company_name"),
    })
    .from(orders)
    .innerJoin(parties, eq(parties.id, orders.partyId))
    .leftJoin(colors, eq(colors.id, orders.colorId))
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
    .limit(REGISTER_BATCH + 1)
    .as("page");
  const orderCombinedQuery = db
    .select({
      total: orderCountsQuery.total,
      count: orderCountsQuery.count,
      id: orderPageQuery.id,
      orderNo: orderPageQuery.orderNo,
      denier: orderPageQuery.denier,
      colorName: orderPageQuery.colorName,
      partyName: orderPageQuery.partyName,
      date: orderPageQuery.date,
      deletedAt: orderPageQuery.deletedAt,
      companyName: orderPageQuery.companyName,
    })
    .from(orderCountsQuery)
    .leftJoin(orderPageQuery, sql`true`);

  const opCountsQuery = db
    .select({
      total: sql<number>`count(*)`.mapWith(Number).as("total"),
      count:
        sql<number>`count(case when ${opsCriteria ?? sql`1 = 1`} then 1 end)`
          .mapWith(Number)
          .as("count"),
    })
    .from(operationRecords)
    .where(opsBase)
    .as("counts");
  const opPageQuery = db
    .select({
      id: operationRecords.id,
      kind: operationRecords.kind,
      data: operationRecords.data,
      deletedAt: operationRecords.deletedAt,
      companyName: sql<string>`${companies.name}`.as("company_name"),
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
    .limit(REGISTER_BATCH + 1)
    .as("page");
  const opCombinedQuery = db
    .select({
      total: opCountsQuery.total,
      count: opCountsQuery.count,
      id: opPageQuery.id,
      kind: opPageQuery.kind,
      data: opPageQuery.data,
      deletedAt: opPageQuery.deletedAt,
      companyName: opPageQuery.companyName,
    })
    .from(opCountsQuery)
    .leftJoin(opPageQuery, sql`true`);

  const recipeCountsQuery = db
    .select({
      total: sql<number>`count(*)`.mapWith(Number).as("total"),
      count:
        sql<number>`count(case when ${recipesCriteria ?? sql`1 = 1`} then 1 end)`
          .mapWith(Number)
          .as("count"),
    })
    .from(colorRecipes)
    .leftJoin(qualities, eq(qualities.id, colorRecipes.qualityId))
    .leftJoin(colors, eq(colors.id, colorRecipes.colorId))
    .where(recipesBase)
    .as("counts");
  const recipePageQuery = db
    .select({
      id: colorRecipes.id,
      denier: sql<string>`${qualities.name}`.as("denier"),
      colorName: sql<string>`${colors.name}`.as("color_name"),
      note: colorRecipes.note,
      swatchHex: colorRecipes.swatchHex,
      deletedAt: colorRecipes.deletedAt,
    })
    .from(colorRecipes)
    .leftJoin(qualities, eq(qualities.id, colorRecipes.qualityId))
    .leftJoin(colors, eq(colors.id, colorRecipes.colorId))
    .where(and(recipesBase, recipesCriteria, recipesCursor))
    .orderBy(
      ...tableOrder(
        criteria.sort,
        criteria.direction,
        reverse,
        recipeTitleLower,
        colorRecipes.deletedAt,
        colorRecipes.id,
      ),
    )
    .limit(REGISTER_BATCH + 1)
    .as("page");
  const recipeCombinedQuery = db
    .select({
      total: recipeCountsQuery.total,
      count: recipeCountsQuery.count,
      id: recipePageQuery.id,
      denier: recipePageQuery.denier,
      colorName: recipePageQuery.colorName,
      note: recipePageQuery.note,
      swatchHex: recipePageQuery.swatchHex,
      deletedAt: recipePageQuery.deletedAt,
    })
    .from(recipeCountsQuery)
    .leftJoin(recipePageQuery, sql`true`);

  // A query runs only when awaited, so an unlisted table is never read.
  const [orderCombined, opCombined, recipeCombined, masterResults] =
    await Promise.all([
      listed.has("order") ? orderCombinedQuery : [],
      operationKinds.length ? opCombinedQuery : [],
      listed.has("color_recipe") ? recipeCombinedQuery : [],
      masterResultsPromise,
    ]);

  const orderRows = orderCombined.flatMap((row) =>
    row.id === null ||
    row.orderNo === null ||
    row.denier === null ||
    row.partyName === null ||
    row.date === null
      ? []
      : [
          {
            id: row.id,
            orderNo: row.orderNo,
            denier: row.denier,
            colorName: row.colorName ?? null,
            partyName: row.partyName,
            date: row.date,
            deletedAt: row.deletedAt,
            companyName: row.companyName,
          },
        ],
  );
  const orderCounts = orderCombined[0]
    ? [{ total: orderCombined[0].total, count: orderCombined[0].count }]
    : [{ total: 0, count: 0 }];
  const opRows = opCombined.flatMap((row) =>
    row.id === null
      ? []
      : [
          {
            id: row.id,
            kind: row.kind!,
            data: row.data!,
            deletedAt: row.deletedAt,
            companyName: row.companyName,
          },
        ],
  );
  const opCounts = opCombined[0]
    ? [{ total: opCombined[0].total, count: opCombined[0].count }]
    : [{ total: 0, count: 0 }];
  const recipeRows = recipeCombined.flatMap((row) =>
    row.id === null
      ? []
      : [
          {
            id: row.id,
            denier: row.denier!,
            colorName: row.colorName,
            note: row.note,
            swatchHex: row.swatchHex,
            deletedAt: row.deletedAt,
          },
        ],
  );
  const recipeCounts = recipeCombined[0]
    ? [{ total: recipeCombined[0].total, count: recipeCombined[0].count }]
    : [{ total: 0, count: 0 }];

  const candidates: RecycleItem[] = [];
  for (const row of orderRows) {
    if (!row.deletedAt) continue;
    const yarn = [row.denier, row.colorName].filter(Boolean).join(" ");
    candidates.push({
      entity: "order",
      id: row.id,
      title: `${row.orderNo} · ${row.partyName}`,
      description: `${yarn} · ordered ${fmtDay(row.date)}`,
      companyName: row.companyName,
      deletedAt: row.deletedAt,
      purgeAt: toIso(
        new Date(Date.parse(row.deletedAt) + RECYCLE_RETENTION_MS),
      ),
    });
  }
  for (const row of opRows) {
    const item =
      row.kind === "job_work" ? jobWorkBinItem(row) : operationBinItem(row);
    if (item) candidates.push(item);
  }
  for (const row of recipeRows) {
    if (!row.deletedAt) continue;
    candidates.push({
      entity: "color_recipe",
      id: row.id,
      title: `${row.denier} · ${row.colorName ?? ""}`,
      description: row.note || "No note",
      companyName: null,
      deletedAt: row.deletedAt,
      swatchHex: row.swatchHex ?? null,
      purgeAt: toIso(
        new Date(Date.parse(row.deletedAt) + RECYCLE_RETENTION_MS),
      ),
    });
  }
  for (const result of masterResults) {
    for (const row of result.rows) {
      if (!row.deletedAt) continue;
      candidates.push({
        entity: result.kind,
        id: row.id,
        title: row.name,
        description:
          result.kind === "party" && row.description
            ? formatPhone(row.description)
            : (row.description ?? "No details filled in"),
        companyName: null,
        deletedAt: row.deletedAt,
        purgeAt: toIso(
          new Date(Date.parse(row.deletedAt) + RECYCLE_RETENTION_MS),
        ),
      });
    }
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
  const cursorValue = (item: RecycleItem): string | undefined => {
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
    (orderCounts[0]?.[key] ?? 0) +
    (opCounts[0]?.[key] ?? 0) +
    (recipeCounts[0]?.[key] ?? 0) +
    masterResults.reduce(
      (total, result) => total + (result.counts[0]?.[key] ?? 0),
      0,
    );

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
