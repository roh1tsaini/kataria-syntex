import {
  double,
  index,
  int,
  longtext,
  mysqlTable,
  primaryKey,
  text,
  varchar,
} from "drizzle-orm/mysql-core";

export const operationRecords = mysqlTable(
  "operation_records",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    kind: varchar("kind", { length: 24 }).notNull(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    date: varchar("date", { length: 10 }).notNull(),
    data: longtext("data").notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (table) => [
    index("idx_operation_records_register").on(
      table.kind,
      table.companyId,
      table.deletedAt,
      table.date,
      table.id,
    ),
    index("idx_operation_records_bin").on(table.deletedAt, table.id),
  ],
);

export const operationSequences = mysqlTable(
  "operation_sequences",
  {
    scope: varchar("scope", { length: 36 }).notNull(),
    series: varchar("series", { length: 16 }).notNull(),
    financialYear: varchar("financial_year", { length: 10 })
      .notNull()
      .default(""),
    nextNumber: int("next_number").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.scope, table.series, table.financialYear] }),
  ],
);

export const operationSeriesSettings = mysqlTable(
  "operation_series_settings",
  {
    companyId: varchar("company_id", { length: 36 }).notNull(),
    series: varchar("series", { length: 16 }).notNull(),
    resetOnFinancialYear: int("reset_on_financial_year").notNull().default(0),
    label: varchar("label", { length: 80 }),
    challanType: varchar("challan_type", { length: 24 }),
    prefix: varchar("prefix", { length: 24 }),
    suffix: varchar("suffix", { length: 24 }),
    terms: text("terms"),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.series] })],
);

export const operationBoxLinks = mysqlTable("operation_box_links", {
  batchId: varchar("batch_id", { length: 36 }).primaryKey(),
  recordId: varchar("record_id", { length: 36 }).notNull(),
  boxNo: varchar("box_no", { length: 32 }).notNull(),
  grossKg: double("gross_kg").notNull(),
  lessKg: double("less_kg").notNull(),
  cones: int("cones").notNull(),
});

export const challanDrafts = mysqlTable(
  "challan_drafts",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    challanType: varchar("challan_type", { length: 24 }).notNull(),
    data: longtext("data").notNull(),
    revision: int("revision").notNull().default(1),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (table) => [
    index("idx_challan_drafts_company").on(
      table.companyId,
      table.updatedAt,
      table.id,
    ),
  ],
);

export const operationBatchAllocations = mysqlTable(
  "operation_batch_allocations",
  {
    recordId: varchar("record_id", { length: 36 }).notNull(),
    batchId: varchar("batch_id", { length: 36 }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.recordId, table.batchId] }),
    index("idx_operation_batch_allocations_batch").on(table.batchId),
  ],
);
