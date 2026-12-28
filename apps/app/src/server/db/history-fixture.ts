/**
 * Test support: a TiDB HTTP stand-in that keeps History rows only when their
 * transaction commits, so rollback and replay behave as they would live.
 */
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import type { HistoryChange } from "@kataria-syntex/shared/history";
import { writeAuthority } from "./auth-fixture";

export type FixtureRow = Record<string, string | number | null>;

export type SavedHistory = {
  actorId: string;
  actorName: string;
  area: string;
  action: string;
  entityId: string;
  title: string;
  companyId: string | null;
  changes: HistoryChange[];
};

/** Splits the value tuples of one multi-row insert statement. */
function insertTuples(query: string): (string | null)[][] {
  const tuples: (string | null)[][] = [];
  let at = query.indexOf(" values ") + " values ".length;
  while (query[at] === "(") {
    const tuple: (string | null)[] = [];
    at++;
    while (query[at] !== ")") {
      if (query[at] === "'") {
        let text = "";
        for (at++; query[at] !== "'"; at++) {
          if (query[at] === "\\") {
            at++;
            text +=
              { n: "\n", r: "\r", t: "\t" }[query[at] ?? ""] ?? query[at] ?? "";
          } else text += query[at] ?? "";
        }
        tuple.push(text);
        at++;
      } else {
        const end = /[,)]/.exec(query.slice(at))?.index ?? 0;
        const raw = query.slice(at, at + end);
        tuple.push(raw === "null" ? null : raw);
        at += end;
      }
      if (query.startsWith(", ", at)) at += 2;
    }
    tuples.push(tuple);
    at++;
    if (query.startsWith(", ", at)) at += 2;
  }
  return tuples;
}

function historyRows(query: string): SavedHistory[] {
  return insertTuples(query).map(
    ([, , actorId, actorName, area, action, entityId, title, company, data]) =>
      ({
        actorId,
        actorName,
        area,
        action,
        entityId,
        title,
        companyId: company ?? null,
        changes: JSON.parse(data ?? "[]") as HistoryChange[],
      }) as SavedHistory,
  );
}

/**
 * The keys a selected column answers to: `table.column` first, then the bare
 * name, so a join can give two `name` columns different values.
 */
function selectedKeys(query: string): string[][] {
  const list = /^select (.+?) from /is.exec(query)?.[1] ?? "";
  const fields: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < list.length; index++) {
    if (list[index] === "(") depth++;
    else if (list[index] === ")") depth--;
    else if (depth === 0 && list.startsWith(", ", index)) {
      fields.push(list.slice(start, index));
      start = index + 2;
    }
  }
  fields.push(list.slice(start));
  return fields.map((field) => {
    const alias = / as `?([a-z_0-9]+)`?$/i.exec(field)?.[1];
    if (alias) return [alias];
    // A JSON extract answers to the property it reads.
    const property = /'\$\.([A-Za-z]+)'/.exec(field)?.[1];
    if (property) return [property];
    const parts = [...field.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    const column = parts.at(-1) ?? field;
    const table = parts.at(-2);
    return table ? [`${table}.${column}`, column] : [column];
  });
}

const valueOf = (row: FixtureRow, keys: string[]) => {
  const key = keys.find((name) => row[name] !== undefined);
  return key === undefined ? null : row[key];
};

/**
 * `reply` answers each statement: rows for a select, an Error to fail it, or
 * nothing. The write authority of `actorId` is answered already.
 */
export function historyDatabase(
  actorId: string,
  reply: (query: string) => FixtureRow[] | Error | undefined = () => [],
) {
  const queries: string[] = [];
  const committed: SavedHistory[] = [];
  let staged: SavedHistory[] | null = null;
  const authority = writeAuthority(actorId);
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const { query } = JSON.parse(String(init?.body ?? "{}")) as {
        query: string;
      };
      queries.push(query);
      let rows: FixtureRow[] | Error = [];
      const locked = authority.find((entry) => entry.query.test(query));
      if (query === "BEGIN") staged = [];
      else if (query === "COMMIT") {
        committed.push(...(staged ?? []));
        staged = null;
      } else if (query === "ROLLBACK") staged = null;
      else if (locked) rows = [locked.row];
      else {
        rows = reply(query) ?? [];
        if (
          !(rows instanceof Error) &&
          query.startsWith("insert into `change_history`")
        )
          (staged ?? committed).push(...historyRows(query));
      }
      if (rows instanceof Error)
        return Response.json(
          { code: "1105", message: rows.message },
          { status: 400, headers: { "TiDB-Session": "history-session" } },
        );
      const columns = /^select /i.test(query) ? selectedKeys(query) : [];
      const found = rows;
      return Response.json(
        {
          rows: found.map((row) =>
            columns.map((keys) => {
              const value = valueOf(row, keys);
              return value === null || value === undefined
                ? null
                : String(value);
            }),
          ),
          types: columns.map((keys) => ({
            name: keys.at(-1) ?? "",
            type: found.some((row) => typeof valueOf(row, keys) === "number")
              ? "DOUBLE"
              : "VARCHAR",
          })),
          rowsAffected: 1,
        },
        { headers: { "TiDB-Session": "history-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries, history: committed };
}
