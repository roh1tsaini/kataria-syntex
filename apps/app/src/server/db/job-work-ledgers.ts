import {
  double,
  index,
  int,
  mysqlTable,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

// Company, worker, color, party, user, and send IDs are validated transactionally
// by the calling modules so schema.ts stays the single parent module.

export const colourProgramEntries = mysqlTable(
  "colour_program_entries",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    // YYYY-MM-DD, as entered; never a timestamp.
    date: varchar("date", { length: 10 }).notNull(),
    sendId: varchar("send_id", { length: 36 }),
    sendRowId: varchar("send_row_id", { length: 36 }),
    workerId: varchar("worker_id", { length: 36 }),
    denier: varchar("denier", { length: 60 }),
    colorId: varchar("color_id", { length: 36 }),
    deliveryPartyId: varchar("delivery_party_id", { length: 36 }),
    brokerId: varchar("broker_id", { length: 36 }),
    plannedKg: double("planned_kg").notNull(),
    notes: varchar("notes", { length: 500 }),
    // Bumped by every edit, delivery and delete, so two saves in the same
    // millisecond still cannot both pass the stale-version check.
    revision: int("revision").notNull().default(1),
    createdBy: varchar("created_by", { length: 36 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (table) => [
    index("idx_colour_program_company_date_id").on(
      table.companyId,
      table.date,
      table.id,
    ),
    index("idx_colour_program_send").on(table.sendId),
    index("idx_colour_program_worker").on(table.workerId),
    index("idx_colour_program_delivery_party").on(table.deliveryPartyId),
  ],
);

export const colourProgramDeliveries = mysqlTable(
  "colour_program_deliveries",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    entryId: varchar("entry_id", { length: 36 })
      .notNull()
      .references(() => colourProgramEntries.id),
    date: varchar("date", { length: 10 }).notNull(),
    kg: double("kg").notNull(),
    challanNo: varchar("challan_no", { length: 60 }),
    notes: varchar("notes", { length: 500 }),
    userId: varchar("user_id", { length: 36 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (table) => [
    index("idx_colour_deliveries_entry_date").on(
      table.entryId,
      table.date,
      table.id,
    ),
    index("idx_colour_deliveries_company_date").on(table.companyId, table.date),
  ],
);

export const workerQualityOpenings = mysqlTable(
  "worker_quality_openings",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    companyId: varchar("company_id", { length: 36 }).notNull(),
    workerId: varchar("worker_id", { length: 36 }).notNull(),
    quality: varchar("quality", { length: 60 }).notNull(),
    openingKg: double("opening_kg").notNull().default(0),
    updatedBy: varchar("updated_by", { length: 36 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (table) => [
    uniqueIndex("uq_worker_quality_openings_key").on(
      table.companyId,
      table.workerId,
      table.quality,
    ),
  ],
);
