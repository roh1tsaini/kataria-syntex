import {
  bigint,
  double,
  index,
  int,
  longtext,
  mysqlTable,
  primaryKey,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

// Company, worker, user, send, and batch IDs refer to schema.ts tables. The
// caller validates those references transactionally instead of importing it.

/** Arrivals retain actual header measurements; missing weights stay NULL. */
export const workerArrivals = mysqlTable(
  "worker_arrivals",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    workerId: varchar("worker_id", { length: 36 }).notNull(),
    // YYYY-MM-DD, as entered; never a timestamp.
    date: varchar("date", { length: 10 }).notNull(),
    challanNo: varchar("challan_no", { length: 60 }),
    workerInvoiceNo: varchar("worker_invoice_no", { length: 60 }),
    notes: varchar("notes", { length: 1000 }),
    grossKg: double("gross_kg"),
    tareKg: double("tare_kg"),
    netKg: double("net_kg"),
    revision: bigint("revision", { mode: "number" }).notNull().default(1),
    createdBy: varchar("created_by", { length: 36 }).notNull(),
    updatedBy: varchar("updated_by", { length: 36 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (table) => [
    index("idx_worker_arrivals_company_date_id").on(
      table.companyId,
      table.date,
      table.id,
    ),
    index("idx_worker_arrivals_worker_date_id").on(
      table.workerId,
      table.date,
      table.id,
    ),
  ],
);

/** One physical output portion; only a matched stock batch gets a batch ID. */
export const workerReturnOutputs = mysqlTable(
  "worker_return_outputs",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    arrivalId: varchar("arrival_id", { length: 36 })
      .notNull()
      .references(() => workerArrivals.id),
    position: int("position").notNull(),
    batchId: varchar("batch_id", { length: 36 }),
    matchingStatus: varchar("matching_status", { length: 20 }).notNull(),
    recovered: int("recovered").notNull().default(0),
    qcStatus: varchar("qc_status", { length: 12 }).notNull(),
    lotNo: varchar("lot_no", { length: 40 }),
    colorId: varchar("color_id", { length: 36 }),
    denier: varchar("denier", { length: 60 }),
    cones: bigint("cones", { mode: "number" }),
    bags: bigint("bags", { mode: "number" }),
    grossKg: double("gross_kg"),
    tareKg: double("tare_kg"),
    netKg: double("net_kg"),
    gainKg: double("gain_kg"),
  },
  (table) => [
    uniqueIndex("uq_worker_return_outputs_batch").on(table.batchId),
    index("idx_worker_return_outputs_arrival_id").on(
      table.arrivalId,
      table.position,
      table.id,
    ),
    index("idx_worker_return_outputs_matching_status_id").on(
      table.matchingStatus,
      table.id,
    ),
  ],
);

/** Source weights/counts are independent facts, not inferred allocations. */
export const workerReturnSources = mysqlTable(
  "worker_return_sources",
  {
    outputId: varchar("output_id", { length: 36 })
      .notNull()
      .references(() => workerReturnOutputs.id),
    sendId: varchar("send_id", { length: 36 }).notNull(),
    sourceBatchId: varchar("source_batch_id", { length: 36 }).notNull(),
    netKg: double("net_kg"),
    coneRelation: varchar("cone_relation", { length: 12 }).notNull(),
    cones: bigint("cones", { mode: "number" }),
  },
  (table) => [
    primaryKey({ columns: [table.outputId, table.sendId] }),
    index("idx_worker_return_sources_send_output").on(
      table.sendId,
      table.outputId,
    ),
  ],
);

/** Current per-send totals; detailed receipts stay in normalized child rows. */
export const workerSendBalances = mysqlTable(
  "worker_send_balances",
  {
    sendId: varchar("send_id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    workerId: varchar("worker_id", { length: 36 }).notNull(),
    sentNetKg: double("sent_net_kg").notNull(),
    receivedKnownNetKg: double("received_known_net_kg").notNull().default(0),
    unknownReturnCount: bigint("unknown_return_count", { mode: "number" })
      .notNull()
      .default(0),
    settledMissingKnownNetKg: double("settled_missing_known_net_kg")
      .notNull()
      .default(0),
    unknownMissingSettlementCount: bigint("unknown_missing_settlement_count", {
      mode: "number",
    })
      .notNull()
      .default(0),
    sentCones: bigint("sent_cones", { mode: "number" }),
    returnedSameConesKnown: bigint("returned_same_cones_known", {
      mode: "number",
    })
      .notNull()
      .default(0),
    unknownSameConeReturnCount: bigint("unknown_same_cone_return_count", {
      mode: "number",
    })
      .notNull()
      .default(0),
    nonComparableReturnCount: bigint("non_comparable_return_count", {
      mode: "number",
    })
      .notNull()
      .default(0),
    settledMissingSameConesKnown: bigint("settled_missing_same_cones_known", {
      mode: "number",
    })
      .notNull()
      .default(0),
    unknownMissingConeSettlementCount: bigint(
      "unknown_missing_cone_settlement_count",
      { mode: "number" },
    )
      .notNull()
      .default(0),
    revision: bigint("revision", { mode: "number" }).notNull().default(1),
    physicalCompleteAt: varchar("physical_complete_at", { length: 24 }),
    closedAt: varchar("closed_at", { length: 24 }),
    closedBy: varchar("closed_by", { length: 36 }),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (table) => [
    index("idx_worker_send_balances_company_worker_send").on(
      table.companyId,
      table.workerId,
      table.sendId,
    ),
  ],
);

/**
 * Append-only by module convention and independent of generic history cleanup.
 * External company/user references are validated by the calling module.
 */
export const workerReturnEvidence = mysqlTable(
  "worker_return_evidence",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    arrivalId: varchar("arrival_id", { length: 36 })
      .notNull()
      .references(() => workerArrivals.id),
    revision: bigint("revision", { mode: "number" }).notNull(),
    kind: varchar("kind", { length: 24 }).notNull(),
    userId: varchar("user_id", { length: 36 }).notNull(),
    at: varchar("at", { length: 24 }).notNull(),
    data: longtext("data").notNull(),
  },
  (table) => [
    uniqueIndex("uq_worker_return_evidence_arrival_revision").on(
      table.arrivalId,
      table.revision,
    ),
  ],
);
