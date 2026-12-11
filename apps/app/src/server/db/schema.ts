import {
  mysqlTable,
  text,
  varchar,
  longtext,
  int,
  double,
  bigint,
  index,
  uniqueIndex,
} from "drizzle-orm/mysql-core";
import { workRoles } from "./work-roles";
import { operationRecords } from "./operation-registers";
export {
  operationBatchAllocations,
  operationRecords,
  operationSequences,
  operationSeriesSettings,
  packingBoxLinks,
} from "./operation-registers";
export { dyeCatalog } from "./dye-catalog";
export { orderSequences, orders, orderLines } from "./orders";
export { stockOperations } from "./stock-operations";
export { staffLogins } from "./staff-logins";
export { workRoles } from "./work-roles";
export { telegramAdmins, telegramPendingActions } from "./telegram-admin";
export { managementEvents } from "./management-events";
export { rawStockEvidence } from "./raw-stock-evidence";
export { pvcTubeItems, pvcTubeLedger } from "./pvc-tubes";
export {
  workerMissingCases,
  workerMonthlyStatement,
  workerMonthlySettlementEvents,
  workerMonthlySettlements,
  workerResponsibilityEvents,
} from "./worker-missing";
export {
  workerArrivals,
  workerReturnOutputs,
  workerReturnSources,
  workerSendBalances,
  workerReturnEvidence,
} from "./worker-returns";
export {
  colourProgramEntries,
  colourProgramDeliveries,
  workerQualityOpenings,
} from "./job-work-ledgers";

// ── Users ──────────────────────────────────────────────────────────────────

export const users = mysqlTable(
  "users",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    // Owner-created staff use all three unique identifiers; the owner may omit username.
    phone: varchar("phone", { length: 20 }),
    email: varchar("email", { length: 200 }),
    username: varchar("username", { length: 32 }),
    name: varchar("name", { length: 100 }).notNull(),
    role: varchar("role", { length: 20 }).notNull().default("staff"),
    workRoleId: varchar("work_role_id", { length: 36 }).references(
      () => workRoles.id,
    ),
    status: varchar("status", { length: 20 }).notNull().default("pending"),
    permissionVersion: int("permission_version").notNull().default(1),
    approvedBy: varchar("approved_by", { length: 36 }),
    approvedAt: varchar("approved_at", { length: 24 }),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (t) => [
    uniqueIndex("idx_users_phone").on(t.phone),
    uniqueIndex("idx_users_email").on(t.email),
    uniqueIndex("idx_users_username").on(t.username),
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
    totpVerifiedAt: varchar("totp_verified_at", { length: 24 }),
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
    // the request id only, so a screenshot or a forwarded link cannot be claimed
    // That is the same reason WhatsApp's QR is a key exchange, not a session ticket.
    claimSecretHash: varchar("claim_secret_hash", { length: 64 })
      .notNull()
      .default(""),
    // Shown on the approve screen so the person approving reads which device is
    // asking, not just whose account it would open.
    deviceLabel: varchar("device_label", { length: 100 }).notNull().default(""),
    requestedName: varchar("requested_name", { length: 60 }),
    devicePlatform: varchar("device_platform", { length: 10 })
      .notNull()
      .default("web"),
    installationId: varchar("installation_id", { length: 64 }),
    deviceUserAgent: varchar("device_user_agent", { length: 500 }),
    purpose: varchar("purpose", { length: 20 }).notNull().default("staff"),
    claimMethod: varchar("claim_method", { length: 10 })
      .notNull()
      .default("qr"),
    targetUserId: varchar("target_user_id", { length: 36 }),
    targetPermissionVersion: int("target_permission_version"),
    status: varchar("status", { length: 10 }).notNull().default("pending"),
    identifier: varchar("identifier", { length: 200 }),
    grantedTo: varchar("granted_to", { length: 36 }).references(() => users.id),
    approvedBy: varchar("approved_by", { length: 36 }).references(
      () => users.id,
    ),
    approvedAt: varchar("approved_at", { length: 24 }),
    approvedDeviceId: varchar("approved_device_id", { length: 36 }),
    approvedSessionId: varchar("approved_session_id", { length: 36 }),
    approverPermissionVersion: int("approver_permission_version"),
    approvalMethod: varchar("approval_method", { length: 24 }),
    totpVerifiedAt: varchar("totp_verified_at", { length: 24 }),
    otpHash: varchar("otp_hash", { length: 64 }),
    otpAttempts: int("otp_attempts").notNull().default(0),
    otpExpiresAt: varchar("otp_expires_at", { length: 24 }),
    otpSentAt: varchar("otp_sent_at", { length: 24 }),
    claimedAt: varchar("claimed_at", { length: 24 }),
    expiresAt: varchar("expires_at", { length: 24 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
  },
  (t) => [index("idx_qr_expiry").on(t.expiresAt, t.id)],
);

export const ownerAuthenticators = mysqlTable("owner_authenticators", {
  userId: varchar("user_id", { length: 36 })
    .primaryKey()
    .references(() => users.id),
  encryptedSecret: varchar("encrypted_secret", { length: 192 }),
  lastCounter: int("last_counter").notNull().default(-1),
  pendingSecret: varchar("pending_secret", { length: 192 }),
  pendingRequestId: varchar("pending_request_id", { length: 36 }),
  pendingExpiresAt: varchar("pending_expires_at", { length: 24 }),
  updatedAt: varchar("updated_at", { length: 24 }).notNull(),
});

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
    mobile: varchar("mobile", { length: 24 }),
    terms: text("terms"),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [index("idx_companies_active_name").on(t.deletedAt, t.name)],
);

export const parties = mysqlTable(
  "parties",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    address: text("address"),
    gstin: varchar("gstin", { length: 15 }),
    mobile: varchar("mobile", { length: 24 }),
    // JSON array: preset tags (supplier, customer, job worker) plus customs;
    // the system adds tags by use (a first purchase tags supplier).
    tags: text("tags")
      .notNull()
      .$defaultFn(() => "[]"),
    shortCode: varchar("short_code", { length: 12 }),
    city: varchar("city", { length: 60 }),
    state: varchar("state", { length: 60 }),
    // NAME JAYGA / NAME NAHI JAYGA: whether challans and stickers print the name.
    printNameOnDocument: int("print_name_on_document").notNull().default(1),
    // Another party tagged broker; checked on save, not a foreign key, so
    // binning a broker never blocks its customers.
    defaultBrokerId: varchar("default_broker_id", { length: 36 }),
    bookingStation: varchar("booking_station", { length: 120 }),
    godownAddress: text("godown_address"),
    distanceKm: int("distance_km"),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [index("idx_parties_active_name").on(t.deletedAt, t.name)],
);

/** The denier/quality list raw material picks from. */
export const qualities = mysqlTable(
  "qualities",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    // The fused name staff pick ("300 LICHI"); the parts below are optional.
    name: varchar("name", { length: 60 }).notNull(),
    family: varchar("family", { length: 16 }),
    denierOrCount: double("denier_or_count"),
    ply: int("ply"),
    qualityName: varchar("quality_name", { length: 40 }),
    hsnCode: varchar("hsn_code", { length: 8 }),
    tubeColor: varchar("tube_color", { length: 30 }),
    // JSON array of other spellings ("2-40", Hindi names); null reads as none.
    aliases: text("aliases"),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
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
    shadeSystem: varchar("shade_system", { length: 16 })
      .notNull()
      .default("customer_name"),
    depth: varchar("depth", { length: 8 }),
    defaultQualityId: varchar("default_quality_id", { length: 36 }),
    // JSON array of other spellings (Hindi names, misspellings); null reads as none.
    aliases: text("aliases"),
    // Current recipes; immutable revisions are retained in the color's history.
    recipes: longtext("recipes")
      .notNull()
      .$defaultFn(() => "[]"),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [
    index("idx_colors_party").on(t.partyId),
    index("idx_colors_active_name").on(t.deletedAt, t.name),
  ],
);

export const tareItems = mysqlTable(
  "tare_items",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    type: varchar("type", { length: 8 }).notNull(),
    // Tubes only: paper or pvc.
    material: varchar("material", { length: 8 }),
    grams: double("grams"),
    active: int("active").notNull().default(1),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [index("idx_tare_items_active_name").on(t.deletedAt, t.name)],
);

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
    // Who owns the yarn: a company or a party (job work).
    ownerId: varchar("owner_id", { length: 36 }).notNull(),
    ownerType: varchar("owner_type", { length: 10 }).notNull(),
    // Where the stock sits: the factory for raw material.
    holderId: varchar("holder_id", { length: 36 }).notNull(),
    holderType: varchar("holder_type", { length: 10 }).notNull(),
    stage: varchar("stage", { length: 12 }).notNull(),
    denier: varchar("denier", { length: 60 }),
    colorId: varchar("color_id", { length: 36 }),
    cones: bigint("cones", { mode: "number" }),
    // Stored stock weight; always kg.
    kg: double("kg"),
    allocatedKg: double("allocated_kg").notNull().default(0),
    stockRevision: bigint("stock_revision", { mode: "number" })
      .notNull()
      .default(1),
    quantityReviewRequired: int("quantity_review_required")
      .notNull()
      .default(0),
    // Explicitly closes an unknown-weight raw source after its final measured send.
    allMaterialMoved: int("all_material_moved").notNull().default(0),
    weightSupplied: int("weight_supplied").notNull().default(1),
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

export const jobSends = mysqlTable(
  "job_sends",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 })
      .notNull()
      .references(() => companies.id),
    workerId: varchar("worker_id", { length: 36 })
      .notNull()
      .references(() => parties.id),
    sourceBatchId: varchar("source_batch_id", { length: 36 })
      .notNull()
      .references(() => batches.id),
    number: varchar("number", { length: 16 }).notNull(),
    requestHash: varchar("request_hash", { length: 64 }).notNull(),
    date: varchar("date", { length: 10 }).notNull(),
    allowanceKg: double("allowance_kg"),
    data: longtext("data").notNull(),
    userId: varchar("user_id", { length: 36 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
  },
  (t) => [
    uniqueIndex("idx_job_number").on(t.companyId, t.number),
    index("idx_job_company_date").on(t.companyId, t.date),
    index("idx_job_source").on(t.sourceBatchId),
    index("idx_job_worker").on(t.workerId),
  ],
);

// ── Business: shared document links ────────────────────────────────────────

/**
 * One row per link ever made for a job send or challan. The link code travels in the
 * document URL fragment, so it stays out of server logs; a row is dead once revoked.
 * At most one active (not revoked) link per document is enforced by the module.
 */
export const sharedDocumentLinks = mysqlTable(
  "shared_document_links",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 })
      .notNull()
      .references(() => companies.id),
    jobSendId: varchar("job_send_id", { length: 36 }).references(
      () => jobSends.id,
    ),
    challanId: varchar("challan_id", { length: 36 }).references(
      () => operationRecords.id,
    ),
    // 32 random bytes as base64url: 43 characters.
    code: varchar("code", { length: 43 }).notNull(),
    createdBy: varchar("created_by", { length: 36 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    revokedAt: varchar("revoked_at", { length: 24 }),
    revokedBy: varchar("revoked_by", { length: 36 }),
  },
  (t) => [
    uniqueIndex("uq_shared_document_links_code").on(t.code),
    index("idx_shared_document_links_send").on(t.jobSendId),
    index("idx_shared_document_links_challan").on(t.challanId),
  ],
);

export const jobSequences = mysqlTable("job_sequences", {
  companyId: varchar("company_id", { length: 36 })
    .primaryKey()
    .references(() => companies.id),
  nextNumber: int("next_number").notNull(),
});

export const rawEntries = mysqlTable(
  "raw_entries",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    batchId: varchar("batch_id", { length: 36 })
      .notNull()
      .references(() => batches.id),
    entryKind: varchar("entry_kind", { length: 20 })
      .notNull()
      .default("receipt"),
    // YYYY-MM-DD, as entered; never a timestamp.
    date: varchar("date", { length: 10 }).notNull(),
    supplierId: varchar("supplier_id", { length: 36 }).references(
      () => parties.id,
    ),
    grossKg: double("gross_kg"),
    tareKg: double("tare_kg"),
    bags: bigint("bags", { mode: "number" }),
    eachBagKg: double("each_bag_kg"),
    cones: bigint("cones", { mode: "number" }),
    boxes: bigint("boxes", { mode: "number" }),
    notes: varchar("notes", { length: 1000 }),
    doNo: varchar("do_no", { length: 60 }),
    supplierChallanNo: varchar("supplier_challan_no", { length: 60 }),
    invoiceNo: varchar("invoice_no", { length: 60 }),
    creditNoteWithStock: int("credit_note_with_stock").notNull().default(0),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [
    index("idx_raw_entries_batch").on(t.batchId),
    index("idx_raw_entries_supplier").on(t.supplierId),
    index("idx_raw_entries_date").on(t.date),
    // Accelerates the live-row filter (`deleted_at is null`) and covers the
    // date/created_at/id ordering the register pages by. The ordering direction
    // is mixed (descending date and created_at, ascending id) and TiDB still
    // sorts that from the index, so the column order stays as it is.
    index("idx_raw_entries_active_order").on(
      t.deletedAt,
      t.date,
      t.createdAt,
      t.id,
    ),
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
    // Null means a legacy change whose prior state was not captured.
    beforeData: longtext("before_data"),
    // The user who made the change.
    userId: varchar("user_id", { length: 36 }).notNull(),
    at: varchar("at", { length: 24 }).notNull(),
  },
  (t) => [
    uniqueIndex("idx_history_record").on(t.entity, t.recordId, t.version),
    index("idx_history_expiry").on(t.at, t.id),
  ],
);

/** Small monotonic metadata, independent of expiring change snapshots. */
export const versionCounters = mysqlTable("history_version_counters", {
  key: varchar("key", { length: 191 }).primaryKey(),
  lastVersion: int("last_version").notNull().default(0),
});
