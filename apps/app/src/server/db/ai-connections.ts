import { mysqlTable, text, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/**
 * One AI app a manager let in (spec.md, AI connections). Every secret is kept
 * only as a hash: the one-time code, the sign-in grant and both tokens.
 */
export const aiConnections = mysqlTable(
  "ai_connections",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    /** What the manager called it, shown as `AI · <name>` on its changes. */
    name: varchar("name", { length: 60 }).notNull(),
    createdBy: varchar("created_by", { length: 120 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    /** Paused by a manager; its tokens stay but open nothing. */
    offAt: varchar("off_at", { length: 24 }),
    // The one-time code a person types on the Connect page.
    codeHash: varchar("code_hash", { length: 64 }),
    codeExpiresAt: varchar("code_expires_at", { length: 24 }),
    // The OAuth authorization code, and what it was issued for as JSON.
    grantHash: varchar("grant_hash", { length: 64 }),
    grantData: text("grant_data"),
    // The connected app.
    clientHash: varchar("client_hash", { length: 64 }),
    clientName: varchar("client_name", { length: 80 }),
    connectedAt: varchar("connected_at", { length: 24 }),
    accessHash: varchar("access_hash", { length: 64 }),
    accessExpiresAt: varchar("access_expires_at", { length: 24 }),
    refreshHash: varchar("refresh_hash", { length: 64 }),
    /** The refresh token used last, to notice a stolen one. */
    usedRefreshHash: varchar("used_refresh_hash", { length: 64 }),
    refreshedAt: varchar("refreshed_at", { length: 24 }),
    lastUsedAt: varchar("last_used_at", { length: 24 }),
  },
  (table) => [
    uniqueIndex("idx_ai_connections_code").on(table.codeHash),
    uniqueIndex("idx_ai_connections_grant").on(table.grantHash),
    uniqueIndex("idx_ai_connections_access").on(table.accessHash),
    uniqueIndex("idx_ai_connections_refresh").on(table.refreshHash),
    uniqueIndex("idx_ai_connections_used_refresh").on(table.usedRefreshHash),
  ],
);
