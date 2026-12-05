import { and, asc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { enum as zEnum, object, string, type z } from "zod";
import { appSettings, colors, history } from "../db/schema";
import { changedRows, type Database } from "./db";
import { historyCutoff } from "./history";
import {
  HISTORY_BACKFILL_KEY,
  HistoryError,
  historyBackfillComplete,
  recipeCounterId,
  rememberVersionFloors,
  type VersionFloor,
} from "./history-counters";

const checkpointSchema = object({
  phase: zEnum(["history", "colors", "done"]),
  after: string().max(36),
});

/** A checkpoint row is trusted only after both its JSON and its shape parse. */
function readCheckpoint(
  text: string,
): z.output<typeof checkpointSchema> | null {
  try {
    const parsed = checkpointSchema.safeParse(parseJson(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function parseJson(text: string): unknown {
  if (new TextEncoder().encode(text).byteLength > 1024 * 1024) {
    throw new HistoryError("history_preparing", 503);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HistoryError("history_preparing", 503);
  }
}

function recipeVersionFloors(colorId: string, value: unknown): VersionFloor[] {
  if (!Array.isArray(value) || value.length > 50) {
    throw new HistoryError("history_preparing", 503);
  }
  const recipes: unknown[] = value;
  return recipes.map((recipe) => {
    if (
      typeof recipe !== "object" ||
      recipe === null ||
      !("id" in recipe) ||
      typeof recipe.id !== "string" ||
      recipe.id.length === 0 ||
      recipe.id.length > 36
    )
      throw new HistoryError("history_preparing", 503);
    const version = "version" in recipe ? recipe.version : 1;
    if (
      typeof version !== "number" ||
      !Number.isInteger(version) ||
      version < 1
    ) {
      throw new HistoryError("history_preparing", 503);
    }
    return {
      entity: "color_recipe",
      recordId: recipeCounterId(colorId, recipe.id),
      version,
    };
  });
}

export function historicalVersionFloors(row: {
  entity: string;
  recordId: string;
  version: number;
  data: string;
  beforeData?: string | null;
}): VersionFloor[] {
  const entries: VersionFloor[] = [
    {
      entity: row.entity,
      recordId: row.recordId,
      version: row.version,
    },
  ];
  if (row.entity !== "color") return entries;
  for (const text of [row.data, row.beforeData]) {
    if (!text) continue;
    const value = parseJson(text);
    if (value === null) continue;
    if (typeof value !== "object" || Array.isArray(value)) {
      throw new HistoryError("history_preparing", 503);
    }
    if ("recipes" in value)
      entries.push(...recipeVersionFloors(row.recordId, value.recipes));
  }
  return entries;
}

/** Checkpoint and floors commit together; failures never authorize history deletion. */
export async function backfillHistoryCounters(
  db: Database,
  requested = 5,
): Promise<{ done: boolean; processed: number }> {
  const limit = Math.max(1, Math.min(10, Math.trunc(requested) || 5));
  return db.transaction(async (tx) => {
    const initial = JSON.stringify({ phase: "history", after: "" });
    await tx
      .insert(appSettings)
      .values({
        key: HISTORY_BACKFILL_KEY,
        value: initial,
        updatedAt: new Date().toISOString(),
      })
      .onDuplicateKeyUpdate({ set: { key: sql`${appSettings.key}` } });
    const [stored] = await tx
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, HISTORY_BACKFILL_KEY))
      .limit(1)
      .for("update");
    if (!stored) throw new HistoryError("history_preparing", 503);
    const checkpoint = readCheckpoint(stored.value);
    if (!checkpoint) {
      // Remembering a floor twice is a no-op, so an unreadable checkpoint
      // restarts the walk instead of failing every scheduled run with the
      // same damaged value and never finishing.
      console.error("history_backfill_checkpoint_reset");
    }
    let state: z.output<typeof checkpointSchema> = checkpoint ?? {
      phase: "history",
      after: "",
    };
    let processed = 0;
    while (processed < limit && state.phase !== "done") {
      if (state.phase === "history") {
        const [row] = await tx
          .select()
          .from(history)
          .where(state.after ? gt(history.id, state.after) : undefined)
          .orderBy(asc(history.id))
          .limit(1);
        if (!row) {
          state = { phase: "colors", after: "" };
          continue;
        }
        await rememberVersionFloors(tx, historicalVersionFloors(row));
        state.after = row.id;
      } else {
        const [row] = await tx
          .select({ id: colors.id, recipes: colors.recipes })
          .from(colors)
          .where(state.after ? gt(colors.id, state.after) : undefined)
          .orderBy(asc(colors.id))
          .limit(1);
        if (!row) {
          state = { phase: "done", after: "" };
          continue;
        }
        await rememberVersionFloors(
          tx,
          recipeVersionFloors(row.id, parseJson(row.recipes)),
        );
        state.after = row.id;
      }
      processed++;
    }
    await tx
      .update(appSettings)
      .set({
        value: JSON.stringify(state),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(appSettings.key, HISTORY_BACKFILL_KEY));
    return { done: state.phase === "done", processed };
  });
}

/** Only the scheduled maintenance path calls this; request reads never purge. */
export async function cleanupExpiredHistory(
  db: Database,
  requested = 100,
  now = new Date(),
): Promise<number> {
  if (!(await historyBackfillComplete(db))) return 0;
  const limit = Math.max(1, Math.min(200, Math.trunc(requested) || 100));
  const cutoff = historyCutoff(now);
  const rows = await db
    .select({ id: history.id })
    .from(history)
    .where(lte(history.at, cutoff))
    .orderBy(asc(history.at), asc(history.id))
    .limit(limit);
  if (rows.length === 0) return 0;
  const result = await db.delete(history).where(
    and(
      inArray(
        history.id,
        rows.map((row) => row.id),
      ),
      lte(history.at, cutoff),
    ),
  );
  return changedRows(result);
}
