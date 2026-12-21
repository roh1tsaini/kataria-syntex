import { index, mysqlTable, varchar } from "drizzle-orm/mysql-core";
import { colors } from "./schema";

export const colorRecipes = mysqlTable(
  "color_recipes",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    denier: varchar("denier", { length: 60 }).notNull(),
    colorId: varchar("color_id", { length: 36 })
      .notNull()
      .references(() => colors.id),
    note: varchar("note", { length: 1000 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (table) => [
    index("idx_color_recipes_deleted_denier_color").on(
      table.deletedAt,
      table.denier,
      table.colorId,
    ),
  ],
);
