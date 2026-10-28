import {
  mysqlTable,
  text,
  varchar,
  longtext,
  int,
  double,
  index,
  uniqueIndex,
} from "drizzle-orm/mysql-core";

// ── Users ──────────────────────────────────────────────────────────────────

export const users = mysqlTable(
  "users",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    // At least one identifier required — phone OR email (enforced in app layer).
    phone: varchar("phone", { length: 20 }),
    email: varchar("email", { length: 200 }),
    name: varchar("name", { length: 100 }).notNull(),
    passwordHash: varchar("password_hash", { length: 200 }).notNull(),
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
    label: varchar("label", { length: 100 }).notNull(),
    platform: varchar("platform", { length: 10 }).notNull(),
    userAgent: text("user_agent"),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    lastSeenAt: varchar("last_seen_at", { length: 24 }).notNull(),
    revokedAt: varchar("revoked_at", { length: 24 }),
  },
  (t) => [index("idx_devices_user").on(t.userId)],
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

// ── One-time passwords (phone or email) ────────────────────────────────────

export const otpCodes = mysqlTable(
  "otp_codes",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    identifier: varchar("identifier", { length: 200 }).notNull(),
    code: varchar("code", { length: 64 }).notNull(),
    attempts: int("attempts").notNull().default(0),
    expiresAt: varchar("expires_at", { length: 24 }).notNull(),
    verifiedAt: varchar("verified_at", { length: 24 }),
    consumedAt: varchar("consumed_at", { length: 24 }),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
  },
  (t) => [index("idx_otp_identifier").on(t.identifier)],
);

// ── QR login ────────────────────────────────────────────────────────────────

export const qrLogins = mysqlTable("qr_logins", {
  id: varchar("id", { length: 36 }).primaryKey(),
  code: varchar("code", { length: 64 }).notNull().unique(),
  // SHA-256 of the secret the waiting device keeps to itself. The QR carries
  // the request id only, so a screenshot or a forwarded link cannot be claimed
  // — the same reason WhatsApp's QR is a key exchange, not a session ticket.
  claimSecretHash: varchar("claim_secret_hash", { length: 64 })
    .notNull()
    .default(""),
  // Shown on the approve screen so the person approving reads which device is
  // asking, not just whose account it would open.
  deviceLabel: varchar("device_label", { length: 100 }).notNull().default(""),
  status: varchar("status", { length: 10 }).notNull().default("pending"),
  identifier: varchar("identifier", { length: 200 }),
  grantedTo: varchar("granted_to", { length: 36 }).references(() => users.id),
  approvedBy: varchar("approved_by", { length: 36 }).references(() => users.id),
  approvedAt: varchar("approved_at", { length: 24 }),
  claimedAt: varchar("claimed_at", { length: 24 }),
  expiresAt: varchar("expires_at", { length: 24 }).notNull(),
  createdAt: varchar("created_at", { length: 24 }).notNull(),
});

// ── Rate-limit counters (database-backed windows, see lib/rate-limit.ts) ─────────

export const rateLimits = mysqlTable("rate_limits", {
  key: varchar("key", { length: 120 }).primaryKey(),
  count: int("count").notNull().default(0),
  windowStart: varchar("window_start", { length: 24 }).notNull(),
});

export const appSettings = mysqlTable("app_settings", {
  key: varchar("key", { length: 80 }).primaryKey(),
  value: varchar("value", { length: 200 }).notNull(),
  updatedAt: varchar("updated_at", { length: 24 }).notNull(),
});

// ── Business: companies, parties, qualities ────────────────────────────────

export const companies = mysqlTable("companies", {
  id: varchar("id", { length: 36 }).primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  address: text("address"),
  gstin: varchar("gstin", { length: 15 }),
  pan: varchar("pan", { length: 10 }),
  mobile: varchar("mobile", { length: 24 }),
  terms: text("terms"),
  createdAt: varchar("created_at", { length: 24 }).notNull(),
  updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  deletedAt: varchar("deleted_at", { length: 24 }),
});

export const parties = mysqlTable("parties", {
  id: varchar("id", { length: 36 }).primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  address: text("address"),
  gstin: varchar("gstin", { length: 15 }),
  mobile: varchar("mobile", { length: 24 }),
  // JSON array — preset tags (supplier, customer, job worker) plus customs;
  // the system adds tags by use (a first purchase tags supplier).
  tags: text("tags")
    .notNull()
    .$defaultFn(() => "[]"),
  createdAt: varchar("created_at", { length: 24 }).notNull(),
  updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  deletedAt: varchar("deleted_at", { length: 24 }),
});

/** The denier/quality list raw material picks from. */
export const qualities = mysqlTable("qualities", {
  id: varchar("id", { length: 36 }).primaryKey(),
  name: varchar("name", { length: 60 }).notNull(),
  createdAt: varchar("created_at", { length: 24 }).notNull(),
  updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  deletedAt: varchar("deleted_at", { length: 24 }),
});

export const locations = mysqlTable(
  "locations",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    partyId: varchar("party_id", { length: 36 })
      .notNull()
      .references(() => parties.id),
    name: varchar("name", { length: 120 }).notNull(),
    address: text("address").notNull(),
    isDefault: int("is_default").notNull().default(0),
  },
  (t) => [index("idx_locations_party").on(t.partyId)],
);

export const jobWorkers = mysqlTable("job_workers", {
  partyId: varchar("party_id", { length: 36 })
    .primaryKey()
    .references(() => parties.id),
  capacityCones: int("capacity_cones"),
  alertDays: int("alert_days"),
  kgBasis: varchar("kg_basis", { length: 20 }).notNull().default("unknown"),
});

export const colors = mysqlTable(
  "colors",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    code: varchar("code", { length: 40 }),
    partyId: varchar("party_id", { length: 36 }).references(() => parties.id),
    notes: text("notes"),
    isDark: int("is_dark").notNull().default(0),
    // Current recipes; immutable revisions are retained in the color's history.
    recipes: longtext("recipes")
      .notNull()
      .$defaultFn(() => "[]"),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [index("idx_colors_party").on(t.partyId)],
);

export const tareItems = mysqlTable("tare_items", {
  id: varchar("id", { length: 36 }).primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  type: varchar("type", { length: 8 }).notNull(),
  grams: double("grams"),
  active: int("active").notNull().default(1),
  createdAt: varchar("created_at", { length: 24 }).notNull(),
  updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  deletedAt: varchar("deleted_at", { length: 24 }),
});

// ── Business: stock ────────────────────────────────────────────────────────

export const batches = mysqlTable(
  "batches",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    // Typed by hand at every stage; blank is allowed (spec.md Lot numbers).
    lotNo: varchar("lot_no", { length: 40 }),
    // The firm whose register the batch was created in.
    companyId: varchar("company_id", { length: 36 })
      .notNull()
      .references(() => companies.id),
    // Who owns the yarn — a company or a party (job work).
    ownerId: varchar("owner_id", { length: 36 }).notNull(),
    ownerType: varchar("owner_type", { length: 10 }).notNull(),
    // Where the stock sits — the factory for raw material.
    holderId: varchar("holder_id", { length: 36 }).notNull(),
    holderType: varchar("holder_type", { length: 10 }).notNull(),
    stage: varchar("stage", { length: 12 }).notNull(),
    denier: varchar("denier", { length: 60 }),
    colorId: varchar("color_id", { length: 36 }),
    cones: int("cones"),
    // Stored stock weight; always kg.
    kg: double("kg").notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [
    index("idx_batches_company").on(t.companyId),
    index("idx_batches_owner").on(t.ownerId),
  ],
);

// ── Business: raw material register ────────────────────────────────────────

export const rawEntries = mysqlTable(
  "raw_entries",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    batchId: varchar("batch_id", { length: 36 })
      .notNull()
      .references(() => batches.id),
    // YYYY-MM-DD, as entered; never a timestamp.
    date: varchar("date", { length: 10 }).notNull(),
    supplierId: varchar("supplier_id", { length: 36 })
      .notNull()
      .references(() => parties.id),
    grossKg: double("gross_kg"),
    supplierChallanNo: varchar("supplier_challan_no", { length: 60 }),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [
    index("idx_raw_entries_batch").on(t.batchId),
    index("idx_raw_entries_supplier").on(t.supplierId),
    index("idx_raw_entries_date").on(t.date),
  ],
);

// ── Business: version history ──────────────────────────────────────────────

export const history = mysqlTable(
  "history",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    // Business table the version belongs to ("raw_entry", "company", ...).
    entity: varchar("entity", { length: 24 }).notNull(),
    recordId: varchar("record_id", { length: 36 }).notNull(),
    version: int("version").notNull(),
    // "create" | "edit" | "delete" | "restore".
    kind: varchar("kind", { length: 10 }).notNull(),
    // Full snapshot of the record at this version, JSON.
    data: longtext("data").notNull(),
    // The user who made the change.
    userId: varchar("user_id", { length: 36 }).notNull(),
    at: varchar("at", { length: 24 }).notNull(),
  },
  (t) => [
    uniqueIndex("idx_history_record").on(t.entity, t.recordId, t.version),
  ],
);
