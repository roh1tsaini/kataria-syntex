import {
  double,
  index,
  int,
  mysqlTable,
  primaryKey,
  varchar,
} from "drizzle-orm/mysql-core";

export const jobWorkLots = mysqlTable(
  "job_work_lots",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    recordId: varchar("record_id", { length: 36 }).notNull(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    position: int("position").notNull(),
    lotNo: varchar("lot_no", { length: 60 }).notNull(),
    denier: varchar("denier", { length: 60 }).notNull(),
    colorId: varchar("color_id", { length: 36 }),
    jobWorkerId: varchar("job_worker_id", { length: 36 }).notNull(),
    date: varchar("date", { length: 10 }).notNull(),
    sentCones: int("sent_cones"),
    sentKg: double("sent_kg"),
    isRedye: int("is_redye").notNull().default(0),
    closedAt: varchar("closed_at", { length: 24 }),
    lostCones: int("lost_cones").notNull().default(0),
    lostKg: double("lost_kg").notNull().default(0),
    rejectsRemovedCones: int("rejects_removed_cones").notNull().default(0),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [
    index("idx_jw_lots_company_date").on(
      t.companyId,
      t.deletedAt,
      t.date,
      t.id,
    ),
    index("idx_jw_lots_record_pos").on(t.recordId, t.position),
    index("idx_jw_lots_company_worker").on(
      t.companyId,
      t.deletedAt,
      t.jobWorkerId,
      t.closedAt,
    ),
    index("idx_jw_lots_company_lot_no").on(t.companyId, t.deletedAt, t.lotNo),
  ],
);

export const jobWorkLotOrders = mysqlTable(
  "job_work_lot_orders",
  {
    lotId: varchar("lot_id", { length: 36 }).notNull(),
    orderId: varchar("order_id", { length: 36 }).notNull(),
    orderLineId: varchar("order_line_id", { length: 36 }).notNull(),
    cones: int("cones"),
    position: int("position").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.lotId, t.position] }),
    index("idx_jw_lot_orders_line").on(t.orderLineId),
    index("idx_jw_lot_orders_order").on(t.orderId),
  ],
);

export const jobWorkReturns = mysqlTable(
  "job_work_returns",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    lotId: varchar("lot_id", { length: 36 }).notNull(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    date: varchar("date", { length: 10 }).notNull(),
    cones: int("cones"),
    kg: double("kg"),
    rejectedCones: int("rejected_cones").notNull().default(0),
    rejectedKg: double("rejected_kg").notNull().default(0),
    note: varchar("note", { length: 1000 }).notNull().default(""),
    createdBy: varchar("created_by", { length: 36 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
  },
  (t) => [
    index("idx_jw_returns_lot_date").on(t.lotId, t.date, t.id),
    index("idx_jw_returns_company_date").on(t.companyId, t.date),
  ],
);

export const jobWorkRedyes = mysqlTable(
  "job_work_redyes",
  {
    sourceLotId: varchar("source_lot_id", { length: 36 }).notNull(),
    targetLotId: varchar("target_lot_id", { length: 36 }).notNull(),
    cones: int("cones").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sourceLotId, t.targetLotId] }),
    index("idx_jw_redyes_target").on(t.targetLotId),
  ],
);

export const deliveryLines = mysqlTable(
  "delivery_lines",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    recordId: varchar("record_id", { length: 36 }).notNull(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    orderId: varchar("order_id", { length: 36 }),
    orderLineId: varchar("order_line_id", { length: 36 }),
    lotId: varchar("lot_id", { length: 36 }),
    cones: int("cones"),
    netKg: double("net_kg").notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [
    index("idx_delivery_lines_record").on(t.recordId),
    index("idx_delivery_lines_line").on(
      t.companyId,
      t.deletedAt,
      t.orderLineId,
    ),
    index("idx_delivery_lines_order").on(t.companyId, t.deletedAt, t.orderId),
    index("idx_delivery_lines_lot").on(t.companyId, t.deletedAt, t.lotId),
  ],
);

export const orderLineProgress = mysqlTable(
  "order_line_progress",
  {
    orderLineId: varchar("order_line_id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    orderedCones: int("ordered_cones"),
    orderedKg: double("ordered_kg"),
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
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (t) => [
    index("idx_olp_company_needs").on(
      t.companyId,
      t.needToSend,
      t.needAtWorker,
      t.needReady,
    ),
    index("idx_olp_company_stage").on(t.companyId, t.stage),
  ],
);
