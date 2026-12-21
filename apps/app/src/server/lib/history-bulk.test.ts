import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  allocateRecordVersions,
  BULK_STATEMENT_MAX_BYTES,
  chunkBounded,
  utf8Bytes,
} from "./history-counters";
import { appendVersions } from "./history";

type Reply = { rows: (string | null)[][]; names: string[] };

/**
 * Handler-driven TiDB mock: the handler answers each business statement and
 * every statement is collected for shape assertions.
 */
function mockDb(handle: (query: string) => Reply) {
  const queries: string[] = [];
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
      ) {
        throw new Error("bad_request");
      }
      queries.push(body.query);
      if (
        body.query === "BEGIN" ||
        body.query === "COMMIT" ||
        body.query === "ROLLBACK"
      ) {
        return Response.json(
          { rows: [], types: [], rowsAffected: 0 },
          { headers: { "TiDB-Session": "history-bulk-session" } },
        );
      }
      const { rows, names } = handle(body.query);
      return Response.json(
        {
          rows,
          types: names.map((name) => ({ name, type: "VARCHAR" })),
          rowsAffected: 1,
        },
        { headers: { "TiDB-Session": "history-bulk-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

const literals = (text: string) =>
  [...text.matchAll(/'((?:[^']|'')*)'/g)].map((match) =>
    (match[1] ?? "").replace(/''/g, ""),
  );

const inList = (query: string) =>
  literals(/ in \(([^)]*)\)/.exec(query)?.[1] ?? "");

const business = (queries: string[]) =>
  queries.filter(
    (query) => query !== "BEGIN" && query !== "COMMIT" && query !== "ROLLBACK",
  );

describe("allocateRecordVersions", () => {
  test("locks counters in sorted key order and answers versions in input order", async () => {
    const live = new Map([["color:rec-b", 4]]);
    const { db, queries } = mockDb((query) => {
      if (query.includes("`history_version_counters`")) {
        if (query.startsWith("select")) {
          const keys = inList(query);
          return {
            rows: keys
              .filter((key) => live.has(key))
              .map((key) => [key, String(live.get(key))]),
            names: ["key", "last_version"],
          };
        }
        if (query.startsWith("insert")) {
          // The seed creates the missing counter rows at zero.
          for (const match of query.matchAll(/\('((?:[^']|'')*)',\s*0\)/g)) {
            const key = (match[1] ?? "").replace(/''/g, "'");
            if (!live.has(key)) live.set(key, 0);
          }
        }
        return { rows: [], names: [] };
      }
      if (query.includes("from `history`")) {
        // Only rec-a retains history, up to version 9.
        return { rows: [["rec-a", "9"]], names: ["record_id", "max_version"] };
      }
      return { rows: [], names: [] };
    });

    const versions = await db.transaction((tx) =>
      allocateRecordVersions(tx, [
        { entity: "color", recordId: "rec-c" },
        { entity: "color", recordId: "rec-a" },
        { entity: "color", recordId: "rec-b" },
      ]),
    );

    // Input order was c, a, b: rec-c is new (1), rec-a clears its retained
    // history (10), rec-b clears its live counter (5).
    expect(versions).toEqual([1, 10, 5]);
    const statements = business(queries);
    expect(statements).toHaveLength(5);

    const lockRead = statements[0] ?? "";
    expect(lockRead).toContain("for update");
    expect(lockRead).toContain("order by");
    expect(inList(lockRead)).toEqual([
      "color:rec-a",
      "color:rec-b",
      "color:rec-c",
    ]);

    const seed = statements[1] ?? "";
    expect(seed).toStartWith("insert into `history_version_counters`");
    expect(seed).toContain("on duplicate key update");
    const seededKeys = literals(
      /values (.*?) on duplicate key/i.exec(seed)?.[1] ?? "",
    );
    expect(seededKeys).toEqual(["color:rec-a", "color:rec-c"]);

    const reread = statements[2] ?? "";
    expect(reread).toContain("for update");
    expect(inList(reread)).toEqual(["color:rec-a", "color:rec-c"]);

    const legacyRead = statements[3] ?? "";
    expect(legacyRead).toContain("group by");
    expect(legacyRead).toContain("`history`.`entity` = 'color'");
    expect(inList(legacyRead)).toEqual(["rec-a", "rec-b", "rec-c"]);

    const bump = statements[4] ?? "";
    expect(bump).toStartWith("update `history_version_counters`");
    expect(bump).toContain(
      "when 'color:rec-a' then GREATEST(`history_version_counters`.`last_version`, 10)",
    );
    expect(bump).toContain(
      "when 'color:rec-b' then GREATEST(`history_version_counters`.`last_version`, 5)",
    );
    expect(bump).toContain(
      "when 'color:rec-c' then GREATEST(`history_version_counters`.`last_version`, 1)",
    );
    // The CASE keeps every unlisted counter untouched.
    expect(bump).toContain(
      "else `history_version_counters`.`last_version` end",
    );
  });

  test("a repeated record climbs past the version its own earlier entry took", async () => {
    const { db, queries } = mockDb((query) => {
      if (
        query.startsWith("select") &&
        query.includes("history_version_counters")
      )
        return {
          rows: [["color:rec-a", "3"]],
          names: ["key", "last_version"],
        };
      return { rows: [], names: [] };
    });

    const versions = await db.transaction((tx) =>
      allocateRecordVersions(tx, [
        { entity: "color", recordId: "rec-a" },
        { entity: "color", recordId: "rec-a" },
      ]),
    );

    expect(versions).toEqual([4, 5]);
    const bump = business(queries).find((query) =>
      query.startsWith("update `history_version_counters`"),
    );
    // One counter row moves once, to the final version.
    expect(occurrences(bump ?? "", /when 'color:rec-a' then/g)).toBe(1);
    expect(bump).toContain(
      "when 'color:rec-a' then GREATEST(`history_version_counters`.`last_version`, 5)",
    );
  });

  test("exhaustion aborts before any counter write", async () => {
    const { db, queries } = mockDb((query) => {
      if (
        query.startsWith("select") &&
        query.includes("history_version_counters")
      )
        return {
          rows: [["color:rec-a", String(2_147_483_647)]],
          names: ["key", "last_version"],
        };
      return { rows: [], names: [] };
    });

    await expect(
      db.transaction((tx) =>
        allocateRecordVersions(tx, [{ entity: "color", recordId: "rec-a" }]),
      ),
    ).rejects.toMatchObject({ code: "history_version_exhausted" });

    const statements = business(queries);
    expect(statements.some((query) => query.startsWith("update"))).toBe(false);
    expect(statements.some((query) => query.startsWith("insert"))).toBe(false);
    expect(queries.at(-1)).toBe("ROLLBACK");
  });

  test("an empty batch sends no statements", async () => {
    const { db, queries } = mockDb(() => ({ rows: [], names: [] }));
    expect(
      await db.transaction((tx) => allocateRecordVersions(tx, [])),
    ).toEqual([]);
    expect(business(queries)).toHaveLength(0);
  });
});

describe("appendVersions", () => {
  test("writes every snapshot as one multi-row insert with allocated versions", async () => {
    const { db, queries } = mockDb((query) => {
      if (
        query.startsWith("select") &&
        query.includes("history_version_counters")
      )
        return {
          rows: [
            ["color:rec-a", "2"],
            ["color:rec-b", "7"],
          ],
          names: ["key", "last_version"],
        };
      return { rows: [], names: [] };
    });

    await db.transaction((tx) =>
      appendVersions(tx, [
        {
          entity: "color",
          recordId: "rec-b",
          kind: "edit",
          before: { name: "Old" },
          data: { name: "New" },
          userId: "u1",
        },
        {
          entity: "color",
          recordId: "rec-a",
          kind: "create",
          data: { name: "First" },
          userId: "u1",
        },
      ]),
    );

    const insert = business(queries).find((query) =>
      query.startsWith("insert into `history`"),
    );
    expect(insert).toBeDefined();
    // Both rows ride in one statement, each at its own next version, in
    // input order: rec-b clears 7, rec-a clears 2.
    expect(occurrences(insert ?? "", /, 'color', /g)).toBe(2);
    expect(insert).toContain("'rec-b', 8, 'edit'");
    expect(insert).toContain("'rec-a', 3, 'create'");
    // An undefined before stays a SQL null; an explicit null snapshots "null".
    expect(insert).toContain(", null, 'u1'");
    // Counter work stays flat: one lock read, one legacy read, one bump.
    expect(business(queries)).toHaveLength(4);
  });

  test("validates every snapshot before any counter statement runs", async () => {
    const { db, queries } = mockDb(() => ({ rows: [], names: [] }));

    await expect(
      db.transaction((tx) =>
        appendVersions(tx, [
          {
            entity: "color",
            recordId: "rec-a",
            kind: "edit",
            data: { name: "ok" },
            userId: "u1",
          },
          {
            entity: "color",
            recordId: "rec-b",
            kind: "edit",
            data: { name: "x".repeat(600 * 1024) },
            userId: "u1",
          },
        ]),
      ),
    ).rejects.toMatchObject({ code: "history_preparing" });

    expect(business(queries)).toHaveLength(0);
    expect(queries.at(-1)).toBe("ROLLBACK");
  });

  test("an empty batch sends no statements", async () => {
    const { db, queries } = mockDb(() => ({ rows: [], names: [] }));
    await db.transaction((tx) => appendVersions(tx, []));
    expect(business(queries)).toHaveLength(0);
  });

  test("emitted statements stay under the byte cap with worst-case escaping payloads", async () => {
    // Backslashes and double quotes are the bytes the driver's inline
    // escaping doubles, and JSON already doubles them once, so a payload of
    // them grows the emitted SQL the most per input byte.
    const nasty = { name: '\\"'.repeat(30_000) };
    const entries = Array.from({ length: 5 }, (_, index) => ({
      entity: "color",
      recordId: `rec-${index}`,
      kind: "edit" as const,
      before: nasty,
      data: nasty,
      userId: "u1",
    }));
    const { db, queries } = mockDb((query) => {
      if (
        query.startsWith("select") &&
        query.includes("`history_version_counters`")
      ) {
        // Every counter reads as live at version 0, so no seed runs.
        return {
          rows: inList(query).map((key) => [key, "0"]),
          names: ["key", "last_version"],
        };
      }
      return { rows: [], names: [] };
    });

    await db.transaction((tx) => appendVersions(tx, entries));

    const inserts = business(queries).filter((query) =>
      query.startsWith("insert into `history`"),
    );
    // Each row estimates near 480 KB (two 120 KB snapshots counted twice
    // plus syntax), so the byte bound fits two rows per statement, not the
    // row cap: five entries split 2, 2, 1.
    expect(inserts).toHaveLength(3);
    expect(occurrences(inserts[0] ?? "", /, 'color', /g)).toBe(2);
    expect(occurrences(inserts[1] ?? "", /, 'color', /g)).toBe(2);
    expect(occurrences(inserts[2] ?? "", /, 'color', /g)).toBe(1);
    // The measured SQL bytes stay under the cap the estimates were charged
    // against, and the fullest statement actually approaches it, so the
    // bound genuinely binds rather than never firing.
    for (const insert of inserts) {
      expect(utf8Bytes(insert)).toBeLessThanOrEqual(BULK_STATEMENT_MAX_BYTES);
    }
    expect(utf8Bytes(inserts[0] ?? "")).toBeGreaterThan(800_000);
  });
});

describe("chunkBounded", () => {
  const size = (chunks: number[][]) => chunks.map((chunk) => chunk.length);

  test("splits by row count and keeps order", () => {
    const chunks = chunkBounded([1, 2, 3, 4, 5], () => 1, 2, 1024);
    expect(chunks).toEqual([[1, 2], [3, 4], [5]]);
    expect(size(chunks)).toEqual([2, 2, 1]);
  });

  test("splits by byte bound and always keeps a single oversize row whole", () => {
    const bytes = (row: number) => row;
    expect(chunkBounded([200, 200, 200], bytes, 50, 512)).toEqual([
      [200, 200],
      [200],
    ]);
    expect(chunkBounded([600, 100], bytes, 50, 512)).toEqual([[600], [100]]);
    expect(chunkBounded([], bytes, 50, 512)).toEqual([]);
  });
});

function occurrences(text: string, pattern: RegExp) {
  return [...text.matchAll(pattern)].length;
}
