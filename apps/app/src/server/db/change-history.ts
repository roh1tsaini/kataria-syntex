import { index, mysqlTable, text, varchar } from "drizzle-orm/mysql-core";

/**
 * Who changed what, kept for 90 days. Holds only the changed fields: it is not
 * a version of the record. Codes and tokens never belong here.
 */
export const changeHistory = mysqlTable(
  "change_history",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    at: varchar("at", { length: 24 }).notNull(),
    // A user id, or `telegram:<id>` for a change made from Telegram.
    actorId: varchar("actor_id", { length: 36 }).notNull(),
    actorName: varchar("actor_name", { length: 120 }).notNull(),
    area: varchar("area", { length: 16 }).notNull(),
    action: varchar("action", { length: 10 }).notNull(),
    entityId: varchar("entity_id", { length: 36 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    // Null for records shared by all firms.
    companyId: varchar("company_id", { length: 36 }),
    // HistoryChange[] as JSON.
    changes: text("changes").notNull(),
  },
  (table) => [
    index("idx_change_history_at").on(table.at, table.id),
    index("idx_change_history_area").on(table.area, table.at, table.id),
  ],
);
