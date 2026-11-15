import {
  bigint,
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
