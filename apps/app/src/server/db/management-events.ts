import { index, mysqlTable, varchar } from "drizzle-orm/mysql-core";

/** Identity and action metadata only; credential values and request bodies never belong here. */
export const managementEvents = mysqlTable(
  "management_events",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    actorId: varchar("actor_id", { length: 36 }).notNull(),
    action: varchar("action", { length: 32 }).notNull(),
    subjectId: varchar("subject_id", { length: 36 }).notNull(),
    at: varchar("at", { length: 24 }).notNull(),
  },
  (table) => [index("idx_management_events_at").on(table.at, table.id)],
);
