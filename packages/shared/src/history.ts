import { enum as zEnum, iso, object, string } from "zod";
import type { output as ZodOutput } from "zod";
import { ACCESS_AREAS } from "./access";

/*
 * GET /api/history -> HistoryPage. Managers only, newest first.
 * An entry holds only what changed. It is not a version and cannot be restored.
 */

export const HISTORY_RETENTION_DAYS = 30;

export const HISTORY_AREAS = [...ACCESS_AREAS, "users", "ai"] as const;
export type HistoryArea = (typeof HISTORY_AREAS)[number];

export const HISTORY_ACTIONS = [
  "added",
  "edited",
  "deleted",
  "restored",
] as const;
export type HistoryAction = (typeof HISTORY_ACTIONS)[number];

/** Plain-English field name with the shown values, never internal ids. Null means blank. */
export type HistoryChange = {
  field: string;
  before: string | null;
  after: string | null;
};

export type HistoryEntry = {
  id: string;
  at: string;
  /** The name at the time, for example `Ravi`, `Ravi (Telegram)` or
   *  `AI · Rohit's Claude`. */
  actorName: string;
  area: HistoryArea;
  action: HistoryAction;
  /** What was changed, for example `Order ORD-12`. */
  title: string;
  companyName: string | null;
  changes: HistoryChange[];
};

export type HistoryPage = { items: HistoryEntry[]; nextCursor: string | null };

export const historyQuerySchema = object({
  area: zEnum(HISTORY_AREAS).optional(),
  action: zEnum(HISTORY_ACTIONS).optional(),
  company: string().trim().min(1).max(36).optional(),
  /** Matches the title and the person's name. */
  q: string().trim().max(100).optional(),
  /** Days in India the change was made, both included. */
  first: iso.date().optional(),
  last: iso.date().optional(),
  cursor: string().max(120).optional(),
});
export type HistoryQuery = ZodOutput<typeof historyQuerySchema>;
