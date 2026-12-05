import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { MasterInput, MasterRecord } from "@kataria-syntex/shared/masters";
import { history, versionCounters, appSettings } from "../db/schema";
import type { Db, Transaction } from "./db";
import { versionRecipes } from "../modules/master-recipes";

export const HISTORY_BACKFILL_KEY = "history-counters-v1";
const MAX_VERSION = 2_147_483_647;

export class HistoryError extends Error {
  constructor(
    public readonly code:
      "history_preparing" | "history_version_exhausted" | "not_found",
    public readonly status: 503 | 409 | 404,
  ) {
    super(code);
    this.name = "HistoryError";
  }
}

export type VersionFloor = {
  entity: string;
  recordId: string;
  version: number;
};

export function counterKey(entity: string, recordId: string): string {
  if (
    !/^[a-z_]{1,24}$/.test(entity) ||
    recordId.length < 1 ||
    recordId.length > 80
  ) {
    throw new HistoryError("history_preparing", 503);
  }
  return `${entity}:${recordId}`;
}

export function recipeCounterId(colorId: string, recipeId: string): string {
  return `${colorId.length}:${colorId}${recipeId}`;
}

function checkedVersion(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_VERSION) {
    throw new HistoryError("history_version_exhausted", 409);
  }
  return value;
}

/** One statement, even when a color has many current/removed recipe identities. */
export async function rememberVersionFloors(
  tx: Transaction,
  entries: readonly VersionFloor[],
): Promise<void> {
  if (entries.length > 128) throw new HistoryError("history_preparing", 503);
  const floors = new Map<string, number>();
  for (const entry of entries) {
    const key = counterKey(entry.entity, entry.recordId);
    const value = checkedVersion(entry.version);
    floors.set(key, Math.max(floors.get(key) ?? 0, value));
  }
  if (floors.size === 0) return;
  await tx
    .insert(versionCounters)
    .values([...floors].map(([key, lastVersion]) => ({ key, lastVersion })))
    .onDuplicateKeyUpdate({
      set: {
        lastVersion: sql`GREATEST(${versionCounters.lastVersion}, VALUES(last_version))`,
      },
    });
}

/**
 * The counter row stays locked until the surrounding business transaction ends.
 * A live counter answers in two round trips: lock it, then bump it. Only the
 * first revision of a record still seeds the counter from its retained history,
 * because a counter is never deleted and every later revision keeps it ahead.
 */
export async function allocateRecordVersion(
  tx: Transaction,
  entity: string,
  recordId: string,
): Promise<number> {
  const key = counterKey(entity, recordId);
  const locked = (
    await tx
      .select({ version: versionCounters.lastVersion })
      .from(versionCounters)
      .where(eq(versionCounters.key, key))
      .limit(1)
      .for("update")
  )[0];
  if (locked) {
    const next = checkedVersion(Number(locked.version) + 1);
    await tx
      .update(versionCounters)
      .set({ lastVersion: next })
      .where(eq(versionCounters.key, key));
    return next;
  }
  const [legacy] = await tx
    .select({ version: history.version })
    .from(history)
    .where(and(eq(history.entity, entity), eq(history.recordId, recordId)))
    .orderBy(desc(history.version))
    .limit(1);
  await rememberVersionFloors(tx, [
    { entity, recordId, version: Number(legacy?.version ?? 0) },
  ]);
  const seeded = (
    await tx
      .select({ version: versionCounters.lastVersion })
      .from(versionCounters)
      .where(eq(versionCounters.key, key))
      .limit(1)
      .for("update")
  )[0];
  if (!seeded) throw new HistoryError("history_preparing", 503);
  const first = checkedVersion(Number(seeded.version) + 1);
  await tx
    .update(versionCounters)
    .set({ lastVersion: first })
    .where(eq(versionCounters.key, key));
  return first;
}

export async function historyBackfillComplete(db: Db): Promise<boolean> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, HISTORY_BACKFILL_KEY))
    .limit(1);
  if (!row) return false;
  let state: unknown;
  try {
    state = JSON.parse(row.value);
  } catch {
    // An unreadable checkpoint would otherwise read as "never backfilled" and
    // block every later write with no trace: name the problem, never the value.
    console.error("history_backfill_state_unreadable");
    return false;
  }
  return (
    typeof state === "object" &&
    state !== null &&
    "phase" in state &&
    state.phase === "done"
  );
}

/** Revisions come from durable counters, never a scan of retained snapshots. */
export async function versionColorRecipes(
  tx: Transaction,
  input: MasterInput,
  current: MasterRecord | undefined,
  colorId: string,
): Promise<MasterInput> {
  if (input.kind !== "color") return input;
  const previous = current?.kind === "color" ? current.recipes : [];
  const identities = new Map(
    [...previous, ...input.recipes].map((recipe) => [
      recipe.id,
      counterKey("color_recipe", recipeCounterId(colorId, recipe.id)),
    ]),
  );
  if (identities.size === 0) return input;
  const existing = await tx
    .select({
      key: versionCounters.key,
      version: versionCounters.lastVersion,
    })
    .from(versionCounters)
    .where(inArray(versionCounters.key, [...identities.values()]));
  const known = new Set(existing.map((row) => row.key));
  const unknownReintroduced =
    current &&
    input.recipes.some(
      (recipe) =>
        !previous.some((old) => old.id === recipe.id) &&
        !known.has(
          counterKey("color_recipe", recipeCounterId(colorId, recipe.id)),
        ),
    );
  if (unknownReintroduced && !(await historyBackfillComplete(tx))) {
    throw new HistoryError("history_preparing", 503);
  }
  // Capture removed identities too, before replacing the current recipe array.
  const initial: VersionFloor[] = [
    ...previous.map((recipe) => ({
      entity: "color_recipe",
      recordId: recipeCounterId(colorId, recipe.id),
      version: recipe.version,
    })),
    ...input.recipes.map((recipe) => ({
      entity: "color_recipe",
      recordId: recipeCounterId(colorId, recipe.id),
      version: 0,
    })),
  ];
  await rememberVersionFloors(tx, initial);
  const locked = await tx
    .select({
      key: versionCounters.key,
      version: versionCounters.lastVersion,
    })
    .from(versionCounters)
    .where(inArray(versionCounters.key, [...identities.values()]))
    .orderBy(versionCounters.key)
    .for("update");
  const allocated = new Map(
    locked.map((row) => [row.key, Number(row.version)]),
  );
  const maximums = new Map(
    input.recipes.map((recipe) => {
      const value = allocated.get(
        counterKey("color_recipe", recipeCounterId(colorId, recipe.id)),
      );
      if (value === undefined) throw new HistoryError("history_preparing", 503);
      return [recipe.id, checkedVersion(value)] as const;
    }),
  );
  let revised: MasterInput;
  try {
    revised = versionRecipes(input, current, maximums);
  } catch {
    // Same answer as before; the trace says which recipe revision failed so a
    // malformed recipe array is not mistaken for an exhausted counter.
    console.error("history_recipe_revision_failed");
    throw new HistoryError("history_version_exhausted", 409);
  }
  if (revised.kind !== "color")
    throw new HistoryError("history_preparing", 503);
  const next: VersionFloor[] = revised.recipes
    .filter((recipe) => recipe.version > (maximums.get(recipe.id) ?? 0))
    .map((recipe) => ({
      entity: "color_recipe",
      recordId: recipeCounterId(colorId, recipe.id),
      version: recipe.version,
    }));
  await rememberVersionFloors(tx, next);
  return revised;
}
