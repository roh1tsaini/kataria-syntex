import {
  sqliteTable,
  text,
  integer,
  real,
  index,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// ── Users ──────────────────────────────────────────────────────────────────

export const users = sqliteTable(
  "users",
  {
    id: text("id", { length: 36 }).primaryKey(),
    // At least one identifier required — phone OR email (enforced in app layer).
    phone: text("phone", { length: 20 }),
    email: text("email", { length: 200 }),
    name: text("name", { length: 100 }).notNull(),
    passwordHash: text("password_hash", { length: 200 }).notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("idx_users_phone").on(t.phone),
    uniqueIndex("idx_users_email").on(t.email),
  ],
);

// ── Devices & sessions ─────────────────────────────────────────────────────

export const devices = sqliteTable(
  "devices",
  {
    id: text("id", { length: 36 }).primaryKey(),
    userId: text("user_id", { length: 36 })
      .notNull()
      .references(() => users.id),
    label: text("label", { length: 100 }).notNull(),
    platform: text("platform", { length: 10 }).notNull(),
    userAgent: text("user_agent"),
    createdAt: text("created_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    revokedAt: text("revoked_at"),
  },
  (t) => [index("idx_devices_user").on(t.userId)],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id", { length: 36 }).primaryKey(),
    deviceId: text("device_id", { length: 36 })
      .notNull()
      .references(() => devices.id),
    tokenHash: text("token_hash", { length: 64 }).notNull(),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at"),
    revokedAt: text("revoked_at"),
  },
  (t) => [
    uniqueIndex("idx_sessions_token_hash").on(t.tokenHash),
    index("idx_sessions_device").on(t.deviceId),
  ],
);

// ── One-time passwords (phone or email) ────────────────────────────────────

export const otpCodes = sqliteTable(
  "otp_codes",
  {
    id: text("id", { length: 36 }).primaryKey(),
    identifier: text("identifier").notNull(),
    code: text("code", { length: 64 }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: text("expires_at").notNull(),
    verifiedAt: text("verified_at"),
    consumedAt: text("consumed_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("idx_otp_identifier").on(t.identifier)],
);

// ── QR login ────────────────────────────────────────────────────────────────

export const qrLogins = sqliteTable("qr_logins", {
  id: text("id", { length: 36 }).primaryKey(),
  code: text("code", { length: 64 }).notNull().unique(),
  // SHA-256 of the secret the waiting device keeps to itself. The QR carries
  // the request id only, so a screenshot or a forwarded link cannot be claimed
  // — the same reason WhatsApp's QR is a key exchange, not a session ticket.
  // Default '' on pre-existing rows: a claim hashes to 64 chars and can
  // never equal it, so an old row is unclaimable rather than claimable.
  claimSecretHash: text("claim_secret_hash", { length: 64 })
    .notNull()
    .default(""),
  // Shown on the approve screen so the person approving reads which device is
  // asking, not just whose account it would open.
  deviceLabel: text("device_label", { length: 100 }).notNull().default(""),
  status: text("status", { length: 10 }).notNull().default("pending"),
  identifier: text("identifier"),
  grantedTo: text("granted_to", { length: 36 }).references(() => users.id),
  approvedBy: text("approved_by", { length: 36 }).references(() => users.id),
  approvedAt: text("approved_at"),
  claimedAt: text("claimed_at"),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
});

// ── Rate-limit counters (D1-backed windows, see lib/rate-limit.ts) ─────────

export const rateLimits = sqliteTable("rate_limits", {
  key: text("key", { length: 120 }).primaryKey(),
  count: integer("count").notNull().default(0),
  windowStart: text("window_start").notNull(),
});

export const appSettings = sqliteTable("app_settings", {
  key: text("key", { length: 80 }).primaryKey(),
  value: text("value", { length: 200 }).notNull(),
  updatedAt: text("updated_at").notNull(),
});

// ── Business: companies, parties, qualities ────────────────────────────────

export const companies = sqliteTable("companies", {
  id: text("id", { length: 36 }).primaryKey(),
  name: text("name", { length: 120 }).notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  deletedAt: text("deleted_at"),
});

export const parties = sqliteTable("parties", {
  id: text("id", { length: 36 }).primaryKey(),
  name: text("name", { length: 120 }).notNull(),
  // JSON array — preset tags (supplier, customer, job worker) plus customs;
  // the system adds tags by use (a first purchase tags supplier).
  tags: text("tags").notNull().default("[]"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  deletedAt: text("deleted_at"),
});

/** The denier/quality list raw material picks from. */
export const qualities = sqliteTable("qualities", {
  id: text("id", { length: 36 }).primaryKey(),
  name: text("name", { length: 60 }).notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  deletedAt: text("deleted_at"),
});

// ── Business: stock ────────────────────────────────────────────────────────

export const batches = sqliteTable(
  "batches",
  {
    id: text("id", { length: 36 }).primaryKey(),
    // Typed by hand at every stage; blank is allowed (spec.md Lot numbers).
    lotNo: text("lot_no", { length: 40 }),
    // The firm whose register the batch was created in.
    companyId: text("company_id", { length: 36 })
      .notNull()
      .references(() => companies.id),
    // Who owns the yarn — a company or a party (job work).
    ownerId: text("owner_id", { length: 36 }).notNull(),
    ownerType: text("owner_type", { length: 10 }).notNull(),
    // Where the stock sits — the factory for raw material.
    holderId: text("holder_id", { length: 36 }).notNull(),
    holderType: text("holder_type", { length: 10 }).notNull(),
    stage: text("stage", { length: 12 }).notNull(),
    denier: text("denier", { length: 60 }),
    colorId: text("color_id", { length: 36 }),
    cones: integer("cones"),
    // Stored stock weight; always kg.
    kg: real("kg").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    deletedAt: text("deleted_at"),
  },
  (t) => [
    index("idx_batches_company").on(t.companyId),
    index("idx_batches_owner").on(t.ownerId),
  ],
);

// ── Business: raw material register ────────────────────────────────────────

export const rawEntries = sqliteTable(
  "raw_entries",
  {
    id: text("id", { length: 36 }).primaryKey(),
    batchId: text("batch_id", { length: 36 })
      .notNull()
      .references(() => batches.id),
    // YYYY-MM-DD, as entered; never a timestamp.
    date: text("date", { length: 10 }).notNull(),
    supplierId: text("supplier_id", { length: 36 })
      .notNull()
      .references(() => parties.id),
    grossKg: real("gross_kg"),
    supplierChallanNo: text("supplier_challan_no", { length: 60 }),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    deletedAt: text("deleted_at"),
  },
  (t) => [
    index("idx_raw_entries_batch").on(t.batchId),
    index("idx_raw_entries_supplier").on(t.supplierId),
    index("idx_raw_entries_date").on(t.date),
  ],
);

// ── Business: version history ──────────────────────────────────────────────

export const history = sqliteTable(
  "history",
  {
    id: text("id", { length: 36 }).primaryKey(),
    // Business table the version belongs to ("raw_entry", "company", ...).
    entity: text("entity", { length: 24 }).notNull(),
    recordId: text("record_id", { length: 36 }).notNull(),
    version: integer("version").notNull(),
    // "create" | "edit" | "delete" | "restore".
    kind: text("kind", { length: 10 }).notNull(),
    // Full snapshot of the record at this version, JSON.
    data: text("data").notNull(),
    // The user who made the change.
    userId: text("user_id", { length: 36 }).notNull(),
    at: text("at").notNull(),
  },
  (t) => [
    uniqueIndex("idx_history_record").on(t.entity, t.recordId, t.version),
  ],
);
