import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { masterInputSchema } from "@kataria-syntex/shared/masters";
import { type Database } from "./db";
import { appendVersion, listVersions, retainedVersion } from "./history";
import {
  allocateRecordVersion,
  counterKey,
  recipeCounterId,
  versionColorRecipes,
} from "./history-counters";
import {
  backfillHistoryCounters,
  cleanupExpiredHistory,
  historicalVersionFloors,
} from "./history-maintenance";

type Step = {
  query: RegExp;
  rows?: (string | null)[][];
  types?: { name: string; type: string }[];
  changed?: number;
  error?: { code: string; message: string };
  inspect?: (body: { query: string }) => void;
};

function database(steps: Step[]): { db: Database; done: () => void } {
  let cursor = 0;
  const client = connect({
    host: "history.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const body: unknown = JSON.parse(init?.body ?? "{}");
      if (
        typeof body !== "object" ||
        body === null ||
        !("query" in body) ||
        typeof body.query !== "string"
      ) {
        throw new Error("invalid_test_query");
      }
      const step = steps[cursor++];
      if (!step) throw new Error("unexpected_test_query");
      expect(body.query).toMatch(step.query);
      step.inspect?.({ query: body.query });
      if (cursor > 1 && steps[0]?.query.test("BEGIN")) {
        expect(init?.headers["TiDB-Session"]).toBe("history-session");
      }
      return Response.json(
        step.error ?? {
          rows: step.rows ?? [],
          types: step.types ?? [],
          rowsAffected: step.changed ?? 0,
        },
        {
          status: step.error ? 400 : 200,
          headers: { "TiDB-Session": "history-session" },
        },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(cursor).toBe(steps.length),
  };
}

const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };
const floor: Step = {
  query: /^insert into .history_version_counters.*GREATEST/,
  changed: 1,
};
/**
 * The one locked read answers both numbers: the counter and the newest version
 * the record still retains. The plain `last_version` column with `limit 1` on
 * the primary key is what keeps TiDB on `PointGet` + `SelectLock`, so the row it
 * locks is the counter itself; an aggregate over that row would lock nothing.
 */
const counterRead =
  /^select `last_version`, COALESCE\(.*\) as `legacy_max` from `history_version_counters` where `history_version_counters`\.`key` = .* limit .* for update$/;
const counter = (lastVersion: number, legacyMax: number): Step => ({
  query: counterRead,
  inspect: (body) => {
    expect(body.query).toContain("MAX(`history`.`version`)");
    expect(body.query).not.toMatch(/max\(`last_version`\)/i);
  },
  rows: [[String(lastVersion), String(legacyMax)]],
  types: [
    { name: "last_version", type: "INT" },
    { name: "legacy_max", type: "INT" },
  ],
});
/** The locked read of a counter row that does not exist yet answers no rows. */
const noCounter: Step = {
  query: counterRead,
  types: [
    { name: "last_version", type: "INT" },
    { name: "legacy_max", type: "INT" },
  ],
};
/** An idempotent seed at zero: a competing seed can only keep its own number. */
const seedCounter: Step = {
  query:
    /^insert into `history_version_counters` \(`key`, `last_version`\) values \(.*, 0\) on duplicate key update `key` = `history_version_counters`\.`key`$/,
  changed: 1,
};
/** Bumping a live counter can never lower it, whatever the batch did. */
const bump = (next: number): Step => ({
  query: /^update .history_version_counters. set .last_version. = GREATEST/,
  changed: 1,
  inspect: (body) => expect(body.query).toContain(`, ${next})`),
});
const checkpoint = (phase: string, after = "", locked = false): Step => ({
  query: locked
    ? /^select .*app_settings.*for update$/
    : /^select .*app_settings/,
  rows: [[JSON.stringify({ phase, after })]],
  types: [{ name: "value", type: "VARCHAR" }],
});

describe("history storage contracts through the TiDB driver", () => {
  test("a durable counter ahead of purged history keeps allocating past it", async () => {
    const { db, done } = database([begin, counter(7, 0), bump(8), commit]);
    expect(
      await db.transaction((tx) =>
        allocateRecordVersion(tx, "color_recipe", "record-a"),
      ),
    ).toBe(8);
    done();
  });

  test("a counter behind retained history repairs itself instead of colliding", async () => {
    // Backfill seeds floors in random id order, so a counter row can sit behind
    // the versions its record already carries. Allocating must clear that floor.
    const { db, done } = database([begin, counter(4, 12), bump(13), commit]);
    expect(
      await db.transaction((tx) =>
        allocateRecordVersion(tx, "color_recipe", "record-a"),
      ),
    ).toBe(13);
    done();
  });

  test("the first revision of an unseeded record allocates past its history", async () => {
    // The seed runs at zero and the re-read locks the row that now exists, so
    // the newest retained version still lifts the first allocation past it.
    const { db, done } = database([
      begin,
      noCounter,
      seedCounter,
      counter(0, 12),
      bump(13),
      commit,
    ]);
    expect(
      await db.transaction((tx) =>
        allocateRecordVersion(tx, "company", "record-a"),
      ),
    ).toBe(13);
    done();
  });

  test("a counter seeded by a competing edit between the read and the seed still allocates past it", async () => {
    const { db, done } = database([
      begin,
      noCounter,
      seedCounter,
      counter(5, 0),
      bump(6),
      commit,
    ]);
    expect(
      await db.transaction((tx) =>
        allocateRecordVersion(tx, "company", "record-a"),
      ),
    ).toBe(6);
    done();
  });

  test("the first version of a record without history starts at one", async () => {
    const { db, done } = database([
      begin,
      noCounter,
      seedCounter,
      counter(0, 0),
      bump(1),
      commit,
    ]);
    expect(
      await db.transaction((tx) =>
        allocateRecordVersion(tx, "company", "record-a"),
      ),
    ).toBe(1);
    done();
  });

  test("integer exhaustion rolls back instead of wrapping or reusing a version", async () => {
    const { db, done } = database([begin, counter(2_147_483_647, 0), rollback]);
    await expect(
      db.transaction((tx) => allocateRecordVersion(tx, "company", "record-a")),
    ).rejects.toMatchObject({ code: "history_version_exhausted" });
    done();
  });

  test("history that outran an exhausted counter also rolls back", async () => {
    const { db, done } = database([begin, counter(0, 2_147_483_647), rollback]);
    await expect(
      db.transaction((tx) => allocateRecordVersion(tx, "company", "record-a")),
    ).rejects.toMatchObject({ code: "history_version_exhausted" });
    done();
  });

  test("the audit snapshot and its before evidence share the counter transaction", async () => {
    const { db, done } = database([
      begin,
      counter(4, 0),
      bump(5),
      {
        query: /^insert into .history.*before_data/,
        changed: 1,
        inspect: (body) => {
          expect(JSON.stringify(body)).toContain("Before marker");
          expect(JSON.stringify(body)).toContain("After marker");
        },
      },
      commit,
    ]);
    await db.transaction((tx) =>
      appendVersion(tx, {
        entity: "company",
        recordId: "record-a",
        kind: "edit",
        before: { name: "Before marker" },
        data: { name: "After marker" },
        userId: "owner",
      }),
    );
    done();
  });

  test("a failed audit insert rolls back its counter update", async () => {
    const { db, done } = database([
      begin,
      counter(4, 0),
      bump(5),
      {
        query: /^insert into .history/,
        error: { code: "1062", message: "conflict" },
      },
      rollback,
    ]);
    await expect(
      db.transaction((tx) =>
        appendVersion(tx, {
          entity: "company",
          recordId: "record-a",
          kind: "edit",
          before: { name: "Before" },
          data: { name: "After" },
          userId: "owner",
        }),
      ),
    ).rejects.toThrow();
    done();
  });

  test("restoration rechecks the cutoff with a locked version lookup", async () => {
    const { db, done } = database([
      begin,
      {
        query: /^select .*history.*at.*>.*limit.*for update$/,
        inspect: (body) =>
          expect(JSON.stringify(body)).toContain("2026-09-29T12:00:00.000Z"),
      },
      commit,
    ]);
    expect(
      await db.transaction((tx) =>
        retainedVersion(
          tx,
          "color_recipe",
          "record-a",
          3,
          new Date("2026-10-29T12:00:00.000Z"),
        ),
      ),
    ).toBeUndefined();
    done();
  });

  test("history lists apply their cutoff and cursor in the SQL query", async () => {
    const { db, done } = database([
      {
        query: /^select .*history.*at.*>.*version.*<.*order by.*limit/,
        inspect: (body) =>
          expect(JSON.stringify(body)).toContain("2026-09-29T12:00:00.000Z"),
      },
    ]);
    expect(
      await listVersions(db, "color_recipe", "record-a", {
        beforeVersion: 20,
        limit: 10,
        now: new Date("2026-10-29T12:00:00.000Z"),
      }),
    ).toEqual([]);
    done();
  });

  test("physical cleanup does nothing until backfill has completed", async () => {
    const { db, done } = database([checkpoint("colors", "color-a")]);
    expect(await cleanupExpiredHistory(db)).toBe(0);
    done();
  });

  test("cleanup selects a bounded expired set and rechecks expiry on deletion", async () => {
    const { db, done } = database([
      checkpoint("done"),
      {
        query: /^select .*history.*at.*<=.*order by.*limit/,
        rows: [["old-a"], ["old-b"]],
        types: [{ name: "id", type: "VARCHAR" }],
      },
      { query: /^delete from .history.*id.*in.*at.*<=/, changed: 2 },
    ]);
    expect(await cleanupExpiredHistory(db, 2)).toBe(2);
    done();
  });

  test("backfill floors and its checkpoint commit as one bounded step", async () => {
    const data = JSON.stringify({
      recipes: [{ id: "removed", version: 9 }],
    });
    const { db, done } = database([
      begin,
      { query: /^insert into .app_settings/, changed: 1 },
      checkpoint("history", "old-a", true),
      {
        query: /^select .*history.*id.*>.*order by.*limit/,
        rows: [
          [
            "old-b",
            "color",
            "color-a",
            "4",
            "edit",
            data,
            null,
            "owner",
            "2026-09-01T00:00:00.000Z",
          ],
        ],
        types: [
          { name: "id", type: "VARCHAR" },
          { name: "entity", type: "VARCHAR" },
          { name: "record_id", type: "VARCHAR" },
          { name: "version", type: "INT" },
          { name: "kind", type: "VARCHAR" },
          { name: "data", type: "VARCHAR" },
          { name: "before_data", type: "VARCHAR" },
          { name: "user_id", type: "VARCHAR" },
          { name: "at", type: "VARCHAR" },
        ],
      },
      floor,
      {
        query: /^update .app_settings/,
        changed: 1,
        inspect: (body) => expect(JSON.stringify(body)).toContain("old-b"),
      },
      commit,
    ]);
    expect(await backfillHistoryCounters(db, 1)).toEqual({
      done: false,
      processed: 1,
    });
    done();
  });

  test("an empty final scan marks completed backfill before cleanup may run", async () => {
    const { db, done } = database([
      begin,
      { query: /^insert into .app_settings/ },
      checkpoint("colors", "last-color", true),
      { query: /^select .*colors.*id.*>.*order by.*limit/ },
      {
        query: /^update .app_settings/,
        inspect: (body) => expect(JSON.stringify(body)).toContain("done"),
      },
      commit,
    ]);
    expect(await backfillHistoryCounters(db, 2)).toEqual({
      done: true,
      processed: 0,
    });
    done();
  });
});

const color = masterInputSchema.parse({
  kind: "color",
  name: "Maroon",
  recipes: [
    {
      id: "recipe-a",
      yarnName: "Polyester",
      items: [{ name: "Red", gramsPerKg: 15 }],
    },
  ],
});
if (color.kind !== "color") throw new Error("invalid_fixture");
const recipeKey = counterKey(
  "color_recipe",
  recipeCounterId("color-a", "recipe-a"),
);
const recipeRows = (value: number, locked = false): Step => ({
  query: locked
    ? /^select .*history_version_counters.*for update$/
    : /^select .*history_version_counters/,
  rows: [[recipeKey, String(value)]],
  types: [
    { name: "key", type: "VARCHAR" },
    { name: "last_version", type: "INT" },
  ],
});

describe("durable recipe revisions", () => {
  test("client-supplied revision cannot choose the allocated number", async () => {
    const { db, done } = database([
      begin,
      { query: /^select .*history_version_counters/ },
      floor,
      recipeRows(0, true),
      floor,
      commit,
    ]);
    const result = await db.transaction((tx) =>
      versionColorRecipes(
        tx,
        {
          ...color,
          recipes: color.recipes.map((recipe) => ({ ...recipe, version: 500 })),
        },
        undefined,
        "color-a",
      ),
    );
    expect(result).toMatchObject({ recipes: [{ version: 1 }] });
    done();
  });

  test("a reintroduced recipe uses its durable maximum without old snapshots", async () => {
    const { db, done } = database([
      begin,
      recipeRows(12),
      floor,
      recipeRows(12, true),
      floor,
      commit,
    ]);
    const result = await db.transaction((tx) =>
      versionColorRecipes(
        tx,
        color,
        { ...color, id: "color-a", recipes: [] },
        "color-a",
      ),
    );
    expect(result).toMatchObject({ recipes: [{ version: 13 }] });
    done();
  });

  test("unknown removed identities wait for backfill instead of reusing a number", async () => {
    const { db, done } = database([
      begin,
      { query: /^select .*history_version_counters/ },
      checkpoint("history"),
      rollback,
    ]);
    await expect(
      db.transaction((tx) =>
        versionColorRecipes(
          tx,
          color,
          { ...color, id: "color-a", recipes: [] },
          "color-a",
        ),
      ),
    ).rejects.toMatchObject({ code: "history_preparing" });
    done();
  });

  test("an unchanged recipe preserves its actual revision despite a forged input version", async () => {
    const { db, done } = database([
      begin,
      recipeRows(5),
      floor,
      recipeRows(5, true),
      commit,
    ]);
    const previous = {
      ...color,
      id: "color-a",
      recipes: color.recipes.map((recipe) => ({ ...recipe, version: 5 })),
    };
    expect(
      await db.transaction((tx) =>
        versionColorRecipes(
          tx,
          {
            ...color,
            recipes: color.recipes.map((recipe) => ({
              ...recipe,
              version: 99,
            })),
          },
          previous,
          "color-a",
        ),
      ),
    ).toMatchObject({ recipes: [{ version: 5 }] });
    done();
  });

  test("backfill includes removed recipe revisions in before evidence", () => {
    expect(
      historicalVersionFloors({
        entity: "color",
        recordId: "color-a",
        version: 8,
        data: JSON.stringify({ recipes: [] }),
        beforeData: JSON.stringify({
          recipes: [{ id: "recipe-a", version: 7 }],
        }),
      }),
    ).toContainEqual({
      entity: "color_recipe",
      recordId: recipeCounterId("color-a", "recipe-a"),
      version: 7,
    });
  });

  test("malformed legacy recipe evidence blocks backfill instead of being discarded", () => {
    expect(() =>
      historicalVersionFloors({
        entity: "color",
        recordId: "color-a",
        version: 2,
        data: JSON.stringify({ recipes: [{ id: "recipe-a", version: -1 }] }),
      }),
    ).toThrow();
    expect(() =>
      historicalVersionFloors({
        entity: "color",
        recordId: "color-a",
        version: 2,
        data: "not-json",
      }),
    ).toThrow();
  });

  test("compound identities cannot collide through embedded separators", () => {
    expect(recipeCounterId("a:b", "c")).not.toBe(recipeCounterId("a", "b:c"));
  });
});
