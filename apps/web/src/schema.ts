import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const inquiries = sqliteTable("inquiries", {
  id: text().primaryKey(),
  name: text().notNull(),
  company: text(),
  email: text().notNull(),
  phone: text(),
  country: text(),
  product: text(),
  shade: text(),
  quantity: text(),
  message: text().notNull(),
  ip: text(),
  userAgent: text("user_agent"),
  createdAt: text("created_at").notNull(),
});
