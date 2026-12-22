import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { getColumns } from "drizzle-orm";
import {
  challanSaveSchema,
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
  packingRecordSchema,
  packingSaveSchema,
} from "@kataria-syntex/shared/packing-challan";
import { OperationError } from "../lib/stock-operation";
import {
  createColorRecipe,
  deleteColorRecipe,
  listColorRecipes,
  restoreColorRecipe,
  updateColorRecipe,
} from "../modules/color-recipes";
import {
  changeOperationDeletion,
  getOperationRecordDetail,
  nextOperationNumber,
  restoreOperationVersion,
  saveOperationRecord,
} from "../modules/operation-records";
import { lockedPackingBoxes } from "../modules/operation-stock";
import { fixtureAuth, writeAuthority } from "./auth-fixture";
import { operationRecords } from "./schema";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  rows?: Row[];
  fail?: boolean;
  inspect?: (query: string) => void;
};

/**
 * Names the selected columns the way the driver reports them. A subquery in the
 * select list carries its own `from` and commas, so the list ends at the first
 * `from` outside any parentheses.
 */
function selectedFields(query: string): string[] {
  const start = /^select /i.exec(query)?.[0].length ?? 0;
  const fields: string[] = [];
  let depth = 0;
  let field = "";
  for (let index = start; index < query.length; index++) {
    const character = query[index] ?? "";
    if (depth === 0 && query.slice(index, index + 6).toLowerCase() === " from ")
      break;
    if (character === "(") depth++;
    if (character === ")") depth--;
    if (depth === 0 && character === ",") {
      fields.push(field.trim());
      field = "";
      continue;
    }
    field += character;
  }
  fields.push(field.trim());
  return fields.map(
    (text) =>
      / as `([^`]+)`$/i.exec(text)?.[1] ??
      [...text.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ??
      text,
  );
}

function database(steps: Step[]) {
  let cursor = 0;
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
        throw new Error("invalid_test_request");
      }
      queries.push(body.query);
      const step = steps[cursor++];
      if (!step) {
        throw new Error(`Unexpected query #${cursor}: ${body.query}`);
      }
      expect(body.query).toMatch(step.query);
      if (steps[0]?.query.test("BEGIN") && cursor > 1) {
        expect(init?.headers?.["TiDB-Session"]).toBe("ops-test-session");
      }
      step.inspect?.(body.query);
      const resultRows = step.rows ?? (step.row ? [step.row] : []);
      const fields = selectedFields(body.query);
      return Response.json(
        step.fail
          ? { code: "1105", message: "Simulated database error" }
          : {
              rows: resultRows.map((row) =>
                fields.map((field) =>
                  row[field] === undefined || row[field] === null
                    ? null
                    : String(row[field]),
                ),
              ),
              types: fields.map((name) => ({
                name,
                type:
                  typeof resultRows[0]?.[name] === "number"
                    ? "DOUBLE"
                    : "VARCHAR",
              })),
              rowsAffected: 1,
            },
        {
          status: step.fail ? 400 : 200,
          headers: { "TiDB-Session": "ops-test-session" },
        },
      );
    },
  });
  return {
    db: drizzle({ client }),
    queries,
    done: () => expect(cursor).toBe(steps.length),
  };
}

function historySteps(version = 0): Step[] {
  return [
    {
      query: /^select .* from `history_version_counters`.*for update$/,
      // The locked read answers the counter and the newest retained version.
      row: { last_version: version, legacy_max: version },
    },
    { query: /^update `history_version_counters` set `last_version`/ },
    { query: /^insert into `history`/ },
  ];
}

function stockOpPending(scope: string, requestId: string): Step[] {
  return [
    {
      query: /^select .* from `stock_operations`.*for update$/,
    },
    {
      query: /^insert into `stock_operations`/,
      inspect: (query) => {
        expect(query).toContain(requestId);
        expect(query).toContain(scope);
      },
    },
  ];
}

const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };

const auth = fixtureAuth("staff-1");

type ProjectionField = {
  table?: string;
  column: string;
  alias?: string;
};

function selectProjection(query: string): ProjectionField[] {
  const start = /^select /i.exec(query)?.[0].length ?? 0;
  let depth = 0;
  let inQuote = false;
  let end = query.length;
  for (let index = start; index < query.length; index++) {
    const character = query[index] ?? "";
    if (inQuote) {
      if (character === "'") inQuote = false;
      continue;
    }
    if (character === "'") {
      inQuote = true;
      continue;
    }
    if (character === "(") depth++;
    else if (character === ")") depth--;
    else if (
      depth === 0 &&
      query.slice(index, index + 6).toLowerCase() === " from "
    ) {
      end = index;
      break;
    }
  }
  const fields: string[] = [];
  let field = "";
  depth = 0;
  inQuote = false;
  for (let index = start; index < end; index++) {
    const character = query[index] ?? "";
    if (inQuote) {
      field += character;
      if (character === "'") inQuote = false;
      continue;
    }
    if (character === "'") {
      inQuote = true;
      field += character;
      continue;
    }
    if (character === "(") depth++;
    else if (character === ")") depth--;
    if (depth === 0 && character === ",") {
      fields.push(field.trim());
      field = "";
      continue;
    }
    field += character;
  }
  if (field.trim()) fields.push(field.trim());
  return fields.map((expression) => {
    const aliasMatch = /\s+as\s+`([^`]+)`$/i.exec(expression);
    const alias = aliasMatch?.[1];
    const base = aliasMatch
      ? expression.slice(0, aliasMatch.index)
      : expression;
    const qualified = /^`([^`]+)`\.`([^`]+)`$/.exec(base.trim());
    if (qualified) return { table: qualified[1], column: qualified[2], alias };
    const bare = /^`([^`]+)`$/.exec(base.trim());
    if (bare) return { column: bare[1], alias };
    return { column: base.trim(), alias };
  });
}

function camelCase(value: string): string {
  return value.replace(/_([a-z])/g, (_, letter: string) =>
    letter.toUpperCase(),
  );
}

function projectionValue(row: Row, field: ProjectionField): Row[string] {
  const keys: string[] = [];
  if (field.alias) keys.push(field.alias, camelCase(field.alias));
  if (field.table === "qualities" && field.column === "name")
    keys.push("quality_name", "qualityName", "denier");
  if (field.table === "colors" && field.column === "name")
    keys.push("color_name", "colorName");
  if (field.table) {
    const singular = field.table.endsWith("ies")
      ? `${field.table.slice(0, -3)}y`
      : field.table.endsWith("s")
        ? field.table.slice(0, -1)
        : field.table;
    keys.push(`${singular}_${field.column}`, `${field.table}_${field.column}`);
  }
  keys.push(field.column, camelCase(field.column));
  for (const key of keys) {
    if (row[key] !== undefined) return row[key] ?? null;
  }
  return null;
}

function colorRecipeMockDatabase(options: {
  listRows?: Row[];
  currentRow?: Row;
  duplicateRows?: Row[];
  quality?: Row;
  color?: Row;
}) {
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
      const query = body.query;
      queries.push(query);
      if (queries[0] === "BEGIN" && queries.length > 1) {
        expect(init?.headers?.["TiDB-Session"]).toBe("ops-test-session");
      }
      let rows: Row[] = [];
      if (query === "BEGIN" || query === "COMMIT" || query === "ROLLBACK") {
        rows = [];
      } else if (/^select .* from `users`/.test(query)) {
        rows = [
          {
            id: auth.userId,
            name: "Test user",
            phone: "+910000000001",
            email: "test@example.com",
            status: "active",
            auth_version: 1,
          },
        ];
      } else if (/^select .* from `devices`/.test(query)) {
        rows = [
          {
            id: "test-device",
            revoked_at: null,
            last_seen_at: "2026-01-01T00:00:00.000Z",
          },
        ];
      } else if (/^select .* from `sessions`/.test(query)) {
        rows = [
          {
            id: "test-session",
            revoked_at: null,
            expires_at: "2099-01-01T00:00:00.000Z",
          },
        ];
      } else if (query.startsWith("insert into `app_settings`")) {
        rows = [];
      } else if (/^select .* from `app_settings`/.test(query)) {
        rows = [{ key: "lock:color_recipe:save" }];
      } else if (/^select .* from `qualities`/.test(query)) {
        const quality = options.quality;
        rows =
          quality &&
          !(
            quality.deleted_at != null &&
            query.includes("`qualities`.`deleted_at` is null")
          )
            ? [quality]
            : [];
      } else if (/^select .* from `colors`/.test(query)) {
        const color = options.color;
        rows =
          color &&
          !(
            color.deleted_at != null &&
            query.includes("`colors`.`deleted_at` is null")
          )
            ? [color]
            : [];
      } else if (query.startsWith("insert into `color_recipes`")) {
        rows = [];
      } else if (query.startsWith("update `color_recipes`")) {
        rows = [];
      } else if (
        /^select .* from `color_recipes`/.test(query) &&
        query.includes("for update") &&
        /`id` = /.test(query)
      ) {
        rows = options.currentRow ? [options.currentRow] : [];
      } else if (
        /^select .* from `color_recipes`/.test(query) &&
        query.includes(" join ")
      ) {
        rows = options.listRows ?? [];
      } else if (/^select .* from `color_recipes`/.test(query)) {
        rows = options.duplicateRows ?? [];
      } else {
        throw new Error(`Unexpected query: ${query}`);
      }
      const fields = /^select /i.test(query) ? selectProjection(query) : [];
      const types = fields.map((field) => {
        const sample = rows[0] ? projectionValue(rows[0], field) : null;
        return {
          name: field.alias ?? field.column,
          type: typeof sample === "number" ? "DOUBLE" : "VARCHAR",
        };
      });
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((field) => {
              const value = projectionValue(row, field);
              return value === null || value === undefined
                ? null
                : String(value);
            }),
          ),
          types,
          rowsAffected: 1,
        },
        {
          status: 200,
          headers: { "TiDB-Session": "ops-test-session" },
        },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

const companyId = "comp-1";
const sourceBatchRow: Row = {
  id: "batch-source-1",
  company_id: companyId,
  stage: "packed",
  owner_id: companyId,
  owner_type: "company",
  holder_id: companyId,
  holder_type: "factory",
  kg: 40,
  allocated_kg: 5,
  cones: 40,
  lot_no: "KS-104",
  color_id: null,
  denier: "150D/48",
  stock_revision: 2,
  quantity_review_required: 0,
  all_material_moved: 0,
  created_at: "2026-11-20T09:00:00.000Z",
  updated_at: "2026-11-20T09:00:00.000Z",
  deleted_at: null,
};

const packingInput = packingSaveSchema.parse({
  revision: null,
  reason: "",
  fields: {
    companyId,
    sourceBatchId: "batch-source-1",
    date: "2026-11-26",
    lotNo: "KS-104",
    colorId: null,
    colorLabel: "",
    denier: "150D/48",
    tareItems: [],
    remarks: "Morning shift",
    boxes: [
      {
        key: "box-1",
        boxNo: "",
        grossKg: "10",
        cones: "10",
        baseTareKg: "",
        lessKg: null,
        isReject: false,
        rejectNote: "",
      },
      {
        key: "box-2",
        boxNo: "",
        grossKg: "5",
        cones: "5",
        baseTareKg: "",
        lessKg: null,
        isReject: false,
        rejectNote: "",
      },
    ],
  },
});

const opRef = {
  id: "11111111-1111-4111-8111-111111111111",
  createdAt: new Date().toISOString(),
};

describe("TiDB operation register transactions", () => {
  test("operation_records requires a company_id", () => {
    const companyId = Object.values(getColumns(operationRecords)).find(
      (column) => column.name === "company_id",
    );
    expect(companyId?.notNull).toBe(true);
  });

  test("the first annual preview skips issued numbers even if the challan was deleted", async () => {
    const issued = {
      id: "deleted-1",
      companyId,
      challanType: "custom",
      seriesCode: "SMP",
      customHeading: "Gate pass",
      challanNo: "SMP-7",
      date: "2027-04-01",
      financialYear: "FY 2026-27",
      partyId: "party-1",
      partyName: "Shree Textiles",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      reason: "",
      rows: [
        {
          key: "r-1",
          sourceBatchId: null,
          boxNo: "",
          lotNo: "KS-104",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "",
          grossKg: "10",
          lessKg: "",
        },
      ],
      revision: 2,
      updatedAt: "2027-04-01T10:00:00.000Z",
      totalRows: 0,
      totalBags: 0,
      totalCones: 0,
      totalGrossKg: 0,
      totalLessKg: 0,
      totalNetKg: 0,
    };
    const fixture = database([
      {
        query: /^select .* from `operation_series_settings`/,
        row: { reset_on_financial_year: 1 },
      },
      { query: /^select .* from `operation_sequences`/ },
      {
        query: /^select .* from `operation_records`/,
        row: { data: JSON.stringify(issued) },
        inspect: (query) => {
          expect(query).toContain("'FY 2026-27'");
          expect(query).not.toContain("`deleted_at` is null");
        },
      },
    ]);
    await expect(
      nextOperationNumber(fixture.db, companyId, "SMP", "2026-11-26"),
    ).resolves.toBe("SMP-8");
    fixture.done();
  });

  test("a corrupt legacy challan row never blocks the next number", async () => {
    const issued = {
      id: "legacy-1",
      companyId,
      challanType: "custom",
      seriesCode: "SMP",
      customHeading: "Gate pass",
      challanNo: "SMP-4",
      date: "2026-11-20",
      financialYear: "FY 2026-27",
      partyId: "party-1",
      partyName: "Shree Textiles",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      reason: "",
      rows: [
        {
          key: "r-1",
          sourceBatchId: null,
          boxNo: "",
          lotNo: "KS-104",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "",
          grossKg: "10",
          lessKg: "",
        },
      ],
      revision: 1,
      updatedAt: "2026-11-20T10:00:00.000Z",
      totalRows: 0,
      totalBags: 0,
      totalCones: 0,
      totalGrossKg: 0,
      totalLessKg: 0,
      totalNetKg: 0,
    };
    const fixture = database([
      {
        query: /^select .* from `operation_series_settings`/,
        row: { reset_on_financial_year: 0 },
      },
      { query: /^select .* from `operation_sequences`/ },
      {
        query: /^select .* from `operation_records`/,
        rows: [
          { data: "{broken" },
          { data: JSON.stringify({ seriesCode: "SMP", challanNo: "SMP-3" }) },
          { data: JSON.stringify(issued) },
        ],
      },
    ]);
    await expect(
      nextOperationNumber(fixture.db, companyId, "SMP", "2026-11-26"),
    ).resolves.toBe("SMP-5");
    fixture.done();
  });

  test("next number uses editable prefix and suffix including a blank prefix", async () => {
    const formatted = database([
      {
        query: /^select .* from `operation_series_settings`/,
        row: { reset_on_financial_year: 0, prefix: "KS/", suffix: "/26" },
      },
      {
        query: /^select .* from `operation_sequences`/,
        row: { next_number: 7 },
      },
    ]);
    await expect(
      nextOperationNumber(formatted.db, companyId, "SMP", "2026-11-26"),
    ).resolves.toBe("KS/7/26");
    formatted.done();

    const blank = database([
      {
        query: /^select .* from `operation_series_settings`/,
        row: { reset_on_financial_year: 0, prefix: "", suffix: "" },
      },
      {
        query: /^select .* from `operation_sequences`/,
        row: { next_number: 1 },
      },
    ]);
    await expect(
      nextOperationNumber(blank.db, companyId, "SMP", "2026-11-26"),
    ).resolves.toBe("1");
    blank.done();

    const scanned = database([
      {
        query: /^select .* from `operation_series_settings`/,
        row: { reset_on_financial_year: 0, prefix: "KS/", suffix: "/26" },
      },
      { query: /^select .* from `operation_sequences`/ },
      {
        query: /^select .* from `operation_records`/,
        row: {
          data: JSON.stringify({
            seriesCode: "SMP",
            challanNo: "KS/9/26",
            financialYear: "FY 2026-27",
            date: "2026-11-20",
          }),
        },
      },
    ]);
    await expect(
      nextOperationNumber(scanned.db, companyId, "SMP", "2026-11-26"),
    ).resolves.toBe("KS/10/26");
    scanned.done();
  });

  test("packing create atomically allocates sequence, creates packed boxes, and writes history", async () => {
    const { db, done } = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("packing.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      // The BOX counter read misses, so the reseed scans linked box numbers.
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
      },
      {
        query:
          /^select `packing_box_links`\.`box_no` from `packing_box_links` inner join `operation_records`.*`operation_records`\.`company_id` = 'comp-1'.*for update$/,
      },
      { query: /^insert into `operation_sequences`/ },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        row: { next_number: 1 },
      },
      { query: /^update `operation_sequences`/ },
      {
        query: /^select .* from `batches`.*for update$/,
        row: sourceBatchRow,
      },
      { query: /^insert into `batches`/ },
      // Box numbers are checked globally against every live record.
      {
        query:
          /^select .* from `packing_box_links` inner join `operation_records`/,
      },
      { query: /^delete from `packing_box_links`/ },
      { query: /^insert into `packing_box_links`/ },
      { query: /^insert into `operation_records`/ },
      ...historySteps(0),
      { query: /^update `stock_operations`/ },
      commit,
    ]);

    const result = await saveOperationRecord(
      db,
      auth,
      { kind: "packing", input: packingInput },
      null,
      opRef,
    );
    expect(typeof result.id).toBe("string");
    expect(result.id.length).toBeGreaterThan(10);
    done();
  });

  test("a missing BOX counter reseeds from the highest linked box number", async () => {
    const { db, done } = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("packing.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      // No counter row, so the reseed scans the linked box numbers.
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
      },
      {
        query:
          /^select `packing_box_links`\.`box_no` from `packing_box_links` inner join `operation_records`.*`operation_records`\.`company_id` = 'comp-1'.*for update$/,
        rows: [{ box_no: "BOX-7" }, { box_no: "BOX-3" }, { box_no: "ABC-9" }],
      },
      { query: /^insert into `operation_sequences`/ },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        row: { next_number: 8 },
      },
      { query: /^update `operation_sequences`/ },
      {
        query: /^select .* from `batches`.*for update$/,
        row: sourceBatchRow,
      },
      { query: /^insert into `batches`/ },
      {
        query:
          /^select .* from `packing_box_links` inner join `operation_records`/,
      },
      { query: /^delete from `packing_box_links`/ },
      {
        query: /^insert into `packing_box_links`/,
        inspect: (q) => {
          expect(q).toContain("BOX-8");
          expect(q).toContain("BOX-9");
        },
      },
      {
        query: /^insert into `operation_records`/,
        inspect: (q) => expect(q).toContain("BOX-8"),
      },
      ...historySteps(0),
      { query: /^update `stock_operations`/ },
      commit,
    ]);

    const result = await saveOperationRecord(
      db,
      auth,
      { kind: "packing", input: packingInput },
      null,
      opRef,
    );
    expect(typeof result.id).toBe("string");
    done();
  });

  test("a box number held by another live record conflicts on a packing save", async () => {
    const { db, done } = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("packing.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
      },
      {
        query:
          /^select `packing_box_links`\.`box_no` from `packing_box_links` inner join `operation_records`.*`operation_records`\.`company_id` = 'comp-1'.*for update$/,
      },
      { query: /^insert into `operation_sequences`/ },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        row: { next_number: 1 },
      },
      { query: /^update `operation_sequences`/ },
      {
        query: /^select .* from `batches`.*for update$/,
        row: sourceBatchRow,
      },
      { query: /^insert into `batches`/ },
      {
        query:
          /^select .* from `packing_box_links` inner join `operation_records`/,
        row: { id: "pack-9" },
      },
      rollback,
    ]);

    await expect(
      saveOperationRecord(
        db,
        auth,
        { kind: "packing", input: packingInput },
        null,
        opRef,
      ),
    ).rejects.toMatchObject({ code: "operation_conflict", status: 409 });
    done();
  });

  test("packing create rolls back cleanly if writing history fails", async () => {
    const { db, done } = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("packing.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
      },
      {
        query:
          /^select `packing_box_links`\.`box_no` from `packing_box_links` inner join `operation_records`.*`operation_records`\.`company_id` = 'comp-1'.*for update$/,
      },
      { query: /^insert into `operation_sequences`/ },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        row: { next_number: 1 },
      },
      { query: /^update `operation_sequences`/ },
      { query: /^select .* from `batches`.*for update$/, row: sourceBatchRow },
      { query: /^insert into `batches`/ },
      {
        query:
          /^select .* from `packing_box_links` inner join `operation_records`/,
      },
      { query: /^delete from `packing_box_links`/ },
      { query: /^insert into `packing_box_links`/ },
      { query: /^insert into `operation_records`/ },
      {
        query: /^select .* from `history_version_counters`.*for update$/,
        row: { last_version: 0, legacy_max: 0 },
      },
      { query: /^update `history_version_counters` set `last_version`/ },
      { query: /^insert into `history`/, fail: true },
      rollback,
    ]);

    await expect(
      saveOperationRecord(
        db,
        auth,
        { kind: "packing", input: packingInput },
        null,
        opRef,
      ),
    ).rejects.toThrow();
    done();
  });

  test("lockedPackingBoxes and getOperationRecordDetail expose box ids used in delivery challans", async () => {
    const packedRecord = packingRecordSchema.parse({
      ...packingInput.fields,
      id: "pack-1",
      updatedAt: "2026-11-26T10:00:00.000Z",
      revision: 1,
      totalBoxes: 2,
      rejectBoxes: 0,
      totalCones: 15,
      totalGrossKg: 15,
      totalLessKg: 0,
      totalNetKg: 15,
      boxes: [
        { ...packingInput.fields.boxes[0]!, boxNo: "BOX-1", batchId: "pbox-1" },
        { ...packingInput.fields.boxes[1]!, boxNo: "BOX-2", batchId: "pbox-2" },
      ],
    });

    const { db, done } = database([
      {
        query: /^select .* from `operation_records`/,
        row: {
          id: "pack-1",
          kind: "packing",
          company_id: companyId,
          date: "2026-11-26",
          data: JSON.stringify(packedRecord),
          updated_at: "2026-11-26T10:00:00.000Z",
          deleted_at: null,
        },
      },
      { query: /^select `id` from `batches`/ },
      {
        query: /^select `batch_id` from `operation_batch_allocations`/,
        row: { batch_id: "pbox-1" },
      },
      { query: /^select `id` from `batches`/ },
      {
        query:
          /from `operation_batch_allocations` inner join `operation_records`/,
        row: {
          batch_id: "pbox-1",
          record_id: "challan-9",
          kind: "challan",
          data: JSON.stringify({ challanNo: "DC-9" }),
        },
      },
    ]);

    const detail = await getOperationRecordDetail(
      db,
      "packing",
      companyId,
      "pack-1",
    );
    expect(detail.lockedBoxIds).toEqual(["pbox-1"]);
    const record = detail.record as typeof detail.record & {
      boxStatuses?: { status: string; refNo: string | null }[];
      availableBoxes?: number;
    };
    expect(record.boxStatuses?.map((box) => box.status)).toEqual([
      "on_challan",
      "available",
    ]);
    expect(record.boxStatuses?.[0]?.refNo).toBe("DC-9");
    expect(record.availableBoxes).toBe(1);
    expect(
      await lockedPackingBoxes(
        database([
          { query: /^select `id` from `batches`/ },
          { query: /^select `batch_id` from `operation_batch_allocations`/ },
        ]).db,
        packedRecord,
      ),
    ).toEqual([]);
    done();
  });

  test("deleting or altering a locked packed box fails with operation_stock_in_use while unused box updates succeed", async () => {
    const existingRecord = {
      ...packingInput.fields,
      id: "pack-1",
      updatedAt: "2026-11-26T10:00:00.000Z",
      revision: 1,
      totalBoxes: 2,
      rejectBoxes: 0,
      totalCones: 15,
      totalGrossKg: 15,
      totalLessKg: 0,
      totalNetKg: 15,
      boxes: [
        { ...packingInput.fields.boxes[0]!, boxNo: "BOX-1", batchId: "pbox-1" },
        { ...packingInput.fields.boxes[1]!, boxNo: "BOX-2", batchId: "pbox-2" },
      ],
    };
    const pbox1: Row = {
      ...sourceBatchRow,
      id: "pbox-1",
      stage: "packed",
      kg: 10,
      allocated_kg: 10,
      cones: 10,
      stock_revision: 2,
    };
    const pbox2: Row = {
      ...sourceBatchRow,
      id: "pbox-2",
      stage: "packed",
      kg: 5,
      allocated_kg: 0,
      cones: 5,
      stock_revision: 1,
    };

    const deleteDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select .* from `operation_records`.*for update$/,
        row: {
          id: "pack-1",
          kind: "packing",
          company_id: companyId,
          date: "2026-11-26",
          data: JSON.stringify(existingRecord),
          updated_at: "2026-11-26T10:00:00.000Z",
          deleted_at: null,
        },
      },
      {
        query: /^select .* from `batches`.*for update$/,
        rows: [pbox1, pbox2, { ...sourceBatchRow, allocated_kg: 20 }],
      },
      {
        query: /^select `batch_id` from `operation_batch_allocations`/,
        row: { batch_id: "pbox-1" },
      },
      rollback,
    ]);
    await expect(
      changeOperationDeletion(deleteDb.db, auth, "packing", "pack-1", {
        revision: 1,
        company: companyId,
      }),
    ).rejects.toMatchObject({ code: "operation_stock_in_use", status: 409 });
    deleteDb.done();

    const partialEditInput = {
      revision: 1,
      reason: "",
      fields: {
        ...packingInput.fields,
        boxes: [
          packingInput.fields.boxes[0]!,
          { ...packingInput.fields.boxes[1]!, grossKg: "7", cones: "7" },
        ],
      },
    };
    const editDb = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("packing.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select .* from `operation_records`.*for update$/,
        row: {
          id: "pack-1",
          kind: "packing",
          company_id: companyId,
          date: "2026-11-26",
          data: JSON.stringify(existingRecord),
          updated_at: "2026-11-26T10:00:00.000Z",
          deleted_at: null,
        },
      },
      {
        query: /^select .* from `batches`.*for update$/,
        rows: [pbox1, pbox2, { ...sourceBatchRow, allocated_kg: 20 }],
      },
      {
        query: /^select `batch_id` from `operation_batch_allocations`/,
        row: { batch_id: "pbox-1" },
      },
      {
        query: /^update `batches`.*`kg`/,
        inspect: (q) => {
          expect(q).toContain("pbox-2");
          expect(q).not.toContain("pbox-1");
        },
      },
      {
        query:
          /^select .* from `packing_box_links` inner join `operation_records`/,
      },
      { query: /^delete from `packing_box_links`/ },
      { query: /^insert into `packing_box_links`/ },
      { query: /^update `operation_records`/ },
      ...historySteps(1),
      { query: /^update `stock_operations`/ },
      commit,
    ]);
    await expect(
      saveOperationRecord(
        editDb.db,
        auth,
        { kind: "packing", input: partialEditInput },
        "pack-1",
        opRef,
      ),
    ).resolves.toEqual({ id: "pack-1" });
    editDb.done();
  });

  test("idempotent stock operation replays completed result and rejects mismatched payload", async () => {
    let capturedHash = "";
    const captureDb = database([
      begin,
      ...writeAuthority(auth.userId),
      { query: /^select .* from `stock_operations`.*for update$/ },
      {
        query: /^insert into `stock_operations`/,
        inspect: (q) => {
          const match = /'([a-f0-9]{64})'/.exec(q);
          if (match?.[1]) capturedHash = match[1];
        },
      },
      { query: /^select `id` from `companies`.*for update$/, fail: true },
      rollback,
    ]);
    await expect(
      saveOperationRecord(
        captureDb.db,
        auth,
        { kind: "packing", input: packingInput },
        null,
        opRef,
      ),
    ).rejects.toThrow();
    expect(capturedHash).toMatch(/^[a-f0-9]{64}$/);
    const hash = capturedHash;
    const replayDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select .* from `stock_operations`.*for update$/,
        row: {
          user_id: auth.userId,
          id: opRef.id,
          created_at: opRef.createdAt,
          expires_at: "2026-11-27T10:00:00.000Z",
          scope: "packing.save",
          request_hash: hash,
          state: "committed",
          result_version: 1,
          result: JSON.stringify({ id: "saved-pack-99" }),
        },
      },
      commit,
    ]);
    await expect(
      saveOperationRecord(
        replayDb.db,
        auth,
        { kind: "packing", input: packingInput },
        null,
        opRef,
      ),
    ).resolves.toEqual({ id: "saved-pack-99" });
    replayDb.done();

    const conflictDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select .* from `stock_operations`.*for update$/,
        row: {
          user_id: auth.userId,
          id: opRef.id,
          created_at: opRef.createdAt,
          expires_at: "2026-11-27T10:00:00.000Z",
          scope: "packing.save",
          request_hash: "different-hash",
          state: "committed",
          result_version: 1,
          result: JSON.stringify({ id: "saved-pack-99" }),
        },
      },
      rollback,
    ]);
    await expect(
      saveOperationRecord(
        conflictDb.db,
        auth,
        { kind: "packing", input: packingInput },
        null,
        opRef,
      ),
    ).rejects.toBeInstanceOf(OperationError);
    conflictDb.done();
  });

  test("delivery challan validates packed box weights, allocates stock, resolves location address", async () => {
    const challanInput = challanSaveSchema.parse({
      revision: null,
      reason: "",
      fields: {
        companyId,
        challanType: "delivery" as const,
        seriesCode: "DC1",
        customHeading: "",
        date: "2026-11-26",
        partyId: "party-1",
        partyName: "Client Forged",
        deliveryLocationId: "loc-1",
        deliveryLocationLabel: "",
        remarks: "",
        rows: [
          {
            key: "r-1",
            sourceBatchId: "pbox-1",
            boxNo: "BOX-1",
            lotNo: "KS-104",
            denier: "150D/48",
            colorId: null,
            colorLabel: "",
            bags: "1",
            cones: "10",
            grossKg: "10",
            lessKg: "0",
          },
        ],
      },
    });

    const { db, done } = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("challan.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select `id`, `name` from `parties`.*for update$/,
        row: { id: "party-1", name: "Shree Textiles" },
      },
      {
        query: /^select `id`, `address` from `locations`/,
        row: { id: "loc-1", address: "Gate 2, Ring Road, Surat" },
      },
      { query: /^select .* from `operation_series_settings`.*for update$/ },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        row: { next_number: 4 },
      },
      { query: /^insert into `operation_sequences`/ },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        row: { next_number: 4 },
      },
      { query: /^update `operation_sequences`/ },
      {
        query: /^insert into `operation_sequences`.*greatest/i,
        inspect: (query) => expect(query).toContain("2026-27"),
      },
      {
        query: /^select .* from `batches`.*for update$/,
        row: {
          ...sourceBatchRow,
          id: "pbox-1",
          stage: "packed",
          kg: 10,
          allocated_kg: 0,
          cones: 10,
        },
      },
      {
        query: /^select .* from `packing_box_links`/,
        row: {
          batch_id: "pbox-1",
          box_no: "BOX-1",
          gross_kg: 10,
          less_kg: 0,
          cones: 10,
        },
      },
      { query: /^update `batches`.*`allocated_kg`/ },
      { query: /^insert into `operation_batch_allocations`/ },
      {
        query: /^insert into `operation_records`/,
        inspect: (q) => {
          expect(q).toContain("DC1-4");
          expect(q).toContain("Shree Textiles");
          expect(q).toContain("Gate 2, Ring Road, Surat");
        },
      },
      ...historySteps(0),
      { query: /^update `stock_operations`/ },
      commit,
    ]);

    const created = await saveOperationRecord(
      db,
      auth,
      { kind: "challan", input: challanInput },
      null,
      opRef,
    );
    expect(typeof created.id).toBe("string");
    done();
  });

  test("version restore revalidates challan references and restores snapshot", async () => {
    const liveChallan = {
      companyId,
      challanType: "custom" as const,
      seriesCode: "SMP",
      customHeading: "Sample Gate Pass",
      date: "2026-11-26",
      partyId: "party-1",
      partyName: "Shree Textiles",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      rows: [
        {
          key: "r-1",
          sourceBatchId: null,
          boxNo: "S-1",
          lotNo: "KS-1",
          denier: "150D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "10",
          grossKg: "10",
          lessKg: "0",
        },
      ],
      id: "ch-1",
      updatedAt: "2026-11-26T10:05:00.000Z",
      revision: 2,
      reason: "Corrected lorry",
      challanNo: "SMP-1",
      totalRows: 1,
      totalBags: 1,
      totalCones: 10,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
    };
    const version1 = {
      ...liveChallan,
      revision: 1,
      remarks: "Old gate note",
      reason: "",
    };

    const { db, done } = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select .* from `operation_records`.*for update$/,
        row: {
          id: "ch-1",
          kind: "challan",
          company_id: companyId,
          date: "2026-11-26",
          data: JSON.stringify(liveChallan),
          updated_at: "2026-11-26T10:05:00.000Z",
          deleted_at: null,
        },
      },
      {
        query: /^select .* from `history`/,
        row: {
          id: "h-1",
          entity: "challan",
          entity_id: "ch-1",
          version: 1,
          kind: "create",
          before_data: null,
          data: JSON.stringify(version1),
          at: "2026-11-26T10:00:00.000Z",
          by_user_id: auth.userId,
          by_name: "Owner",
        },
      },
      {
        query: /^select `id`, `name` from `parties`.*for update$/,
        row: { id: "party-1", name: "Shree Textiles" },
      },
      {
        query: /^select `batch_id` from `operation_batch_allocations`/,
      },
      {
        query: /^select `batch_id` from `packing_box_links`/,
      },
      {
        query: /^update `operation_records`/,
        inspect: (q) => {
          expect(q).toContain("Old gate note");
          expect(q).toContain("Restored version 1");
        },
      },
      ...historySteps(2),
      commit,
    ]);

    await expect(
      restoreOperationVersion(db, auth, "challan", companyId, "ch-1", 1),
    ).resolves.toEqual({ id: "ch-1" });
    done();
  });

  test("color recipes join quality and color names, validate references and save quality, color and note", async () => {
    const listDb = colorRecipeMockDatabase({
      listRows: [
        {
          id: "rec-2",
          quality_id: "quality-2",
          quality_name: "150/48",
          color_id: "color-2",
          color_name: "Royal Blue",
          note: "Second trial",
          swatch_hex: "#2f89c5",
          created_at: "2026-11-26T09:00:00.000Z",
          updated_at: "2026-11-26T09:00:00.000Z",
          deleted_at: null,
        },
        {
          id: "rec-1",
          quality_id: "quality-1",
          quality_name: "75/36",
          color_id: "color-1",
          color_name: "Maroon",
          note: "",
          swatch_hex: "#7a1e2e",
          created_at: "2026-11-26T09:00:00.000Z",
          updated_at: "2026-11-26T09:00:00.000Z",
          deleted_at: null,
        },
      ],
    });
    await expect(listColorRecipes(listDb.db)).resolves.toEqual([
      {
        id: "rec-1",
        qualityId: "quality-1",
        denier: "75/36",
        colorId: "color-1",
        colorName: "Maroon",
        note: "",
        swatchHex: "#7a1e2e",
        createdAt: "2026-11-26T09:00:00.000Z",
        updatedAt: "2026-11-26T09:00:00.000Z",
      },
      {
        id: "rec-2",
        qualityId: "quality-2",
        denier: "150/48",
        colorId: "color-2",
        colorName: "Royal Blue",
        note: "Second trial",
        swatchHex: "#2f89c5",
        createdAt: "2026-11-26T09:00:00.000Z",
        updatedAt: "2026-11-26T09:00:00.000Z",
      },
    ]);
    expect(listDb.queries[0]).toContain("`qualities`");
    expect(listDb.queries[0]).toContain("`colors`");
    expect(listDb.queries[0]).toContain("order by");

    const createDb = colorRecipeMockDatabase({
      quality: { id: "quality-2", name: "300 LICHI" },
      color: { id: "color-2", name: "Royal Blue" },
    });
    const created = await createColorRecipe(createDb.db, auth, {
      qualityId: "quality-2",
      colorId: "color-2",
      note: "First trial",
      swatchHex: "#a1b2c3",
    });
    expect(created).toMatchObject({
      qualityId: "quality-2",
      denier: "300 LICHI",
      colorId: "color-2",
      colorName: "Royal Blue",
      note: "First trial",
      swatchHex: "#a1b2c3",
    });
    expect(typeof created.id).toBe("string");
    const createInsert =
      createDb.queries.find((query) =>
        query.startsWith("insert into `color_recipes`"),
      ) ?? "";
    expect(createInsert).toContain("quality-2");
    expect(createInsert).toContain("color-2");
    expect(createInsert).toContain("First trial");
    expect(createInsert).toContain("#a1b2c3");
    expect(createInsert).not.toContain("Royal Blue");
    const createLock = createDb.queries.findIndex((query) =>
      query.includes("lock:color_recipe:save"),
    );
    const createQuality = createDb.queries.findIndex((query) =>
      query.includes("from `qualities`"),
    );
    expect(createLock).toBeGreaterThan(-1);
    expect(createLock).toBeLessThan(createQuality);
    expect(
      createDb.queries.find((query) => query.includes("from `qualities`")),
    ).toContain("for update");
    expect(
      createDb.queries.find((query) => query.includes("from `colors`")),
    ).toContain("for update");
    expect(
      createDb.queries.find((query) =>
        query.includes("`color_recipes`.`deleted_at` is null"),
      ),
    ).toContain("for update");

    const updateDb = colorRecipeMockDatabase({
      currentRow: {
        id: "rec-1",
        quality_id: "quality-1",
        color_id: "color-1",
        note: "",
        swatch_hex: "#111111",
        created_at: "2026-11-26T09:00:00.000Z",
        updated_at: "2026-11-26T09:00:00.000Z",
        deleted_at: null,
      },
      quality: { id: "quality-2", name: "300 LICHI" },
      color: { id: "color-2", name: "Royal Blue" },
    });
    await expect(
      updateColorRecipe(updateDb.db, auth, "rec-1", {
        qualityId: "quality-2",
        colorId: "color-2",
        note: "Updated trial",
        swatchHex: "#2f89c5",
      }),
    ).resolves.toMatchObject({
      id: "rec-1",
      qualityId: "quality-2",
      denier: "300 LICHI",
      colorId: "color-2",
      colorName: "Royal Blue",
      note: "Updated trial",
      swatchHex: "#2f89c5",
    });
    const updateQuery =
      updateDb.queries.find((query) =>
        query.startsWith("update `color_recipes`"),
      ) ?? "";
    expect(updateQuery).toContain("quality-2");
    expect(updateQuery).toContain("color-2");
    expect(updateQuery).toContain("Updated trial");
    expect(updateQuery).toContain("#2f89c5");
    const updateLock = updateDb.queries.findIndex((query) =>
      query.includes("lock:color_recipe:save"),
    );
    const updateCurrent = updateDb.queries.findIndex(
      (query) =>
        query.includes("from `color_recipes`") &&
        query.includes("for update") &&
        query.includes("`id` = 'rec-1'"),
    );
    expect(updateLock).toBeGreaterThan(-1);
    expect(updateLock).toBeLessThan(updateCurrent);
    expect(
      updateDb.queries.find((query) => query.includes("from `qualities`")),
    ).toContain("for update");

    const missingDb = colorRecipeMockDatabase({});
    await expect(
      updateColorRecipe(missingDb.db, auth, "rec-9", {
        qualityId: "quality-2",
        colorId: "color-2",
        note: "Updated trial",
        swatchHex: null,
      }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  test("color recipes sort by Denier then Color and reflect live quality renames", async () => {
    const listDb = colorRecipeMockDatabase({
      listRows: [
        {
          id: "rec-a",
          quality_id: "quality-1",
          quality_name: "150/48 RENAMED",
          color_id: "color-2",
          color_name: "Royal Blue",
          note: "",
          created_at: "2026-11-26T09:00:00.000Z",
          updated_at: "2026-11-26T09:00:00.000Z",
          deleted_at: null,
        },
        {
          id: "rec-b",
          quality_id: "quality-2",
          quality_name: "75/36",
          color_id: "color-1",
          color_name: "Maroon",
          note: "",
          created_at: "2026-11-26T09:00:00.000Z",
          updated_at: "2026-11-26T09:00:00.000Z",
          deleted_at: null,
        },
        {
          id: "rec-c",
          quality_id: "quality-1",
          quality_name: "150/48 RENAMED",
          color_id: "color-3",
          color_name: "Amber",
          note: "",
          created_at: "2026-11-26T09:00:00.000Z",
          updated_at: "2026-11-26T09:00:00.000Z",
          deleted_at: null,
        },
      ],
    });
    const items = await listColorRecipes(listDb.db);
    expect(items.map((item) => item.id)).toEqual(["rec-b", "rec-c", "rec-a"]);
    expect(items.map((item) => item.denier)).toEqual([
      "75/36",
      "150/48 RENAMED",
      "150/48 RENAMED",
    ]);
    expect(items.map((item) => item.colorName)).toEqual([
      "Maroon",
      "Amber",
      "Royal Blue",
    ]);
  });

  test("color recipe writes reject an unknown quality or color before writing", async () => {
    const badQualityDb = colorRecipeMockDatabase({});
    await expect(
      createColorRecipe(badQualityDb.db, auth, {
        qualityId: "quality-missing",
        colorId: "color-2",
        note: "",
        swatchHex: null,
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(
      badQualityDb.queries.some((query) =>
        query.startsWith("insert into `color_recipes`"),
      ),
    ).toBe(false);

    const badColorDb = colorRecipeMockDatabase({
      quality: { id: "quality-2", name: "300 LICHI" },
    });
    await expect(
      createColorRecipe(badColorDb.db, auth, {
        qualityId: "quality-2",
        colorId: "color-missing",
        note: "",
        swatchHex: null,
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(
      badColorDb.queries.some((query) =>
        query.startsWith("insert into `color_recipes`"),
      ),
    ).toBe(false);
  });

  test("color recipe create and update reject duplicate quality and color pairs", async () => {
    const duplicateCreateDb = colorRecipeMockDatabase({
      quality: { id: "quality-2", name: "300 LICHI" },
      color: { id: "color-2", name: "Royal Blue" },
      duplicateRows: [
        { id: "rec-2", quality_id: "quality-2", color_id: "color-2" },
      ],
    });
    await expect(
      createColorRecipe(duplicateCreateDb.db, auth, {
        qualityId: "quality-2",
        colorId: "color-2",
        note: "",
        swatchHex: null,
      }),
    ).rejects.toMatchObject({ code: "color_recipe_taken", status: 409 });

    const duplicateUpdateDb = colorRecipeMockDatabase({
      currentRow: {
        id: "rec-1",
        quality_id: "quality-1",
        color_id: "color-1",
        note: "",
        swatch_hex: null,
        created_at: "2026-11-26T09:00:00.000Z",
        updated_at: "2026-11-26T09:00:00.000Z",
        deleted_at: null,
      },
      quality: { id: "quality-2", name: "300 LICHI" },
      color: { id: "color-2", name: "Royal Blue" },
      duplicateRows: [
        { id: "rec-2", quality_id: "quality-2", color_id: "color-2" },
      ],
    });
    await expect(
      updateColorRecipe(duplicateUpdateDb.db, auth, "rec-1", {
        qualityId: "quality-2",
        colorId: "color-2",
        note: "",
        swatchHex: null,
      }),
    ).rejects.toMatchObject({ code: "color_recipe_taken", status: 409 });
  });

  test("color recipe delete soft deletes an active row and refuses missing or binned rows", async () => {
    const deleteDb = colorRecipeMockDatabase({
      currentRow: { id: "rec-1" },
    });
    await expect(
      deleteColorRecipe(deleteDb.db, auth, "rec-1"),
    ).resolves.toBeUndefined();
    const currentQuery =
      deleteDb.queries.find(
        (query) =>
          query.includes("from `color_recipes`") &&
          query.includes("for update"),
      ) ?? "";
    expect(currentQuery).toContain("`color_recipes`.`deleted_at` is null");
    const updateQuery =
      deleteDb.queries.find((query) =>
        query.startsWith("update `color_recipes`"),
      ) ?? "";
    expect(updateQuery).toContain("`deleted_at`");
    expect(updateQuery).toContain("`updated_at`");

    const missingDb = colorRecipeMockDatabase({});
    await expect(
      deleteColorRecipe(missingDb.db, auth, "rec-9"),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });
  });

  test("color recipe restore validates masters, duplicates and the 30-day window", async () => {
    const recentDeletedAt = new Date(Date.now() - 86_400_000).toISOString();
    const binnedRow: Row = {
      id: "rec-1",
      quality_id: "quality-2",
      color_id: "color-2",
      note: "Restored trial",
      swatch_hex: "#123456",
      created_at: "2026-11-26T09:00:00.000Z",
      updated_at: recentDeletedAt,
      deleted_at: recentDeletedAt,
    };
    const restoreDb = colorRecipeMockDatabase({
      currentRow: binnedRow,
      quality: { id: "quality-2", name: "300 LICHI" },
      color: { id: "color-2", name: "Royal Blue" },
    });
    await expect(
      restoreColorRecipe(restoreDb.db, auth, "rec-1"),
    ).resolves.toMatchObject({
      id: "rec-1",
      qualityId: "quality-2",
      denier: "300 LICHI",
      colorId: "color-2",
      colorName: "Royal Blue",
      note: "Restored trial",
      swatchHex: "#123456",
    });
    const currentQuery =
      restoreDb.queries.find(
        (query) =>
          query.includes("from `color_recipes`") &&
          query.includes("for update"),
      ) ?? "";
    expect(currentQuery).toContain("`color_recipes`.`deleted_at` is not null");
    const restoreUpdate =
      restoreDb.queries.find((query) =>
        query.startsWith("update `color_recipes`"),
      ) ?? "";
    expect(restoreUpdate).toContain("`deleted_at` = null");
    const restoreLock = restoreDb.queries.findIndex((query) =>
      query.includes("lock:color_recipe:save"),
    );
    const restoreCurrent = restoreDb.queries.findIndex(
      (query) =>
        query.includes("from `color_recipes`") && query.includes("for update"),
    );
    expect(restoreLock).toBeGreaterThan(-1);
    expect(restoreLock).toBeLessThan(restoreCurrent);
    expect(
      restoreDb.queries.find((query) => query.includes("from `qualities`")),
    ).toContain("for update");
    expect(
      restoreDb.queries.find((query) => query.includes("from `colors`")),
    ).toContain("for update");

    const missingDb = colorRecipeMockDatabase({});
    await expect(
      restoreColorRecipe(missingDb.db, auth, "rec-9"),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });

    const expiredDb = colorRecipeMockDatabase({
      currentRow: {
        ...binnedRow,
        deleted_at: new Date(Date.now() - 31 * 86_400_000).toISOString(),
      },
    });
    await expect(
      restoreColorRecipe(expiredDb.db, auth, "rec-1"),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });

    const duplicateDb = colorRecipeMockDatabase({
      currentRow: binnedRow,
      quality: { id: "quality-2", name: "300 LICHI" },
      color: { id: "color-2", name: "Royal Blue" },
      duplicateRows: [
        { id: "rec-2", quality_id: "quality-2", color_id: "color-2" },
      ],
    });
    await expect(
      restoreColorRecipe(duplicateDb.db, auth, "rec-1"),
    ).rejects.toMatchObject({ code: "color_recipe_taken", status: 409 });

    const binnedQualityDb = colorRecipeMockDatabase({
      currentRow: binnedRow,
    });
    await expect(
      restoreColorRecipe(binnedQualityDb.db, auth, "rec-1"),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });

    const binnedColorDb = colorRecipeMockDatabase({
      currentRow: binnedRow,
      quality: { id: "quality-2", name: "300 LICHI" },
    });
    await expect(
      restoreColorRecipe(binnedColorDb.db, auth, "rec-1"),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
  });

  test("color recipe update keeps unchanged binned masters but rejects switching to another binned master", async () => {
    const recent = new Date(Date.now() - 86_400_000).toISOString();
    const currentRow: Row = {
      id: "rec-1",
      quality_id: "quality-1",
      color_id: "color-1",
      note: "Old note",
      swatch_hex: "#7a1e2e",
      created_at: "2026-11-26T09:00:00.000Z",
      updated_at: "2026-11-26T09:00:00.000Z",
      deleted_at: null,
    };
    const unchanged = colorRecipeMockDatabase({
      currentRow,
      quality: { id: "quality-1", name: "150/48", deleted_at: recent },
      color: { id: "color-1", name: "Maroon", deleted_at: recent },
    });
    await expect(
      updateColorRecipe(unchanged.db, auth, "rec-1", {
        qualityId: "quality-1",
        colorId: "color-1",
        note: "New note",
        swatchHex: "#7a1e2e",
      }),
    ).resolves.toMatchObject({
      id: "rec-1",
      denier: "150/48",
      colorName: "Maroon",
      note: "New note",
      swatchHex: "#7a1e2e",
    });
    const qualityQuery =
      unchanged.queries.find((query) => query.includes("from `qualities`")) ??
      "";
    expect(qualityQuery).toContain("for update");
    expect(qualityQuery).not.toContain("deleted_at");
    const colorQuery =
      unchanged.queries.find((query) => query.includes("from `colors`")) ?? "";
    expect(colorQuery).toContain("for update");
    expect(colorQuery).not.toContain("deleted_at");
    const lock = unchanged.queries.findIndex((query) =>
      query.includes("lock:color_recipe:save"),
    );
    const firstMaster = unchanged.queries.findIndex((query) =>
      query.includes("from `qualities`"),
    );
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(firstMaster);

    const changedQuality = colorRecipeMockDatabase({
      currentRow,
      quality: { id: "quality-2", name: "300 LICHI", deleted_at: recent },
      color: { id: "color-1", name: "Maroon", deleted_at: recent },
    });
    await expect(
      updateColorRecipe(changedQuality.db, auth, "rec-1", {
        qualityId: "quality-2",
        colorId: "color-1",
        note: "Changed",
        swatchHex: null,
      }),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
    expect(
      changedQuality.queries.some((query) =>
        query.startsWith("update `color_recipes`"),
      ),
    ).toBe(false);
    expect(
      changedQuality.queries.find((query) =>
        query.includes("from `qualities`"),
      ),
    ).toContain("deleted_at");

    const changedColor = colorRecipeMockDatabase({
      currentRow,
      quality: { id: "quality-1", name: "150/48", deleted_at: recent },
      color: { id: "color-2", name: "Royal Blue", deleted_at: recent },
    });
    await expect(
      updateColorRecipe(changedColor.db, auth, "rec-1", {
        qualityId: "quality-1",
        colorId: "color-2",
        note: "Changed",
        swatchHex: null,
      }),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
    expect(
      changedColor.queries.some((query) =>
        query.startsWith("update `color_recipes`"),
      ),
    ).toBe(false);

    const restoreBinned = colorRecipeMockDatabase({
      currentRow: { ...currentRow, deleted_at: recent, updated_at: recent },
      quality: { id: "quality-1", name: "150/48", deleted_at: recent },
      color: { id: "color-1", name: "Maroon", deleted_at: recent },
    });
    await expect(
      restoreColorRecipe(restoreBinned.db, auth, "rec-1"),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
  });
});

describe("operation reference validation after master deletion", () => {
  const recent = new Date(Date.now() - 86_400_000).toISOString();
  const pbox1: Row = {
    ...sourceBatchRow,
    id: "pbox-1",
    stage: "packed",
    kg: 10,
    allocated_kg: 10,
    cones: 10,
    stock_revision: 2,
  };
  const pbox2: Row = {
    ...sourceBatchRow,
    id: "pbox-2",
    stage: "packed",
    kg: 5,
    allocated_kg: 0,
    cones: 5,
    stock_revision: 1,
  };
  const existingPacking = packingRecordSchema.parse({
    ...packingInput.fields,
    colorId: "color-1",
    colorLabel: "Maroon",
    customerId: "cust-1",
    customerName: "Customer One",
    id: "pack-1",
    updatedAt: "2026-11-26T10:00:00.000Z",
    revision: 1,
    totalBoxes: 2,
    rejectBoxes: 0,
    totalCones: 15,
    totalGrossKg: 15,
    totalLessKg: 0,
    totalNetKg: 15,
    boxes: [
      { ...packingInput.fields.boxes[0]!, boxNo: "BOX-1", batchId: "pbox-1" },
      { ...packingInput.fields.boxes[1]!, boxNo: "BOX-2", batchId: "pbox-2" },
    ],
  });
  const editInput = packingSaveSchema.parse({
    revision: 1,
    reason: "",
    fields: {
      ...packingInput.fields,
      colorId: "color-1",
      customerId: "cust-1",
      customerName: "Forged",
      boxes: [
        packingInput.fields.boxes[0]!,
        { ...packingInput.fields.boxes[1]!, grossKg: "7", cones: "7" },
      ],
    },
  });
  const existingRow = {
    id: "pack-1",
    kind: "packing",
    company_id: companyId,
    date: "2026-11-26",
    data: JSON.stringify(existingPacking),
    updated_at: "2026-11-26T10:00:00.000Z",
    deleted_at: null,
  };

  test("editing a packing keeps an unchanged binned customer and color", async () => {
    const db = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("packing.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select .* from `operation_records`.*for update$/,
        row: existingRow,
      },
      {
        query: /^select `id`, `deleted_at` from `colors`.*for update$/,
        row: { id: "color-1", deleted_at: recent },
        inspect: (query) => expect(query).not.toContain("is null"),
      },
      {
        query: /^select `name` from `parties`.*for update$/,
        row: { name: "Customer One" },
        inspect: (query) => expect(query).not.toContain("is null"),
      },
      {
        query: /^select .* from `batches`.*for update$/,
        rows: [pbox1, pbox2, { ...sourceBatchRow, allocated_kg: 20 }],
      },
      {
        query: /^select `batch_id` from `operation_batch_allocations`/,
        row: { batch_id: "pbox-1" },
      },
      {
        query: /^update `batches`.*`kg`/,
        inspect: (q) => {
          expect(q).toContain("pbox-2");
          expect(q).not.toContain("pbox-1");
        },
      },
      {
        query:
          /^select .* from `packing_box_links` inner join `operation_records`/,
      },
      { query: /^delete from `packing_box_links`/ },
      { query: /^insert into `packing_box_links`/ },
      { query: /^update `operation_records`/ },
      ...historySteps(1),
      { query: /^update `stock_operations`/ },
      commit,
    ]);
    await expect(
      saveOperationRecord(
        db.db,
        auth,
        { kind: "packing", input: editInput },
        "pack-1",
        opRef,
      ),
    ).resolves.toEqual({ id: "pack-1" });
    db.done();
  });

  test("editing a packing rejects switching to a different binned color or customer", async () => {
    const changedColorDb = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("packing.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select .* from `operation_records`.*for update$/,
        row: existingRow,
      },
      {
        query: /^select `id`, `deleted_at` from `colors`.*for update$/,
        row: { id: "color-2", deleted_at: recent },
      },
      rollback,
    ]);
    await expect(
      saveOperationRecord(
        changedColorDb.db,
        auth,
        {
          kind: "packing",
          input: {
            ...editInput,
            fields: {
              ...editInput.fields,
              colorId: "color-2",
              customerId: null,
            },
          },
        },
        "pack-1",
        opRef,
      ),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
    changedColorDb.done();

    const changedCustomerDb = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("packing.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select .* from `operation_records`.*for update$/,
        row: existingRow,
      },
      {
        query: /^select `id`, `deleted_at` from `colors`.*for update$/,
        row: { id: "color-1", deleted_at: recent },
      },
      {
        query: /^select `name` from `parties`.*for update$/,
        inspect: (query) => expect(query).toContain("is null"),
      },
      rollback,
    ]);
    await expect(
      saveOperationRecord(
        changedCustomerDb.db,
        auth,
        {
          kind: "packing",
          input: {
            ...editInput,
            fields: { ...editInput.fields, customerId: "cust-2" },
          },
        },
        "pack-1",
        opRef,
      ),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
    changedCustomerDb.done();
  });

  test("version restore keeps a challan whose party and color are binned", async () => {
    const liveChallan = {
      companyId,
      challanType: "custom" as const,
      seriesCode: "SMP",
      customHeading: "Sample Gate Pass",
      date: "2026-11-26",
      partyId: "party-1",
      partyName: "Shree Textiles",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      rows: [
        {
          key: "r-1",
          sourceBatchId: null,
          boxNo: "S-1",
          lotNo: "KS-1",
          denier: "150D",
          colorId: "color-1",
          colorLabel: "Blue",
          bags: "1",
          cones: "10",
          grossKg: "10",
          lessKg: "0",
        },
      ],
      id: "ch-1",
      updatedAt: "2026-11-26T10:05:00.000Z",
      revision: 2,
      reason: "Corrected lorry",
      challanNo: "SMP-1",
      totalRows: 1,
      totalBags: 1,
      totalCones: 10,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
    };
    const version1 = {
      ...liveChallan,
      revision: 1,
      remarks: "Old gate note",
      reason: "",
    };
    const db = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select .* from `operation_records`.*for update$/,
        row: {
          id: "ch-1",
          kind: "challan",
          company_id: companyId,
          date: "2026-11-26",
          data: JSON.stringify(liveChallan),
          updated_at: "2026-11-26T10:05:00.000Z",
          deleted_at: null,
        },
      },
      {
        query: /^select .* from `history`/,
        row: {
          id: "h-1",
          entity: "challan",
          entity_id: "ch-1",
          version: 1,
          kind: "create",
          before_data: null,
          data: JSON.stringify(version1),
          at: "2026-11-26T10:00:00.000Z",
          by_user_id: auth.userId,
          by_name: "Owner",
        },
      },
      {
        query: /^select `id`, `deleted_at` from `colors`.*for update$/,
        row: { id: "color-1", deleted_at: recent },
        inspect: (query) => expect(query).not.toContain("is null"),
      },
      {
        query: /^select `id`, `name` from `parties`.*for update$/,
        row: { id: "party-1", name: "Shree Textiles" },
        inspect: (query) => expect(query).not.toContain("is null"),
      },
      {
        query: /^select `batch_id` from `operation_batch_allocations`/,
      },
      {
        query: /^select `batch_id` from `packing_box_links`/,
      },
      {
        query: /^update `operation_records`/,
        inspect: (query) => expect(query).toContain("Old gate note"),
      },
      ...historySteps(2),
      commit,
    ]);
    await expect(
      restoreOperationVersion(db.db, auth, "challan", companyId, "ch-1", 1),
    ).resolves.toEqual({ id: "ch-1" });
    db.done();
  });

  test("restoring a binned legacy custom challan releases stale allocations and box links", async () => {
    const recent = new Date(Date.now() - 86_400_000).toISOString();
    const legacyCustom = {
      companyId,
      challanType: "custom" as const,
      seriesCode: "SMP",
      customHeading: "Legacy gate pass",
      date: "2026-11-26",
      partyId: "party-1",
      partyName: "Shree Textiles",
      orderId: null,
      orderNo: "",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      rows: [
        {
          key: "r-1",
          sourceBatchId: null,
          boxNo: "",
          lotNo: "KS-1",
          denier: "150D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "10",
          grossKg: "10",
          lessKg: "0",
        },
      ],
      id: "ch-legacy",
      updatedAt: "2026-11-26T10:05:00.000Z",
      revision: 2,
      reason: "",
      challanNo: "SMP-1",
      totalRows: 1,
      totalBags: 1,
      totalCones: 10,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
    };
    const fixture = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select .* from `operation_records`.*for update$/,
        row: {
          id: "ch-legacy",
          kind: "challan",
          company_id: companyId,
          date: "2026-11-26",
          data: JSON.stringify(legacyCustom),
          updated_at: "2026-11-26T10:05:00.000Z",
          deleted_at: recent,
        },
      },
      {
        query: /^select `id`, `name` from `parties`.*for update$/,
        row: { id: "party-1", name: "Shree Textiles" },
      },
      {
        query: /^select `batch_id` from `operation_batch_allocations`/,
        row: { batch_id: "pbox-1" },
      },
      {
        query: /^select `batch_id` from `packing_box_links`/,
        row: { batch_id: "pbox-1" },
      },
      {
        query: /^select .* from `batches`.*for update$/,
        row: {
          ...sourceBatchRow,
          id: "pbox-1",
          stage: "packed",
          kg: 10,
          allocated_kg: 10,
          cones: 10,
        },
      },
      { query: /^update `batches`.*`allocated_kg`/ },
      { query: /^delete from `packing_box_links`/ },
      { query: /^delete from `operation_batch_allocations`/ },
      {
        query: /^update `operation_records`/,
        inspect: (query) => expect(query).toContain("`deleted_at` = null"),
      },
      ...historySteps(2),
      commit,
    ]);

    await expect(
      changeOperationDeletion(
        fixture.db,
        auth,
        "challan",
        "ch-legacy",
        null,
        companyId,
      ),
    ).resolves.toBeUndefined();
    fixture.done();
  });

  test("receive detail returns cumulative linked-send and received weights", async () => {
    const timestamp = "2026-11-26T09:00:00.000Z";
    const receive = (id: string, netKg: number) =>
      jobWorkReceiveRecordSchema.parse({
        companyId,
        date: "2026-11-26",
        jobWorkerId: "worker-1",
        jobWorkerName: "Rainbow Dyeing",
        sendLinks: [{ sendId: "send-1", sendNo: "JW1-1" }],
        rows: [
          {
            key: "row-1",
            boxNo: "",
            lotNo: "LOT-1",
            denier: "150D/48",
            colorId: null,
            colorLabel: "",
            bags: "1",
            cones: "5",
            grossKg: String(netKg),
            baseTareKg: "",
            lessKg: null,
            isReject: false,
            rejectNote: "",
            batchId: null,
          },
        ],
        id,
        receiveNo: `JWR-${id}`,
        financialYear: "FY 2026-27",
        reason: "",
        totalRows: 1,
        totalBags: 1,
        totalCones: 5,
        totalGoodKg: netKg,
        totalRejectKg: 0,
        totalGrossKg: netKg,
        totalLessKg: 0,
        totalNetKg: netKg,
        revision: 1,
        updatedAt: timestamp,
      });
    const send = jobWorkSendRecordSchema.parse({
      companyId,
      date: "2026-11-26",
      jobWorkerId: "worker-1",
      jobWorkerName: "Rainbow Dyeing",
      rows: [
        {
          key: "row-1",
          sourceBatchId: null,
          boxNo: "",
          lotNo: "LOT-1",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "5",
          grossKg: "100",
          lessKg: "0",
        },
      ],
      id: "send-1",
      sendNo: "JW1-1",
      financialYear: "FY 2026-27",
      reason: "",
      totalRows: 1,
      totalBags: 1,
      totalCones: 5,
      totalGrossKg: 100,
      totalLessKg: 0,
      totalNetKg: 100,
      revision: 1,
      updatedAt: timestamp,
    });
    const current = receive("receive-current", 50);
    const earlier = receive("receive-earlier", 60);
    const fixture = database([
      {
        query: /^select .* from `operation_records`/,
        row: {
          id: "receive-current",
          kind: "job_work_receive",
          company_id: companyId,
          date: "2026-11-26",
          data: JSON.stringify(current),
          updated_at: timestamp,
          deleted_at: null,
        },
      },
      {
        query: /^select `data` from `operation_records`.*`kind` = 'packing'/,
      },
      {
        query:
          /^select `data` from `operation_records`.*`kind` = 'job_work_send'/,
        row: { data: JSON.stringify(send) },
      },
      {
        query: /^select .* from `operation_records`.*json_contains/,
        rows: [
          { id: "receive-earlier", data: JSON.stringify(earlier) },
          { id: "receive-current", data: JSON.stringify(current) },
        ],
      },
    ]);

    const detail = await getOperationRecordDetail(
      fixture.db,
      "job_work_receive",
      companyId,
      "receive-current",
    );
    expect(detail.lockedBoxIds).toEqual([]);
    expect(detail).toMatchObject({
      linkedSendSentKg: 100,
      linkedSendCumulativeReceivedKg: 110,
    });
    fixture.done();
  });
});
