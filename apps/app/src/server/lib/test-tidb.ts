/**
 * Test-only stand-in for TiDB: the real Drizzle TiDB driver, with SQLite
 * running the SQL it sends. Tables come from the Drizzle schema, so rows,
 * unique keys and counts behave; row locks and isolation do not.
 */
import { Database as Sqlite, type SQLQueryBindings } from "bun:sqlite";
import { connect } from "@tidbcloud/serverless";
import { is } from "drizzle-orm";
import { getTableConfig, MySqlTable } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/tidb-serverless";
import * as schema from "../db/schema";

const UNESCAPED: Record<string, string> = {
  n: "\n",
  r: "\r",
  t: "\t",
  0: "\0",
  b: "\b",
  Z: "\x1a",
};

/** MySQL text literals become bound parameters; the few dialect words are mapped. */
function translate(query: string) {
  query = query
    .replace(/\bleft\((`[^ ]+`), (\d+)\)/gi, "substr($1, 1, $2)")
    .replace(/\bright\((`[^ ]+`), (\d+)\)/gi, "substr($1, length($1) - $2 + 1)")
    .replace(/\bchar_length\(/gi, "length(")
    // SQLite has no regexp. Only the running number test uses one.
    .replace(/ regexp '[^']+'/gi, " not glob '*[^0-9]*'");
  const params: SQLQueryBindings[] = [];
  let sql = "";
  for (let index = 0; index < query.length; index++) {
    if (query[index] !== "'") {
      sql += query[index];
      continue;
    }
    let value = "";
    for (index++; index < query.length && query[index] !== "'"; index++) {
      if (query[index] === "\\") {
        const next = query[++index];
        value += UNESCAPED[next] ?? next;
      } else value += query[index];
    }
    sql += "?";
    params.push(value);
  }
  sql = sql
    .replace(/ for update$/i, "")
    .replace(/ on duplicate key update (.*)$/i, (_match, set: string) => {
      const changes = set.replace(/\bvalues\((`\w+`)\)/gi, "excluded.$1");
      return ` on conflict do update set ${changes}`;
    })
    .replace(/\bgreatest\(/gi, "max(")
    // SQLite's json_extract already answers plain text.
    .replace(/\bjson_unquote\(/gi, "(")
    .replace(/ as signed\)/gi, " as integer)");
  // MySQL writes an omitted column as `default`; the table default applies.
  if (/^insert /i.test(sql)) sql = sql.replace(/\bdefault\b/gi, "null");
  return { sql, params };
}

function createTables(sqlite: Sqlite) {
  for (const table of Object.values(schema)) {
    if (!is(table, MySqlTable)) continue;
    const { name, columns, indexes, primaryKeys } = getTableConfig(table);
    const fields = columns.map((column) => {
      const fallback = column.default;
      return [
        `\`${column.name}\` ${column.getSQLType()}`,
        column.primary && primaryKeys.length === 0 ? "PRIMARY KEY" : "",
        column.notNull ? "NOT NULL ON CONFLICT REPLACE" : "",
        column.isUnique ? "UNIQUE" : "",
        typeof fallback === "number"
          ? `DEFAULT ${fallback}`
          : typeof fallback === "string"
            ? `DEFAULT '${fallback}'`
            : "",
      ].join(" ");
    });
    for (const pk of primaryKeys) {
      const keys = pk.columns.map((column) => `\`${column.name}\``);
      fields.push(`PRIMARY KEY (${keys.join(", ")})`);
    }
    sqlite.exec(`create table \`${name}\` (${fields.join(", ")})`);
    for (const item of indexes) {
      const { config } = item;
      if (!config.unique) continue;
      const keys = config.columns.map(
        (column) => `\`${(column as { name: string }).name}\``,
      );
      sqlite.exec(
        `create unique index \`${config.name}\` on \`${name}\` (${keys.join(", ")})`,
      );
    }
  }
}

export function testTidb() {
  const sqlite = new Sqlite(":memory:");
  createTables(sqlite);
  const queries: string[] = [];

  function run(query: string) {
    if (/^(begin|commit|rollback)$/i.test(query)) {
      sqlite.exec(query);
      return { rows: [], types: [], rowsAffected: 0 };
    }
    const { sql, params } = translate(query);
    const statement = sqlite.prepare(sql);
    if (!/^select /i.test(sql))
      return {
        rows: [],
        types: [],
        rowsAffected: statement.run(...params).changes,
      };
    const rows = statement.values(...params);
    const types = (rows[0] ?? []).map((_, index) => {
      const sample = rows.find((row) => row[index] !== null)?.[index];
      return {
        name: `c${index}`,
        type:
          typeof sample === "number"
            ? rows.every((row) => Number.isInteger(row[index] ?? 0))
              ? "INT"
              : "DOUBLE"
            : "VARCHAR",
      };
    });
    return {
      rows: rows.map((row) =>
        row.map((value) => (value === null ? null : String(value))),
      ),
      types,
      rowsAffected: 0,
    };
  }

  /** Answers one driver request; also usable behind a spied `fetch`. */
  async function answer(body: unknown): Promise<Response> {
    const { query } = JSON.parse(String(body)) as { query: string };
    queries.push(query);
    try {
      return Response.json(run(query), {
        headers: { "TiDB-Session": "test-tidb" },
      });
    } catch (error) {
      if (!/UNIQUE constraint failed/.test(String(error))) throw error;
      return Response.json(
        { message: "Duplicate entry", code: "1062" },
        { status: 400 },
      );
    }
  }

  const db = drizzle({
    client: connect({
      host: "database.example.invalid",
      username: "test",
      password: "test",
      database: "test",
      fetch: (_url: string, init?: { body?: unknown }) => answer(init?.body),
    }),
  });

  /** One row per object; unnamed columns take their table defaults. */
  function insert(table: string, ...rows: Record<string, SQLQueryBindings>[]) {
    for (const row of rows) {
      const names = Object.keys(row);
      sqlite
        .prepare(
          `insert into \`${table}\` (${names.map((name) => `\`${name}\``).join(", ")}) values (${names.map(() => "?").join(", ")})`,
        )
        .run(...names.map((name) => row[name]));
    }
  }

  const all = <Row = Record<string, string | number | null>>(
    query: string,
    ...params: SQLQueryBindings[]
  ) => sqlite.query<Row, SQLQueryBindings[]>(query).all(...params);

  return { db, sqlite, queries, answer, insert, all };
}

export type TestTidb = ReturnType<typeof testTidb>;
