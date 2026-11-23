import {
  bigint,
  double,
  index,
  int,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { companies, parties, colors } from "./schema";

export const orderSequences = mysqlTable("order_sequences", {
  companyId: varchar("company_id", { length: 36 })
    .primaryKey()
    .references(() => companies.id),
  nextNumber: int("next_number").notNull(),
});

export const orders = mysqlTable(
  "orders",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 })
      .notNull()
      .references(() => companies.id),
    number: int("number").notNull(),
    date: varchar("date", { length: 10 }).notNull(),
    dueDate: varchar("due_date", { length: 10 }),
    partyId: varchar("party_id", { length: 36 })
      .notNull()
      .references(() => parties.id),
    orderType: varchar("order_type", { length: 16 }),
    deliveryLocationId: varchar("delivery_location_id", { length: 36 }),
    deliveryLocationName: varchar("delivery_location_name", { length: 120 }),
    deliveryLocationAddress: text("delivery_location_address"),
    partyReference: varchar("party_reference", { length: 60 }),
    notes: varchar("notes", { length: 1000 }),
    status: varchar("status", { length: 16 }).notNull(),
    statusReason: varchar("status_reason", { length: 1000 }),
    statusChangedAt: varchar("status_changed_at", { length: 24 }),
    revision: bigint("revision", { mode: "number" }).notNull().default(1),
    createdBy: varchar("created_by", { length: 36 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (t) => [
    uniqueIndex("uq_orders_company_number").on(t.companyId, t.number),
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
  ],
);

export const orderLines = mysqlTable(
  "order_lines",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    orderId: varchar("order_id", { length: 36 })
      .notNull()
      .references(() => orders.id),
    position: int("position").notNull(),
    denier: varchar("denier", { length: 60 }).notNull(),
    colorId: varchar("color_id", { length: 36 }).references(() => colors.id),
    targetKg: double("target_kg"),
    targetCones: bigint("target_cones", { mode: "number" }),
    notes: varchar("notes", { length: 500 }),
    status: varchar("status", { length: 16 }).notNull(),
    statusReason: varchar("status_reason", { length: 1000 }),
    statusChangedAt: varchar("status_changed_at", { length: 24 }),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (t) => [
    index("idx_order_lines_order_pos").on(t.orderId, t.position),
    index("idx_order_lines_denier_color").on(t.denier, t.colorId),
  ],
);
