import { index, int, mysqlTable, varchar } from "drizzle-orm/mysql-core";

/**
 * Short-lived code sign-in challenges for the unified login, kept separate
 * from the QR approval rows in qr_logins. Only the code hash is stored.
 */
export const loginCodes = mysqlTable(
  "login_codes",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: varchar("user_id", { length: 36 }),
    authVersion: int("auth_version"),
    identifierHash: varchar("identifier_hash", { length: 64 }).notNull(),
    budgetKey: varchar("budget_key", { length: 64 }).notNull(),
    claimSecretHash: varchar("claim_secret_hash", { length: 64 }).notNull(),
    installationId: varchar("installation_id", { length: 64 }).notNull(),
    deviceLabel: varchar("device_label", { length: 100 }).notNull(),
    otpHash: varchar("otp_hash", { length: 64 }).notNull(),
    attempts: int("attempts").notNull().default(0),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    expiresAt: varchar("expires_at", { length: 24 }).notNull(),
    consumedAt: varchar("consumed_at", { length: 24 }),
  },
  (t) => [
    index("idx_login_codes_user").on(t.userId),
    index("idx_login_codes_expiry").on(t.expiresAt),
    index("idx_login_codes_budget").on(t.budgetKey, t.createdAt),
  ],
);
