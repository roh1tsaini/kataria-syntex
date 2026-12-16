import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import type { Database } from "../lib/db";
import { tagPartiesByUse } from "./masters";

type Reply = {
  rows?: unknown[][];
  types?: { name: string; type: string }[];
  changed?: number;
};
type Query = { query: string };

/**
 * Records every statement, and answers from a handler so a test can assert
 * both the SQL shape and the order the writes ran in. This driver inlines
 * values into the statement text, so assertions read the SQL itself.
 */
function recordingDatabase(reply: (query: string) => Reply | undefined) {
  const queries: Query[] = [];
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const body: unknown = JSON.parse(String(init?.body ?? "{}"));
      if (
        !body ||
        typeof body !== "object" ||
        !("query" in body) ||
        typeof body.query !== "string"
      )
        throw new Error("invalid_test_request");
      queries.push({ query: body.query });
      const step = reply(body.query) ?? {};
      return Response.json(
        {
          rows: step.rows ?? [],
          types: step.types ?? [],
          rowsAffected: step.changed ?? 0,
        },
        { status: 200, headers: { "TiDB-Session": "party-tagging-test" } },
      );
    },
  });
  return { db: drizzle({ client }) as Database, queries };
}

type PartyRow = {
  id: string;
  name: string;
  tags: string;
  deleted?: boolean;
};

const partyColumns = [
  "id",
  "name",
  "address",
  "gstin",
  "mobile",
  "tags",
  "short_code",
  "city",
  "state",
  "print_name_on_document",
  "default_broker_id",
  "booking_station",
  "godown_address",
  "distance_km",
  "created_at",
  "updated_at",
  "deleted_at",
];

function partyRow(row: PartyRow): unknown[] {
  return [
    row.id,
    row.name,
    null,
    null,
    null,
    row.tags,
    null,
    null,
    null,
    1,
    null,
    null,
    null,
    null,
    "2026-01-01T00:00:00.000Z",
    "2026-01-01T00:00:00.000Z",
    row.deleted ? "2026-01-02T00:00:00.000Z" : null,
  ];
}

function baseReply(rows: PartyRow[]) {
  // The locking read filters soft-deleted parties itself.
  const live = rows.filter((row) => !row.deleted).map((row) => partyRow(row));
  return (query: string): Reply | undefined => {
    if (/^BEGIN$|^COMMIT$/i.test(query)) return {};
    if (/^select .* from `parties`.*for update$/i.test(query))
      return {
        rows: live,
        types: partyColumns.map((name) => ({ name, type: "VARCHAR" })),
      };
    if (/^select .* from `locations`/i.test(query))
      return {
        rows: [["loc-1", "p-1", "Main", "Surat", 1]],
        types: [
          { name: "id", type: "VARCHAR" },
          { name: "party_id", type: "VARCHAR" },
          { name: "name", type: "VARCHAR" },
          { name: "address", type: "VARCHAR" },
          { name: "is_default", type: "INT" },
        ],
      };
    if (/^select .* from `job_workers`/i.test(query))
      return {
        rows: [["p-1", 24, 7]],
        types: [
          { name: "party_id", type: "VARCHAR" },
          { name: "capacity_cones", type: "INT" },
          { name: "alert_days", type: "INT" },
        ],
      };
    if (/^update `parties`/i.test(query)) return { changed: 1 };
    if (/^select .* from `history_version_counters`.*for update$/i.test(query))
      return {
        rows: [["1", "0"]],
        types: [
          { name: "last_version", type: "INT" },
          { name: "legacy_max", type: "INT" },
        ],
      };
    if (/^update `history_version_counters`/i.test(query))
      return { changed: 1 };
    if (/^insert into `history`/i.test(query)) return { changed: 1 };
    return undefined;
  };
}

/** A MySQL string literal back to its text. */
function sqlText(literal: string): string {
  const inner =
    literal.startsWith("'") && literal.endsWith("'")
      ? literal.slice(1, -1)
      : literal;
  return inner.replace(/''/g, "'").replace(/\\(.)/g, "$1");
}

/** Column values of an insert, split at top-level commas and decoded. */
function insertValues(query: Query): Record<string, string> {
  const match = /^insert into `[^`]+` \(([^)]+)\) values \((.*)\)$/i.exec(
    query.query,
  );
  if (!match?.[1] || match[2] === undefined) throw new Error("not an insert");
  const columns = match[1]
    .split(", ")
    .map((column) => column.replaceAll("`", ""));
  const raw = match[2];
  const parts: string[] = [];
  let current = "";
  let inString = false;
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (inString) {
      current += char;
      if (char === "\\") {
        index += 1;
        current += raw[index] ?? "";
      } else if (char === "'") inString = false;
    } else if (char === "'") {
      inString = true;
      current += char;
    } else if (char === ",") {
      parts.push(current.trim());
      current = "";
    } else current += char;
  }
  parts.push(current.trim());
  return Object.fromEntries(
    columns.map((column, index) => [column, parts[index] ?? ""]),
  );
}

function updateTags(query: Query): string[] {
  const literal = /set `tags` = ('(?:[^'\\]|\\.)*')/.exec(query.query)?.[1];
  if (!literal) throw new Error("no tags in update");
  const parsed: unknown = JSON.parse(sqlText(literal));
  if (!Array.isArray(parsed)) throw new Error("invalid tags");
  return parsed.map(String);
}

describe("tagPartiesByUse", () => {
  test("tags several parties with one lock, one child read each and accurate versions", async () => {
    const { db, queries } = recordingDatabase(
      baseReply([
        { id: "p-1", name: "Alpha", tags: '["supplier"]' },
        { id: "p-2", name: "Beta", tags: "[]" },
      ]),
    );
    await db.transaction((tx) =>
      tagPartiesByUse(
        tx,
        [
          ["p-2", "customer"],
          ["p-1", "broker"],
          ["p-1", "customer"],
        ],
        "user-1",
      ),
    );

    const locks = queries.filter((query) =>
      /^select .* from `parties`.*for update$/i.test(query.query),
    );
    expect(locks).toHaveLength(1);
    // One ascending IN list, never a per-party lock.
    expect(locks[0]?.query).toContain("in ('p-1', 'p-2')");
    expect(locks[0]?.query).toContain("order by `parties`.`id` asc");
    const childReads = queries.filter((query) =>
      /^select .* from `(locations|job_workers)`/i.test(query.query),
    );
    expect(childReads).toHaveLength(2);
    for (const read of childReads)
      expect(read.query).toContain("in ('p-1', 'p-2')");
    const updates = queries.filter((query) =>
      /^update `parties`/i.test(query.query),
    );
    expect(updates.map(updateTags)).toEqual([
      ["supplier", "broker", "customer"],
      ["customer"],
    ]);
    const versions = queries.filter((query) =>
      /^insert into `history`/i.test(query.query),
    );
    expect(versions).toHaveLength(2);
    expect(versions.map((query) => insertValues(query).record_id)).toEqual([
      "'p-1'",
      "'p-2'",
    ]);
    const before = versions.map((query) =>
      JSON.parse(sqlText(insertValues(query).before_data ?? "null")),
    );
    const after = versions.map((query) =>
      JSON.parse(sqlText(insertValues(query).data ?? "null")),
    );
    expect(before.map((record) => record.tags)).toEqual([["supplier"], []]);
    expect(after.map((record) => record.tags)).toEqual([
      ["supplier", "broker", "customer"],
      ["customer"],
    ]);
    // The version snapshot keeps the related masters read for it.
    expect(after[0].locations).toHaveLength(1);
    expect(after[0].jobWorker).toMatchObject({ capacityCones: 24 });
    expect(before[0].locations).toHaveLength(1);
  });

  test("a party that already carries every tag costs no child read and no version", async () => {
    const { db, queries } = recordingDatabase(
      baseReply([{ id: "p-1", name: "Alpha", tags: '["customer"]' }]),
    );
    await db.transaction((tx) =>
      tagPartiesByUse(tx, new Map([["p-1", ["customer"]]]), "user-1"),
    );

    expect(
      queries.filter((query) => /^select .* from `parties`/i.test(query.query)),
    ).toHaveLength(1);
    expect(
      queries.filter((query) =>
        /^select .* from `(locations|job_workers)`|^update `parties`|^insert into `history`/i.test(
          query.query,
        ),
      ),
    ).toEqual([]);
  });

  test("deduplicates repeated tags for one party into a single version", async () => {
    const { db, queries } = recordingDatabase(
      baseReply([{ id: "p-1", name: "Alpha", tags: '["supplier"]' }]),
    );
    await db.transaction((tx) =>
      tagPartiesByUse(
        tx,
        [
          ["p-1", "customer"],
          ["p-1", "customer"],
          ["p-1", "customer"],
        ],
        "user-1",
      ),
    );

    const updates = queries.filter((query) =>
      /^update `parties`/i.test(query.query),
    );
    expect(updates).toHaveLength(1);
    expect(updates[0] ? updateTags(updates[0]) : []).toEqual([
      "supplier",
      "customer",
    ]);
    expect(
      queries.filter((query) => /^insert into `history`/i.test(query.query)),
    ).toHaveLength(1);
  });

  test("a deleted party is skipped without a version", async () => {
    const { db, queries } = recordingDatabase(
      baseReply([{ id: "p-1", name: "Alpha", tags: "[]", deleted: true }]),
    );
    await db.transaction((tx) =>
      tagPartiesByUse(tx, [["p-1", "customer"]], "user-1"),
    );

    expect(
      queries.filter((query) => /^update `parties`/i.test(query.query)),
    ).toEqual([]);
    expect(
      queries.filter((query) => /^insert into `history`/i.test(query.query)),
    ).toEqual([]);
  });
});
