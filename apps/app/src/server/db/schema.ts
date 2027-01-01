import {
  mysqlTable,
  text,
  varchar,
  int,
  double,
  index,
  uniqueIndex,
} from "drizzle-orm/mysql-core";
export {
  operationRecords,
  operationSequences,
  challanTypes,
  challanNumbers,
  challanDrafts,
} from "./operation-registers";
export { colorRecipes } from "./color-recipes";
export { orderNumbering, orders } from "./orders";
export {
  jobWorkLots,
  jobWorkLotOrders,
  jobWorkReturns,
  jobWorkRedyes,
  deliveryLines,
} from "./job-work-flow";
export { stockOperations } from "./stock-operations";
export { loginCodes } from "./login-codes";
export { telegramDrafts, telegramPendingActions } from "./telegram-admin";
export { changeHistory } from "./change-history";
export { aiConnections } from "./ai-connections";

// ── Users ──────────────────────────────────────────────────────────────────

export const users = mysqlTable(
  "users",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    // At least one of phone and email is always set (checked on every save).
    phone: varchar("phone", { length: 20 }),
    email: varchar("email", { length: 200 }),
    role: varchar("role", { length: 10 }).notNull().default("staff"),
    // StaffAccess as JSON. Malformed or blank text means no access.
    access: varchar("access", { length: 300 }).notNull().default(""),
    name: varchar("name", { length: 100 }).notNull(),
    status: varchar("status", { length: 20 }).notNull().default("pending"),
    authVersion: int("auth_version").notNull().default(1),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (t) => [
    uniqueIndex("idx_users_phone").on(t.phone),
    uniqueIndex("idx_users_email").on(t.email),
  ],
);

// ── Devices & sessions ─────────────────────────────────────────────────────

export const devices = mysqlTable(
  "devices",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id),
    installationId: varchar("installation_id", { length: 64 }),
    label: varchar("label", { length: 100 }).notNull(),
    platform: varchar("platform", { length: 10 }).notNull(),
    userAgent: text("user_agent"),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    lastSeenAt: varchar("last_seen_at", { length: 24 }).notNull(),
    revokedAt: varchar("revoked_at", { length: 24 }),
  },
  (t) => [
    index("idx_devices_user").on(t.userId),
    uniqueIndex("idx_devices_user_installation").on(t.userId, t.installationId),
  ],
);

export const sessions = mysqlTable(
  "sessions",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    deviceId: varchar("device_id", { length: 36 })
      .notNull()
      .references(() => devices.id),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    expiresAt: varchar("expires_at", { length: 24 }),
    revokedAt: varchar("revoked_at", { length: 24 }),
  },
  (t) => [
    uniqueIndex("idx_sessions_token_hash").on(t.tokenHash),
    index("idx_sessions_device").on(t.deviceId),
  ],
);

// ── QR login ────────────────────────────────────────────────────────────────

export const qrLogins = mysqlTable(
  "qr_logins",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    code: varchar("code", { length: 64 }).notNull().unique(),
    // SHA-256 of the secret the waiting device keeps to itself. The QR carries
    // the request id only, so a screenshot or a forwarded link cannot be claimed.
    claimSecretHash: varchar("claim_secret_hash", { length: 64 }).notNull(),
    // Shown on the approve screen so the person approving reads which device is
    // asking, not just whose account it would open.
    deviceLabel: varchar("device_label", { length: 100 }).notNull(),
    devicePlatform: varchar("device_platform", { length: 10 }).notNull(),
    installationId: varchar("installation_id", { length: 64 }).notNull(),
    deviceUserAgent: varchar("device_user_agent", { length: 500 }),
    status: varchar("status", { length: 10 }).notNull().default("pending"),
    approvedBy: varchar("approved_by", { length: 36 }).references(
      () => users.id,
    ),
    approvedAt: varchar("approved_at", { length: 24 }),
    approvedDeviceId: varchar("approved_device_id", { length: 36 }),
    approvedSessionId: varchar("approved_session_id", { length: 36 }),
    approverAuthVersion: int("approver_auth_version"),
    claimedAt: varchar("claimed_at", { length: 24 }),
    expiresAt: varchar("expires_at", { length: 24 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
  },
  (t) => [index("idx_qr_expiry").on(t.expiresAt, t.id)],
);

// ── Rate-limit counters (database-backed windows, see lib/rate-limit.ts) ─────────

export const rateLimits = mysqlTable(
  "rate_limits",
  {
    key: varchar("key", { length: 120 }).primaryKey(),
    count: int("count").notNull().default(0),
    windowStart: varchar("window_start", { length: 24 }).notNull(),
  },
  (t) => [index("idx_rate_window").on(t.windowStart, t.key)],
);

export const appSettings = mysqlTable("app_settings", {
  key: varchar("key", { length: 80 }).primaryKey(),
  value: varchar("value", { length: 200 }).notNull(),
  updatedAt: varchar("updated_at", { length: 24 }).notNull(),
});

// ── Business: companies, parties, qualities ────────────────────────────────

export const companies = mysqlTable(
  "companies",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    address: text("address"),
    gstin: varchar("gstin", { length: 15 }),
    pan: varchar("pan", { length: 10 }),
    // JSON array of company phone numbers.
    phones: text("phones"),
    email: varchar("email", { length: 254 }),
    website: varchar("website", { length: 254 }),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    // Names as they were: a person, or `AI · <connection>`.
    createdBy: varchar("created_by", { length: 120 }),
    updatedBy: varchar("updated_by", { length: 120 }),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [index("idx_companies_active_name").on(t.deletedAt, t.name)],
);

export const parties = mysqlTable(
  "parties",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    gstin: varchar("gstin", { length: 15 }),
    mobile: varchar("mobile", { length: 24 }),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    // Names as they were: a person, or `AI · <connection>`.
    createdBy: varchar("created_by", { length: 120 }),
    updatedBy: varchar("updated_by", { length: 120 }),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [index("idx_parties_active_name").on(t.deletedAt, t.name)],
);

/** The denier/quality list stock picks from. */
export const qualities = mysqlTable(
  "qualities",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    // Names as they were: a person, or `AI · <connection>`.
    createdBy: varchar("created_by", { length: 120 }),
    updatedBy: varchar("updated_by", { length: 120 }),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [index("idx_qualities_active_name").on(t.deletedAt, t.name)],
);

export const locations = mysqlTable(
  "locations",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    partyId: varchar("party_id", { length: 36 })
      .notNull()
      .references(() => parties.id),
    address: text("address").notNull(),
    position: int("position").notNull().default(0),
  },
  (t) => [index("idx_locations_party").on(t.partyId)],
);

export const colors = mysqlTable(
  "colors",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    // Names as they were: a person, or `AI · <connection>`.
    createdBy: varchar("created_by", { length: 120 }),
    updatedBy: varchar("updated_by", { length: 120 }),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [index("idx_colors_active_name").on(t.deletedAt, t.name)],
);

export const tareItems = mysqlTable(
  "tare_items",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    weightKg: double("weight_kg"),
    appliesTo: varchar("applies_to", { length: 8 }).notNull().default("cone"),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    // Names as they were: a person, or `AI · <connection>`.
    createdBy: varchar("created_by", { length: 120 }),
    updatedBy: varchar("updated_by", { length: 120 }),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [index("idx_tare_items_name").on(t.deletedAt, t.name)],
);
