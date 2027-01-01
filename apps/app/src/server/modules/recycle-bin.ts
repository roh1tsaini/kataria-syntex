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
import type { MySqlTable } from "drizzle-orm/mysql-core";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import { challanRecordSchema } from "@kataria-syntex/shared/challan";
import { fmtDay } from "@kataria-syntex/shared/format";
import { jobWorkRecordSchema } from "@kataria-syntex/shared/job-work-flow";
import { formatPhone } from "@kataria-syntex/shared/phone";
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
import { toIso } from "../lib/datetime";
import type { Database } from "../lib/db";
import {
  containsWord,
  oppositeDirection,
  REGISTER_BATCH,
  registerAfter,
  registerWords,
} from "../lib/register-read";
import {
  binItem,
  challanBinItem,
  jobWorkBinItem,
  recycleBinPage,
} from "./recycle-bin-rules";

const RECYCLE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

type RecycleEntity = (typeof RECYCLE_BIN_ENTITIES)[number];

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

type BinRow = {
  id: string;
  deletedAt: string;
  companyName: string | null;
  kind: string | null;
  title: string | null;
  text: string | null;
  day: string | null;
  swatchHex: string | null;
};

/** One table of the bin: what is searched, shown and made of each row. */
type BinSource = {
  table: MySqlTable & { id: SQLWrapper; deletedAt: SQLWrapper };
  joins?: readonly [table: MySqlTable, on: SQL][];
  /** Keeps a firm's own records to that firm. */
  where?: SQL;
  title: SQL;
  /** The words under the title, as a search reads them. */
  searched: SQL;
  show?: Partial<Record<Exclude<keyof BinRow, "id" | "deletedAt">, SQLWrapper>>;
  item: (row: BinRow) => RecycleItem | null;
};

/** Every source answers these columns; the ones it lacks are null. */
function binColumns({ table, title, show }: BinSource) {
  const column = (value: SQLWrapper | undefined, name: string) =>
    sql<string | null>`${value ?? sql`null`}`.as(name);
  return {
    id: sql<string>`${table.id}`.as("id"),
    deletedAt: sql<string>`${table.deletedAt}`.as("deleted_at"),
    companyName: column(show?.companyName, "company_name"),
    kind: column(show?.kind, "kind"),
    title: column(title, "title"),
    text: column(show?.text, "text"),
    day: column(show?.day, "day"),
    swatchHex: column(show?.swatchHex, "swatch_hex"),
  };
}

const field = (path: string) =>
  sql`json_unquote(json_extract(${operationRecords.data}, ${sql.raw(`'${path}'`)}))`;
/** A day as it is typed or read: 2026-04-01, 01/04/2026 or 01 Apr 2026. */
const searchableDay = (day: SQLWrapper) =>
  sql`concat(coalesce(${day}, ''), ' ', coalesce(date_format(${day}, '%d/%m/%Y %d %b %Y'), ''))`;

function operationItem(row: BinRow): RecycleItem | null {
  let data: unknown;
  try {
    data = JSON.parse(row.text ?? "");
  } catch {
    // An unreadable record never blocks the list.
    return null;
  }
  if (row.kind === "job_work") {
    const record = jobWorkRecordSchema.safeParse(data);
    return record.success ? jobWorkBinItem(row, record.data) : null;
  }
  const record = challanRecordSchema.safeParse(data);
  return record.success ? challanBinItem(row, record.data) : null;
}

const MASTER_SOURCES = [
  {
    entity: "company",
    table: companies,
    text: sql`coalesce(nullif(trim(${companies.address}), ''), 'No details filled in')`,
  },
  {
    entity: "party",
    table: parties,
    text: sql`coalesce(nullif(trim(${parties.mobile}), ''), nullif(trim(${parties.gstin}), ''), 'No details filled in')`,
  },
  { entity: "quality", table: qualities, text: sql`'Master record'` },
  { entity: "color", table: colors, text: sql`'Master record'` },
  {
    entity: "tare_item",
    table: tareItems,
    text: sql`concat(coalesce(${tareItems.weightKg}, 0), ' kg · ', case when ${tareItems.appliesTo} = 'row' then 'Per row' else 'Per cone' end)`,
  },
] as const;

/** The tables that hold the listed kinds; the others are never read. */
function binSources(
  entities: readonly RecycleEntity[],
  company: string,
): BinSource[] {
  const listed = new Set(entities);
  const sources: BinSource[] = [];
  if (listed.has("order")) {
    const yarn = sql`trim(concat(${orders.denier}, ' ', coalesce(${colors.name}, '')))`;
    sources.push({
      table: orders,
      joins: [
        [parties, eq(parties.id, orders.partyId)],
        [colors, eq(colors.id, orders.colorId)],
        [companies, eq(companies.id, orders.companyId)],
      ],
      where: eq(orders.companyId, company),
      title: sql`concat(${orders.orderNo}, ' · ', coalesce(${parties.name}, ''))`,
      searched: sql`concat(${yarn}, ' · ordered ', ${searchableDay(orders.date)})`,
      show: { text: yarn, day: orders.date, companyName: companies.name },
      item: (row) =>
        binItem(
          "order",
          row,
          row.title ?? "",
          `${row.text} · ordered ${fmtDay(row.day ?? "")}`,
        ),
    });
  }
  const kinds = (["challan", "job_work"] as const).filter((kind) =>
    listed.has(kind),
  );
  if (kinds.length)
    sources.push({
      table: operationRecords,
      joins: [[companies, eq(companies.id, operationRecords.companyId)]],
      where: and(
        eq(operationRecords.companyId, company),
        inArray(operationRecords.kind, kinds),
      ),
      title: sql`concat(coalesce(nullif(${field("$.challanNo")}, 'null'), 'No challan'), ' · ', coalesce(${field("$.partyName")}, ${field("$.jobWorkerName")}, ''))`,
      searched: sql`concat(${searchableDay(operationRecords.date)}, ' · ', coalesce(${field("$.totalNetKg")}, ''), ' kg')`,
      show: {
        kind: operationRecords.kind,
        text: operationRecords.data,
        companyName: companies.name,
      },
      item: operationItem,
    });
  if (listed.has("color_recipe"))
    sources.push({
      table: colorRecipes,
      joins: [
        [qualities, eq(qualities.id, colorRecipes.qualityId)],
        [colors, eq(colors.id, colorRecipes.colorId)],
      ],
      title: sql`concat(coalesce(${qualities.name}, ''), ' · ', coalesce(${colors.name}, ''))`,
      searched: sql`coalesce(nullif(${colorRecipes.note}, ''), 'No note')`,
      show: { text: colorRecipes.note, swatchHex: colorRecipes.swatchHex },
      item: (row) => ({
        ...binItem("color_recipe", row, row.title ?? "", row.text || "No note"),
        swatchHex: row.swatchHex,
      }),
    });
  for (const { entity, table, text } of MASTER_SOURCES)
    if (listed.has(entity))
      sources.push({
        table,
        title: sql`${table.name}`,
        searched: text,
        show: { text },
        item: (row) =>
          binItem(
            entity,
            row,
            row.title ?? "",
            entity === "party" ? formatPhone(row.text ?? "") : (row.text ?? ""),
          ),
      });
  return sources;
}

/** One trip for a table: how many rows it has and matches, and its page. */
async function readBinTable(
  db: Database,
  source: BinSource,
  criteria: RecycleBinCriteria,
  words: readonly string[],
  cursor: RecycleBinCursor | undefined,
  now: number,
): Promise<{ total: number; count: number; items: RecycleItem[] }> {
  const { table, title } = source;
  const { id, deletedAt } = table;
  const since = (age: number) => toIso(new Date(now - age));
  const all = and(
    isNotNull(deletedAt),
    gt(deletedAt, since(RECYCLE_RETENTION_MS)),
    source.where,
  );
  const matching = and(
    sql`true`,
    criteria.deletedAfter ? gte(deletedAt, criteria.deletedAfter) : undefined,
    criteria.deletedBefore ? lte(deletedAt, criteria.deletedBefore) : undefined,
    criteria.deadline === "week"
      ? lte(deletedAt, since(RECYCLE_RETENTION_MS - RECYCLE_WEEK_MS))
      : undefined,
    ...words.map((word) => containsWord(word, title, source.searched)),
  );

  // Newest first within the same title, then by id. Going back a page turns
  // the whole order round.
  const reverse = cursor?.edge === "prev";
  const turned = (direction: "asc" | "desc") =>
    reverse ? oppositeDirection(direction) : direction;
  const way = (direction: "asc" | "desc") =>
    turned(direction) === "asc" ? asc : desc;
  const byTitle = criteria.sort === "title";
  const sortField = byTitle ? sql`lower(${title})` : deletedAt;
  const past = (() => {
    if (!cursor) return undefined;
    const laterId = (reverse ? lt : gt)(id, cursor.id);
    return registerAfter(
      sortField,
      turned(criteria.direction),
      byTitle ? (cursor.value ?? "").toLowerCase() : cursor.deletedAt,
      byTitle
        ? or(
            (reverse ? gt : lt)(deletedAt, cursor.deletedAt),
            and(eq(deletedAt, cursor.deletedAt), laterId),
          )
        : laterId,
    );
  })();

  const countQuery = db
    .select({
      total: sql<number>`count(*)`.mapWith(Number).as("total"),
      count: sql<number>`count(case when ${matching} then 1 end)`
        .mapWith(Number)
        .as("count"),
    })
    .from(table)
    .$dynamic();
  const pageQuery = db.select(binColumns(source)).from(table).$dynamic();
  for (const [joined, on] of source.joins ?? []) {
    countQuery.leftJoin(joined, on);
    pageQuery.leftJoin(joined, on);
  }
  const counts = countQuery.where(all).as("counts");
  const page = pageQuery
    .where(and(all, matching, past))
    .orderBy(
      way(criteria.direction)(sortField),
      ...(byTitle ? [way("desc")(deletedAt)] : []),
      way("asc")(id),
    )
    .limit(REGISTER_BATCH + 1)
    .as("page");
  const rows = await db
    .select()
    .from(counts)
    .leftJoin(page, sql`true`);
  return {
    total: rows[0]?.counts.total ?? 0,
    count: rows[0]?.counts.count ?? 0,
    items: rows.flatMap((row) =>
      row.page?.id ? (source.item(row.page) ?? []) : [],
    ),
  };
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
  const words = registerWords(criteria.q);
  const tables = await Promise.all(
    binSources(entities, criteria.company).map((source) =>
      readBinTable(db, source, criteria, words, cursor, now.getTime()),
    ),
  );
  const sum = (key: "count" | "total") =>
    tables.reduce((total, table) => total + table[key], 0);
  return recycleBinPage(
    tables.flatMap((table) => table.items),
    { count: sum("count"), total: sum("total") },
    criteria,
    scope,
    cursor,
  );
}
