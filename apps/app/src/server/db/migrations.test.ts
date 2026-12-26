import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { is } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { getTableConfig, MySqlTable } from "drizzle-orm/mysql-core";
import * as dbSchema from "./schema";

const DRIZZLE_FOLDER = fileURLToPath(
  new URL("../../../drizzle", import.meta.url),
);

type ColumnState = {
  type: string;
  notNull: boolean;
  autoIncrement: boolean;
  default: string | null;
};

type ForeignKeyState = {
  columns: string[];
  tableTo: string;
  columnsTo: string[];
};

type TableState = {
  columns: Map<string, ColumnState>;
  pk: string[];
  uniques: Map<string, string[]>;
  indexes: Map<string, string[]>;
  fks: Map<string, ForeignKeyState>;
};

type SnapshotDdlItem = {
  entityType: string;
  name?: string;
  table?: string;
  type?: string;
  notNull?: boolean;
  autoIncrement?: boolean;
  default?: string | null;
  columns?: (string | { value: string; isExpression?: boolean })[];
  isUnique?: boolean;
  tableTo?: string;
  columnsTo?: string[];
};

type SnapshotFile = {
  version: string;
  dialect: string;
  id: string;
  prevIds: string[];
  ddl: SnapshotDdlItem[];
};

const PRE_SNAPSHOT_CUSTOM_FK_NAMES = new Map<string, string>([
  [
    "owner_authenticators:owner_authenticators_user_fk",
    "owner_authenticators_user_id_users_id_fkey",
  ],
  [
    "order_sequences:order_sequences_company_fk",
    "order_sequences_company_id_companies_id_fkey",
  ],
  ["orders:orders_company_fk", "orders_company_id_companies_id_fkey"],
  ["orders:orders_party_fk", "orders_party_id_parties_id_fkey"],
  ["order_lines:order_lines_order_fk", "order_lines_order_id_orders_id_fkey"],
  ["order_lines:order_lines_color_fk", "order_lines_color_id_colors_id_fkey"],
]);

function splitTopLevel(input: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let inQuote = false;
  for (let index = 0; index < input.length; index++) {
    const ch = input[index] ?? "";
    if (inQuote) {
      current += ch;
      if (ch === "\\" && index + 1 < input.length) {
        index++;
        current += input[index] ?? "";
      } else if (ch === "'" && input[index + 1] === "'") {
        index++;
        current += "'";
      } else if (ch === "'") {
        inQuote = false;
      }
      continue;
    }
    if (ch === "'") {
      inQuote = true;
      current += ch;
    } else if (ch === "(") {
      depth++;
      current += ch;
    } else if (ch === ")") {
      depth--;
      current += ch;
    } else if (ch === "," && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function splitSqlStatements(chunk: string): string[] {
  const statements: string[] = [];
  let current = "";
  let inQuote = false;
  for (let index = 0; index < chunk.length; index++) {
    const ch = chunk[index] ?? "";
    if (inQuote) {
      current += ch;
      if (ch === "\\" && index + 1 < chunk.length) {
        index++;
        current += chunk[index] ?? "";
      } else if (ch === "'" && chunk[index + 1] === "'") {
        index++;
        current += "'";
      } else if (ch === "'") {
        inQuote = false;
      }
      continue;
    }
    if (ch === "'") {
      inQuote = true;
      current += ch;
    } else if (ch === ";") {
      if (current.trim()) statements.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  const tail = current.trim();
  if (tail && !tail.startsWith("--")) statements.push(tail);
  return statements;
}

function unquote(identifier: string): string {
  return identifier.trim().replace(/^`|`$/g, "");
}

function parseColumnDefinition(rest: string): ColumnState & { isPK: boolean } {
  const match = /^([a-zA-Z]+(?:\([^)]+\))?)\s*(.*)$/is.exec(rest.trim());
  if (!match) throw new Error(`Cannot parse column definition: ${rest}`);
  const type = (match[1] ?? "").toLowerCase();
  const attrs = match[2] ?? "";
  const isPK = /\bPRIMARY\s+KEY\b/i.test(attrs);
  const notNull = isPK || /\bNOT\s+NULL\b/i.test(attrs);
  const autoIncrement = /\bAUTO_INCREMENT\b/i.test(attrs);
  const defaultMatch =
    /\bDEFAULT\s+('(?:[^'\\]|\\.|'')*'|-?\d+(?:\.\d+)?|NULL)(?=\s|$)/i.exec(
      attrs,
    );
  const rawDefault = defaultMatch?.[1];
  const defaultValue =
    !rawDefault || rawDefault.toUpperCase() === "NULL" ? null : rawDefault;
  return { type, notNull, autoIncrement, default: defaultValue, isPK };
}

function requireTable(
  tables: Map<string, TableState>,
  tableName: string,
  origin: string,
): TableState {
  const table = tables.get(tableName);
  if (!table) throw new Error(`[${origin}] Missing table ${tableName}`);
  return table;
}

function replayMigrations(): Map<string, TableState> {
  const migrations = readMigrationFiles({ migrationsFolder: DRIZZLE_FOLDER });
  const tables = new Map<string, TableState>();

  for (const migration of migrations) {
    for (const chunk of migration.sql) {
      const statements = splitSqlStatements(chunk);
      expect(statements.length).toBe(1);
      const statement = statements[0] ?? "";
      const origin = migration.name;

      if (/^(INSERT|UPDATE|DELETE)\b/i.test(statement)) continue;

      const createTable =
        /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([a-zA-Z0-9_]+)`?\s*\((.*)\)(?:\s*ENGINE=.*)?$/is.exec(
          statement,
        );
      if (createTable) {
        const tableName = createTable[1] ?? "";
        const body = createTable[2] ?? "";
        if (tables.has(tableName))
          throw new Error(`[${origin}] Duplicate CREATE TABLE ${tableName}`);
        const state: TableState = {
          columns: new Map(),
          pk: [],
          uniques: new Map(),
          indexes: new Map(),
          fks: new Map(),
        };
        for (const item of splitTopLevel(body)) {
          const pkMatch =
            /^(?:CONSTRAINT\s+(?:`?([a-zA-Z0-9_]+)`?\s+)?)?PRIMARY\s+KEY\s*\(([^)]+)\)$/i.exec(
              item,
            );
          if (pkMatch) {
            state.pk = splitTopLevel(pkMatch[2] ?? "").map(unquote);
            for (const col of state.pk) {
              const existing = state.columns.get(col);
              if (existing) existing.notNull = true;
            }
            continue;
          }
          const uniqueMatch =
            /^(?:CONSTRAINT\s+`?([a-zA-Z0-9_]+)`?\s+)?UNIQUE\s+(?:INDEX|KEY)\s*(?:`?([a-zA-Z0-9_]+)`?\s*)?\(([^)]+)\)$/i.exec(
              item,
            );
          if (uniqueMatch) {
            const name = uniqueMatch[1] ?? uniqueMatch[2] ?? "";
            state.uniques.set(
              name,
              splitTopLevel(uniqueMatch[3] ?? "").map(unquote),
            );
            continue;
          }
          const indexMatch =
            /^(?:INDEX|KEY)\s+`?([a-zA-Z0-9_]+)`?\s*\(([^)]+)\)$/i.exec(item);
          if (indexMatch) {
            state.indexes.set(
              indexMatch[1] ?? "",
              splitTopLevel(indexMatch[2] ?? "").map(unquote),
            );
            continue;
          }
          const fkMatch =
            /^CONSTRAINT\s+`?([a-zA-Z0-9_]+)`?\s+FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+`?([a-zA-Z0-9_]+)`?\s*\(([^)]+)\)/i.exec(
              item,
            );
          if (fkMatch) {
            state.fks.set(fkMatch[1] ?? "", {
              columns: splitTopLevel(fkMatch[2] ?? "").map(unquote),
              tableTo: fkMatch[3] ?? "",
              columnsTo: splitTopLevel(fkMatch[4] ?? "").map(unquote),
            });
            continue;
          }
          const colMatch = /^`?([a-zA-Z0-9_]+)`?\s+(.*)$/s.exec(item);
          if (!colMatch)
            throw new Error(
              `[${origin}] Unparsed table item in ${tableName}: ${item}`,
            );
          const colName = colMatch[1] ?? "";
          if (state.columns.has(colName))
            throw new Error(
              `[${origin}] Duplicate column ${tableName}.${colName}`,
            );
          const parsed = parseColumnDefinition(colMatch[2] ?? "");
          if (parsed.isPK) state.pk = [colName];
          state.columns.set(colName, {
            type: parsed.type,
            notNull: parsed.notNull,
            autoIncrement: parsed.autoIncrement,
            default: parsed.default,
          });
        }
        tables.set(tableName, state);
        continue;
      }

      const renameTable =
        /^RENAME\s+TABLE\s+`?([a-zA-Z0-9_]+)`?\s+TO\s+`?([a-zA-Z0-9_]+)`?$/i.exec(
          statement,
        );
      if (renameTable) {
        const fromName = renameTable[1] ?? "";
        const toName = renameTable[2] ?? "";
        const state = requireTable(tables, fromName, origin);
        if (tables.has(toName))
          throw new Error(`[${origin}] Duplicate RENAME TABLE ${toName}`);
        tables.delete(fromName);
        tables.set(toName, state);
        continue;
      }

      const dropTable =
        /^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?`?([a-zA-Z0-9_]+)`?$/i.exec(
          statement,
        );
      if (dropTable) {
        const tableName = dropTable[1] ?? "";
        requireTable(tables, tableName, origin);
        tables.delete(tableName);
        continue;
      }

      const createIndex =
        /^CREATE\s+(UNIQUE\s+)?INDEX\s+`?([a-zA-Z0-9_]+)`?\s+ON\s+`?([a-zA-Z0-9_]+)`?\s*\(([^)]+)\)$/i.exec(
          statement,
        );
      if (createIndex) {
        const isUnique = Boolean(createIndex[1]);
        const indexName = createIndex[2] ?? "";
        const tableName = createIndex[3] ?? "";
        const columns = splitTopLevel(createIndex[4] ?? "").map(unquote);
        const table = requireTable(tables, tableName, origin);
        const target = isUnique ? table.uniques : table.indexes;
        if (target.has(indexName))
          throw new Error(
            `[${origin}] Duplicate index ${indexName} on ${tableName}`,
          );
        target.set(indexName, columns);
        continue;
      }

      const dropIndex =
        /^DROP\s+INDEX\s+`?([a-zA-Z0-9_]+)`?\s+ON\s+`?([a-zA-Z0-9_]+)`?$/i.exec(
          statement,
        );
      if (dropIndex) {
        const indexName = dropIndex[1] ?? "";
        const tableName = dropIndex[2] ?? "";
        const table = requireTable(tables, tableName, origin);
        const deleted =
          table.indexes.delete(indexName) || table.uniques.delete(indexName);
        if (!deleted)
          throw new Error(
            `[${origin}] Missing index ${indexName} on ${tableName}`,
          );
        continue;
      }

      const alterTable = /^ALTER\s+TABLE\s+`?([a-zA-Z0-9_]+)`?\s+(.*)$/is.exec(
        statement,
      );
      if (alterTable) {
        const tableName = alterTable[1] ?? "";
        const table = requireTable(tables, tableName, origin);
        for (const op of splitTopLevel(alterTable[2] ?? "")) {
          const renameCol =
            /^RENAME\s+(?:COLUMN\s+)?`?([a-zA-Z0-9_]+)`?\s+TO\s+`?([a-zA-Z0-9_]+)`?$/i.exec(
              op,
            );
          if (renameCol) {
            const fromName = renameCol[1] ?? "";
            const toName = renameCol[2] ?? "";
            const column = table.columns.get(fromName);
            if (!column || table.columns.has(toName))
              throw new Error(
                `[${origin}] Invalid RENAME COLUMN ${tableName}.${fromName} TO ${toName}`,
              );
            table.columns.delete(fromName);
            table.columns.set(toName, column);
            continue;
          }
          const dropFk = /^DROP\s+FOREIGN\s+KEY\s+`?([a-zA-Z0-9_]+)`?$/i.exec(
            op,
          );
          if (dropFk) {
            const fkName = dropFk[1] ?? "";
            if (!table.fks.delete(fkName))
              throw new Error(
                `[${origin}] Missing FK ${fkName} on ${tableName}`,
              );
            continue;
          }
          const addFk =
            /^ADD\s+CONSTRAINT\s+`?([a-zA-Z0-9_]+)`?\s+FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+`?([a-zA-Z0-9_]+)`?\s*\(([^)]+)\)/i.exec(
              op,
            );
          if (addFk) {
            const fkName = addFk[1] ?? "";
            if (table.fks.has(fkName))
              throw new Error(
                `[${origin}] Duplicate FK ${fkName} on ${tableName}`,
              );
            table.fks.set(fkName, {
              columns: splitTopLevel(addFk[2] ?? "").map(unquote),
              tableTo: addFk[3] ?? "",
              columnsTo: splitTopLevel(addFk[4] ?? "").map(unquote),
            });
            continue;
          }
          if (/^(?:DROP|ADD)\s+PRIMARY\s+KEY\b/i.test(op)) {
            throw new Error(
              `[${origin}] Disallowed PRIMARY KEY alteration on ${tableName} (breaks TiDB clustered PKs): ${op}`,
            );
          }
          const addCol =
            /^ADD\s+(?:COLUMN\s+)?`?([a-zA-Z0-9_]+)`?\s+(.*)$/is.exec(op);
          if (addCol) {
            const colName = addCol[1] ?? "";
            if (table.columns.has(colName))
              throw new Error(
                `[${origin}] Duplicate ADD COLUMN ${tableName}.${colName}`,
              );
            const parsed = parseColumnDefinition(addCol[2] ?? "");
            table.columns.set(colName, {
              type: parsed.type,
              notNull: parsed.notNull,
              autoIncrement: parsed.autoIncrement,
              default: parsed.default,
            });
            continue;
          }
          const dropCol = /^DROP\s+(?:COLUMN\s+)?`?([a-zA-Z0-9_]+)`?$/i.exec(
            op,
          );
          if (dropCol) {
            const colName = dropCol[1] ?? "";
            if (!table.columns.delete(colName))
              throw new Error(
                `[${origin}] Missing DROP COLUMN ${tableName}.${colName}`,
              );
            continue;
          }
          const modifyCol =
            /^MODIFY\s+(?:COLUMN\s+)?`?([a-zA-Z0-9_]+)`?\s+(.*)$/is.exec(op);
          if (modifyCol) {
            const colName = modifyCol[1] ?? "";
            if (!table.columns.has(colName))
              throw new Error(
                `[${origin}] Missing MODIFY COLUMN ${tableName}.${colName}`,
              );
            const parsed = parseColumnDefinition(modifyCol[2] ?? "");
            table.columns.set(colName, {
              type: parsed.type,
              notNull: parsed.notNull,
              autoIncrement: parsed.autoIncrement,
              default: parsed.default,
            });
            continue;
          }
          const alterDefault =
            /^ALTER\s+(?:COLUMN\s+)?`?([a-zA-Z0-9_]+)`?\s+SET\s+DEFAULT\s+(.*)$/i.exec(
              op,
            );
          if (alterDefault) {
            const colName = alterDefault[1] ?? "";
            const col = table.columns.get(colName);
            if (!col)
              throw new Error(
                `[${origin}] Missing ALTER COLUMN ${tableName}.${colName}`,
              );
            col.default = (alterDefault[2] ?? "").trim();
            continue;
          }
          throw new Error(
            `[${origin}] Unparsed ALTER operation on ${tableName}: ${op}`,
          );
        }
        continue;
      }

      throw new Error(`[${origin}] Unrecognized SQL statement: ${statement}`);
    }
  }

  return tables;
}

function formatSchemaDefault(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value === "string") return `'${value.replaceAll("'", "''")}'`;
  if (typeof value === "number" || typeof value === "bigint")
    return String(value);
  throw new Error(
    `Unsupported default value in schema contract test: ${String(value)}`,
  );
}

function schemaTablesFromCode(): Map<string, TableState> {
  const result = new Map<string, TableState>();
  for (const exported of Object.values(dbSchema)) {
    if (!is(exported, MySqlTable)) continue;
    const config = getTableConfig(exported);
    const columns = new Map<string, ColumnState>();
    let pk: string[] = [];

    for (const col of config.columns) {
      if (col.primary) pk = [col.name];
      columns.set(col.name, {
        type: col.getSQLType().replace(", ", ",").toLowerCase(),
        notNull: col.notNull,
        autoIncrement: "autoIncrement" in col && Boolean(col.autoIncrement),
        default: formatSchemaDefault(col.default),
      });
    }
    for (const primaryKey of config.primaryKeys) {
      pk = primaryKey.columns.map((col) => col.name);
      for (const colName of pk) {
        const col = columns.get(colName);
        if (col) col.notNull = true;
      }
    }

    const uniques = new Map<string, string[]>();
    const indexes = new Map<string, string[]>();
    for (const unique of config.uniqueConstraints) {
      const cols = unique.columns.map((entry) => {
        if (!("name" in entry) || typeof entry.name !== "string")
          throw new Error(
            `Unexpected expression unique constraint in ${config.name}`,
          );
        return entry.name;
      });
      const name = unique.isNameExplicit
        ? unique.name
        : `${cols.join("_")}_unique`;
      uniques.set(name, cols);
    }
    for (const col of config.columns) {
      if (col.isUnique) {
        uniques.set(col.uniqueName ?? `${col.name}_unique`, [col.name]);
      }
    }
    for (const index of config.indexes) {
      const cols = index.config.columns.map((entry) => {
        if (!("name" in entry) || typeof entry.name !== "string")
          throw new Error(
            `Unexpected expression index in ${config.name}.${index.config.name}`,
          );
        return entry.name;
      });
      if (index.config.unique) uniques.set(index.config.name, cols);
      else indexes.set(index.config.name, cols);
    }

    const fks = new Map<string, ForeignKeyState>();
    for (const fk of config.foreignKeys) {
      const ref = fk.reference();
      const tableTo = getTableConfig(ref.foreignTable).name;
      const columnsFrom = ref.columns.map((col) => col.name);
      const columnsTo = ref.foreignColumns.map((col) => col.name);
      const name = fk.isNameExplicit()
        ? fk.getName()
        : `${config.name}_${columnsFrom.join("_")}_${tableTo}_${columnsTo.join("_")}_fkey`;
      fks.set(name, { columns: columnsFrom, tableTo, columnsTo });
    }

    result.set(config.name, { columns, pk, uniques, indexes, fks });
  }
  return result;
}

describe("Database migration chain and Drizzle snapshot contract", () => {
  test("every SQL migration is strictly ordered, single-statement per breakpoint, and produces the schema in src/server/db", () => {
    const migrations = readMigrationFiles({ migrationsFolder: DRIZZLE_FOLDER });
    expect(migrations.length).toBeGreaterThan(20);

    let previousTimestamp = "";
    for (const migration of migrations) {
      expect(migration.name).toMatch(/^\d{14}_[a-z0-9_]+$/);
      const timestamp = migration.name.slice(0, 14);
      expect(timestamp > previousTimestamp).toBe(true);
      previousTimestamp = timestamp;
      expect(migration.sql.length).toBeGreaterThan(0);
    }

    const migrated = replayMigrations();
    const expected = schemaTablesFromCode();

    expect([...migrated.keys()].sort()).toEqual([...expected.keys()].sort());

    for (const [tableName, expectedTable] of expected.entries()) {
      const migratedTable = migrated.get(tableName);
      expect(migratedTable).toBeDefined();
      if (!migratedTable) continue;

      expect(migratedTable.pk).toEqual(expectedTable.pk);
      expect([...migratedTable.columns.entries()].sort()).toEqual(
        [...expectedTable.columns.entries()].sort(),
      );
      expect([...migratedTable.uniques.entries()].sort()).toEqual(
        [...expectedTable.uniques.entries()].sort(),
      );
      expect([...migratedTable.indexes.entries()].sort()).toEqual(
        [...expectedTable.indexes.entries()].sort(),
      );

      expect(migratedTable.fks.size).toBe(expectedTable.fks.size);
      for (const [fkName, fkDef] of migratedTable.fks.entries()) {
        const canonicalName =
          PRE_SNAPSHOT_CUSTOM_FK_NAMES.get(`${tableName}:${fkName}`) ?? fkName;
        const expectedFk = expectedTable.fks.get(canonicalName);
        if (expectedFk) {
          expect(fkDef).toEqual(expectedFk);
        } else {
          // Drizzle hashes generated FK names longer than 64 characters; match by columns/target.
          const matching = [...expectedTable.fks.entries()].filter(
            ([, candidate]) =>
              JSON.stringify(candidate) === JSON.stringify(fkDef),
          );
          expect(matching.length).toBe(1);
          expect(fkName.length).toBeLessThanOrEqual(64);
        }
      }
    }
  });

  test("spotty prowler migration cleans RT1 and legacy return/custom challan stock", () => {
    const folder = "20261221214945_spotty_prowler";
    const folders = readdirSync(DRIZZLE_FOLDER, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(folders).toContain(folder);
    const sqlText = readFileSync(
      join(DRIZZLE_FOLDER, folder, "migration.sql"),
      "utf8",
    );
    expect(sqlText).toContain(
      "DELETE FROM `operation_series_settings` WHERE `series` = 'RT1'",
    );
    expect(sqlText).toContain(
      "DELETE FROM `operation_sequences` WHERE `series` = 'RT1'",
    );
    expect(sqlText).not.toContain("operation_series_sequences");
    expect(sqlText).not.toContain("operation_stock_allocations");
    expect(sqlText).toContain("DELETE FROM `operation_batch_allocations`");
    expect(sqlText).toContain("DELETE FROM `packing_box_links`");
    expect(sqlText).toContain(
      "JSON_UNQUOTE(JSON_EXTRACT(`data`, '$.challanType')) IN ('return', 'custom')",
    );
    expect(sqlText.match(/UPDATE `history`/g)).toHaveLength(2);
    expect(sqlText).toContain("SET `data` = REGEXP_REPLACE(");
    expect(sqlText).toContain("SET `before_data` = REGEXP_REPLACE(");
    expect(sqlText.match(/WHERE `entity` = 'challan'/g)).toHaveLength(2);
    expect(sqlText).toContain(
      "AND JSON_VALID(`data`)\n  AND JSON_UNQUOTE(JSON_EXTRACT(`data`, '$.challanType')) IN ('return', 'custom')",
    );
    expect(sqlText).toContain(
      "AND JSON_VALID(`before_data`)\n  AND JSON_UNQUOTE(JSON_EXTRACT(`before_data`, '$.challanType')) IN ('return', 'custom')",
    );
    expect(sqlText.match(/'UNSIGNED INTEGER'/g)).toHaveLength(2);
    expect(sqlText).toContain("'$.challanType', 'custom'");
    expect(sqlText).toContain("'$.orderId', NULL");
    expect(sqlText).toContain("'$.orderLink'");
    expect(sqlText).toContain('"sourceBatchId":null');
    expect(sqlText).toContain(
      "`batches`.`allocated_kg` = COALESCE(`live_totals`.`net_kg`, 0)",
    );
    expect(sqlText).toContain(
      "WHERE `batches`.`allocated_kg` <> COALESCE(`live_totals`.`net_kg`, 0)",
    );
    expect(sqlText).toContain("`rec`.`kind` = 'job_work_send'");
    expect(sqlText).toContain(
      "JSON_UNQUOTE(JSON_EXTRACT(`rec`.`data`, '$.challanType')) = 'delivery'",
    );
    expect(sqlText).toContain(
      "ALTER TABLE `operation_series_settings` ADD `prefix` varchar(24)",
    );
    expect(sqlText).toContain(
      "ALTER TABLE `operation_series_settings` ADD `suffix` varchar(24)",
    );
    expect(sqlText).not.toContain("operation_records.data");
  });

  test("remove packing migration adds challan drafts, renames box links and deletes packing data", () => {
    const folder = "20261222234348_remove_packing_add_challan_drafts";
    const sqlText = readFileSync(
      join(DRIZZLE_FOLDER, folder, "migration.sql"),
      "utf8",
    );
    expect(sqlText).toContain("CREATE TABLE `challan_drafts`");
    expect(sqlText).toContain(
      "RENAME TABLE `packing_box_links` TO `operation_box_links`",
    );
    expect(sqlText).toContain(
      "ALTER TABLE `operation_box_links` RENAME COLUMN `packing_id` TO `record_id`",
    );
    expect(sqlText).toContain("DELETE FROM `operation_batch_allocations`");
    expect(sqlText).toContain("DELETE FROM `batches`");
    expect(sqlText).toContain("DELETE FROM `operation_box_links`");
    expect(sqlText).toContain(
      "DELETE FROM `history` WHERE `entity` = 'packing'",
    );
    expect(sqlText).toContain(
      "DELETE FROM `history_version_counters` WHERE `key` LIKE 'packing:%'",
    );
    expect(sqlText).toContain(
      "DELETE FROM `operation_records` WHERE `kind` = 'packing'",
    );
  });

  test("remove packing stock migration drops stock tables, removes BOX series and strips packed fields from JSON", () => {
    const folder = "20261223022832_remove_packing_stock";
    const sqlText = readFileSync(
      join(DRIZZLE_FOLDER, folder, "migration.sql"),
      "utf8",
    );
    expect(sqlText).toContain("DROP TABLE `batches`");
    expect(sqlText).toContain("DROP TABLE `operation_batch_allocations`");
    expect(sqlText).toContain("DROP TABLE `operation_box_links`");
    expect(sqlText).toContain(
      "DELETE FROM `operation_series_settings` WHERE `series` = 'BOX'",
    );
    expect(sqlText).toContain(
      "DELETE FROM `operation_sequences` WHERE `series` = 'BOX'",
    );
    expect(sqlText).toContain("UPDATE `operation_records`");
    expect(sqlText).toContain("UPDATE `challan_drafts`");
    expect(sqlText.match(/UPDATE `history`/g)).toHaveLength(2);
    expect(sqlText).toContain("JSON_REMOVE(`data`, '$.alreadyPacked')");
    expect(sqlText).toContain("JSON_REMOVE(`before_data`, '$.alreadyPacked')");
    expect(sqlText).toContain('"(sourceBatchId|batchId)"');
    expect(sqlText).toContain("`data` LIKE '%sourceBatchId%'");
    expect(sqlText).toContain("`data` LIKE '%batchId%'");
    expect(sqlText).not.toContain("DROP TABLE `challan_drafts`");
  });

  test("remove job worker alert migration drops the job_workers table", () => {
    const folder = "20261224182545_remove_job_worker_alert";
    const sqlText = readFileSync(
      join(DRIZZLE_FOLDER, folder, "migration.sql"),
      "utf8",
    );
    expect(sqlText).toContain("DROP TABLE `job_workers`");
  });

  test("remove history migration drops the history tables", () => {
    const folder = "20261224192644_natural_morlun";
    const sqlText = readFileSync(
      join(DRIZZLE_FOLDER, folder, "migration.sql"),
      "utf8",
    );
    expect(sqlText).toContain("DROP TABLE `history`");
    expect(sqlText).toContain("DROP TABLE `history_version_counters`");
  });

  test("party address and order line cleanup migration clears old locations before adding NOT NULL title", () => {
    const folder = "20261226191557_party_addresses_and_order_line_cleanup";
    const sqlText = readFileSync(
      join(DRIZZLE_FOLDER, folder, "migration.sql"),
      "utf8",
    );
    const deleteAt = sqlText.indexOf("DELETE FROM `locations`");
    const addTitleAt = sqlText.indexOf(
      "ALTER TABLE `locations` ADD `title` varchar(120) NOT NULL",
    );
    expect(deleteAt).toBeGreaterThanOrEqual(0);
    expect(addTitleAt).toBeGreaterThan(deleteAt);
    expect(sqlText).toContain(
      "ALTER TABLE `locations` ADD `position` int DEFAULT 0 NOT NULL",
    );
    expect(sqlText).toContain("ALTER TABLE `order_lines` DROP COLUMN `notes`");
    expect(sqlText).toContain("ALTER TABLE `parties` DROP COLUMN `address`");
    expect(sqlText).toContain("ALTER TABLE `parties` DROP COLUMN `city`");
    expect(sqlText).toContain("ALTER TABLE `parties` DROP COLUMN `state`");
  });

  test("tare weight migration backfills kilograms from grams and adds applies_to", () => {
    const folder = "20261222094850_tare_weight_kg_applies_to";
    const sqlText = readFileSync(
      join(DRIZZLE_FOLDER, folder, "migration.sql"),
      "utf8",
    );
    expect(sqlText).toContain(
      "ALTER TABLE `tare_items` ADD `weight_kg` double",
    );
    expect(sqlText).toContain(
      "ALTER TABLE `tare_items` ADD `applies_to` varchar(8) DEFAULT 'cone' NOT NULL",
    );
    expect(sqlText).toContain(
      "UPDATE `tare_items` SET `weight_kg` = ROUND(`grams` / 1000, 3) WHERE `grams` IS NOT NULL",
    );
    expect(sqlText).toContain("ALTER TABLE `tare_items` DROP COLUMN `grams`");
    expect(sqlText).not.toContain("operation_records");
  });

  test("color recipe swatch migration adds a nullable seven-character hex column", () => {
    const folder = "20261222110443_nebulous_robbie_robertson";
    const sqlText = readFileSync(
      join(DRIZZLE_FOLDER, folder, "migration.sql"),
      "utf8",
    );
    expect(sqlText).toContain(
      "ALTER TABLE `color_recipes` ADD `swatch_hex` varchar(7)",
    );
    expect(sqlText).not.toContain("NOT NULL");
  });

  test("snapshot chain is linear, unbroken, and ends at the latest migration matching the replayed schema", () => {
    const folders = readdirSync(DRIZZLE_FOLDER, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    const sqlFolders = folders.filter((name) =>
      existsSync(join(DRIZZLE_FOLDER, name, "migration.sql")),
    );
    const snapshotFolders = folders.filter((name) =>
      existsSync(join(DRIZZLE_FOLDER, name, "snapshot.json")),
    );

    expect(snapshotFolders.length).toBeGreaterThan(0);
    expect(snapshotFolders[snapshotFolders.length - 1]).toBe(
      sqlFolders[sqlFolders.length - 1],
    );

    const parsed = snapshotFolders.map((folder) => ({
      folder,
      data: JSON.parse(
        readFileSync(join(DRIZZLE_FOLDER, folder, "snapshot.json"), "utf8"),
      ) as SnapshotFile,
    }));

    const seenIds = new Set<string>();
    const referencedParents = new Set<string>();
    for (const { data } of parsed) {
      expect(data.version).toBe("6");
      expect(data.dialect).toBe("mysql");
      expect(seenIds.has(data.id)).toBe(false);
      seenIds.add(data.id);
      for (const parentId of data.prevIds) referencedParents.add(parentId);
    }

    const leaves = parsed.filter(({ data }) => !referencedParents.has(data.id));
    expect(leaves.map((leaf) => leaf.folder)).toEqual([
      snapshotFolders[snapshotFolders.length - 1],
    ]);

    const latest = leaves[0]?.data;
    expect(latest).toBeDefined();
    if (!latest) return;

    const migrated = replayMigrations();
    const snapTables = new Set<string>();
    const snapCols = new Map<string, Map<string, ColumnState>>();
    const snapPks = new Map<string, string[]>();
    const snapIndexes = new Map<string, Map<string, string[]>>();
    const snapUniques = new Map<string, Map<string, string[]>>();
    const snapFks = new Map<string, Map<string, ForeignKeyState>>();

    for (const item of latest.ddl) {
      if (item.entityType === "tables" && item.name) {
        snapTables.add(item.name);
      } else if (item.entityType === "columns" && item.table && item.name) {
        const cols = snapCols.get(item.table) ?? new Map<string, ColumnState>();
        cols.set(item.name, {
          type: (item.type ?? "").toLowerCase(),
          notNull: Boolean(item.notNull),
          autoIncrement: Boolean(item.autoIncrement),
          default: item.default ?? null,
        });
        snapCols.set(item.table, cols);
      } else if (item.entityType === "pks" && item.table) {
        const cols = (item.columns ?? []).map((entry) =>
          typeof entry === "string" ? entry : entry.value,
        );
        snapPks.set(item.table, cols);
      } else if (item.entityType === "indexes" && item.table && item.name) {
        const target = item.isUnique ? snapUniques : snapIndexes;
        const map = target.get(item.table) ?? new Map<string, string[]>();
        map.set(
          item.name,
          (item.columns ?? []).map((entry) =>
            typeof entry === "string" ? entry : entry.value,
          ),
        );
        target.set(item.table, map);
      } else if (
        item.entityType === "fks" &&
        item.table &&
        item.name &&
        item.tableTo
      ) {
        const map =
          snapFks.get(item.table) ?? new Map<string, ForeignKeyState>();
        map.set(item.name, {
          columns: (item.columns ?? []).map((entry) =>
            typeof entry === "string" ? entry : entry.value,
          ),
          tableTo: item.tableTo,
          columnsTo: item.columnsTo ?? [],
        });
        snapFks.set(item.table, map);
      }
    }

    expect([...snapTables].sort()).toEqual([...migrated.keys()].sort());
    for (const [tableName, migratedTable] of migrated.entries()) {
      expect([...(snapCols.get(tableName)?.entries() ?? [])].sort()).toEqual(
        [...migratedTable.columns.entries()].sort(),
      );
      expect(snapPks.get(tableName) ?? []).toEqual(migratedTable.pk);
      expect([...(snapUniques.get(tableName)?.entries() ?? [])].sort()).toEqual(
        [...migratedTable.uniques.entries()].sort(),
      );
      expect([...(snapIndexes.get(tableName)?.entries() ?? [])].sort()).toEqual(
        [...migratedTable.indexes.entries()].sort(),
      );
      expect([...(snapFks.get(tableName)?.entries() ?? [])].sort()).toEqual(
        [...migratedTable.fks.entries()].sort(),
      );
    }
  });
});
