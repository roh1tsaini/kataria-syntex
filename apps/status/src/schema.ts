import {
  integer,
  sqliteTable,
  text,
  primaryKey,
  index,
} from "drizzle-orm/sqlite-core";
export const observations = sqliteTable(
  "status_observations",
  {
    component: text().notNull(),
    slot: integer().notNull(),
    healthy: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.component, t.slot] }),
    index("status_observations_slot").on(t.slot),
  ],
);
export const daily = sqliteTable(
  "status_daily",
  {
    component: text().notNull(),
    day: text().notNull(),
    healthy: integer().notNull(),
    observed: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.component, t.day] }),
    index("status_daily_day").on(t.day),
  ],
);
export const incidents = sqliteTable(
  "status_incidents",
  {
    id: text().primaryKey(),
    component: text().notNull(),
    startedAt: integer("started_at").notNull(),
    endedAt: integer("ended_at"),
    previousSlot: integer("previous_slot"),
  },
  (t) => [index("status_incidents_start").on(t.startedAt, t.id)],
);
export const summaries = sqliteTable("status_summary", {
  id: integer().primaryKey(),
  generatedAt: integer("generated_at").notNull(),
  payload: text().notNull(),
});
export const meta = sqliteTable("status_meta", {
  id: integer().primaryKey(),
  startedAt: integer("started_at").notNull(),
  lastSlot: integer("last_slot"),
  checkedAt: integer("checked_at"),
});
export const states = sqliteTable("status_states", {
  component: text().primaryKey(),
  slot: integer().notNull(),
  checkedAt: integer("checked_at").notNull(),
  healthy: integer().notNull(),
  openIncident: text("open_incident"),
});
