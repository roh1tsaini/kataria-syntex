import { Database, type SQLQueryBindings } from "bun:sqlite";
import { readdir } from "node:fs/promises";

type Row = Record<string, unknown>;
/** SQLite executes the SQL emitted by the real Drizzle D1 adapter. */
export async function testD1() {
  const sqlite = new Database(":memory:");
  // Every migration in the folder, in order, so the harness never drifts from
  // what `wrangler d1 migrations apply` would run.
  const directory = new URL(
    "../../../diagnostics-migrations/",
    import.meta.url,
  );
  const migrations = (await readdir(directory))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  if (migrations.length === 0)
    throw new Error(`No migration found in ${directory.pathname}`);
  for (const name of migrations)
    sqlite.exec(await Bun.file(new URL(name, directory)).text());
  const queries: string[] = [];
  const hooks: {
    beforeBatch?: (sql: readonly string[]) => Promise<void>;
    beforeRun?: (sql: string) => Promise<void>;
    fail?: (sql: string) => boolean;
  } = {};
  class Statement {
    constructor(
      readonly text: string,
      readonly params: SQLQueryBindings[] = [],
    ) {}
    bind(...values: SQLQueryBindings[]) {
      return new Statement(this.text, values);
    }
    execute() {
      queries.push(this.text);
      if (hooks.fail?.(this.text)) throw new Error("private_database_failure");
      const statement = sqlite.query<Row, SQLQueryBindings[]>(this.text);
      const results = statement.all(...this.params);
      const meta = {
        changes:
          sqlite
            .query<{ changes: number }, []>("select changes() as changes")
            .get()?.changes ?? 0,
        duration: 0,
        last_row_id: 0,
        rows_read: results.length,
        rows_written: 0,
      };
      return { success: true, results, meta };
    }
    async all() {
      return this.execute();
    }
    async run() {
      await hooks.beforeRun?.(this.text);
      return this.execute();
    }
    async raw() {
      return this.execute().results.map((row) => Object.values(row));
    }
    async first(column?: string) {
      const row = this.execute().results[0];
      return column ? (row?.[column] ?? null) : (row ?? null);
    }
  }
  const client = {
    prepare: (text: string) => new Statement(text),
    batch: async (statements: Statement[]) => {
      await hooks.beforeBatch?.(statements.map((statement) => statement.text));
      return sqlite.transaction(() =>
        statements.map((statement) => statement.execute()),
      )();
    },
  } as unknown as D1Database;
  return { sqlite, client, queries, hooks };
}
