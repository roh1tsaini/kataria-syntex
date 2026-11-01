import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { drizzle } from "drizzle-orm/d1";
import {
  daily,
  incidents,
  meta,
  observations,
  states,
  summaries,
} from "./schema";
import {
  components,
  DAY,
  MAX_SUMMARY_BYTES,
  parseSummary,
  SLOT,
  type Summary,
} from "./summary";

export const RAW_SLOTS = 624;
export const INCIDENT_CAP = 500;
type Database = ReturnType<typeof drizzle>;

/** A database-side cursor guards every write in one atomic D1 batch. */
export async function recordChecks(
  binding: D1Database,
  now: number,
  results: readonly boolean[],
): Promise<void> {
  if (
    !Number.isSafeInteger(now) ||
    now < 0 ||
    !Number.isFinite(new Date(now).getTime()) ||
    results.length !== components.length ||
    results.some((result) => typeof result !== "boolean")
  )
    throw new Error("invalid_observation");
  const db = drizzle(binding);
  const slot = Math.floor(now / SLOT) * SLOT;
  const admitted = and(
    eq(meta.id, 1),
    or(isNull(meta.lastSlot), lt(meta.lastSlot, slot)),
  );
  const day = new Date(slot).toISOString().slice(0, 10);
  const queries: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
    db.insert(meta).values({ id: 1, startedAt: now }).onConflictDoNothing(),
  ];
  for (const [index, component] of components.entries()) {
    const healthy = results[index] ? 1 : 0;
    const incidentId = `${component}:${slot}`;
    const previous = db
      .select({ value: states.checkedAt })
      .from(states)
      .where(eq(states.component, component))
      .limit(1);
    const open = db
      .select({ value: states.openIncident })
      .from(states)
      .where(eq(states.component, component))
      .limit(1);
    queries.push(
      db.insert(observations).select(
        db
          .select({
            component: sql<string>`${component}`.as("component"),
            slot: sql<number>`${slot}`.as("slot"),
            healthy: sql<number>`${healthy}`.as("healthy"),
          })
          .from(meta)
          .where(admitted),
      ),
      db
        .insert(daily)
        .select(
          db
            .select({
              component: sql<string>`${component}`.as("component"),
              day: sql<string>`${day}`.as("day"),
              healthy: sql<number>`${healthy}`.as("healthy"),
              observed: sql<number>`1`.as("observed"),
            })
            .from(meta)
            .where(admitted),
        )
        .onConflictDoUpdate({
          target: [daily.component, daily.day],
          set: {
            healthy: sql`${daily.healthy} + ${healthy}`,
            observed: sql`${daily.observed} + 1`,
          },
        }),
    );
    if (!healthy) {
      queries.push(
        db.insert(incidents).select(
          db
            .select({
              id: sql<string>`${incidentId}`.as("id"),
              component: sql<string>`${component}`.as("component"),
              startedAt: sql<number>`${now}`.as("started_at"),
              endedAt: sql<null>`null`.as("ended_at"),
              previousSlot: sql<number | null>`(${previous})`.as(
                "previous_slot",
              ),
            })
            .from(meta)
            .where(and(admitted, sql`coalesce((${open}), '') = ''`)),
        ),
      );
    } else {
      queries.push(
        db
          .update(incidents)
          .set({ endedAt: now })
          .where(
            and(
              eq(incidents.id, sql`(${open})`),
              isNull(incidents.endedAt),
              exists(db.select({ id: meta.id }).from(meta).where(admitted)),
            ),
          ),
      );
    }
    const openIncident = healthy
      ? sql<null>`null`
      : sql<string>`coalesce((${open}), ${incidentId})`;
    queries.push(
      db
        .insert(states)
        .select(
          db
            .select({
              component: sql<string>`${component}`.as("component"),
              slot: sql<number>`${slot}`.as("slot"),
              checkedAt: sql<number>`${now}`.as("checked_at"),
              healthy: sql<number>`${healthy}`.as("healthy"),
              openIncident: openIncident.as("open_incident"),
            })
            .from(meta)
            .where(admitted),
        )
        .onConflictDoUpdate({
          target: states.component,
          set: { slot, checkedAt: now, healthy, openIncident },
        }),
    );
  }
  // Last in the transaction: another run cannot observe a partially accepted slot.
  queries.push(
    db.update(meta).set({ lastSlot: slot, checkedAt: now }).where(admitted),
  );
  await db.batch(queries);
}

/** Each statement deletes a finite batch, including after a long monitoring outage. */
export async function maintainStatus(
  binding: D1Database,
  now: number,
): Promise<void> {
  const db = drizzle(binding);
  const slot = Math.floor(now / SLOT) * SLOT;
  const firstDay = new Date(Math.floor(slot / DAY) * DAY - 89 * DAY)
    .toISOString()
    .slice(0, 10);
  const oldObservations = db
    .select({ component: observations.component, slot: observations.slot })
    .from(observations)
    .where(lt(observations.slot, slot - (RAW_SLOTS - 1) * SLOT))
    .orderBy(asc(observations.slot))
    .limit(256);
  const oldDaily = db
    .select({ component: daily.component, day: daily.day })
    .from(daily)
    .where(lt(daily.day, firstDay))
    .orderBy(asc(daily.day))
    .limit(16);
  const oldIncidents = db
    .select({ id: incidents.id })
    .from(incidents)
    .where(lt(incidents.startedAt, slot - 90 * DAY))
    .orderBy(asc(incidents.startedAt), asc(incidents.id))
    .limit(16);
  const earliest = db
    .select({ id: incidents.id })
    .from(incidents)
    .orderBy(asc(incidents.startedAt), asc(incidents.id))
    .limit(16);
  const count = db.select({ total: sql<number>`count(*)` }).from(incidents);
  await db.batch([
    db
      .delete(observations)
      .where(
        inArray(
          sql`(${observations.component}, ${observations.slot})`,
          oldObservations,
        ),
      ),
    db
      .delete(daily)
      .where(inArray(sql`(${daily.component}, ${daily.day})`, oldDaily)),
    db.delete(incidents).where(inArray(incidents.id, oldIncidents)),
    db
      .delete(incidents)
      .where(
        and(sql`(${count}) > ${INCIDENT_CAP}`, inArray(incidents.id, earliest)),
      ),
  ]);
}

async function readSnapshot(db: Database) {
  // A read batch also has one consistent database snapshot. No public-view aggregation.
  return db.batch([
    db.select().from(meta).where(eq(meta.id, 1)).limit(1),
    db
      .select()
      .from(states)
      .where(inArray(states.component, [...components]))
      .limit(4),
    db
      .select()
      .from(daily)
      .orderBy(desc(daily.day), asc(daily.component))
      .limit(360),
    db
      .select()
      .from(incidents)
      .orderBy(desc(incidents.startedAt), desc(incidents.id))
      .limit(100),
  ] as const);
}

export async function publishSummary(binding: D1Database): Promise<void> {
  const db = drizzle(binding);
  const [metadata, current, days, recent] = await readSnapshot(db);
  const first = metadata[0];
  if (first?.lastSlot === null || first?.checkedAt === null || !first) return;
  const checkedAt = first.checkedAt;
  const slot = first.lastSlot;
  const firstDay = new Date(Math.floor(slot / DAY) * DAY - 89 * DAY)
    .toISOString()
    .slice(0, 10);
  const summary: Summary = {
    generatedAt: new Date(checkedAt).toISOString(),
    monitorStart: new Date(first.startedAt).toISOString(),
    components: components.map((id) => {
      const last = current.find((row) => row.component === id);
      return {
        id,
        lastCheck: last ? new Date(last.checkedAt).toISOString() : null,
        healthy: last ? Boolean(last.healthy) : null,
        days: days
          .filter((row) => row.component === id && row.day >= firstDay)
          .map((row) => ({
            day: row.day,
            healthy: row.healthy,
            observed: row.observed,
            expected: Math.min(
              288,
              Math.floor(
                (slot - Date.parse(`${row.day}T00:00:00.000Z`)) / SLOT,
              ) + 1,
            ),
          })),
      };
    }),
    incidents: recent
      .filter(
        (row) =>
          components.some((id) => id === row.component) &&
          row.startedAt >= slot - 90 * DAY,
      )
      .map((row) => ({
        component: row.component as Summary["incidents"][number]["component"],
        startedAt: new Date(row.startedAt).toISOString(),
        endedAt:
          row.endedAt === null ? null : new Date(row.endedAt).toISOString(),
        previousCheck:
          row.previousSlot === null
            ? null
            : new Date(row.previousSlot).toISOString(),
      })),
  };
  const sanitized = parseSummary(summary, checkedAt);
  if (!sanitized) throw new Error("invalid_summary");
  const payload = JSON.stringify(sanitized);
  if (new TextEncoder().encode(payload).length > MAX_SUMMARY_BYTES)
    throw new Error("summary_too_large");
  await db
    .insert(summaries)
    .values({ id: 1, generatedAt: checkedAt, payload })
    .onConflictDoUpdate({
      target: summaries.id,
      set: { generatedAt: checkedAt, payload },
      setWhere: lt(summaries.generatedAt, checkedAt),
    });
}
