import { index, mysqlTable, varchar } from "drizzle-orm/mysql-core";
import { colors, qualities } from "./schema";

export const colorRecipes = mysqlTable(
  "color_recipes",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    qualityId: varchar("quality_id", { length: 36 })
      .notNull()
      .references(() => qualities.id),
    colorId: varchar("color_id", { length: 36 })
      .notNull()
      .references(() => colors.id),
    note: varchar("note", { length: 1000 }).notNull(),
    swatchHex: varchar("swatch_hex", { length: 7 }),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (table) => [
    index("idx_color_recipes_deleted_quality_color").on(
      table.deletedAt,
      table.qualityId,
      table.colorId,
    ),
  ],
);
