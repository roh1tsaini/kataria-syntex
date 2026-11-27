import {
  bigint,
  double,
  index,
  int,
  longtext,
  mysqlTable,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { and, eq } from "drizzle-orm";
import type { Db } from "../lib/db";

/** Current claims; the complete before/after evidence has independent retention. */
export const workerMissingCases = mysqlTable(
  "worker_missing_cases",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    workerId: varchar("worker_id", { length: 36 }).notNull(),
    sendId: varchar("send_id", { length: 36 }).notNull(),
    isOpen: int("is_open").notNull(),
    revision: bigint("revision", { mode: "number" }).notNull(),
    data: longtext("data").notNull(),
  },
  (table) => [
    index("idx_worker_missing_company_send_open").on(
      table.companyId,
      table.sendId,
      table.isOpen,
      table.id,
    ),
    index("idx_worker_missing_company_worker").on(
      table.companyId,
      table.workerId,
      table.id,
    ),
  ],
);

/** Append-only, including the immutable operation reference after replay expiry. */
export const workerResponsibilityEvents = mysqlTable(
  "worker_responsibility_events",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    sendId: varchar("send_id", { length: 36 }).notNull(),
    caseId: varchar("case_id", { length: 36 }),
    userId: varchar("user_id", { length: 36 }).notNull(),
    operationId: varchar("operation_id", { length: 36 }).notNull(),
    at: varchar("at", { length: 24 }).notNull(),
    data: longtext("data").notNull(),
  },
  (table) => [
    uniqueIndex("uq_worker_responsibility_operation").on(
      table.userId,
      table.operationId,
    ),
    index("idx_worker_responsibility_company_send_at").on(
      table.companyId,
      table.sendId,
      table.at,
      table.id,
    ),
    index("idx_worker_responsibility_case_at").on(
      table.caseId,
      table.at,
      table.id,
    ),
  ],
);

/** Monthly quantity-only shortage or surplus settlement per worker and quality (never edits sends). */
export const workerMonthlySettlements = mysqlTable(
  "worker_monthly_settlements",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    workerId: varchar("worker_id", { length: 36 }).notNull(),
    month: varchar("month", { length: 7 }).notNull(),
    quality: varchar("quality", { length: 60 }).notNull(),
    colorId: varchar("color_id", { length: 36 }),
    kind: varchar("kind", { length: 16 }).notNull(),
    kg: double("kg").notNull(),
    notes: varchar("notes", { length: 1000 }),
    status: varchar("status", { length: 16 }).notNull().default("active"),
    revision: int("revision").notNull().default(1),
    createdBy: varchar("created_by", { length: 36 }).notNull(),
    updatedBy: varchar("updated_by", { length: 36 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (table) => [
    index("idx_worker_monthly_settlements_scope").on(
      table.companyId,
      table.workerId,
      table.month,
      table.id,
    ),
    index("idx_worker_monthly_settlements_quality").on(
      table.companyId,
      table.workerId,
      table.quality,
      table.month,
    ),
  ],
);

/** Append-only audit trail for monthly shortage/surplus settlements and reversals. */
export const workerMonthlySettlementEvents = mysqlTable(
  "worker_monthly_settlement_events",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    workerId: varchar("worker_id", { length: 36 }).notNull(),
    settlementId: varchar("settlement_id", { length: 36 }).notNull(),
    month: varchar("month", { length: 7 }).notNull(),
    quality: varchar("quality", { length: 60 }).notNull(),
    kind: varchar("kind", { length: 16 }).notNull(),
    settlementKind: varchar("settlement_kind", { length: 16 }).notNull(),
    kg: double("kg").notNull(),
    notes: varchar("notes", { length: 1000 }),
    userId: varchar("user_id", { length: 36 }).notNull(),
    operationId: varchar("operation_id", { length: 36 }).notNull(),
    at: varchar("at", { length: 24 }).notNull(),
  },
  (table) => [
    uniqueIndex("uq_worker_monthly_settlement_op").on(
      table.userId,
      table.operationId,
    ),
    index("idx_worker_monthly_settlement_events_scope").on(
      table.companyId,
      table.workerId,
      table.month,
      table.at,
      table.id,
    ),
  ],
);

/** Optional quantity-only dyer report/invoice comparison figures per worker and month. */
export const workerMonthlyStatement = mysqlTable(
  "worker_monthly_hisab",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    workerId: varchar("worker_id", { length: 36 }).notNull(),
    month: varchar("month", { length: 7 }).notNull(),
    dyerReportNo: varchar("dyer_report_no", { length: 80 }),
    dyerInvoiceNos: varchar("dyer_invoice_nos", { length: 400 }),
    dyerOpeningKg: double("dyer_opening_kg"),
    dyerOutKg: double("dyer_out_kg"),
    dyerReturnedKg: double("dyer_returned_kg"),
    dyerOilKg: double("dyer_oil_kg"),
    dyerGainKg: double("dyer_gain_kg"),
    dyerShortageKg: double("dyer_shortage_kg"),
    dyerClosingKg: double("dyer_closing_kg"),
    notes: varchar("notes", { length: 1000 }),
    qualityFigures: longtext("quality_figures").notNull(),
    updatedBy: varchar("updated_by", { length: 36 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (table) => [
    uniqueIndex("uq_worker_monthly_hisab_scope").on(
      table.companyId,
      table.workerId,
      table.month,
    ),
  ],
);

export async function hasOpenMissingCases(
  db: Db,
  companyId: string,
  sendId: string,
  lock = false,
) {
  return hasMissingCases(db, companyId, sendId, { lock, openOnly: true });
}

export async function hasMissingCases(
  db: Db,
  companyId: string,
  sendId: string,
  options: { lock?: boolean; openOnly?: boolean } = {},
) {
  const query = db
    .select({ id: workerMissingCases.id })
    .from(workerMissingCases)
    .where(
      and(
        eq(workerMissingCases.companyId, companyId),
        eq(workerMissingCases.sendId, sendId),
        options.openOnly ? eq(workerMissingCases.isOpen, 1) : undefined,
      ),
    )
    .limit(1);
  return (await (options.lock ? query.for("update") : query)).length > 0;
}
