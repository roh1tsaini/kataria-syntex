import {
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

/**
 * The firm's challans: `delivery` and `job_work` under these very ids, once
 * each, and its own under ids made for them. The id is also the key in
 * `operation_sequences`.
 */
export const challanTypes = mysqlTable(
  "challan_types",
  {
    companyId: varchar("company_id", { length: 36 }).notNull(),
    id: varchar("id", { length: 16 }).notNull(),
    name: varchar("name", { length: 80 }).notNull(),
    prefix: varchar("prefix", { length: 24 }).notNull().default(""),
    suffix: varchar("suffix", { length: 24 }).notNull().default(""),
    terms: text("terms"),
    resetOnFinancialYear: int("reset_on_financial_year").notNull().default(0),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
);

/**
 * One row for each challan that has a number, kept until the challan is removed
 * for good. `number` is the running number in the type's present prefix and
 * suffix, and 0 for one printed in an earlier format.
 */
export const challanNumbers = mysqlTable(
  "challan_numbers",
  {
    recordId: varchar("record_id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    typeId: varchar("type_id", { length: 36 }).notNull(),
    financialYear: varchar("financial_year", { length: 10 }).notNull(),
    challanNo: varchar("challan_no", { length: 80 }).notNull(),
    number: int("number").notNull(),
  },
  (table) => [
    index("idx_challan_numbers_number").on(
      table.companyId,
      table.typeId,
      table.number,
      table.financialYear,
    ),
  ],
);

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
