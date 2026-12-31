import {
  bigint,
  double,
  index,
  int,
  mysqlTable,
  text,
  varchar,
} from "drizzle-orm/mysql-core";
import { DEFAULT_ORDER_PREFIX } from "@kataria-syntex/shared/orders-core";
import { companies, parties, colors } from "./schema";

/** Per-firm order numbering format. The running counter lives in `operation_sequences`. */
export const orderNumbering = mysqlTable("order_numbering", {
  companyId: varchar("company_id", { length: 36 })
    .primaryKey()
    .references(() => companies.id),
  prefix: varchar("prefix", { length: 24 })
    .notNull()
    .default(DEFAULT_ORDER_PREFIX),
  suffix: varchar("suffix", { length: 24 }).notNull().default(""),
  resetOnFinancialYear: int("reset_on_financial_year").notNull().default(0),
  updatedAt: varchar("updated_at", { length: 24 }).notNull(),
});

export const orders = mysqlTable(
  "orders",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 })
      .notNull()
      .references(() => companies.id),
    /** Fixed printed number; may repeat across financial years when yearly restart is on. */
    orderNo: varchar("order_no", { length: 80 }).notNull(),
    /** Running number behind `orderNo`, used for sorting. */
    number: int("number").notNull(),
    date: varchar("date", { length: 10 }).notNull(),
    dueDate: varchar("due_date", { length: 10 }),
    partyId: varchar("party_id", { length: 36 })
      .notNull()
      .references(() => parties.id),
    deliveryLocationId: varchar("delivery_location_id", { length: 36 }),
    deliveryLocationAddress: text("delivery_location_address"),
    denier: varchar("denier", { length: 60 }).notNull(),
    colorId: varchar("color_id", { length: 36 }).references(() => colors.id),
    jobWorkerId: varchar("job_worker_id", { length: 36 }).references(
      () => parties.id,
    ),
    targetKg: double("target_kg"),
    targetCones: bigint("target_cones", { mode: "number" }),
    notes: varchar("notes", { length: 1000 }),
    status: varchar("status", { length: 16 }).notNull(),
    statusReason: varchar("status_reason", { length: 1000 }),
    statusChangedAt: varchar("status_changed_at", { length: 24 }),
    finishedBy: varchar("finished_by", { length: 36 }),
    revision: bigint("revision", { mode: "number" }).notNull().default(1),
    sentCones: int("sent_cones").notNull().default(0),
    sentKg: double("sent_kg").notNull().default(0),
    toSendCones: int("to_send_cones"),
    toSendKg: double("to_send_kg"),
    pendingCones: int("pending_cones").notNull().default(0),
    pendingKg: double("pending_kg").notNull().default(0),
    goodCones: int("good_cones").notNull().default(0),
    goodKg: double("good_kg").notNull().default(0),
    readyCones: int("ready_cones"),
    readyKg: double("ready_kg"),
    rejectedCones: int("rejected_cones").notNull().default(0),
    rejectedOpenCones: int("rejected_open_cones").notNull().default(0),
    lostCones: int("lost_cones").notNull().default(0),
    lostKg: double("lost_kg").notNull().default(0),
    deliveredCones: int("delivered_cones").notNull().default(0),
    deliveredKg: double("delivered_kg").notNull().default(0),
    weighedSentKg: double("weighed_sent_kg"),
    weighedReturnedKg: double("weighed_returned_kg"),
    counted: int("counted").notNull().default(1),
    hasReturn: int("has_return").notNull().default(0),
    hasOpenLot: int("has_open_lot").notNull().default(0),
    needToSend: int("need_to_send").notNull().default(0),
    needAtWorker: int("need_at_worker").notNull().default(0),
    needReady: int("need_ready").notNull().default(0),
    stage: varchar("stage", { length: 20 }).notNull().default("not_sent"),
    createdBy: varchar("created_by", { length: 36 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [
    index("idx_orders_company_date_id").on(
      t.companyId,
      t.deletedAt,
      t.date,
      t.id,
    ),
    index("idx_orders_company_status_date").on(
      t.companyId,
      t.deletedAt,
      t.status,
      t.date,
      t.id,
    ),
    index("idx_orders_company_party_date").on(
      t.companyId,
      t.deletedAt,
      t.partyId,
      t.date,
      t.id,
    ),
    index("idx_orders_company_number").on(
      t.companyId,
      t.deletedAt,
      t.number,
      t.date,
      t.id,
    ),
    index("idx_orders_company_due_date").on(
      t.companyId,
      t.deletedAt,
      t.dueDate,
      t.date,
      t.id,
    ),
    index("idx_orders_company_order_no").on(t.companyId, t.orderNo),
    index("idx_orders_denier_color").on(
      t.companyId,
      t.deletedAt,
      t.denier,
      t.colorId,
    ),
    index("idx_orders_company_finished_by").on(t.companyId, t.finishedBy),
    index("idx_orders_company_needs").on(
      t.companyId,
      t.deletedAt,
      t.status,
      t.needToSend,
      t.needAtWorker,
      t.needReady,
    ),
    index("idx_orders_company_stage").on(t.companyId, t.deletedAt, t.stage),
  ],
);
