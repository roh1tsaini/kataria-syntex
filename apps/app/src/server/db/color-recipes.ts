import { index, mysqlTable, varchar } from "drizzle-orm/mysql-core";

// Detached from colors: recipes belong to a color name only, so binning or
// renaming a color master row never touches them.
export const colorRecipes = mysqlTable(
  "color_recipes",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    colorName: varchar("color_name", { length: 120 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    deletedAt: varchar("deleted_at", { length: 24 }),
  },
  (table) => [
    index("idx_color_recipes_deleted_name").on(
      table.deletedAt,
      table.colorName,
    ),
  ],
);
