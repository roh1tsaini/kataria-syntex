/**
 * Who changed what. An entry holds only the changed fields, in words a person
 * reads. It is written in the transaction of the change it describes, is not a
 * version of the record, and is kept for HISTORY_RETENTION_DAYS.
 */
import { TARE_APPLIES_TO_LABELS } from "@kataria-syntex/shared/challan-core";
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import { and, desc, eq, gte, lt, lte, or } from "drizzle-orm";
import {
  HISTORY_RETENTION_DAYS,
  type HistoryAction,
  type HistoryArea,
  type HistoryChange,
  type HistoryPage,
  type HistoryQuery,
} from "@kataria-syntex/shared/history";
import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { indiaDayEnd, indiaDayStart } from "@kataria-syntex/shared/india-time";
import { formatPhone } from "@kataria-syntex/shared/phone";
import type { Writer } from "../auth/session";
import { changeHistory } from "../db/change-history";
import { companies } from "../db/schema";
import { purgeInBatches, type Database, type Transaction } from "../lib/db";
import { containsWord, registerWords } from "../lib/register-read";
import { generateId } from "../lib/token";

/** The signed-in person in the app, `telegram:<id>` from Telegram, or `ai:<id>`
 *  for an AI connection. */
export type HistoryActor = { id: string; name: string };

export type HistoryRecord = {
  area: HistoryArea;
  action: HistoryAction;
  entityId: string;
  title: string;
  /** Null for records shared by all firms. */
  companyId?: string | null;
  changes?: HistoryChange[];
};

/** An AI connection's changes always say so, in Logs and on the record. */
export const historyActor = (auth: Writer): HistoryActor =>
  "connectionId" in auth
    ? {
        id: `ai:${auth.connectionId.replaceAll("-", "")}`,
        name: `AI · ${auth.name}`,
      }
    : { id: auth.userId, name: auth.name };

const PAGE_SIZE = 50;
const MAX_CHANGES = 40;
const MAX_FIELD_LENGTH = 80;
const MAX_VALUE_LENGTH = 120;
const MAX_NAME_LENGTH = 120;
const MAX_TITLE_LENGTH = 200;

/** Tare items as a person knows them, one-time weights included. */
export const showTareItems = (items: readonly TareItemSnapshot[]): string =>
  items
    .map(
      (item) =>
        `${item.label} ${item.weightKg} kg ${TARE_APPLIES_TO_LABELS[item.appliesTo].toLowerCase()}`,
    )
    .join(", ");

/** The tare items one row leaves out, by name. */
export const skippedTareNames = (
  row: { skipTareIds: readonly string[] },
  items: readonly TareItemSnapshot[],
): string =>
  [
    ...new Set(
      items.flatMap((item) =>
        row.skipTareIds.includes(item.id) ? [item.label] : [],
      ),
    ),
  ].join(", ");

/** A record's fields as shown to a person, in display order. Null is blank. */
export type HistoryFields = Record<string, string | null>;

export const showDay = (day: string | null | undefined) =>
  day ? fmtDay(day) : null;
export const showKg = (kg: number | null | undefined) =>
  kg === null || kg === undefined ? null : `${fmtKg(kg)} kg`;
export const showCount = (count: number | null | undefined) =>
  count === null || count === undefined ? null : fmtInt(count);

/** The one field comparison every writer uses: only what really changed. */
export function historyChanges(
  before: HistoryFields,
  after: HistoryFields,
): HistoryChange[] {
  const fields = new Set([...Object.keys(after), ...Object.keys(before)]);
  const changes: HistoryChange[] = [];
  for (const field of fields) {
    const from = before[field] || null;
    const to = after[field] || null;
    if (from !== to) changes.push({ field, before: from, after: to });
  }
  return changes;
}

/**
 * Line items. Rows are matched by id, so adding or removing one row never
 * reports every later row as changed. A row is named by where it is now, or by
 * where it was once it is gone.
 */
export function historyRowChanges<Row>(
  before: readonly Row[],
  after: readonly Row[],
  row: {
    id: (item: Row) => string;
    /** For example `Row 2`. */
    name: (item: Row, index: number) => string;
    fields: (item: Row) => HistoryFields;
    /** One line describing a whole added or removed row. */
    summary: (item: Row) => string;
    /** Names a change of row order; `null` when the order means nothing. */
    order?: string | null;
  },
): HistoryChange[] {
  const old = new Map(
    before.map((item, index) => [row.id(item), { item, index }]),
  );
  const kept = new Set(after.map(row.id));
  const changes: HistoryChange[] = [];
  const oldOrder: number[] = [];
  after.forEach((item, index) => {
    const previous = old.get(row.id(item));
    const name = row.name(item, index);
    if (!previous) {
      changes.push({ field: name, before: null, after: row.summary(item) });
      return;
    }
    oldOrder.push(previous.index + 1);
    for (const change of historyChanges(
      row.fields(previous.item),
      row.fields(item),
    ))
      changes.push({
        ...change,
        // A row with one unnamed field reads as the row itself.
        field: change.field ? `${name}, ${change.field}` : name,
      });
  });
  before.forEach((item, index) => {
    if (!kept.has(row.id(item)))
      changes.push({
        field: row.name(item, index),
        before: row.summary(item),
        after: null,
      });
  });
  const sorted = [...oldOrder].sort((a, b) => a - b);
  if (
    row.order !== null &&
    sorted.some((position, index) => position !== oldOrder[index])
  )
    changes.push({
      field: row.order ?? "Row order",
      before: sorted.join(", "),
      after: oldOrder.join(", "),
    });
  return changes;
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Keeps one entry readable and inside its text column. */
function compactChanges(changes: readonly HistoryChange[]): HistoryChange[] {
  const shown = changes.slice(0, MAX_CHANGES).map((change) => ({
    field: clip(change.field, MAX_FIELD_LENGTH),
    before:
      change.before === null ? null : clip(change.before, MAX_VALUE_LENGTH),
    after: change.after === null ? null : clip(change.after, MAX_VALUE_LENGTH),
  }));
  const more = changes.length - shown.length;
  if (more > 0)
    shown.push({
      field: "More changes",
      before: null,
      after: `${more} more`,
    });
  return shown;
}

/**
 * Writes inside the caller's transaction. One multi-row insert. Skips an
 * "edited" record with no changes.
 */
export async function recordHistory(
  tx: Transaction,
  actor: HistoryActor,
  records: readonly HistoryRecord[],
  at = new Date().toISOString(),
): Promise<void> {
  const rows = records.flatMap((record) => {
    const changes = compactChanges(record.changes ?? []);
    if (record.action === "edited" && !changes.length) return [];
    return [
      {
        id: generateId(),
        at,
        actorId: actor.id,
        actorName: clip(actor.name, MAX_NAME_LENGTH),
        area: record.area,
        action: record.action,
        entityId: record.entityId,
        title: clip(record.title, MAX_TITLE_LENGTH),
        companyId: record.companyId ?? null,
        changes: JSON.stringify(changes),
      },
    ];
  });
  if (rows.length) await tx.insert(changeHistory).values(rows);
}

function retentionCutoff(now: Date): string {
  return new Date(
    now.getTime() - HISTORY_RETENTION_DAYS * 86_400_000,
  ).toISOString();
}

export class HistoryCursorError extends Error {}

/** Short enough to travel in a Telegram button. */
function writeCursor(at: string, id: string): string {
  return `${Date.parse(at).toString(36)}.${id}`;
}

function readCursor(cursor: string): { at: string; id: string } {
  const [, stamp, id] =
    /^([0-9a-z]{1,9})\.([A-Za-z0-9_-]{1,36})$/.exec(cursor) ?? [];
  const time = new Date(parseInt(stamp ?? "", 36));
  if (!id || Number.isNaN(time.getTime()))
    throw new HistoryCursorError("invalid_history_cursor");
  return { at: time.toISOString(), id };
}

const PHONE_HISTORY_FIELDS = new Set(["Phone", "Phones"]);

function formatHistoryValue(
  field: string,
  value: string | null,
): string | null {
  if (value === null || !PHONE_HISTORY_FIELDS.has(field)) return value;
  if (field === "Phones") {
    return value
      .split(",")
      .map((part) => formatPhone(part))
      .filter(Boolean)
      .join(", ");
  }
  return formatPhone(value);
}

/** Newest first. Entries past retention are never returned. */
export async function listHistory(
  db: Database,
  query: HistoryQuery,
  limit = PAGE_SIZE,
): Promise<HistoryPage> {
  const size = Math.max(1, Math.min(PAGE_SIZE, Math.trunc(limit) || PAGE_SIZE));
  const cursor = query.cursor ? readCursor(query.cursor) : null;
  const rows = await db
    .select({
      id: changeHistory.id,
      at: changeHistory.at,
      actorName: changeHistory.actorName,
      area: changeHistory.area,
      action: changeHistory.action,
      title: changeHistory.title,
      companyName: companies.name,
      changes: changeHistory.changes,
    })
    .from(changeHistory)
    .leftJoin(companies, eq(companies.id, changeHistory.companyId))
    .where(
      and(
        gte(changeHistory.at, retentionCutoff(new Date())),
        query.first
          ? gte(changeHistory.at, indiaDayStart(query.first))
          : undefined,
        query.last ? lte(changeHistory.at, indiaDayEnd(query.last)) : undefined,
        query.area ? eq(changeHistory.area, query.area) : undefined,
        query.action ? eq(changeHistory.action, query.action) : undefined,
        query.company ? eq(changeHistory.companyId, query.company) : undefined,
        ...registerWords(query.q).map((word) =>
          containsWord(word, changeHistory.title, changeHistory.actorName),
        ),
        cursor
          ? or(
              lt(changeHistory.at, cursor.at),
              and(
                eq(changeHistory.at, cursor.at),
                lt(changeHistory.id, cursor.id),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(changeHistory.at), desc(changeHistory.id))
    .limit(size + 1);
  const page = rows.slice(0, size);
  const last = page.at(-1);
  return {
    items: page.map((row) => ({
      ...row,
      area: row.area as HistoryArea,
      action: row.action as HistoryAction,
      companyName: row.companyName ?? null,
      changes: (JSON.parse(row.changes) as HistoryChange[]).map((change) => ({
        ...change,
        before: formatHistoryValue(change.field, change.before),
        after: formatHistoryValue(change.field, change.after),
      })),
    })),
    nextCursor:
      last && rows.length > size ? writeCursor(last.at, last.id) : null,
  };
}

/** Scheduled maintenance only: removes old entries in bounded batches. */
export async function purgeExpiredHistory(
  db: Database,
  now = new Date(),
): Promise<number> {
  const cutoff = retentionCutoff(now);
  return purgeInBatches((size) =>
    db.delete(changeHistory).where(lt(changeHistory.at, cutoff)).limit(size),
  );
}
