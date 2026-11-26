import {
  int,
  mysqlTable,
  uniqueIndex,
  varbinary,
  varchar,
} from "drizzle-orm/mysql-core";

export const dyeCatalog = mysqlTable(
  "dye_catalog",
  {
    id: int("id").autoincrement().primaryKey(),
    key: varbinary("catalog_key", { length: 544 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    shade: varchar("shade", { length: 32 }).notNull(),
    // Comparable shop form of the name (see `dyeMatchKey`), so short and
    // misspelt names find the dye. Rows fill it on their next catalog check.
    matchKey: varchar("match_key", { length: 160 }).notNull().default(""),
    sourceUrl: varchar("source_url", { length: 512 }).notNull(),
    firstSeenAt: varchar("first_seen_at", { length: 24 }).notNull(),
    lastSeenAt: varchar("last_seen_at", { length: 24 }).notNull(),
  },
  (table) => [uniqueIndex("idx_dye_catalog_key").on(table.key)],
);
