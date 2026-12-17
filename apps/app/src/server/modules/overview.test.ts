import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { overviewCriteriaSchema } from "@kataria-syntex/shared/overview";
import { AuthorizationError } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { readOverview } from "./overview";

type SqlRecord = Record<string, string | number | null>;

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
      const rawSelect =
        /^select (?:distinct )?(.+?) from /is.exec(queryText)?.[1] ?? "";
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
      const isOpSummary =
        queryText.includes("from `operation_records`") &&
        queryText.includes("count(*)");
      const isSimpleCount = queryText.includes("count(*)") && !isOpSummary;
      const fields = isOpSummary
        ? ["count", "boxesCount", "netKg"]
        : isSimpleCount
          ? ["count"]
          : fieldList.map(
              (field) =>
                [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field.trim(),
            );
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((field) => {
              const camel = field.replace(/_([a-z])/g, (_, ch: string) =>
                ch.toUpperCase(),
              );
              const value =
                row[field] ??
                row[camel] ??
                (fields.length === 1 ? Object.values(row)[0] : undefined);
              return value === undefined || value === null
                ? null
                : String(value);
            }),
          ),
          types: fields.map((name) => {
            const camel = name.replace(/_([a-z])/g, (_, ch: string) =>
              ch.toUpperCase(),
            );
            const sample = rows[0]?.[name] ?? rows[0]?.[camel];
            return {
              name,
              type: typeof sample === "number" ? "DOUBLE" : "VARCHAR",
            };
          }),
          rowsAffected: 0,
        },
        { headers: { "TiDB-Session": "overview-test-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

describe("readOverview", () => {
  test("executes zero unauthorized SQL queries for staff limited to packing.manage", async () => {
    const scope = "s".repeat(43);
    const auth: AuthContext = {
      userId: "user-1",
      sessionId: "sess-1",
      deviceId: "dev-1",
      role: "staff",
      permissionVersion: 1,
      workRoleId: "role-1",
      workRoleVersion: 1,
      workPermissions: ["packing.manage"],
    };
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("from `orders`") || query.includes("'challan'"))
        throw new Error(`Unauthorized query executed: ${query}`);
      if (
        query.includes("from `operation_records`") &&
        query.includes("count(*)")
      )
        return [{ count: 0, boxesCount: 0, netKg: 0 }];
      if (query.includes("from `operation_records`")) return [];
      throw new Error(`Unexpected query: ${query}`);
    });

    const result = await readOverview(
      db,
      auth,
      overviewCriteriaSchema.parse({ company: "c1", q: "surat" }),
      scope,
    );
    expect("allowed" in result && result.allowed).toEqual({
      orders: false,
      packing: true,
      challans: false,
    });
    expect("orders" in result && result.orders).toBeNull();
    expect("challans" in result && result.challans).toBeNull();
    expect(queries.some((q) => q.includes("from `orders`"))).toBe(false);
    expect(queries.some((q) => q.includes("limit 21"))).toBe(true);

    await expect(
      readOverview(
        db,
        auth,
        overviewCriteriaSchema.parse({ company: "c1", lane: "orders" }),
        scope,
      ),
    ).rejects.toThrow(AuthorizationError);
  });
});
