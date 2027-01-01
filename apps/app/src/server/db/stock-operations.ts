import {
  index,
  longtext,
  mysqlTable,
  primaryKey,
  varchar,
} from "drizzle-orm/mysql-core";

export const stockOperations = mysqlTable(
  "stock_operations",
  {
    userId: varchar("user_id", { length: 36 }).notNull(),
    id: varchar("id", { length: 36 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    expiresAt: varchar("expires_at", { length: 24 }).notNull(),
    scope: varchar("scope", { length: 64 }).notNull(),
    requestHash: varchar("request_hash", { length: 64 }).notNull(),
    result: longtext("result").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.id] }),
    index("idx_stock_operations_expiry").on(t.expiresAt, t.userId, t.id),
  ],
);
