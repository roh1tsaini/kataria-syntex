import {
  double,
  index,
  int,
  mysqlTable,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { parties } from "./schema";

/**
 * A PVC tube is a stocked consumable, not yarn: one row per supplier and tube
 * size, kept outside every yarn weight and stock figure
 * (spec.md "Raw yarn, PVC cones and dyeing").
 */
export const pvcTubeItems = mysqlTable(
  "pvc_tube_items",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    supplierId: varchar("supplier_id", { length: 36 })
      .notNull()
      .references(() => parties.id),
    /** The supplier's tube size, such as `57x170`. */
    size: varchar("size", { length: 40 }).notNull(),
    piecesPerBag: int("pieces_per_bag").notNull().default(350),
    /** Outward loss allowance, such as 2 or 3 percent. */
    lossPercent: double("loss_percent").notNull().default(2),
    openingKg: double("opening_kg").notNull().default(0),
    /** Financial year the opening balance belongs to, such as `2026-27`. */
    openingYear: varchar("opening_year", { length: 9 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (table) => [
    uniqueIndex("uq_pvc_tube_items_supplier_size").on(
      table.supplierId,
      table.size,
    ),
  ],
);

/** One row per inward, outward or returned tube movement, newest last. */
export const pvcTubeLedger = mysqlTable(
  "pvc_tube_ledger",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    itemId: varchar("item_id", { length: 36 })
      .notNull()
      .references(() => pvcTubeItems.id),
    /** `in`, `out` or `return`. */
    direction: varchar("direction", { length: 8 }).notNull(),
    /** YYYY-MM-DD, as entered; never a timestamp. */
    date: varchar("date", { length: 10 }).notNull(),
    challanNo: varchar("challan_no", { length: 40 }),
    bags: int("bags"),
    pieces: int("pieces"),
    kg: double("kg").notNull(),
    // Copies taken when the row was saved, so editing the item's percentage
    // never rewrites an old outward row.
    allowanceKg: double("allowance_kg").notNull().default(0),
    lossPercent: double("loss_percent").notNull().default(0),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
  },
  (table) => [
    index("idx_pvc_tube_ledger_item_date").on(
      table.itemId,
      table.date,
      table.id,
    ),
  ],
);
