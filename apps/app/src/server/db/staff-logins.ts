import { index, int, mysqlTable, text, varchar } from "drizzle-orm/mysql-core";

/** Short-lived sign-in challenges, separate from owner enrollment/approval. */
export const staffLogins = mysqlTable(
  "staff_logins",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: varchar("user_id", { length: 36 }),
    permissionVersion: int("permission_version"),
    identifierHash: varchar("identifier_hash", { length: 64 }).notNull(),
    budgetKey: varchar("budget_key", { length: 64 }).notNull(),
    claimSecretHash: varchar("claim_secret_hash", { length: 64 }).notNull(),
    installationId: varchar("installation_id", { length: 64 }).notNull(),
    deviceLabel: varchar("device_label", { length: 100 }).notNull(),
    otpHash: varchar("otp_hash", { length: 64 }).notNull(),
    encryptedOtp: text("encrypted_otp"),
    attempts: int("attempts").notNull().default(0),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    expiresAt: varchar("expires_at", { length: 24 }).notNull(),
    consumedAt: varchar("consumed_at", { length: 24 }),
  },
  (t) => [
    index("idx_staff_logins_user").on(t.userId),
    index("idx_staff_logins_expiry").on(t.expiresAt),
    index("idx_staff_logins_budget").on(t.budgetKey, t.createdAt),
  ],
);
