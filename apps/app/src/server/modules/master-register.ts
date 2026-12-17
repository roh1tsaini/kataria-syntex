import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import {
  SHADE_SYSTEM_LABELS,
  TARE_TYPE_LABELS,
  TUBE_MATERIAL_LABELS,
  qualityQueryWords,
} from "@kataria-syntex/shared/master-normalize";
import { colorMasterInputSchema } from "@kataria-syntex/shared/masters";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type {
  MasterRegisterCriteria,
  MasterRegisterCursor,
} from "@kataria-syntex/shared/register-page";
import { parseTags } from "../lib/tags";
import {
  colors,
  companies,
  jobWorkers,
  locations,
  parties,
  qualities,
  tareItems,
} from "../db/schema";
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
import { listMasters, listPartyMasters } from "./masters";

const tables = {
  company: companies,
  party: parties,
  quality: qualities,
  color: colors,
  tare_item: tareItems,
};

function searchWord(db: Database, kind: MasterKind, word: string) {
  switch (kind) {
    case "company":
      return containsWord(
        word,
        companies.name,
        companies.address,
        companies.gstin,
        companies.pan,
        companies.mobile,
        companies.phones,
        companies.email,
        companies.website,
      );
    case "quality":
      // "2-40", "40s" and "300D" find "2/40", "40/1" and "300 LICHI".
      return or(
        ...qualityQueryWords(word).map((spelling) =>
          containsWord(
            spelling,
            qualities.name,
            qualities.qualityName,
            qualities.hsnCode,
            qualities.tubeColor,
            qualities.aliases,
          ),
        ),
      );
    case "party":
      return or(
        containsWord(
          word,
          parties.name,
          parties.address,
          parties.gstin,
          parties.mobile,
          parties.tags,
          parties.shortCode,
          parties.city,
          parties.state,
          parties.bookingStation,
          parties.godownAddress,
          sql`case when ${parties.printNameOnDocument} = 0 then 'name not printed' end`,
        ),
        exists(
          db
            .select({ id: locations.id })
            .from(locations)
            .where(
              and(
                eq(locations.partyId, parties.id),
                containsWord(word, locations.name, locations.address),
              ),
            ),
        ),
        exists(
          db
            .select({ id: jobWorkers.partyId })
            .from(jobWorkers)
            .where(
              and(
                eq(jobWorkers.partyId, parties.id),
                containsWord(
                  word,
                  sql`concat(${jobWorkers.capacityCones}, ' cones per dye batch')`,
                ),
              ),
            ),
        ),
      );
    case "color":
      return or(
        containsWord(
          word,
          colors.name,
          colors.code,
          colors.notes,
          colors.aliases,
          // The shade as written either way: "COFFEE-1006" or "1006 COFFEE".
          sql`concat(${colors.name}, '-', coalesce(${colors.code}, ''))`,
          sql`concat(coalesce(${colors.code}, ''), ' ', ${colors.name})`,
          sql`concat(${colors.name}, ' ', coalesce(${colors.code}, ''))`,
          sql`case when ${colors.isDark} = 1 then 'dark color' end`,
          sql`case ${colors.shadeSystem}
            when 'raj_card' then ${SHADE_SYSTEM_LABELS.raj_card}
            when 'block_code' then ${SHADE_SYSTEM_LABELS.block_code}
            when 'lab_dip' then ${SHADE_SYSTEM_LABELS.lab_dip}
            else ${SHADE_SYSTEM_LABELS.customer_name}
          end`,
          sql`json_extract(${colors.recipes}, '$[*].yarnName', '$[*].yarnType', '$[*].labDipRef')`,
        ),
        exists(
          db
            .select({ id: parties.id })
            .from(parties)
            .where(
              and(
                eq(parties.id, colors.partyId),
                containsWord(word, parties.name),
              ),
            ),
        ),
      );
    case "tare_item":
      return containsWord(
        word,
        tareItems.name,
        tareItems.type,
        tareItems.material,
        sql`case ${tareItems.type}
          when 'tube' then ${TARE_TYPE_LABELS.tube}
          when 'box' then ${TARE_TYPE_LABELS.box}
          else ${TARE_TYPE_LABELS.bag}
        end`,
        sql`case ${tareItems.material}
          when 'paper' then ${TUBE_MATERIAL_LABELS.paper}
          when 'pvc' then ${TUBE_MATERIAL_LABELS.pvc}
        end`,
        sql`case when ${tareItems.active} = 1 then 'active' else 'inactive' end`,
        sql`coalesce(concat(${tareItems.grams} / 1000, ' kg per piece'), 'weight not filled in')`,
      );
  }
}

export async function masterRegister(
  db: Database,
  kind: MasterKind,
  criteria: MasterRegisterCriteria,
  scope: string,
  cursor?: MasterRegisterCursor,
) {
  const table = tables[kind];
  const name = sql<string>`lower(${table.name})`;
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const matching = and(
    ...registerWords(criteria.q).map((word) => searchWord(db, kind, word)),
  );
  const [rows, counts] = await Promise.all([
    db
      .select({ id: table.id, name: name.as("register_name") })
      .from(table)
      .where(
        and(
          isNull(table.deletedAt),
          matching,
          cursor
            ? reverse
              ? registerBefore(
                  name,
                  criteria.direction,
                  cursor.name,
                  lt(table.id, cursor.id),
                )
              : registerAfter(
                  name,
                  criteria.direction,
                  cursor.name,
                  gt(table.id, cursor.id),
                )
            : undefined,
        ),
      )
      .orderBy(
        ...(reverse
          ? [
              ...registerOrder(name, oppositeDirection(criteria.direction)),
              desc(table.id),
            ]
          : [...registerOrder(name, criteria.direction), asc(table.id)]),
      )
      .limit(REGISTER_BATCH + 1),
    db
      .select({
        total: count(),
        count: matching
          ? sql<number>`count(case when ${matching} then 1 end)`.mapWith(Number)
          : count(),
      })
      .from(table)
      .where(isNull(table.deletedAt)),
  ]);
  const hasMore = rows.length > REGISTER_BATCH;
  const page = reverse
    ? rows.slice(0, REGISTER_BATCH).reverse()
    : rows.slice(0, REGISTER_BATCH);
  const ids = page.map((row) => row.id);
  const recipeCounts: Record<string, number> = {};
  let records: MasterRecord[] = [];
  if (ids.length && kind === "color") {
    const colorsPage = await db
      .select({
        id: colors.id,
        name: colors.name,
        partyId: colors.partyId,
        code: colors.code,
        notes: colors.notes,
        isDark: colors.isDark,
        shadeSystem: colors.shadeSystem,
        depth: colors.depth,
        defaultQualityId: colors.defaultQualityId,
        aliases: colors.aliases,
        recipeCount: sql<number>`json_length(${colors.recipes})`.mapWith(
          Number,
        ),
      })
      .from(colors)
      .where(and(inArray(colors.id, ids), isNull(colors.deletedAt)));
    records = colorsPage.map(({ recipeCount, id, ...row }) => {
      recipeCounts[id] = recipeCount;
      return {
        id,
        ...colorMasterInputSchema.parse({
          ...row,
          kind,
          code: row.code ?? "",
          notes: row.notes ?? "",
          isDark: Boolean(row.isDark),
          aliases: parseTags(row.aliases ?? "[]"),
          recipes: [],
        }),
      };
    });
  } else if (ids.length) {
    records =
      kind === "party"
        ? await listPartyMasters(db, ids)
        : await listMasters(db, kind, ids);
  }
  const byId = new Map(records.map((record) => [record.id, record]));
  const first = page[0];
  const last = page.at(-1);
  return {
    records: page.flatMap(({ id }) => {
      const record = byId.get(id);
      return record ? [record] : [];
    }),
    recipeCounts,
    ...(counts[0] ?? { count: 0, total: 0 }),
    nextCursor:
      (reverse ? Boolean(last) : hasMore && Boolean(last)) && last
        ? { ...last, scope }
        : null,
    prevCursor:
      (reverse
        ? hasMore && Boolean(first)
        : Boolean(cursor) && Boolean(first)) && first
        ? { ...first, scope, edge: "prev" as const }
        : null,
  };
}
