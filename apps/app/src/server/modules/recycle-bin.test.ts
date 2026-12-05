import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { recycleBinCriteriaSchema } from "@kataria-syntex/shared/recycle-bin";
import { listRecycleBinPage } from "./recycle-bin";

type SqlRecord = Record<string, string | number | null>;

function splitSelectFields(query: string): string[] {
  const rawSelect = /^select (?:distinct )?(.+?) from /is.exec(query)?.[1];
  if (!rawSelect) return [];
  const fieldList: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < rawSelect.length; i++) {
    if (rawSelect[i] === "(") depth++;
    else if (rawSelect[i] === ")") depth--;
    else if (depth === 0 && rawSelect.startsWith(", ", i)) {
      fieldList.push(rawSelect.slice(start, i));
      start = i + 2;
    }
  }
  fieldList.push(rawSelect.slice(start));
  return fieldList.map(
    (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field.trim(),
  );
}

function makeMockDb(handler: (query: string) => SqlRecord[]) {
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
      )
        throw new Error("invalid_test_request");
      const queryText = body.query;
      queries.push(queryText);
      const rows = handler(queryText);
      const fields = splitSelectFields(queryText);
      const isCount =
        queryText.includes("count(*)") && !queryText.includes("`order_lines`");
      return Response.json(
        {
          rows: rows.map((row) =>
            isCount
              ? [row.total, row.count].map((v) =>
                  v === undefined || v === null ? null : String(v),
                )
              : fields.map((field, colIdx) => {
                  const camel = field.replace(/_([a-z])/g, (_, ch: string) =>
                    ch.toUpperCase(),
                  );
                  let value =
                    row[field] ??
                    row[camel] ??
                    (fields.length === 1 ? Object.values(row)[0] : undefined);
                  if (
                    value === undefined &&
                    queryText.includes("from `raw_entries`")
                  ) {
                    if (colIdx === 6) value = row.retained;
                    if (colIdx === 7) value = row.referenced;
                  }
                  if (
                    value === undefined &&
                    queryText.includes("from `orders`") &&
                    colIdx === 5
                  ) {
                    value = row.lineCount;
                  }
                  return value === undefined || value === null
                    ? null
                    : String(value);
                }),
          ),
          types: (isCount ? ["total", "count"] : fields).map((name, colIdx) => {
            const camel = name.replace(/_([a-z])/g, (_, ch: string) =>
              ch.toUpperCase(),
            );
            const sample =
              rows[0]?.[name] ??
              rows[0]?.[camel] ??
              (colIdx === 6
                ? rows[0]?.retained
                : colIdx === 7
                  ? rows[0]?.referenced
                  : queryText.includes("from `orders`") && colIdx === 5
                    ? rows[0]?.lineCount
                    : undefined);
            return {
              name,
              type: typeof sample === "number" ? "DOUBLE" : "VARCHAR",
            };
          }),
          rowsAffected: 0,
        },
        { headers: { "TiDB-Session": "recycle-bin-test-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

describe("listRecycleBinPage", () => {
  test("merges cross-table top batches, preserves protected expiry-free receipts, and emits bidirectional cursors", async () => {
    const scope = "s".repeat(43);
    const now = new Date("2026-11-26T12:00:00.000Z");
    const rawRows: SqlRecord[] = Array.from({ length: 30 }, (_, index) => ({
      id: `raw-${String(index + 1).padStart(3, "0")}`,
      supplierName: "Shreeji Yarns",
      lotNo: `LOT-${index + 1}`,
      netKg: 100 + index,
      date: "2026-11-20",
      deletedAt: `2026-11-25T10:${String(59 - index).padStart(2, "0")}:00.000Z`,
      retained: index === 0 ? 1 : 0,
      referenced: index === 1 ? 1 : 0,
    }));
    const orderRows: SqlRecord[] = Array.from({ length: 25 }, (_, index) => ({
      id: `ord-${String(index + 1).padStart(3, "0")}`,
      number: 100 + index,
      partyName: "Kataria Client",
      date: "2026-11-21",
      deletedAt: `2026-11-25T09:${String(59 - index).padStart(2, "0")}:00.000Z`,
      lineCount: 2,
    }));

    const { db, queries } = makeMockDb((query) => {
      if (query.includes("limit 51") && query.includes("from `raw_entries`"))
        return rawRows;
      if (query.includes("count(*)") && query.includes("from `raw_entries`"))
        return [{ total: 40, count: 35 }];
      if (query.includes("limit 51") && query.includes("from `orders`"))
        return orderRows;
      if (query.includes("count(*)") && query.includes("from `orders`"))
        return [{ total: 30, count: 25 }];
      if (
        query.includes("limit 51") &&
        query.includes("from `operation_records`")
      )
        return [];
      if (
        query.includes("count(*)") &&
        query.includes("from `operation_records`")
      )
        return [{ total: 0, count: 0 }];
      throw new Error(`Unexpected query: ${query}`);
    });

    const page1 = await listRecycleBinPage(
      db,
      recycleBinCriteriaSchema.parse({ sort: "purgeAt", direction: "asc" }),
      scope,
      undefined,
      now,
    );

    expect(page1.items).toHaveLength(50);
    expect(page1.summary).toEqual({ count: 60, total: 70 });
    expect(page1.prevCursor).toBeNull();
    expect(page1.nextCursor).not.toBeNull();
    // Unprotected rows come before protected rows (purgeAt === null at tail on page 2)
    expect(page1.items[0]?.purgeAt).not.toBeNull();

    const purgeQuery = queries.find(
      (q) => q.includes("from `raw_entries`") && q.includes("limit 51"),
    );
    expect(purgeQuery).toContain("limit 51");
    expect(purgeQuery).toContain("exists");
    // The bin is cross-company, so each batch carries its company name along.
    expect(purgeQuery).toContain("left join `companies`");
    expect(purgeQuery).toContain("`companies`.`name`");

    const orderBatch = queries.find(
      (q) => q.includes("from `orders`") && q.includes("limit 51"),
    );
    expect(orderBatch).toContain("left join `companies`");

    const back = await listRecycleBinPage(
      db,
      recycleBinCriteriaSchema.parse({ sort: "purgeAt", direction: "asc" }),
      scope,
      { ...page1.nextCursor!, edge: "prev" },
      now,
    );
    expect(back.items).toHaveLength(50);
    expect(back.prevCursor?.edge).toBe("prev");
  });
});
