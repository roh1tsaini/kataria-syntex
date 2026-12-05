import { asc, desc, or, sql } from "drizzle-orm";
import type { DyeSuggestion } from "@kataria-syntex/shared/dye-catalog";
import { dyeCatalog } from "../db/dye-catalog";
import type { Database, Db } from "../lib/db";
import { dyeMatchKey, mergeDyeSuggestions } from "./dye-names";

export type DyeCatalogEntry = DyeSuggestion & {
  key: string;
  sourceUrl: string;
};

const WRITE_BATCH_SIZE = 250;
const SUGGESTION_LIMIT = 40;

export async function upsertDyeCatalog(
  db: Database,
  entries: readonly DyeCatalogEntry[],
  seenAt: string,
): Promise<void> {
  if (entries.length === 0) return;
  await db.transaction(async (tx) => {
    // Reuse the compiled insert across full batches to keep the cron's CPU
    // cost bounded. The statement remains bound to this transaction.
    const prepareBatch = (size: number) =>
      tx
        .insert(dyeCatalog)
        .values(
          Array.from({ length: size }, (_, index) => ({
            key: sql.placeholder(`key${index}`),
            name: sql.placeholder(`name${index}`),
            shade: sql.placeholder(`shade${index}`),
            matchKey: sql.placeholder(`matchKey${index}`),
            sourceUrl: sql.placeholder(`sourceUrl${index}`),
            firstSeenAt: seenAt,
            lastSeenAt: seenAt,
          })),
        )
        .onDuplicateKeyUpdate({
          set: {
            lastSeenAt: sql`GREATEST(${dyeCatalog.lastSeenAt}, VALUES(last_seen_at))`,
            matchKey: sql`VALUES(match_key)`,
          },
        })
        .prepare();
    const fullBatch =
      entries.length >= WRITE_BATCH_SIZE
        ? prepareBatch(WRITE_BATCH_SIZE)
        : null;

    for (let offset = 0; offset < entries.length; offset += WRITE_BATCH_SIZE) {
      const batch = entries.slice(offset, offset + WRITE_BATCH_SIZE);
      const values: Record<string, string> = {};
      batch.forEach((entry, index) => {
        values[`key${index}`] = entry.key;
        values[`name${index}`] = entry.name;
        values[`shade${index}`] = entry.shade;
        values[`matchKey${index}`] = dyeMatchKey(entry.name);
        values[`sourceUrl${index}`] = entry.sourceUrl;
      });
      const statement =
        batch.length === WRITE_BATCH_SIZE && fullBatch
          ? fullBatch
          : prepareBatch(batch.length);
      await statement.execute(values);
    }
  });
}

/**
 * Saved catalog names and the supplier reference that match a typed name,
 * code, shop short form or misspelling.
 */
export async function listDyeSuggestions(db: Db, query: string) {
  const key = dyeMatchKey(query);
  const rows = await db
    .select({ name: dyeCatalog.name, shade: dyeCatalog.shade })
    .from(dyeCatalog)
    .where(
      query
        ? or(
            key ? sql`INSTR(${dyeCatalog.matchKey}, ${key}) > 0` : undefined,
            sql`INSTR(LOWER(${dyeCatalog.name}), LOWER(${query})) > 0`,
            sql`INSTR(LOWER(${dyeCatalog.shade}), LOWER(${query})) > 0`,
          )
        : undefined,
    )
    .orderBy(
      // An exact shop-form match must survive the limit.
      desc(sql`${dyeCatalog.matchKey} = ${key}`),
      asc(dyeCatalog.name),
      asc(dyeCatalog.shade),
      asc(dyeCatalog.id),
    )
    .limit(SUGGESTION_LIMIT);
  return mergeDyeSuggestions(rows, query, SUGGESTION_LIMIT);
}
