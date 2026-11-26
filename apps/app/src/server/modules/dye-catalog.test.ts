import { expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { upsertDyeCatalog, type DyeCatalogEntry } from "./dye-catalog";

const sourceUrl = "https://catalog.example.invalid/dyes";
const oldEntry = { key: "blue", name: "Blue", shade: "#143063", sourceUrl };
const newEntry = { key: "red", name: "Red", shade: "#a81f37", sourceUrl };

function mockDatabase(failAt?: number) {
  const statements: string[] = [];
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const body: unknown = JSON.parse(init?.body ?? "{}");
      if (
        !body ||
        typeof body !== "object" ||
        !("query" in body) ||
        typeof body.query !== "string"
      )
        throw new Error("invalid_test_query");
      statements.push(body.query);
      if (statements.length === failAt) {
        return Response.json(
          { code: "upstream_error", message: "test error" },
          { status: 400 },
        );
      }
      return Response.json(
        { rows: [], types: [], rowsAffected: 1 },
        { headers: { "TiDB-Session": "catalog-test" } },
      );
    },
  });
  return { db: drizzle({ client }), statements };
}

test("catalog refresh only inserts and advances last-seen, even when products disappear", async () => {
  const { db, statements } = mockDatabase();
  await upsertDyeCatalog(db, [oldEntry, newEntry], "2026-11-22T00:00:00.000Z");
  await upsertDyeCatalog(db, [newEntry], "2026-11-23T00:00:00.000Z");
  await upsertDyeCatalog(db, [], "2026-11-24T00:00:00.000Z");
  expect(statements).toHaveLength(6);
  expect(statements[0]).toBe("BEGIN");
  expect(statements[2]).toBe("COMMIT");
  expect(statements[3]).toBe("BEGIN");
  expect(statements[5]).toBe("COMMIT");
  const insert = statements[1] ?? "";
  expect(insert).toMatch(/^insert into `dye_catalog`/i);
  expect(insert).toMatch(/values .*blue.*red.*on duplicate key update/i);
  expect(insert.split(/on duplicate key update/i)[1]?.trim()).toBe(
    "`match_key` = VALUES(match_key), `last_seen_at` = GREATEST(`dye_catalog`.`last_seen_at`, VALUES(last_seen_at))",
  );
  // Each row carries its comparable shop form for short-name search.
  expect(insert).toContain("'BLUE'");
  expect(insert).toContain("'RED'");
  expect(statements[4]).toContain("red");
  expect(statements[4]).not.toContain("blue");
});

test("a failed batch rolls back the whole refresh", async () => {
  const { db, statements } = mockDatabase(4);
  const entries = Array.from({ length: 501 }, (_, index): DyeCatalogEntry => ({
    ...oldEntry,
    key: String(index),
    name: `Dye ${index}`,
  }));
  await expect(
    upsertDyeCatalog(db, entries, "2026-11-23T00:00:00.000Z"),
  ).rejects.toThrow();
  expect(statements).toHaveLength(5);
  expect(statements[1]).toContain("Dye 249");
  expect(statements[2]).toContain("Dye 499");
  expect(statements[3]).toContain("Dye 500");
  expect(statements[4]).toBe("ROLLBACK");
});
