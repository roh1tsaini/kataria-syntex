import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import { phoneSearchTerm } from "@kataria-syntex/shared/phone";
import type {
  MasterRegisterCriteria,
  MasterRegisterCursor,
} from "@kataria-syntex/shared/register-page";
import {
  colors,
  companies,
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
        companies.phones,
        companies.email,
        companies.website,
      );
    case "quality":
      return containsWord(word, qualities.name);
    case "party":
      return or(
        containsWord(word, parties.name, parties.gstin, parties.mobile),
        exists(
          db
            .select({ id: locations.id })
            .from(locations)
            .where(
              and(
                eq(locations.partyId, parties.id),
                containsWord(word, locations.address),
              ),
            ),
        ),
      );
    case "color":
      return containsWord(word, colors.name);
    case "tare_item":
      return containsWord(
        word,
        tareItems.name,
        sql`concat(coalesce(${tareItems.weightKg}, 0), ' kg')`,
        sql`case when ${tareItems.appliesTo} = 'row' then 'Per row' else 'Per cone' end`,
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
  const phoneTerm =
    kind === "company" || kind === "party"
      ? phoneSearchTerm(criteria.q ?? "")
      : null;
  const wordMatching = and(
    ...registerWords(criteria.q).map((word) => searchWord(db, kind, word)),
  );
  const matching =
    phoneTerm && kind === "company"
      ? or(
          containsWord(
            phoneTerm,
            sql`replace(replace(${companies.phones}, '-', ''), ' ', '')`,
          ),
          wordMatching,
        )
      : phoneTerm && kind === "party"
        ? or(
            containsWord(
              phoneTerm,
              sql`replace(replace(${parties.mobile}, '-', ''), ' ', '')`,
            ),
            wordMatching,
          )
        : wordMatching;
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
  let records: MasterRecord[] = [];
  if (ids.length) {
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
